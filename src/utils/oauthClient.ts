import * as Crypto from 'expo-crypto';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import {
  generateOAuthRequestParams,
  getSafeReturnRoute,
  mapAuthJsErrorCodeToMessage,
  PlayerCareerStats,
  PrimaryAuthProvider,
  sanitizeAuthErrorForUi,
  UserProfileRecord,
  validateUserProfile,
} from '../engine/profiles';
import { getAuthRuntimeConfig } from './authConfig';
import {
  appendAuthReturnParam,
  markPendingAuthRedirect,
} from './authBackGuard';
import {
  buildVersionedApiUrl,
  getClientVersionHeaders,
  notifyUpgradeRequired,
} from './clientVersion';
import { createTicketExchangeDeduplicator } from './nativeTicketDedupe';
import {
  clearNativeSessionToken,
  consumeOAuthPendingRaw,
  loadNativeSessionToken,
  saveNativeSessionToken,
  saveOAuthPendingRaw,
} from './secureStorage';
import {
  buildWebAuthPopupCallbackUrl,
  createWebAuthPopupNonce,
  openWebAuthPopupWindow,
  shouldUseWebAuthPopup,
  waitForWebAuthPopup,
} from './webAuthPopup';

export const CSRF_HEADER_NAME = 'X-Requested-With';
export const CSRF_HEADER_VALUE = 'SheepsheadFold';
export const PROFILE_ID_HEADER_NAME = 'X-Sheepshead-Profile-Id';

export interface AuthProvidersAvailability {
  google: boolean;
  apple: boolean;
  keycloak: boolean;
}

export interface BackendAuthConfigResponse {
  ok: boolean;
  authEngine: string;
  oauthConfigured: boolean;
  providers: AuthProvidersAvailability;
}

interface BackendAuthExchangeResult {
  ok: true;
  returnTo: string;
  profile: UserProfileRecord;
  settings: unknown;
  activeMatch: unknown;
  syncVersion: number;
  sessionExpiresAt?: number;
}

interface BackendAuthError {
  ok: false;
  error: string;
  code?: 'not-configured' | 'cancelled' | 'csrf' | 'expired' | 'network' | 'server';
}

export type OAuthCallbackResult = BackendAuthExchangeResult | BackendAuthError;

export interface BackendSessionResponse {
  authenticated: boolean;
  profile?: UserProfileRecord;
  settings?: unknown;
  activeMatch?: unknown;
  updatedAt?: number;
  syncVersion?: number;
  sessionExpiresAt?: number;
}

export interface BackendProfileSnapshot {
  profile: UserProfileRecord;
  settings: unknown;
  activeMatch: unknown;
  updatedAt: number;
  syncVersion: number;
}

const DEFAULT_AUTH_FETCH_TIMEOUT_MS = 15_000;

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number = DEFAULT_AUTH_FETCH_TIMEOUT_MS,
): Promise<Response> {
  if (typeof AbortController === 'undefined') {
    return fetch(url, init);
  }
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ac.signal });
  } finally {
    clearTimeout(timer);
  }
}

function getNativeReturnUrl(): string {
  return Linking.createURL('auth/callback', { scheme: 'sheepshead' });
}

async function buildApiHeaders(
  includeJson = true,
  expectedProfileId?: string,
): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
    ...getClientVersionHeaders(),
  };
  if (includeJson) {
    headers['Content-Type'] = 'application/json';
  }
  if (expectedProfileId) {
    headers[PROFILE_ID_HEADER_NAME] = expectedProfileId;
  }
  if (Platform.OS !== 'web') {
    const token = await loadNativeSessionToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }
  return headers;
}

function getFetchCredentials(): RequestCredentials {
  return Platform.OS === 'web' ? 'include' : 'omit';
}

/**
 * Discovers enabled Auth.js providers from the backend `/api/auth/config` endpoint.
 */
export async function fetchBackendAuthConfig(): Promise<BackendAuthConfigResponse | null> {
  const config = getAuthRuntimeConfig();
  if (!config.isBackendConfigured) return null;
  try {
    const resp = await fetchWithTimeout(`${config.authApiUrl}/api/auth/config`, {
      method: 'GET',
      credentials: getFetchCredentials(),
      referrerPolicy: 'no-referrer',
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as Record<string, unknown>;
    const rawProviders =
      data.providers && typeof data.providers === 'object'
        ? (data.providers as Record<string, unknown>)
        : {};
    return {
      ok: data.ok === true,
      authEngine: typeof data.authEngine === 'string' ? data.authEngine : 'authjs',
      oauthConfigured: data.oauthConfigured === true,
      providers: {
        google: rawProviders.google === true,
        apple: rawProviders.apple === true,
        keycloak: rawProviders.keycloak === true,
      },
    };
  } catch {
    return null;
  }
}

/**
 * Starts an Auth.js sign-in flow for Google, Apple, or E2E Keycloak:
 * - On Web: fetches Auth.js CSRF token, POSTs to `/api/auth/signin/:provider` with
 *   `X-Auth-Return-Redirect: 1`, and navigates top-level to the provider authorization URL
 *   (compatible with strict `form-action 'self'` CSP!).
 * - On Native (iOS / Android): opens `/api/auth/native-start` in the OS auth browser and
 *   exchanges the short-lived one-time ticket at `/api/auth/native-exchange`.
 */
export async function startAuthJsSignIn(options: {
  provider: PrimaryAuthProvider;
  returnTo?: string;
}): Promise<{ ok: true; redirected: true } | OAuthCallbackResult> {
  const config = getAuthRuntimeConfig();
  if (!config.isBackendConfigured) {
    return {
      ok: false,
      code: 'not-configured',
      error: 'Sign-in is not available right now. You can keep playing against bots as a Guest.',
    };
  }

  const returnTo = getSafeReturnRoute(options.returnTo, '/profile');

  if (Platform.OS === 'web') {
    const canPopup = shouldUseWebAuthPopup();
    const popupNonce = canPopup ? createWebAuthPopupNonce() : '';
    // Open the popup synchronously inside the user click handler before any await
    // so popup blockers permit it and window.close() works after the OAuth round-trip.
    const popup = canPopup ? openWebAuthPopupWindow(popupNonce) : null;

    try {
      const csrfResp = await fetchWithTimeout(`${config.authApiUrl}/api/auth/csrf`, {
        method: 'GET',
        credentials: 'include',
        referrerPolicy: 'no-referrer',
      });
      if (!csrfResp.ok) {
        try {
          popup?.close();
        } catch {
          // Ignore close errors
        }
        return {
          ok: false,
          code: 'server',
          error: 'Could not initialize sign-in. Please try again.',
        };
      }
      const csrfData = (await csrfResp.json()) as { csrfToken?: string };
      if (!csrfData?.csrfToken) {
        try {
          popup?.close();
        } catch {
          // Ignore close errors
        }
        return {
          ok: false,
          code: 'csrf',
          error: 'Could not verify your sign-in session. Please try again.',
        };
      }

      const callbackUrl = popup
        ? buildWebAuthPopupCallbackUrl(config.authApiUrl, returnTo, popupNonce)
        : `${config.authApiUrl}${appendAuthReturnParam(returnTo)}`;

      const signInResp = await fetchWithTimeout(
        `${config.authApiUrl}/api/auth/signin/${encodeURIComponent(options.provider)}`,
        {
          method: 'POST',
          credentials: 'include',
          referrerPolicy: 'no-referrer',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'X-Auth-Return-Redirect': '1',
          },
          body: new URLSearchParams({
            csrfToken: csrfData.csrfToken,
            callbackUrl,
          }).toString(),
        },
      );

      const signInData = (await signInResp.json().catch(() => null)) as { url?: string } | null;
      if (!signInResp.ok || !signInData?.url) {
        try {
          popup?.close();
        } catch {
          // Ignore close errors
        }
        return {
          ok: false,
          code: 'server',
          error: 'This sign-in option is not available right now. Please try another option or play as Guest.',
        };
      }

      if (popup) {
        try {
          popup.location.replace(signInData.url);
        } catch {
          try {
            popup.close();
          } catch {
            // Ignore close errors
          }
          markPendingAuthRedirect(returnTo);
          if (typeof window !== 'undefined' && window.location) {
            window.location.assign(signInData.url);
            return { ok: true, redirected: true };
          }
          return {
            ok: false,
            code: 'network',
            error: 'Could not open sign-in right now. Please try again.',
          };
        }
        return await waitForWebAuthPopup({
          popup,
          nonce: popupNonce,
          returnTo,
          fetchSession: () => fetchBackendSession({ includeState: true }),
        });
      }

      // Fallback for iOS standalone PWAs and popup-blocked browsers
      if (typeof window !== 'undefined' && window.location) {
        markPendingAuthRedirect(returnTo);
        window.location.assign(signInData.url);
        return { ok: true, redirected: true };
      }
      return {
        ok: false,
        code: 'network',
        error: 'Could not open sign-in right now. Please try again.',
      };
    } catch {
      try {
        popup?.close();
      } catch {
        // Ignore close errors
      }
      return {
        ok: false,
        code: 'network',
        error: 'Could not connect to sign in. Check your internet connection, or keep playing as a Guest.',
      };
    }
  }

  // Native iOS/Android OS browser session via Auth.js bridge (S256 PKCE + single-use handoff cookie)
  try {
    const pkce = await generateOAuthRequestParams({
      getRandomBytes: (size) => Crypto.getRandomBytes(size),
      sha256: async (bytes) => {
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const buf = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, copy);
        return new Uint8Array(buf);
      },
    });
    await saveOAuthPendingRaw(
      JSON.stringify({
        codeVerifier: pkce.codeVerifier,
        returnTo,
        createdAt: pkce.createdAt,
      }),
    );
    const startUrl = `${config.authApiUrl}/api/auth/native-start?provider=${encodeURIComponent(
      options.provider,
    )}&returnTo=${encodeURIComponent(returnTo)}&code_challenge=${encodeURIComponent(
      pkce.codeChallenge,
    )}&code_challenge_method=S256`;
    const result = await WebBrowser.openAuthSessionAsync(startUrl, getNativeReturnUrl());
    if (result.type === 'cancel' || result.type === 'dismiss') {
      await consumeOAuthPendingRaw().catch(() => null);
      return { ok: false, code: 'cancelled', error: 'Sign-in was cancelled.' };
    }
    if (result.type !== 'success' || !result.url) {
      await consumeOAuthPendingRaw().catch(() => null);
      return { ok: false, code: 'server', error: 'Sign-in did not complete.' };
    }
    const parsed = Linking.parse(result.url);
    const ticket = typeof parsed.queryParams?.ticket === 'string' ? parsed.queryParams.ticket : undefined;
    const oauthError = typeof parsed.queryParams?.error === 'string' ? parsed.queryParams.error : undefined;
    const callbackReturnTo =
      typeof parsed.queryParams?.returnTo === 'string' ? parsed.queryParams.returnTo : returnTo;
    return exchangeNativeAuthTicket({
      ticket,
      codeVerifier: pkce.codeVerifier,
      error: oauthError,
      returnTo: callbackReturnTo,
    });
  } catch {
    await consumeOAuthPendingRaw().catch(() => null);
    return { ok: false, code: 'network', error: 'Could not open sign-in. Please try again.' };
  }
}

const NATIVE_PKCE_PENDING_TTL_MS = 10 * 60_000;
const nativeTicketDeduplicator = createTicketExchangeDeduplicator<OAuthCallbackResult>();

/**
 * Exchanges a one-time Auth.js native sign-in handoff ticket + S256 PKCE verifier for an
 * isolated Keychain/Keystore backed Bearer session token and hydrated game profile.
 */
export async function exchangeNativeAuthTicket(params: {
  ticket?: string;
  codeVerifier?: string;
  error?: string;
  returnTo?: string;
}): Promise<OAuthCallbackResult> {
  if (params.error) {
    await consumeOAuthPendingRaw().catch(() => null);
    return {
      ok: false,
      code: params.error === 'AccessDenied' ? 'cancelled' : 'server',
      error: mapAuthJsErrorCodeToMessage(params.error),
    };
  }
  if (!params.ticket || params.ticket.length < 32) {
    await consumeOAuthPendingRaw().catch(() => null);
    return {
      ok: false,
      code: 'expired',
      error: 'Your sign-in link expired or was invalid. Please start again.',
    };
  }

  const trimmedTicket = params.ticket.trim();
  return nativeTicketDeduplicator.run(trimmedTicket, async () => {
    const pendingRaw = await consumeOAuthPendingRaw().catch(() => null);

    let codeVerifier = typeof params.codeVerifier === 'string' ? params.codeVerifier.trim() : '';
    if (!codeVerifier && pendingRaw) {
      try {
        const parsedPending = JSON.parse(pendingRaw) as {
          codeVerifier?: unknown;
          createdAt?: unknown;
        };
        if (
          typeof parsedPending.codeVerifier === 'string' &&
          typeof parsedPending.createdAt === 'number' &&
          Number.isFinite(parsedPending.createdAt) &&
          Date.now() - parsedPending.createdAt <= NATIVE_PKCE_PENDING_TTL_MS
        ) {
          codeVerifier = parsedPending.codeVerifier.trim();
        }
      } catch {
        codeVerifier = '';
      }
    }
    if (codeVerifier.length < 43 || codeVerifier.length > 128) {
      return {
        ok: false,
        code: 'csrf',
        error: 'Could not verify your sign-in session. Please start again.',
      };
    }

    const config = getAuthRuntimeConfig();
    if (!config.isBackendConfigured) {
      return {
        ok: false,
        code: 'not-configured',
        error: 'Sign-in is not available right now. You can continue playing as a Guest.',
      };
    }

    try {
      const headers = await buildApiHeaders(true);
      const resp = await fetchWithTimeout(`${config.authApiUrl}/api/auth/native-exchange`, {
        method: 'POST',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers,
        body: JSON.stringify({ ticket: trimmedTicket, codeVerifier }),
      });
      const data = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
      if (!resp.ok || !data) {
        return {
          ok: false,
          code: 'server',
          error: sanitizeAuthErrorForUi(data?.error, 'Could not finish signing in. Please try again.'),
        };
      }
      const profile = validateUserProfile(data.profile);
      if (!profile) {
        return { ok: false, code: 'server', error: 'Could not load your profile right now.' };
      }
      if (Platform.OS !== 'web' && typeof data.sessionToken === 'string' && data.sessionToken) {
        await saveNativeSessionToken(data.sessionToken);
      }
      return {
        ok: true,
        returnTo: getSafeReturnRoute(data.returnTo ?? params.returnTo, '/profile'),
        profile,
        settings: data.settings ?? null,
        activeMatch: data.activeMatch ?? null,
        syncVersion: typeof data.syncVersion === 'number' ? data.syncVersion : profile.syncVersion,
        sessionExpiresAt: typeof data.sessionExpiresAt === 'number' ? data.sessionExpiresAt : undefined,
      };
    } catch {
      return {
        ok: false,
        code: 'network',
        error: 'Could not connect to sign in. Check your internet connection, or keep playing as a Guest.',
      };
    }
  });
}

export async function fetchBackendSession(opts?: {
  includeState?: boolean;
}): Promise<BackendSessionResponse | null> {
  const config = getAuthRuntimeConfig();
  if (!config.isBackendConfigured) return null;
  try {
    const headers = await buildApiHeaders(false);
    const qs = opts?.includeState ? '?includeState=1' : '';
    const resp = await fetchWithTimeout(
      buildVersionedApiUrl(config.authApiUrl, `/auth/me${qs}`),
      {
        method: 'GET',
        credentials: getFetchCredentials(),
        referrerPolicy: 'no-referrer',
        headers,
      },
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as Record<string, unknown>;
    if (data.authenticated !== true) return { authenticated: false };
    const profile = validateUserProfile(data.profile);
    if (!profile) return { authenticated: false };
    return {
      authenticated: true,
      profile,
      ...(opts?.includeState
        ? {
            settings: data.settings ?? null,
            activeMatch: data.activeMatch ?? null,
            updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : profile.lastActiveAt,
          }
        : {}),
      syncVersion: typeof data.syncVersion === 'number' ? data.syncVersion : profile.syncVersion,
      sessionExpiresAt: typeof data.sessionExpiresAt === 'number' ? data.sessionExpiresAt : undefined,
    };
  } catch {
    return null;
  }
}

export type BackendProfileFetchResult =
  | { ok: true; snapshot: BackendProfileSnapshot }
  | { ok: false; status: number; unauthorized: boolean };

export async function fetchBackendProfileWithStatus(): Promise<BackendProfileFetchResult> {
  const config = getAuthRuntimeConfig();
  if (!config.isBackendConfigured) {
    return { ok: false, status: 0, unauthorized: false };
  }
  try {
    const headers = await buildApiHeaders(false);
    const resp = await fetchWithTimeout(buildVersionedApiUrl(config.authApiUrl, '/profile'), {
      method: 'GET',
      credentials: getFetchCredentials(),
      referrerPolicy: 'no-referrer',
      headers,
    });
    if (resp.status === 426) {
      const data426 = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
      notifyUpgradeRequired(data426);
      return { ok: false, status: 426, unauthorized: false };
    }
    if (!resp.ok) {
      return { ok: false, status: resp.status, unauthorized: resp.status === 401 };
    }
    const data = (await resp.json()) as Record<string, unknown>;
    const profile = validateUserProfile(data.profile);
    if (!profile) {
      return { ok: false, status: resp.status, unauthorized: false };
    }
    return {
      ok: true,
      snapshot: {
        profile,
        settings: data.settings ?? null,
        activeMatch: data.activeMatch ?? null,
        updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : Date.now(),
        syncVersion: typeof data.syncVersion === 'number' ? data.syncVersion : profile.syncVersion,
      },
    };
  } catch {
    return { ok: false, status: 0, unauthorized: false };
  }
}

export async function pushBackendProfile(
  payload: {
    expectedSyncVersion?: number;
    displayName?: string;
    stats?: PlayerCareerStats;
    settings?: unknown;
    activeMatch?: unknown;
  },
  expectedProfileId?: string,
): Promise<
  | { ok: true; profile: UserProfileRecord; syncVersion: number; updatedAt: number }
  | {
      ok: false;
      conflict: boolean;
      offline?: boolean;
      error: string;
      status?: number;
      serverSnapshot?: BackendProfileSnapshot;
    }
> {
  const config = getAuthRuntimeConfig();
  if (!config.isBackendConfigured) {
    return { ok: false, conflict: false, error: 'Cloud sync is not available right now.' };
  }
  try {
    const headers = await buildApiHeaders(true, expectedProfileId);
    const resp = await fetchWithTimeout(buildVersionedApiUrl(config.authApiUrl, '/profile'), {
      method: 'PUT',
      credentials: getFetchCredentials(),
      referrerPolicy: 'no-referrer',
      headers,
      body: JSON.stringify(payload),
    });
    const data = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
    if (resp.status === 426) {
      notifyUpgradeRequired(data);
    }
    if (resp.status === 409 && data) {
      const serverProfile = validateUserProfile(data.profile);
      return {
        ok: false,
        conflict: true,
        status: 409,
        error: 'Newer profile data exists on another device.',
        serverSnapshot: serverProfile
          ? {
              profile: serverProfile,
              settings: data.settings ?? null,
              activeMatch: data.activeMatch ?? null,
              updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : Date.now(),
              syncVersion:
                typeof data.serverSyncVersion === 'number'
                  ? data.serverSyncVersion
                  : serverProfile.syncVersion,
            }
          : undefined,
      };
    }
    if (!resp.ok || !data) {
      return {
        ok: false,
        conflict: false,
        status: resp.status,
        error: sanitizeAuthErrorForUi(data?.error, 'Could not sync your profile right now.'),
      };
    }
    const profile = validateUserProfile(data.profile);
    if (!profile) {
      return { ok: false, conflict: false, error: 'Could not save your profile right now. Please try again.' };
    }
    return {
      ok: true,
      profile,
      syncVersion: typeof data.syncVersion === 'number' ? data.syncVersion : profile.syncVersion,
      updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : Date.now(),
    };
  } catch {
    return {
      ok: false,
      conflict: false,
      offline: true,
      error: 'No internet connection — your progress is saved on this device.',
    };
  }
}

export async function unlinkGooglePlayOnBackend(
  expectedProfileId?: string,
): Promise<
  { ok: true; profile: UserProfileRecord; syncVersion: number } | { ok: false; error: string }
> {
  const config = getAuthRuntimeConfig();
  if (!config.isBackendConfigured) {
    return { ok: false, error: 'This option is not available right now.' };
  }
  try {
    const headers = await buildApiHeaders(false, expectedProfileId);
    const resp = await fetchWithTimeout(
      buildVersionedApiUrl(config.authApiUrl, '/profile/link/google-play'),
      {
        method: 'DELETE',
        credentials: getFetchCredentials(),
        referrerPolicy: 'no-referrer',
        headers,
      },
    );
    const data = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
    if (resp.status === 426) {
      notifyUpgradeRequired(data);
    }
    if (!resp.ok || !data) {
      return {
        ok: false,
        error: sanitizeAuthErrorForUi(data?.error, 'Could not unlink Google Play right now.'),
      };
    }
    const profile = validateUserProfile(data.profile);
    if (!profile) {
      return { ok: false, error: 'Could not update your profile right now. Please try again.' };
    }
    return {
      ok: true,
      profile,
      syncVersion: typeof data.syncVersion === 'number' ? data.syncVersion : profile.syncVersion,
    };
  } catch {
    return { ok: false, error: 'No internet connection — could not unlink Google Play right now.' };
  }
}

export async function logoutFromBackend(): Promise<void> {
  const config = getAuthRuntimeConfig();
  try {
    if (config.isBackendConfigured) {
      const headers = await buildApiHeaders(false);
      await fetchWithTimeout(buildVersionedApiUrl(config.authApiUrl, '/auth/logout'), {
        method: 'POST',
        credentials: getFetchCredentials(),
        referrerPolicy: 'no-referrer',
        headers,
      });
    }
  } catch {
    // Always clear local credentials even when offline
  } finally {
    await clearNativeSessionToken();
  }
}

export async function logoutOtherSessionsOnBackend(
  expectedProfileId?: string,
): Promise<{
  ok: boolean;
  revokedCount?: number;
  error?: string;
}> {
  const config = getAuthRuntimeConfig();
  if (!config.isBackendConfigured) {
    return { ok: false, error: 'This option is not available right now.' };
  }
  try {
    const headers = await buildApiHeaders(false, expectedProfileId);
    const resp = await fetchWithTimeout(
      buildVersionedApiUrl(config.authApiUrl, '/auth/logout-others'),
      {
        method: 'POST',
        credentials: getFetchCredentials(),
        referrerPolicy: 'no-referrer',
        headers,
      },
    );
    const data = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
    if (resp.status === 426) {
      notifyUpgradeRequired(data);
    }
    if (!resp.ok || !data) {
      return {
        ok: false,
        error: sanitizeAuthErrorForUi(data?.error, 'Could not sign out other devices.'),
      };
    }
    return {
      ok: true,
      revokedCount: typeof data.revokedCount === 'number' ? data.revokedCount : 0,
    };
  } catch {
    return { ok: false, error: 'No internet connection — could not sign out other devices right now.' };
  }
}

export async function deleteAccountOnBackend(
  expectedProfileId?: string,
): Promise<{ ok: boolean; error?: string }> {
  const config = getAuthRuntimeConfig();
  if (!config.isBackendConfigured) {
    return { ok: true };
  }
  try {
    const headers = await buildApiHeaders(false, expectedProfileId);
    const resp = await fetchWithTimeout(buildVersionedApiUrl(config.authApiUrl, '/profile'), {
      method: 'DELETE',
      credentials: getFetchCredentials(),
      referrerPolicy: 'no-referrer',
      headers,
    });
    if (!resp.ok) {
      const data = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
      return {
        ok: false,
        error: sanitizeAuthErrorForUi(
          data?.error,
          'Could not delete your account right now. Please try again.',
        ),
      };
    }
    await clearNativeSessionToken();
    return { ok: true };
  } catch {
    return { ok: false, error: 'No internet connection — could not delete your account right now.' };
  }
}

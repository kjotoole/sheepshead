import * as Crypto from 'expo-crypto';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import {
  buildGoogleAuthorizationUrl,
  generateOAuthRequestParams,
  getSafeReturnRoute,
  isOAuthPendingRequestFresh,
  NATIVE_OAUTH_STATE_PREFIX,
  OAuthIntent,
  OAuthPendingRequest,
  PlayerCareerStats,
  UserProfileRecord,
  validateUserProfile,
  verifyConstantTimeEqual,
} from '../engine/profiles';
import { getAuthRuntimeConfig } from './authConfig';
import {
  buildVersionedApiUrl,
  getClientVersionHeaders,
  notifyUpgradeRequired,
} from './clientVersion';
import {
  clearNativeSessionToken,
  consumeOAuthPendingRaw,
  loadNativeSessionToken,
  saveNativeSessionToken,
  saveOAuthPendingRaw,
} from './secureStorage';

export const CSRF_HEADER_NAME = 'X-Requested-With';
export const CSRF_HEADER_VALUE = 'SheepsheadFold';

export interface BackendAuthExchangeResult {
  ok: true;
  intent: OAuthIntent;
  returnTo: string;
  profile: UserProfileRecord;
  settings: unknown;
  activeMatch: unknown;
  syncVersion: number;
  sessionExpiresAt?: number;
}

export interface BackendAuthError {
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

const OAUTH_DEDUP_TTL_MS = 60_000;
let activeCallbackPromise: Promise<OAuthCallbackResult> | null = null;
let lastCompletedOAuth: { state: string; result: OAuthCallbackResult; at: number } | null = null;

function getNativeReturnUrl(): string {
  return Linking.createURL('auth/callback', { scheme: 'sheepshead' });
}

function getRedirectUri(authApiUrl: string): string {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/auth/callback`;
  }
  // Native uses the verified HTTPS callback relay so Web OAuth clients comply with Google policy
  if (authApiUrl) {
    return `${authApiUrl}/auth/callback`;
  }
  return getNativeReturnUrl();
}

async function buildApiHeaders(includeJson = true): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
    ...getClientVersionHeaders(),
  };
  if (includeJson) {
    headers['Content-Type'] = 'application/json';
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
 * Initiates a real Google OAuth 2.0 Authorization Code + PKCE (S256) flow.
 * - Uses CSPRNG bytes for CSRF `state`, replay `nonce`, and PKCE `codeVerifier`.
 * - Stores pending request in SecureStore (native) or tab-scoped sessionStorage (web).
 * - On Web, performs a top-level redirect to Google and completes at /auth/callback.
 * - On iOS/Android, opens the secure system auth browser (`ASWebAuthenticationSession` / Custom Tabs).
 */
export async function startGoogleOAuthFlow(options: {
  intent: OAuthIntent;
  returnTo?: string;
  loginHint?: string;
}): Promise<
  | { ok: true; redirected: true }
  | OAuthCallbackResult
> {
  const config = getAuthRuntimeConfig();
  if (!config.isGoogleOAuthConfigured || !config.isBackendConfigured) {
    return {
      ok: false,
      code: 'not-configured',
      error: `Google OAuth requires ${config.missingConfigKeys.join(' and ')} to be configured.`,
    };
  }

  const returnTo = getSafeReturnRoute(options.returnTo, '/profile');
  const redirectUri = getRedirectUri(config.authApiUrl);
  const params = await generateOAuthRequestParams({
    getRandomBytes: (size) => Crypto.getRandomBytes(size),
  });
  const state =
    Platform.OS === 'web' ? params.state : `${NATIVE_OAUTH_STATE_PREFIX}${params.state}`;

  const pending: OAuthPendingRequest = {
    state,
    nonce: params.nonce,
    codeVerifier: params.codeVerifier,
    provider: options.intent === 'link-google-play' ? 'google-play' : 'google',
    intent: options.intent,
    redirectUri,
    returnTo,
    createdAt: params.createdAt,
  };

  await saveOAuthPendingRaw(JSON.stringify(pending));

  const authUrl = buildGoogleAuthorizationUrl({
    clientId: config.activeGoogleClientId,
    redirectUri,
    state,
    nonce: params.nonce,
    codeChallenge: params.codeChallenge,
    intent: options.intent,
    loginHint: options.loginHint,
  });

  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.location) {
      window.location.assign(authUrl);
      return { ok: true, redirected: true };
    }
    return { ok: false, code: 'network', error: 'Browser window is unavailable for OAuth redirect.' };
  }

  // Native iOS/Android system auth session (never embeds a WebView)
  try {
    const result = await WebBrowser.openAuthSessionAsync(authUrl, getNativeReturnUrl());
    if (result.type === 'cancel' || result.type === 'dismiss') {
      // Allow a brief grace window in case Android App Links delivered the callback concurrently
      await new Promise((resolve) => setTimeout(resolve, 150));
      if (activeCallbackPromise) {
        return await activeCallbackPromise;
      }
      if (
        lastCompletedOAuth &&
        lastCompletedOAuth.state === state &&
        Date.now() - lastCompletedOAuth.at < OAUTH_DEDUP_TTL_MS
      ) {
        return lastCompletedOAuth.result;
      }
      await consumeOAuthPendingRaw();
      return { ok: false, code: 'cancelled', error: 'Sign-in was cancelled.' };
    }
    if (result.type !== 'success' || !result.url) {
      await consumeOAuthPendingRaw();
      return { ok: false, code: 'server', error: 'Google sign-in did not complete.' };
    }
    const parsedUrl = Linking.parse(result.url);
    const code = typeof parsedUrl.queryParams?.code === 'string' ? parsedUrl.queryParams.code : undefined;
    const callbackState =
      typeof parsedUrl.queryParams?.state === 'string' ? parsedUrl.queryParams.state : undefined;
    const oauthError =
      typeof parsedUrl.queryParams?.error === 'string' ? parsedUrl.queryParams.error : undefined;
    return completeGoogleOAuthCallback({ code, state: callbackState, error: oauthError });
  } catch {
    await consumeOAuthPendingRaw();
    return { ok: false, code: 'network', error: 'Could not open Google sign-in browser.' };
  }
}

/**
 * Completes the OAuth 2.0 callback (deduplicated across App Links and Custom Tab return paths):
 * 1. Atomically consumes one-time pending PKCE/CSRF state.
 * 2. Verifies TTL freshness and constant-time `state` equality.
 * 3. Sends authorization `code` + `codeVerifier` + `nonce` to the backend Auth API,
 *    which holds `GOOGLE_CLIENT_SECRET`, verifies Google's RS256 ID token JWKS signature,
 *    and creates a secure HttpOnly cookie (web) or Keychain-stored session token (native).
 */
export async function completeGoogleOAuthCallback(params: {
  code?: string;
  state?: string;
  error?: string;
}): Promise<OAuthCallbackResult> {
  if (
    params.state &&
    lastCompletedOAuth &&
    lastCompletedOAuth.state === params.state &&
    Date.now() - lastCompletedOAuth.at < OAUTH_DEDUP_TTL_MS
  ) {
    return lastCompletedOAuth.result;
  }
  if (activeCallbackPromise) {
    return activeCallbackPromise;
  }
  const promise = runGoogleOAuthCallback(params)
    .then((result) => {
      if (params.state) {
        lastCompletedOAuth = { state: params.state, result, at: Date.now() };
      }
      return result;
    })
    .finally(() => {
      if (activeCallbackPromise === promise) {
        activeCallbackPromise = null;
      }
    });
  activeCallbackPromise = promise;
  return promise;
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

async function runGoogleOAuthCallback(params: {
  code?: string;
  state?: string;
  error?: string;
}): Promise<OAuthCallbackResult> {
  const rawPending = await consumeOAuthPendingRaw();

  if (params.error) {
    return {
      ok: false,
      code: params.error === 'access_denied' ? 'cancelled' : 'server',
      error:
        params.error === 'access_denied'
          ? 'Google sign-in permission was declined.'
          : 'Google returned an authentication error. Please try again.',
    };
  }

  let pending: OAuthPendingRequest | null = null;
  if (rawPending) {
    try {
      pending = JSON.parse(rawPending) as OAuthPendingRequest;
    } catch {
      pending = null;
    }
  }

  if (!isOAuthPendingRequestFresh(pending)) {
    return {
      ok: false,
      code: 'expired',
      error: 'Your sign-in request expired or was invalid. Please start again.',
    };
  }

  if (!params.state || !verifyConstantTimeEqual(pending.state, params.state)) {
    return {
      ok: false,
      code: 'csrf',
      error: 'Security check failed (state mismatch). Please try signing in again.',
    };
  }

  if (!params.code || params.code.length > 2048) {
    return {
      ok: false,
      code: 'server',
      error: 'Google did not return a valid authorization code.',
    };
  }

  const config = getAuthRuntimeConfig();
  if (!config.isBackendConfigured) {
    return {
      ok: false,
      code: 'not-configured',
      error: 'Authentication backend URL is not configured.',
    };
  }

  const headers = await buildApiHeaders(true);
  const endpoint =
    pending.intent === 'link-google-play'
      ? buildVersionedApiUrl(config.authApiUrl, '/profile/link/google-play')
      : buildVersionedApiUrl(config.authApiUrl, '/auth/google/exchange');

  try {
    const resp = await fetchWithTimeout(endpoint, {
      method: 'POST',
      credentials: getFetchCredentials(),
      referrerPolicy: 'no-referrer',
      headers,
      body: JSON.stringify({
        code: params.code,
        codeVerifier: pending.codeVerifier,
        redirectUri: pending.redirectUri,
        nonce: pending.nonce,
        clientType: Platform.OS === 'web' ? 'web' : 'native',
      }),
    });

    const data = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
    if (resp.status === 426) {
      notifyUpgradeRequired(data);
    }
    if (!resp.ok || !data) {
      const msg = typeof data?.error === 'string' ? data.error : 'Authentication verification failed.';
      return { ok: false, code: 'server', error: msg };
    }

    const validatedProfile = validateUserProfile(data.profile);
    if (!validatedProfile) {
      return { ok: false, code: 'server', error: 'Server returned an invalid user profile.' };
    }

    if (Platform.OS !== 'web' && typeof data.sessionToken === 'string' && data.sessionToken) {
      await saveNativeSessionToken(data.sessionToken);
    }

    return {
      ok: true,
      intent: pending.intent,
      returnTo: getSafeReturnRoute(pending.returnTo, '/profile'),
      profile: validatedProfile,
      settings: data.settings ?? null,
      activeMatch: data.activeMatch ?? null,
      syncVersion: typeof data.syncVersion === 'number' ? data.syncVersion : validatedProfile.syncVersion,
      sessionExpiresAt: typeof data.sessionExpiresAt === 'number' ? data.sessionExpiresAt : undefined,
    };
  } catch {
    return {
      ok: false,
      code: 'network',
      error: 'Could not reach the sign-in server. You can continue playing bots as a Guest.',
    };
  }
}

export async function fetchBackendSession(opts?: {
  includeState?: boolean;
}): Promise<BackendSessionResponse | null> {
  const config = getAuthRuntimeConfig();
  if (!config.isBackendConfigured) return null;
  try {
    const headers = await buildApiHeaders(false);
    const qs = opts?.includeState ? '?includeState=1' : '';
    const resp = await fetchWithTimeout(buildVersionedApiUrl(config.authApiUrl, `/auth/session${qs}`), {
      method: 'GET',
      credentials: getFetchCredentials(),
      referrerPolicy: 'no-referrer',
      headers,
    });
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

export async function fetchBackendProfile(): Promise<BackendProfileSnapshot | null> {
  const res = await fetchBackendProfileWithStatus();
  return res.ok ? res.snapshot : null;
}

export async function pushBackendProfile(payload: {
  expectedSyncVersion?: number;
  displayName?: string;
  stats?: PlayerCareerStats;
  settings?: unknown;
  activeMatch?: unknown;
}): Promise<
  | { ok: true; profile: UserProfileRecord; syncVersion: number; updatedAt: number }
  | {
      ok: false;
      conflict: boolean;
      error: string;
      status?: number;
      serverSnapshot?: BackendProfileSnapshot;
    }
> {
  const config = getAuthRuntimeConfig();
  if (!config.isBackendConfigured) {
    return { ok: false, conflict: false, error: 'Backend sync not configured' };
  }
  try {
    const headers = await buildApiHeaders(true);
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
        error: typeof data?.error === 'string' ? data.error : 'Profile sync failed',
      };
    }
    const profile = validateUserProfile(data.profile);
    if (!profile) {
      return { ok: false, conflict: false, error: 'Invalid profile response from server' };
    }
    return {
      ok: true,
      profile,
      syncVersion: typeof data.syncVersion === 'number' ? data.syncVersion : profile.syncVersion,
      updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : Date.now(),
    };
  } catch {
    return { ok: false, conflict: false, error: 'Network unavailable; saved locally on this device.' };
  }
}

export async function unlinkGooglePlayOnBackend(): Promise<
  { ok: true; profile: UserProfileRecord; syncVersion: number } | { ok: false; error: string }
> {
  const config = getAuthRuntimeConfig();
  if (!config.isBackendConfigured) {
    return { ok: false, error: 'Backend API is not configured.' };
  }
  try {
    const headers = await buildApiHeaders(false);
    const resp = await fetchWithTimeout(buildVersionedApiUrl(config.authApiUrl, '/profile/link/google-play'), {
      method: 'DELETE',
      credentials: getFetchCredentials(),
      referrerPolicy: 'no-referrer',
      headers,
    });
    const data = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
    if (resp.status === 426) {
      notifyUpgradeRequired(data);
    }
    if (!resp.ok || !data) {
      return { ok: false, error: typeof data?.error === 'string' ? data.error : 'Failed to unlink Google Play.' };
    }
    const profile = validateUserProfile(data.profile);
    if (!profile) {
      return { ok: false, error: 'Invalid server profile response.' };
    }
    return {
      ok: true,
      profile,
      syncVersion: typeof data.syncVersion === 'number' ? data.syncVersion : profile.syncVersion,
    };
  } catch {
    return { ok: false, error: 'Network unavailable while unlinking Google Play.' };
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

export async function logoutOtherSessionsOnBackend(): Promise<{
  ok: boolean;
  revokedCount?: number;
  error?: string;
}> {
  const config = getAuthRuntimeConfig();
  if (!config.isBackendConfigured) {
    return { ok: false, error: 'Backend API is not configured.' };
  }
  try {
    const headers = await buildApiHeaders(false);
    const resp = await fetchWithTimeout(buildVersionedApiUrl(config.authApiUrl, '/auth/logout-others'), {
      method: 'POST',
      credentials: getFetchCredentials(),
      referrerPolicy: 'no-referrer',
      headers,
    });
    const data = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
    if (resp.status === 426) {
      notifyUpgradeRequired(data);
    }
    if (!resp.ok || !data) {
      return {
        ok: false,
        error: typeof data?.error === 'string' ? data.error : 'Could not sign out other devices.',
      };
    }
    return {
      ok: true,
      revokedCount: typeof data.revokedCount === 'number' ? data.revokedCount : 0,
    };
  } catch {
    return { ok: false, error: 'Network unavailable; could not sign out other devices.' };
  }
}

export async function deleteAccountOnBackend(): Promise<{ ok: boolean; error?: string }> {
  const config = getAuthRuntimeConfig();
  if (!config.isBackendConfigured) {
    return { ok: true };
  }
  try {
    const headers = await buildApiHeaders(false);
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
        error: typeof data?.error === 'string' ? data.error : 'Failed to delete account on server.',
      };
    }
    await clearNativeSessionToken();
    return { ok: true };
  } catch {
    return { ok: false, error: 'Network unavailable; could not delete remote account.' };
  }
}

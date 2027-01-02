import {
  getSafeReturnRoute,
  mapAuthJsErrorCodeToMessage,
  type PrimaryAuthProvider,
  type UserProfileRecord,
} from '../engine/profiles';

export const OAUTH_POPUP_CHANNEL_NAME = 'sheepshead-auth-popup';
export const OAUTH_POPUP_STORAGE_KEY = 'sheepshead-auth-popup-result';
export const OAUTH_POPUP_SESSION_KEY = 'sheepshead-oauth-popup';
export const OAUTH_POPUP_WINDOW_NAME = 'sheepshead-oauth';

const SAFE_POPUP_NONCE_RE = /^[A-Za-z0-9_-]{8,128}$/;
const DEFAULT_POPUP_TIMEOUT_MS = 5 * 60_000;
const DEFAULT_POPUP_POLL_MS = 250;
const DEFAULT_POPUP_GRACE_MS = 350;
const DEFAULT_COOP_FOCUS_MIN_ELAPSED_MS = 1200;

export interface WebAuthPopupResultMessage {
  type: 'auth-popup-result';
  nonce: string;
  ok: boolean;
  error?: string;
  returnTo: string;
  ts: number;
}

export interface PopupSessionFetchResult {
  authenticated: boolean;
  profile?: UserProfileRecord;
  settings?: unknown;
  activeMatch?: unknown;
  syncVersion?: number;
  sessionExpiresAt?: number;
}

export type WebAuthPopupOutcome =
  | {
      ok: true;
      returnTo: string;
      profile: UserProfileRecord;
      settings: unknown;
      activeMatch: unknown;
      syncVersion: number;
      sessionExpiresAt?: number;
    }
  | {
      ok: false;
      code: 'cancelled' | 'expired' | 'server' | 'network';
      error: string;
    };

export interface PopupWindowLike {
  closed: boolean;
  close: () => void;
  location: { replace: (url: string) => void; href?: string };
  document?: { title: string };
  sessionStorage?: {
    setItem: (k: string, v: string) => void;
    getItem: (k: string) => string | null;
    removeItem: (k: string) => void;
  };
  focus?: () => void;
}

export interface BrowserEnvLike {
  navigator?: {
    userAgent?: string;
    platform?: string;
    maxTouchPoints?: number;
    standalone?: boolean;
    userAgentData?: { mobile?: boolean };
  };
  location?: { origin?: string };
  opener?: { postMessage?: (data: unknown, targetOrigin: string) => void } | null;
  matchMedia?: (query: string) => { matches: boolean };
  open?: (url: string, target: string, features: string) => PopupWindowLike | null;
}

function getDefaultBrowserEnv(): BrowserEnvLike | null {
  if (typeof window === 'undefined') return null;
  return window as unknown as BrowserEnvLike;
}

/**
 * Returns true on iOS standalone Home Screen PWAs, where `window.open` opens an
 * isolated SFSafariViewController whose cookie jar is NOT shared with the PWA.
 */
export function isIosStandalonePwa(env?: BrowserEnvLike | null): boolean {
  const target = env === undefined ? getDefaultBrowserEnv() : env;
  const nav = target?.navigator;
  if (!nav) return false;
  if (nav.standalone === true) return true;

  const ua = nav.userAgent || '';
  const platform = nav.platform || '';
  const maxTouchPoints = nav.maxTouchPoints ?? 0;
  const isIos =
    /iPad|iPhone|iPod/.test(ua) ||
    (platform === 'MacIntel' && maxTouchPoints > 1);
  if (!isIos) return false;

  try {
    return Boolean(target?.matchMedia?.('(display-mode: standalone)').matches);
  } catch {
    return false;
  }
}

const MOBILE_UA_RE =
  /Android|iPhone|iPod|iPad|Mobile|FxiOS|CriOS|EdgiOS|OPiOS|SamsungBrowser/i;

function safeMatchMedia(env: BrowserEnvLike | null, query: string): boolean {
  try {
    return Boolean(env?.matchMedia?.(query).matches);
  } catch {
    return false;
  }
}

/**
 * Returns true on mobile browsers (Chrome/Firefox/Safari Android & iOS, including
 * "Request Desktop Site" coarse-pointer-only devices) and installed standalone/
 * fullscreen/minimal-ui PWAs, where `window.open` either spawns an unclosable
 * Custom Tab/tab or uses an isolated cookie jar.
 */
export function isMobileOrStandaloneWebEnv(env?: BrowserEnvLike | null): boolean {
  const target = env === undefined ? getDefaultBrowserEnv() : env;
  if (!target) return false;
  if (isIosStandalonePwa(target)) return true;

  const nav = target.navigator;
  if (nav?.userAgentData?.mobile === true) return true;

  const ua = nav?.userAgent || '';
  if (MOBILE_UA_RE.test(ua)) return true;

  const platform = nav?.platform || '';
  const maxTouchPoints = nav?.maxTouchPoints ?? 0;
  if ((/Macintosh/.test(ua) || platform === 'MacIntel') && maxTouchPoints > 1) {
    return true;
  }

  if (
    safeMatchMedia(target, '(display-mode: standalone)') ||
    safeMatchMedia(target, '(display-mode: fullscreen)') ||
    safeMatchMedia(target, '(display-mode: minimal-ui)')
  ) {
    return true;
  }

  if (
    maxTouchPoints > 0 &&
    safeMatchMedia(target, '(pointer: coarse)') &&
    !safeMatchMedia(target, '(any-pointer: fine)')
  ) {
    return true;
  }

  return false;
}

/**
 * Returns true when same-origin popup OAuth (`window.open`) should be attempted.
 * Desktop browsers only: mobile browsers and installed PWAs always use in-place
 * top-level redirects paired with `authBackGuard` to avoid Custom Tab / unclosable
 * `/auth/callback` regressions.
 * Requires the API origin (when supplied) to match `window.location.origin` because
 * postMessage, BroadcastChannel, and localStorage completion signals are same-origin only.
 */
export function shouldUseWebAuthPopup(
  env?: BrowserEnvLike | null,
  apiOrigin?: string,
): boolean {
  const target = env === undefined ? getDefaultBrowserEnv() : env;
  if (!target || typeof target.open !== 'function') return false;
  if (isMobileOrStandaloneWebEnv(target)) return false;
  if (apiOrigin && target.location?.origin) {
    try {
      const resolved = new URL(apiOrigin, target.location.origin).origin;
      if (resolved !== target.location.origin) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Generates a URL-safe random nonce used to correlate popup completion messages.
 */
export function createWebAuthPopupNonce(): string {
  const bytes = new Uint8Array(24);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = '';
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  for (let i = 0; i < bytes.length; i += 1) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

/**
 * Builds the `/auth/callback` popup return URL passed to Auth.js `callbackUrl`.
 */
export function buildWebAuthPopupCallbackUrl(
  apiOrigin: string,
  returnTo: string,
  nonce: string,
): string {
  const safeOrigin = apiOrigin.replace(/\/+$/, '');
  const safeReturn = getSafeReturnRoute(returnTo, '/profile');
  return `${safeOrigin}/auth/callback?popup=1&nonce=${encodeURIComponent(
    nonce,
  )}&returnTo=${encodeURIComponent(safeReturn)}`;
}

/**
 * Builds the direct same-origin `/api/auth/web-start` URL opened synchronously in a
 * popup so browsers and PWAs (especially Firefox mobile) never open `about:blank`.
 */
export function buildWebAuthPopupStartUrl(
  apiOrigin: string,
  provider: PrimaryAuthProvider,
  returnTo: string,
  nonce: string,
): string {
  const safeOrigin = apiOrigin.replace(/\/+$/, '');
  const safeReturn = getSafeReturnRoute(returnTo, '/profile');
  return `${safeOrigin}/api/auth/web-start?provider=${encodeURIComponent(
    provider,
  )}&returnTo=${encodeURIComponent(safeReturn)}&nonce=${encodeURIComponent(nonce)}`;
}

/**
 * Synchronously opens a same-origin popup directly at `startUrl` inside a user click
 * handler so popup blockers allow it and the popup never lands on `about:blank`.
 */
export function openWebAuthPopupWindow(
  startUrl: string,
  win?: BrowserEnvLike | null,
): PopupWindowLike | null {
  const trimmedUrl = typeof startUrl === 'string' ? startUrl.trim() : '';
  if (!trimmedUrl || trimmedUrl.toLowerCase() === 'about:blank') return null;

  const target = win === undefined ? getDefaultBrowserEnv() : win;
  if (!target || typeof target.open !== 'function') return null;

  try {
    return target.open(trimmedUrl, OAUTH_POPUP_WINDOW_NAME, 'popup=yes,width=520,height=680') ?? null;
  } catch {
    return null;
  }
}

/**
 * Reads the popup correlation nonce stored in the popup's own sessionStorage.
 */
export function readPendingPopupSessionNonce(
  storage?: Pick<Storage, 'getItem'> | null,
): string | null {
  try {
    const store =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined'
          ? window.sessionStorage
          : null;
    const raw = store?.getItem(OAUTH_POPUP_SESSION_KEY);
    if (typeof raw === 'string' && SAFE_POPUP_NONCE_RE.test(raw.trim())) {
      return raw.trim();
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

/**
 * Clears the popup correlation nonce from sessionStorage.
 */
export function clearPendingPopupSessionNonce(
  storage?: Pick<Storage, 'removeItem'> | null,
): void {
  try {
    const store =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined'
          ? window.sessionStorage
          : null;
    store?.removeItem(OAUTH_POPUP_SESSION_KEY);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Validates an untrusted BroadcastChannel or localStorage popup result payload.
 */
export function parseWebAuthPopupResult(raw: unknown): WebAuthPopupResultMessage | null {
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const rec = obj as Record<string, unknown>;
  if (rec.type !== 'auth-popup-result') return null;
  if (typeof rec.nonce !== 'string' || !SAFE_POPUP_NONCE_RE.test(rec.nonce)) return null;
  if (typeof rec.ok !== 'boolean') return null;
  if (typeof rec.ts !== 'number' || !Number.isFinite(rec.ts)) return null;
  const safeReturnTo = getSafeReturnRoute(
    typeof rec.returnTo === 'string' ? rec.returnTo : '/profile',
    '/profile',
  );
  return {
    type: 'auth-popup-result',
    nonce: rec.nonce,
    ok: rec.ok,
    ...(typeof rec.error === 'string' && rec.error.trim()
      ? { error: rec.error.trim().slice(0, 64) }
      : {}),
    returnTo: safeReturnTo,
    ts: rec.ts,
  };
}

interface BroadcastLike {
  onmessage: ((event: { data: unknown }) => void) | null;
  postMessage: (data: unknown) => void;
  close: () => void;
}

interface WaitHostLike {
  location?: { origin?: string };
  addEventListener: (type: string, listener: (event: unknown) => void) => void;
  removeEventListener: (type: string, listener: (event: unknown) => void) => void;
  localStorage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  document?: {
    visibilityState?: string;
    hasFocus?: () => boolean;
    addEventListener: (type: string, listener: () => void) => void;
    removeEventListener: (type: string, listener: () => void) => void;
  };
  createBroadcastChannel?: (name: string) => BroadcastLike;
}

function defaultCreateBroadcastChannel(name: string): BroadcastLike | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  try {
    return new BroadcastChannel(name) as unknown as BroadcastLike;
  } catch {
    return null;
  }
}

/**
 * Publishes the OAuth popup completion result via window.opener.postMessage,
 * BroadcastChannel, and localStorage so the opener tab receives it reliably across
 * desktop browsers even if cross-origin COOP severed `window.opener`.
 */
export function publishWebAuthPopupResult(
  payload: {
    nonce: string;
    ok: boolean;
    error?: string;
    returnTo?: string;
  },
  deps?: {
    storage?: Pick<Storage, 'setItem'> | null;
    channel?: BroadcastLike | null;
    opener?: { postMessage: (msg: unknown, targetOrigin: string) => void } | null;
    targetOrigin?: string;
    nowFn?: () => number;
  },
): boolean {
  if (!SAFE_POPUP_NONCE_RE.test(payload.nonce)) return false;
  const message: WebAuthPopupResultMessage = {
    type: 'auth-popup-result',
    nonce: payload.nonce,
    ok: payload.ok,
    ...(payload.error ? { error: payload.error.slice(0, 64) } : {}),
    returnTo: getSafeReturnRoute(payload.returnTo, '/profile'),
    ts: deps?.nowFn ? deps.nowFn() : Date.now(),
  };

  let sent = false;
  const opener =
    deps?.opener !== undefined
      ? deps.opener
      : typeof window !== 'undefined'
        ? (window.opener as { postMessage?: (msg: unknown, targetOrigin: string) => void } | null)
        : null;
  const targetOrigin =
    deps?.targetOrigin !== undefined
      ? deps.targetOrigin
      : typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : '';
  try {
    if (opener && typeof opener.postMessage === 'function' && targetOrigin) {
      opener.postMessage(message, targetOrigin);
      sent = true;
    }
  } catch {
    // Ignore cross-origin opener errors
  }

  const storage =
    deps?.storage !== undefined
      ? deps.storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;
  try {
    storage?.setItem(OAUTH_POPUP_STORAGE_KEY, JSON.stringify(message));
    sent = true;
  } catch {
    // Ignore quota / privacy mode errors
  }

  let channel: BroadcastLike | null = null;
  const ownsChannel = deps?.channel === undefined;
  try {
    channel = ownsChannel ? defaultCreateBroadcastChannel(OAUTH_POPUP_CHANNEL_NAME) : (deps?.channel ?? null);
    if (channel) {
      channel.postMessage(message);
      sent = true;
    }
  } catch {
    // Ignore BroadcastChannel errors
  } finally {
    if (ownsChannel && channel) {
      try {
        channel.close();
      } catch {
        // Ignore close errors
      }
    }
  }

  return sent;
}

/**
 * Waits for the OAuth popup to finish via BroadcastChannel, localStorage storage event,
 * or popup closure (with COOP protection so `popup.closed === true` never falsely cancels
 * while the user is actively interacting with Google or Apple).
 */
export function waitForWebAuthPopup(options: {
  popup: PopupWindowLike;
  nonce: string;
  returnTo: string;
  fetchSession: () => Promise<PopupSessionFetchResult | null>;
  win?: WaitHostLike;
  nowFn?: () => number;
  timeoutMs?: number;
  pollMs?: number;
  graceMs?: number;
  coopFocusMinElapsedMs?: number;
}): Promise<WebAuthPopupOutcome> {
  const {
    popup,
    nonce,
    fetchSession,
    nowFn = () => Date.now(),
    timeoutMs = DEFAULT_POPUP_TIMEOUT_MS,
    pollMs = DEFAULT_POPUP_POLL_MS,
    graceMs = DEFAULT_POPUP_GRACE_MS,
    coopFocusMinElapsedMs = DEFAULT_COOP_FOCUS_MIN_ELAPSED_MS,
  } = options;
  const fallbackReturnTo = getSafeReturnRoute(options.returnTo, '/profile');
  const host: WaitHostLike | null =
    options.win ?? (typeof window !== 'undefined' ? (window as unknown as WaitHostLike) : null);

  return new Promise<WebAuthPopupOutcome>((resolve) => {
    const startedAt = nowFn();
    let settled = false;
    let closeCheckTimer: ReturnType<typeof setTimeout> | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
    let channel: BroadcastLike | null = null;

    const cleanup = () => {
      if (closeCheckTimer !== null) {
        clearTimeout(closeCheckTimer);
        closeCheckTimer = null;
      }
      if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (timeoutTimer !== null) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      if (channel) {
        try {
          channel.onmessage = null;
          channel.close();
        } catch {
          // Ignore close errors
        }
        channel = null;
      }
      if (host) {
        host.removeEventListener('message', onWindowMessage);
        host.removeEventListener('storage', onStorageEvent);
        host.removeEventListener('focus', onFocusOrVisible);
        host.document?.removeEventListener('visibilitychange', onFocusOrVisible);
        try {
          host.localStorage?.removeItem(OAUTH_POPUP_STORAGE_KEY);
        } catch {
          // Ignore storage errors
        }
      }
    };

    const finish = (outcome: WebAuthPopupOutcome) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(outcome);
    };

    const verifyAuthenticated = async (
      targetReturnTo: string,
      onUnauthenticated: () => WebAuthPopupOutcome,
    ) => {
      try {
        const session = await fetchSession();
        if (session?.authenticated && session.profile) {
          finish({
            ok: true,
            returnTo: getSafeReturnRoute(targetReturnTo, fallbackReturnTo),
            profile: session.profile,
            settings: session.settings ?? null,
            activeMatch: session.activeMatch ?? null,
            syncVersion:
              typeof session.syncVersion === 'number'
                ? session.syncVersion
                : session.profile.syncVersion,
            sessionExpiresAt: session.sessionExpiresAt,
          });
          return;
        }
      } catch {
        finish({
          ok: false,
          code: 'network',
          error: 'Could not verify your sign-in session. Please try again.',
        });
        return;
      }
      finish(onUnauthenticated());
    };

    const handleMessage = (raw: unknown) => {
      if (settled) return;
      const parsed = parseWebAuthPopupResult(raw);
      if (!parsed || parsed.nonce !== nonce) return;
      if (parsed.ok) {
        verifyAuthenticated(parsed.returnTo, () => ({
          ok: false,
          code: 'server',
          error: 'Sign-in did not complete. Please try again.',
        }));
      } else {
        finish({
          ok: false,
          code: parsed.error === 'AccessDenied' ? 'cancelled' : 'server',
          error: mapAuthJsErrorCodeToMessage(parsed.error),
        });
      }
    };

    const onWindowMessage = (event: unknown) => {
      const ev = event as { origin?: string; data?: unknown } | null;
      if (host?.location?.origin && ev?.origin && ev.origin !== host.location.origin) {
        return;
      }
      handleMessage(ev?.data);
    };

    const onStorageEvent = (event: unknown) => {
      const ev = event as { key?: string | null; newValue?: string | null } | null;
      if (ev?.key === OAUTH_POPUP_STORAGE_KEY && ev.newValue) {
        handleMessage(ev.newValue);
      }
    };

    const isPopupReportedClosed = (): boolean => {
      try {
        return Boolean(popup.closed);
      } catch {
        return false;
      }
    };

    const isMainWindowActive = (): boolean => {
      if (!host?.document) return true;
      const visible =
        host.document.visibilityState === undefined ||
        host.document.visibilityState === 'visible';
      const focused =
        typeof host.document.hasFocus === 'function' ? host.document.hasFocus() : true;
      return visible && focused;
    };

    const tryReadCachedResult = (): boolean => {
      try {
        const cached = host?.localStorage?.getItem(OAUTH_POPUP_STORAGE_KEY);
        if (cached) {
          const parsed = parseWebAuthPopupResult(cached);
          if (parsed && parsed.nonce === nonce) {
            handleMessage(parsed);
            return true;
          }
        }
      } catch {
        // Ignore storage errors
      }
      return false;
    };

    const checkClosedWithGrace = () => {
      if (settled || closeCheckTimer !== null) return;
      if (!isPopupReportedClosed()) return;
      // Guard against COOP: same-origin causing popup.closed === true while user is on IdP
      if (!isMainWindowActive()) return;
      if (nowFn() - startedAt < coopFocusMinElapsedMs) return;

      closeCheckTimer = setTimeout(() => {
        closeCheckTimer = null;
        if (settled) return;
        // Double-check localStorage in case a storage event was coalesced
        if (tryReadCachedResult()) return;
        verifyAuthenticated(fallbackReturnTo, () => ({
          ok: false,
          code: 'cancelled',
          error: 'Sign-in was cancelled.',
        }));
      }, graceMs);
    };

    const onFocusOrVisible = () => {
      if (tryReadCachedResult()) return;
      checkClosedWithGrace();
    };

    if (host) {
      host.addEventListener('message', onWindowMessage);
      host.addEventListener('storage', onStorageEvent);
      host.addEventListener('focus', onFocusOrVisible);
      host.document?.addEventListener('visibilitychange', onFocusOrVisible);
      try {
        channel = host.createBroadcastChannel
          ? host.createBroadcastChannel(OAUTH_POPUP_CHANNEL_NAME)
          : defaultCreateBroadcastChannel(OAUTH_POPUP_CHANNEL_NAME);
        if (channel) {
          channel.onmessage = (event: { data: unknown }) => handleMessage(event.data);
        }
      } catch {
        channel = null;
      }
    }

    pollTimer = setInterval(checkClosedWithGrace, pollMs);
    timeoutTimer = setTimeout(() => {
      finish({
        ok: false,
        code: 'expired',
        error: 'Sign-in timed out. Please try again.',
      });
    }, timeoutMs);
  });
}

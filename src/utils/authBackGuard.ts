import { isAtSoloTableUrl } from './soloBackGuard';

export const AUTH_REDIRECT_PENDING_KEY = 'sheepshead-auth-redirect-pending';
export const AUTH_BACK_ROOT_KEY = 'sheepshead-auth-back-root';
export const AUTH_BACK_GUARD_KEY = 'sheepshead-auth-back-guard';

const PENDING_TTL_MS = 15 * 60_000;
const ENSURE_GUARD_DELAYS_MS = [0, 20, 60, 150, 350, 750] as const;

let armed = false;
let armedPathname: string | null = null;
let listenerAttached = false;
let attachedWindow: unknown = null;
let guardTimer: ReturnType<typeof setTimeout> | null = null;
let redirectToLobbyHandler: (() => void) | null = null;

function getNormalizedPathname(): string {
  return window.location.pathname.replace(/\/+$/, '') || '/';
}

function isWebBrowser(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof document !== 'undefined' &&
    typeof window.addEventListener === 'function' &&
    typeof window.history?.pushState === 'function' &&
    typeof window.history?.replaceState === 'function' &&
    typeof window.location?.pathname === 'string'
  );
}

function readHistoryState(): Record<string, unknown> {
  if (!isWebBrowser()) return {};
  return window.history.state && typeof window.history.state === 'object'
    ? (window.history.state as Record<string, unknown>)
    : {};
}

function clearGuardTimer() {
  if (guardTimer !== null) {
    clearTimeout(guardTimer);
    guardTimer = null;
  }
}

/**
 * Records that the main window is about to navigate top-level to Google/Apple/Keycloak
 * so the return navigation can arm the post-auth Back guard.
 */
export function markPendingAuthRedirect(returnTo: string, now = Date.now()): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage?.setItem(
      AUTH_REDIRECT_PENDING_KEY,
      JSON.stringify({ returnTo, startedAt: now }),
    );
  } catch {
    // Ignore storage errors (query param fallback still covers iOS private mode)
  }
}

/**
 * Appends `authReturn=1` to non-invite redirect routes so post-auth history guarding
 * also works even if `sessionStorage` is unavailable or cleared across redirects.
 */
export function appendAuthReturnParam(returnTo: string): string {
  const hashIdx = returnTo.indexOf('#');
  const withoutHash = hashIdx >= 0 ? returnTo.slice(0, hashIdx) : returnTo;
  const hash = hashIdx >= 0 ? returnTo.slice(hashIdx) : '';
  const qIdx = withoutHash.indexOf('?');
  const pathname = (qIdx >= 0 ? withoutHash.slice(0, qIdx) : withoutHash) || '/';
  if (pathname === '/join' || pathname === '/room') {
    return returnTo;
  }
  const params = new URLSearchParams(qIdx >= 0 ? withoutHash.slice(qIdx + 1) : '');
  params.set('authReturn', '1');
  return `${pathname}?${params.toString()}${hash}`;
}

/**
 * Checks whether the current page load is returning from a top-level OAuth redirect,
 * clears the marker, and scrubs `authReturn=1` from the browser URL bar.
 */
export function consumePendingAuthRedirect(now = Date.now()): boolean {
  if (!isWebBrowser()) return false;
  let found = false;

  try {
    const raw = window.sessionStorage?.getItem(AUTH_REDIRECT_PENDING_KEY);
    if (raw) {
      window.sessionStorage?.removeItem(AUTH_REDIRECT_PENDING_KEY);
      const parsed = JSON.parse(raw) as { startedAt?: unknown };
      if (
        typeof parsed?.startedAt === 'number' &&
        Number.isFinite(parsed.startedAt) &&
        now - parsed.startedAt >= 0 &&
        now - parsed.startedAt <= PENDING_TTL_MS
      ) {
        found = true;
      }
    }
  } catch {
    try {
      window.sessionStorage?.removeItem(AUTH_REDIRECT_PENDING_KEY);
    } catch {
      // Ignore cleanup errors
    }
  }

  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('authReturn') === '1') {
      found = true;
      params.delete('authReturn');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash || ''}`;
      window.history.replaceState(readHistoryState(), '', nextUrl);
    }
  } catch {
    // Ignore URL scrubbing errors
  }

  return found;
}

function ensureGuardEntryIfMissing(): boolean {
  if (!armed || !isWebBrowser() || isAtSoloTableUrl()) return false;
  if (armedPathname !== null && getNormalizedPathname() !== armedPathname) {
    return false;
  }
  const st = readHistoryState();
  if (st[AUTH_BACK_GUARD_KEY]) {
    return true;
  }
  const rootState: Record<string, unknown> = { ...st, [AUTH_BACK_ROOT_KEY]: true };
  delete rootState[AUTH_BACK_GUARD_KEY];
  window.history.replaceState(rootState, '', window.location.href);
  window.history.pushState(
    { ...st, [AUTH_BACK_ROOT_KEY]: false, [AUTH_BACK_GUARD_KEY]: true },
    '',
    window.location.href,
  );
  return true;
}

function scheduleEnsureGuard(attempt = 0) {
  clearGuardTimer();
  const delay = ENSURE_GUARD_DELAYS_MS[attempt] ?? null;
  if (delay === null) return;
  guardTimer = setTimeout(() => {
    guardTimer = null;
    if (!armed || !isWebBrowser()) return;
    ensureGuardEntryIfMissing();
    if (attempt + 1 < ENSURE_GUARD_DELAYS_MS.length) {
      scheduleEnsureGuard(attempt + 1);
    }
  }, delay);
}

function handleUserGestureGuard() {
  if (!armed || !isWebBrowser() || isAtSoloTableUrl()) return;
  const st = readHistoryState();
  if (!st[AUTH_BACK_GUARD_KEY]) {
    ensureGuardEntryIfMissing();
  }
}

function handleGlobalPopState(event: PopStateEvent) {
  if (!armed || !isWebBrowser()) return;
  // Always yield to soloBackGuard while actively at a solo /play table
  if (isAtSoloTableUrl()) return;
  const st = readHistoryState();
  if (!st[AUTH_BACK_ROOT_KEY]) return;

  // Intercept Back right before it would leave the app for Google/Apple/Keycloak
  event.stopImmediatePropagation?.();
  window.history.pushState(
    { ...st, [AUTH_BACK_ROOT_KEY]: false, [AUTH_BACK_GUARD_KEY]: true },
    '',
    window.location.href,
  );

  const normalizedPath = window.location.pathname.replace(/\/+$/, '') || '/';
  if (normalizedPath !== '/' && redirectToLobbyHandler) {
    redirectToLobbyHandler();
  }
}

function attachListener() {
  if (!isWebBrowser()) return;
  if (listenerAttached && attachedWindow === window) return;
  window.addEventListener('popstate', handleGlobalPopState, true);
  document.addEventListener('pointerdown', handleUserGestureGuard, true);
  document.addEventListener('click', handleUserGestureGuard, true);
  document.addEventListener('touchend', handleUserGestureGuard, true);
  document.addEventListener('keydown', handleUserGestureGuard, true);
  listenerAttached = true;
  attachedWindow = window;
}

/**
 * Registers the navigation callback used when Back is intercepted on a non-lobby
 * post-auth route (e.g. `/profile`), routing the user cleanly to `'/'`.
 */
export function setAuthBackRedirectHandler(handler: (() => void) | null): void {
  redirectToLobbyHandler = handler;
}

/**
 * Arms the post-OAuth history Back guard on the current entry so pressing Back
 * cannot bounce the user back to Google, Apple, or Keycloak.
 */
export function armAuthBackGuard(): void {
  if (!isWebBrowser()) return;
  armed = true;
  armedPathname = getNormalizedPathname();
  attachListener();
  ensureGuardEntryIfMissing();
  scheduleEnsureGuard();
}

/**
 * Disarms the post-OAuth history Back guard (used mainly by tests or teardown).
 */
export function disarmAuthBackGuard(): void {
  armed = false;
  armedPathname = null;
  clearGuardTimer();
}

// Auto-arm on web load when returning from a top-level OAuth redirect fallback.
if (isWebBrowser() && consumePendingAuthRedirect()) {
  armAuthBackGuard();
}

import { isAtSoloTableUrl } from './soloBackGuard';
import { isMobileOrStandaloneWebEnv } from './webAuthPopup';

export const AUTH_REDIRECT_PENDING_KEY = 'sheepshead-auth-redirect-pending';
export const AUTH_BACK_ROOT_KEY = 'sheepshead-auth-back-root';
export const AUTH_BACK_GUARD_KEY = 'sheepshead-auth-back-guard';
export const AUTH_GUARD_DEPTH_KEY = 'sheepshead-auth-guard-depth';

const PENDING_TTL_MS = 15 * 60_000;

interface CloseWatcherLike {
  onclose: (() => void) | null;
  destroy: () => void;
}

type HistoryPushFn = (data: unknown, unused: string, url?: string | URL | null) => void;

let armed = false;
let currentDepth = 1;
let userGestureRefreshed = false;
let inInternalHistoryCall = false;
let listenerAttached = false;
let attachedWindow: unknown = null;
let patchedHistory: History | null = null;
let rawPushState: HistoryPushFn | null = null;
let rawReplaceState: HistoryPushFn | null = null;
let activeCloseWatcher: CloseWatcherLike | null = null;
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

function getEntryDepth(st: Record<string, unknown>): number {
  const raw = st[AUTH_GUARD_DEPTH_KEY];
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw;
  }
  return st[AUTH_BACK_ROOT_KEY] === true ? 0 : 1;
}

function getCloseWatcherCtor(): (new () => CloseWatcherLike) | null {
  if (typeof window === 'undefined') return null;
  const winCtor = (window as unknown as { CloseWatcher?: unknown }).CloseWatcher;
  if (typeof winCtor === 'function') {
    return winCtor as new () => CloseWatcherLike;
  }
  const globalCtor = (globalThis as { CloseWatcher?: unknown }).CloseWatcher;
  if (typeof globalCtor === 'function') {
    return globalCtor as new () => CloseWatcherLike;
  }
  return null;
}

function destroyCloseWatcher() {
  if (activeCloseWatcher) {
    const watcher = activeCloseWatcher;
    activeCloseWatcher = null;
    try {
      watcher.onclose = null;
      watcher.destroy();
    } catch {
      // Ignore CloseWatcher teardown errors
    }
  }
}

function shouldUseCloseWatcher(): boolean {
  return (
    armed &&
    isWebBrowser() &&
    !isAtSoloTableUrl() &&
    currentDepth <= 1 &&
    isMobileOrStandaloneWebEnv() &&
    getCloseWatcherCtor() !== null
  );
}

function syncCloseWatcher() {
  if (!shouldUseCloseWatcher()) {
    destroyCloseWatcher();
    return;
  }
  if (activeCloseWatcher !== null) return;
  const Ctor = getCloseWatcherCtor();
  if (!Ctor) return;
  try {
    const watcher = new Ctor();
    activeCloseWatcher = watcher;
    watcher.onclose = () => {
      if (activeCloseWatcher === watcher) {
        activeCloseWatcher = null;
      }
      if (!armed || !isWebBrowser() || isAtSoloTableUrl()) return;
      if (typeof document.querySelector === 'function' && document.querySelector('[role="dialog"]')) {
        try {
          if (typeof KeyboardEvent === 'function') {
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          }
        } catch {
          // Ignore synthetic Escape errors
        }
        syncCloseWatcher();
        return;
      }
      const normalizedPath = getNormalizedPathname();
      if (normalizedPath !== '/' && redirectToLobbyHandler) {
        redirectToLobbyHandler();
      }
      syncCloseWatcher();
    };
  } catch {
    activeCloseWatcher = null;
  }
}

function scrubAuthReturnFromUrl(url?: string | URL | null): string | URL | null | undefined {
  if (url === undefined || url === null) return url;
  const raw = typeof url === 'string' ? url : url.toString();
  if (!raw.includes('authReturn=')) return url;
  try {
    const parsed = new URL(raw, window.location.origin || 'http://localhost');
    if (parsed.searchParams.get('authReturn') !== '1') return url;
    parsed.searchParams.delete('authReturn');
    const nextSearch = parsed.searchParams.toString();
    const cleanRel = `${parsed.pathname}${nextSearch ? `?${nextSearch}` : ''}${parsed.hash || ''}`;
    return raw.startsWith('/') ? cleanRel : parsed.toString();
  } catch {
    return url;
  }
}

function patchHistoryIfNeeded() {
  if (!isWebBrowser()) return;
  const hist = window.history;
  if (patchedHistory === hist) return;

  const origPush: HistoryPushFn = hist.pushState.bind(hist);
  const origReplace: HistoryPushFn = hist.replaceState.bind(hist);
  rawPushState = origPush;
  rawReplaceState = origReplace;
  patchedHistory = hist;

  hist.replaceState = function patchedReplaceState(
    data: unknown,
    unused: string,
    url?: string | URL | null,
  ) {
    if (!armed || inInternalHistoryCall) {
      origReplace(data, unused, url);
      return;
    }
    const cleanUrl = scrubAuthReturnFromUrl(url);
    const cur = readHistoryState();
    const hasGuardMeta =
      typeof cur[AUTH_GUARD_DEPTH_KEY] === 'number' ||
      cur[AUTH_BACK_ROOT_KEY] !== undefined ||
      cur[AUTH_BACK_GUARD_KEY] !== undefined;
    const baseData =
      data && typeof data === 'object' ? { ...(data as Record<string, unknown>) } : {};
    if (hasGuardMeta) {
      if (typeof cur[AUTH_GUARD_DEPTH_KEY] === 'number') {
        baseData[AUTH_GUARD_DEPTH_KEY] = cur[AUTH_GUARD_DEPTH_KEY];
      }
      if (cur[AUTH_BACK_ROOT_KEY] !== undefined) {
        baseData[AUTH_BACK_ROOT_KEY] = cur[AUTH_BACK_ROOT_KEY];
      }
      if (cur[AUTH_BACK_GUARD_KEY] !== undefined) {
        baseData[AUTH_BACK_GUARD_KEY] = cur[AUTH_BACK_GUARD_KEY];
      }
    }
    origReplace(baseData, unused, cleanUrl);
    if (typeof baseData[AUTH_GUARD_DEPTH_KEY] === 'number') {
      currentDepth = baseData[AUTH_GUARD_DEPTH_KEY] as number;
    }
    syncCloseWatcher();
  };

  hist.pushState = function patchedPushState(
    data: unknown,
    unused: string,
    url?: string | URL | null,
  ) {
    if (!armed || inInternalHistoryCall) {
      origPush(data, unused, url);
      return;
    }
    const cleanUrl = scrubAuthReturnFromUrl(url);
    const cur = readHistoryState();
    const prevDepth = getEntryDepth(cur);
    const nextDepth = prevDepth + 1;
    const nextData: Record<string, unknown> =
      data && typeof data === 'object' ? { ...(data as Record<string, unknown>) } : {};
    delete nextData[AUTH_BACK_ROOT_KEY];
    delete nextData[AUTH_BACK_GUARD_KEY];
    nextData[AUTH_GUARD_DEPTH_KEY] = nextDepth;
    currentDepth = nextDepth;
    origPush(nextData, unused, cleanUrl);
    syncCloseWatcher();
  };
}

function internalReplaceState(state: Record<string, unknown>, unused: string, url?: string | URL | null) {
  patchHistoryIfNeeded();
  const fn = rawReplaceState ?? window.history.replaceState.bind(window.history);
  inInternalHistoryCall = true;
  try {
    fn(state, unused, url);
  } finally {
    inInternalHistoryCall = false;
  }
}

function internalPushState(state: Record<string, unknown>, unused: string, url?: string | URL | null) {
  patchHistoryIfNeeded();
  const fn = rawPushState ?? window.history.pushState.bind(window.history);
  inInternalHistoryCall = true;
  try {
    fn(state, unused, url);
  } finally {
    inInternalHistoryCall = false;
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
 * Appends `authReturn=1` to redirect return routes (including `/join` and `/room`)
 * so post-auth history guarding works even if `sessionStorage` is unavailable or cleared.
 */
export function appendAuthReturnParam(returnTo: string): string {
  const hashIdx = returnTo.indexOf('#');
  const withoutHash = hashIdx >= 0 ? returnTo.slice(0, hashIdx) : returnTo;
  const hash = hashIdx >= 0 ? returnTo.slice(hashIdx) : '';
  const qIdx = withoutHash.indexOf('?');
  const pathname = (qIdx >= 0 ? withoutHash.slice(0, qIdx) : withoutHash) || '/';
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
      internalReplaceState(readHistoryState(), '', nextUrl);
    }
  } catch {
    // Ignore URL scrubbing errors
  }

  return found;
}

function ensureFloorAndGuard(): boolean {
  if (!armed || !isWebBrowser()) return false;
  if (isAtSoloTableUrl()) {
    destroyCloseWatcher();
    return false;
  }
  const st = readHistoryState();
  const depth = getEntryDepth(st);
  if (st[AUTH_BACK_GUARD_KEY] === true && depth >= 1) {
    currentDepth = depth;
    syncCloseWatcher();
    return true;
  }
  if (typeof st[AUTH_GUARD_DEPTH_KEY] === 'number' && st[AUTH_GUARD_DEPTH_KEY] >= 2) {
    currentDepth = st[AUTH_GUARD_DEPTH_KEY];
    syncCloseWatcher();
    return true;
  }

  const floorState: Record<string, unknown> = {
    ...st,
    [AUTH_BACK_ROOT_KEY]: true,
    [AUTH_GUARD_DEPTH_KEY]: 0,
  };
  delete floorState[AUTH_BACK_GUARD_KEY];
  internalReplaceState(floorState, '', window.location.href);

  const guardState: Record<string, unknown> = {
    ...st,
    [AUTH_BACK_ROOT_KEY]: false,
    [AUTH_BACK_GUARD_KEY]: true,
    [AUTH_GUARD_DEPTH_KEY]: 1,
  };
  internalPushState(guardState, '', window.location.href);
  currentDepth = 1;
  syncCloseWatcher();
  return true;
}

function handleUserGestureGuard() {
  if (!armed || !isWebBrowser()) return;
  if (isAtSoloTableUrl()) {
    destroyCloseWatcher();
    return;
  }
  patchHistoryIfNeeded();
  const st = readHistoryState();
  const hasAnyGuardMeta =
    st[AUTH_BACK_GUARD_KEY] === true ||
    typeof st[AUTH_GUARD_DEPTH_KEY] === 'number' ||
    st[AUTH_BACK_ROOT_KEY] !== undefined;
  if (!hasAnyGuardMeta) {
    ensureFloorAndGuard();
    userGestureRefreshed = true;
    return;
  }
  if (!userGestureRefreshed && getEntryDepth(st) === 1) {
    internalReplaceState(st, '', window.location.href);
    userGestureRefreshed = true;
  }
  syncCloseWatcher();
}

function handleGlobalPopState(event: PopStateEvent) {
  if (!armed || !isWebBrowser()) return;
  // Always yield to soloBackGuard while actively at a solo /play table
  if (isAtSoloTableUrl()) {
    destroyCloseWatcher();
    return;
  }
  const st = readHistoryState();
  if (st[AUTH_BACK_ROOT_KEY] === true || st[AUTH_GUARD_DEPTH_KEY] === 0) {
    // Intercept Back right before it would leave the app for Google/Apple/Keycloak
    event.stopImmediatePropagation?.();
    const normalizedPath = getNormalizedPathname();
    const cleanBase: Record<string, unknown> = { ...st };
    delete cleanBase[AUTH_BACK_ROOT_KEY];
    delete cleanBase[AUTH_BACK_GUARD_KEY];
    delete cleanBase[AUTH_GUARD_DEPTH_KEY];

    if (normalizedPath !== '/' && redirectToLobbyHandler) {
      internalReplaceState(
        { ...cleanBase, [AUTH_BACK_ROOT_KEY]: true, [AUTH_GUARD_DEPTH_KEY]: 0 },
        '',
        '/',
      );
      internalPushState(
        {
          ...cleanBase,
          [AUTH_BACK_ROOT_KEY]: false,
          [AUTH_BACK_GUARD_KEY]: true,
          [AUTH_GUARD_DEPTH_KEY]: 1,
        },
        '',
        '/',
      );
      currentDepth = 1;
      redirectToLobbyHandler();
    } else {
      internalPushState(
        {
          ...cleanBase,
          [AUTH_BACK_ROOT_KEY]: false,
          [AUTH_BACK_GUARD_KEY]: true,
          [AUTH_GUARD_DEPTH_KEY]: 1,
        },
        '',
        window.location.href,
      );
      currentDepth = 1;
    }
    syncCloseWatcher();
    return;
  }

  currentDepth = getEntryDepth(st);
  syncCloseWatcher();
}

function attachListener() {
  if (!isWebBrowser()) return;
  if (listenerAttached && attachedWindow === window) return;
  window.addEventListener('popstate', handleGlobalPopState, true);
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
 * Arms the 3-layer post-OAuth history Back guard (depth-tracked floor barrier with
 * history wrapping, user-gesture activation refresh, and mobile `CloseWatcher` shield)
 * so pressing Back cannot bounce the user back to Google, Apple, or Keycloak.
 */
export function armAuthBackGuard(): void {
  if (!isWebBrowser()) return;
  armed = true;
  userGestureRefreshed = false;
  attachListener();
  patchHistoryIfNeeded();
  ensureFloorAndGuard();
}

/**
 * Disarms the post-OAuth history Back guard (used mainly by tests or teardown).
 */
export function disarmAuthBackGuard(): void {
  armed = false;
  currentDepth = 1;
  userGestureRefreshed = false;
  destroyCloseWatcher();
}

// Register listener & history wrapper immediately at module load (before Expo Router),
// and auto-arm when returning from a top-level OAuth redirect.
if (isWebBrowser()) {
  attachListener();
  patchHistoryIfNeeded();
  if (consumePendingAuthRedirect()) {
    armAuthBackGuard();
  }
}

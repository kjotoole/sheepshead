/** @public Loaded via require() in soloBackGuard.test.ts */
export const SOLO_GUARD_KEY = 'sheepshead-solo-guard';

// Gentle retry schedule (~10s total) so armSoloBackGuard stays resilient on slow
// mobile networks while the lazy /play route chunk downloads and hydrates.
const ENSURE_GUARD_DELAYS_MS = [
  0, 20, 40, 60, 100, 150, 200, 300, 400, 500, 600, 750, 1000, 1000, 1000, 1000, 1000, 1000,
] as const;
const RECHECK_DELAYS_MS = [150, 350] as const;

let armed = false;
let suspended = false;
let pendingLeaveRequest = false;
let activeHandler: (() => void) | null = null;
let guardTokenSeq = 0;
let activeGuardToken: string | null = null;
let suspendedGuardToken: string | null = null;
let clearSuspendedTimer: ReturnType<typeof setTimeout> | null = null;
let guardTimer: ReturnType<typeof setTimeout> | null = null;
let recheckTimers: ReturnType<typeof setTimeout>[] = [];
let listenerAttached = false;
let attachedWindow: unknown = null;
let lastKnownPlayUrl: string | null = null;
let lastKnownPlayState: Record<string, unknown> = {};

function isWebBrowser(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof document !== 'undefined' &&
    typeof window.addEventListener === 'function' &&
    typeof window.history?.pushState === 'function' &&
    typeof window.location?.pathname === 'string'
  );
}

function nextGuardToken(): string {
  guardTokenSeq += 1;
  activeGuardToken = `g-${guardTokenSeq}`;
  return activeGuardToken;
}

function currentGuardToken(): string {
  return activeGuardToken ?? nextGuardToken();
}

export function isAtSoloTableUrl(): boolean {
  if (!isWebBrowser()) return false;
  const normalizedPath = window.location.pathname.replace(/\/+$/, '') || '/';
  if (normalizedPath !== '/play') return false;
  const params = new URLSearchParams(window.location.search);
  return params.get('mode') !== 'online-multiplayer';
}

function readHistoryState(): Record<string, unknown> {
  if (!isWebBrowser()) return {};
  return window.history.state && typeof window.history.state === 'object'
    ? (window.history.state as Record<string, unknown>)
    : {};
}

function rememberCurrentPlayEntry(st: Record<string, unknown>) {
  if (!isWebBrowser() || !isAtSoloTableUrl()) return;
  lastKnownPlayUrl = window.location.href;
  const copy: Record<string, unknown> = { ...st };
  delete copy[SOLO_GUARD_KEY];
  lastKnownPlayState = copy;
}

function resolveTargetPlayUrl(targetPath?: string): string | null {
  if (!targetPath || !isWebBrowser()) return null;
  try {
    const origin = window.location.origin || 'http://localhost';
    return new URL(targetPath, origin).href;
  } catch {
    return null;
  }
}

function clearTimers() {
  if (guardTimer !== null) {
    clearTimeout(guardTimer);
    guardTimer = null;
  }
  for (const t of recheckTimers) {
    clearTimeout(t);
  }
  recheckTimers = [];
}

function clearSuspendedTokenTimer() {
  if (clearSuspendedTimer !== null) {
    clearTimeout(clearSuspendedTimer);
    clearSuspendedTimer = null;
  }
}

function ensureGuardEntryIfMissing(): boolean {
  if (!armed || suspended || !isWebBrowser() || !isAtSoloTableUrl()) return false;
  const currentState = readHistoryState();
  rememberCurrentPlayEntry(currentState);
  if (!currentState[SOLO_GUARD_KEY]) {
    window.history.pushState(
      { ...currentState, [SOLO_GUARD_KEY]: currentGuardToken() },
      '',
      window.location.href,
    );
  }
  return true;
}

function handleGlobalPopState(event: PopStateEvent) {
  if (!armed || suspended || !isWebBrowser()) return;
  const st = readHistoryState();

  // Returning onto the pre-suspend guard entry (e.g. closing /settings via router.back())
  // should not be treated as pressing Back to leave the table.
  if (
    suspendedGuardToken &&
    st[SOLO_GUARD_KEY] === suspendedGuardToken &&
    isAtSoloTableUrl()
  ) {
    suspendedGuardToken = null;
    clearSuspendedTokenTimer();
    rememberCurrentPlayEntry(st);
    return;
  }

  if (!isAtSoloTableUrl()) {
    // Intercept any Back press that skipped past our guard entry (e.g. Firefox/Chrome
    // mobile History Manipulation Intervention or rapid consecutive Back taps).
    if (lastKnownPlayUrl) {
      event.stopImmediatePropagation?.();
      // Restore both base and guard /play entries so a second skipped Back (go(-2))
      // also lands inside this document instead of unloading the app.
      window.history.pushState({ ...lastKnownPlayState }, '', lastKnownPlayUrl);
      window.history.pushState(
        { ...lastKnownPlayState, [SOLO_GUARD_KEY]: currentGuardToken() },
        '',
        lastKnownPlayUrl,
      );
      if (activeHandler) {
        activeHandler();
      } else {
        pendingLeaveRequest = true;
      }
      return;
    }
    disarmSoloBackGuard();
    return;
  }

  // Normal single Back popping the guard entry back to the underlying /play entry.
  event.stopImmediatePropagation?.();
  rememberCurrentPlayEntry(st);
  window.history.pushState(
    { ...st, [SOLO_GUARD_KEY]: currentGuardToken() },
    '',
    window.location.href,
  );
  if (activeHandler) {
    activeHandler();
  } else {
    pendingLeaveRequest = true;
  }
}

function handleUserGestureGuard() {
  ensureGuardEntryIfMissing();
}

function attachListener() {
  if (!isWebBrowser()) return;
  if (listenerAttached && attachedWindow === window) return;
  // Registered at module load (via _layout.tsx), strictly BEFORE Expo Router mounts its
  // own window popstate listener. On window, AT_TARGET listeners run in registration order,
  // so registering early ensures stopImmediatePropagation() blocks Expo Router from
  // unmounting PlayTable when a Back press skips the guard entry.
  window.addEventListener('popstate', handleGlobalPopState, true);
  // Re-arm inside real user gestures if a guard entry was ever stripped by replaceState.
  document.addEventListener('pointerdown', handleUserGestureGuard, true);
  document.addEventListener('click', handleUserGestureGuard, true);
  document.addEventListener('touchend', handleUserGestureGuard, true);
  document.addEventListener('keydown', handleUserGestureGuard, true);
  listenerAttached = true;
  attachedWindow = window;
}

function scheduleEnsureGuard(attempt = 0) {
  if (guardTimer !== null) {
    clearTimeout(guardTimer);
    guardTimer = null;
  }
  const delay = ENSURE_GUARD_DELAYS_MS[attempt] ?? null;
  if (delay === null) return;
  guardTimer = setTimeout(() => {
    guardTimer = null;
    if (!armed || suspended || !isWebBrowser()) return;
    if (!ensureGuardEntryIfMissing() && attempt + 1 < ENSURE_GUARD_DELAYS_MS.length) {
      scheduleEnsureGuard(attempt + 1);
    }
  }, delay);
}

function scheduleDelayedRechecks() {
  for (const t of recheckTimers) {
    clearTimeout(t);
  }
  recheckTimers = RECHECK_DELAYS_MS.map((delay) =>
    setTimeout(() => {
      ensureGuardEntryIfMissing();
    }, delay),
  );
}

/**
 * Arms the web history guard immediately before/after pushing to a solo `/play` route
 * so tapping Back while the lazy `/play` route chunk is still loading/hydrating
 * (especially on Firefox mobile) stays on the table and opens LeaveMatchModal.
 */
export function armSoloBackGuard(targetPath?: string): void {
  if (!isWebBrowser()) return;
  armed = true;
  suspended = false;
  suspendedGuardToken = null;
  clearSuspendedTokenTimer();
  pendingLeaveRequest = false;
  nextGuardToken();
  const resolved = resolveTargetPlayUrl(targetPath);
  if (resolved) {
    if (lastKnownPlayUrl !== resolved) {
      lastKnownPlayState = {};
    }
    lastKnownPlayUrl = resolved;
  }
  attachListener();
  // Defer past Expo Router's queued microtask replaceState so the guard entry
  // attaches to the settled /play entry rather than being overwritten by it.
  scheduleEnsureGuard();
}

/**
 * Temporarily suspends interception while `PlayTable` is unfocused on a child route
 * (e.g. `/settings?from=play`) without disarming the session guard.
 */
function suspendSoloBackGuard(): void {
  if (isWebBrowser() && isAtSoloTableUrl()) {
    const tokenOnEntry = readHistoryState()[SOLO_GUARD_KEY];
    if (typeof tokenOnEntry === 'string' && tokenOnEntry) {
      suspendedGuardToken = tokenOnEntry;
    } else if (!suspendedGuardToken && activeGuardToken) {
      suspendedGuardToken = activeGuardToken;
    }
  } else if (!suspendedGuardToken && activeGuardToken) {
    suspendedGuardToken = activeGuardToken;
  }
  suspended = true;
  activeHandler = null;
  clearTimers();
  clearSuspendedTokenTimer();
}

/**
 * Registers the mounted `PlayTable` back handler, ensures the guard entry is
 * present (covering direct URL loads/reloads and delayed `replaceState` wipes),
 * and immediately replays any Back press that fired while the table chunk was loading.
 */
export function registerSoloBackHandler(handler: () => void): () => void {
  if (!isWebBrowser()) {
    return () => {};
  }
  armed = true;
  suspended = false;
  activeHandler = handler;
  nextGuardToken();
  if (suspendedGuardToken) {
    clearSuspendedTokenTimer();
    clearSuspendedTimer = setTimeout(() => {
      suspendedGuardToken = null;
      clearSuspendedTimer = null;
    }, 1000);
  }
  if (isAtSoloTableUrl()) {
    rememberCurrentPlayEntry(readHistoryState());
  }
  attachListener();
  scheduleEnsureGuard();
  // Re-check after Expo Router's Firefox ~50-100ms go(-1) + replaceState({ id }) settles.
  scheduleDelayedRechecks();
  if (pendingLeaveRequest) {
    pendingLeaveRequest = false;
    handler();
  }
  return () => {
    if (activeHandler === handler) {
      suspendSoloBackGuard();
    }
  };
}

/**
 * Disarms the web history guard when explicitly exiting a solo game to the lobby.
 */
export function disarmSoloBackGuard(): void {
  armed = false;
  suspended = false;
  suspendedGuardToken = null;
  clearSuspendedTokenTimer();
  pendingLeaveRequest = false;
  activeHandler = null;
  activeGuardToken = null;
  lastKnownPlayUrl = null;
  lastKnownPlayState = {};
  clearTimers();
  // Keep the window popstate listener attached (it early-returns while !armed) so it
  // preserves its first-in-queue order ahead of Expo Router on subsequent matches.
}

export function hasSoloGuardHistoryState(): boolean {
  if (!isWebBrowser()) return false;
  return Boolean(readHistoryState()[SOLO_GUARD_KEY]);
}

// Register immediately at module load so we run strictly before Expo Router's popstate listener.
attachListener();

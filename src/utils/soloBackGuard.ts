import { Platform } from 'react-native';

export const SOLO_GUARD_KEY = 'sheepshead-solo-guard';
const RAPID_DOUBLE_BACK_MS = 600;

let armed = false;
let pendingLeaveRequest = false;
let activeHandler: (() => void) | null = null;
let guardTimer: ReturnType<typeof setTimeout> | null = null;
let listenerAttached = false;
let lastGuardPopAt = 0;
let lastKnownPlayUrl: string | null = null;
let lastKnownPlayState: Record<string, unknown> = {};

export function isAtSoloTableUrl(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.location.pathname !== '/play') return false;
  const params = new URLSearchParams(window.location.search);
  return params.get('mode') !== 'online-multiplayer';
}

function readHistoryState(): Record<string, unknown> {
  if (typeof window === 'undefined') return {};
  return window.history.state && typeof window.history.state === 'object'
    ? (window.history.state as Record<string, unknown>)
    : {};
}

function rememberCurrentPlayEntry(st: Record<string, unknown>) {
  if (typeof window === 'undefined' || !isAtSoloTableUrl()) return;
  lastKnownPlayUrl = window.location.href;
  const copy: Record<string, unknown> = { ...st };
  delete copy[SOLO_GUARD_KEY];
  lastKnownPlayState = copy;
}

function clearGuardTimer() {
  if (guardTimer !== null) {
    clearTimeout(guardTimer);
    guardTimer = null;
  }
}

function handleGlobalPopState(event: PopStateEvent) {
  if (!armed || typeof window === 'undefined') return;
  const st = readHistoryState();
  // Returning forward/back onto the guard entry (e.g. closing /settings via router.back())
  // should not be treated as pressing Back to leave the table.
  if (st[SOLO_GUARD_KEY]) return;

  const now = Date.now();
  if (!isAtSoloTableUrl()) {
    // Rapid double-back: user intentionally pressed Back twice in quick succession.
    if (lastGuardPopAt > 0 && now - lastGuardPopAt < RAPID_DOUBLE_BACK_MS) {
      disarmSoloBackGuard();
      return;
    }
    // Single Back that skipped past our non-user-activated guard entry (e.g. Firefox/Chrome
    // mobile History Manipulation Intervention while on Coach Review or the table).
    if (activeHandler && lastKnownPlayUrl) {
      event.stopImmediatePropagation();
      lastGuardPopAt = now;
      window.history.pushState(
        { ...lastKnownPlayState, [SOLO_GUARD_KEY]: true },
        '',
        lastKnownPlayUrl,
      );
      activeHandler();
      return;
    }
    disarmSoloBackGuard();
    return;
  }

  // Normal single Back popping the guard entry back to the underlying /play entry.
  event.stopImmediatePropagation();
  lastGuardPopAt = now;
  rememberCurrentPlayEntry(st);
  window.history.pushState({ ...st, [SOLO_GUARD_KEY]: true }, '', window.location.href);
  if (activeHandler) {
    activeHandler();
  } else {
    pendingLeaveRequest = true;
  }
}

function handleUserGestureGuard() {
  if (!armed || typeof window === 'undefined' || !isAtSoloTableUrl()) return;
  const st = readHistoryState();
  rememberCurrentPlayEntry(st);
  if (!st[SOLO_GUARD_KEY]) {
    window.history.pushState({ ...st, [SOLO_GUARD_KEY]: true }, '', window.location.href);
  }
}

function attachListener() {
  if (listenerAttached || Platform.OS !== 'web' || typeof window === 'undefined') return;
  // Registered at module load (via _layout.tsx), strictly BEFORE Expo Router mounts its
  // own window popstate listener. On window, AT_TARGET listeners run in registration order,
  // so registering early ensures stopImmediatePropagation() blocks Expo Router from
  // unmounting PlayTable when a Back press skips the guard entry.
  window.addEventListener('popstate', handleGlobalPopState, true);
  // Also re-arm inside real user gestures if a guard entry was ever stripped/skipped.
  document.addEventListener('pointerdown', handleUserGestureGuard, true);
  listenerAttached = true;
}

function scheduleEnsureGuard(maxAttempts = 30, attempt = 0) {
  clearGuardTimer();
  guardTimer = setTimeout(() => {
    guardTimer = null;
    if (!armed || typeof window === 'undefined') return;
    if (!isAtSoloTableUrl()) {
      if (attempt < maxAttempts) {
        scheduleEnsureGuard(maxAttempts, attempt + 1);
      }
      return;
    }
    const currentState = readHistoryState();
    rememberCurrentPlayEntry(currentState);
    if (!currentState[SOLO_GUARD_KEY]) {
      window.history.pushState(
        { ...currentState, [SOLO_GUARD_KEY]: true },
        '',
        window.location.href,
      );
    }
  }, attempt === 0 ? 0 : 15);
}

/**
 * Arms the web history guard immediately after pushing to a solo `/play` route
 * so tapping Back while the lazy `/play` route chunk is still loading/hydrating
 * (especially on Firefox mobile) stays on the table and opens LeaveMatchModal.
 */
export function armSoloBackGuard(): void {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  armed = true;
  pendingLeaveRequest = false;
  lastGuardPopAt = 0;
  attachListener();
  // Defer past Expo Router's queued microtask replaceState so the guard entry
  // attaches to the settled /play entry rather than being overwritten by it.
  scheduleEnsureGuard();
}

/**
 * Registers the mounted `PlayTable` back handler, ensures the guard entry is
 * present (covering direct URL loads/reloads), and immediately replays any Back
 * press that fired while the table chunk was still loading.
 */
export function registerSoloBackHandler(handler: () => void): () => void {
  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    return () => {};
  }
  armed = true;
  activeHandler = handler;
  if (isAtSoloTableUrl()) {
    rememberCurrentPlayEntry(readHistoryState());
  }
  attachListener();
  scheduleEnsureGuard();
  if (pendingLeaveRequest) {
    pendingLeaveRequest = false;
    handler();
  }
  return () => {
    if (activeHandler === handler) {
      activeHandler = null;
    }
  };
}

/**
 * Disarms the web history guard when explicitly exiting a solo game to the lobby.
 */
export function disarmSoloBackGuard(): void {
  armed = false;
  pendingLeaveRequest = false;
  activeHandler = null;
  lastGuardPopAt = 0;
  lastKnownPlayUrl = null;
  lastKnownPlayState = {};
  clearGuardTimer();
  // Keep the window popstate listener attached (it early-returns while !armed) so it
  // preserves its first-in-queue order ahead of Expo Router on subsequent matches.
}

export function hasSoloGuardHistoryState(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  return Boolean(readHistoryState()[SOLO_GUARD_KEY]);
}

// Register immediately at module load so we run strictly before Expo Router's popstate listener.
attachListener();

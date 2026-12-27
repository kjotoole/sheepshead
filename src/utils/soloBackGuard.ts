import { Platform } from 'react-native';

export const SOLO_GUARD_KEY = 'sheepshead-solo-guard';

let armed = false;
let pendingLeaveRequest = false;
let activeHandler: (() => void) | null = null;
let guardTimer: ReturnType<typeof setTimeout> | null = null;
let listenerAttached = false;

export function isAtSoloTableUrl(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.location.pathname !== '/play') return false;
  const params = new URLSearchParams(window.location.search);
  return params.get('mode') !== 'online-multiplayer';
}

function clearGuardTimer() {
  if (guardTimer !== null) {
    clearTimeout(guardTimer);
    guardTimer = null;
  }
}

function handleGlobalPopState() {
  if (!armed || typeof window === 'undefined') return;
  const st =
    window.history.state && typeof window.history.state === 'object'
      ? (window.history.state as Record<string, unknown>)
      : {};
  // Returning forward/back onto the guard entry (e.g. closing /settings via router.back())
  // should not be treated as pressing Back to leave the table.
  if (st[SOLO_GUARD_KEY]) return;
  // History already popped past /play (e.g. rapid double-back); disarm without overwriting the new URL.
  if (!isAtSoloTableUrl()) {
    disarmSoloBackGuard();
    return;
  }
  window.history.pushState({ ...st, [SOLO_GUARD_KEY]: true }, '', window.location.href);
  if (activeHandler) {
    activeHandler();
  } else {
    pendingLeaveRequest = true;
  }
}

function attachListener() {
  if (listenerAttached || typeof window === 'undefined') return;
  window.addEventListener('popstate', handleGlobalPopState);
  listenerAttached = true;
}

function detachListener() {
  if (!listenerAttached || typeof window === 'undefined') return;
  window.removeEventListener('popstate', handleGlobalPopState);
  listenerAttached = false;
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
    const currentState =
      window.history.state && typeof window.history.state === 'object'
        ? (window.history.state as Record<string, unknown>)
        : {};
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
  clearGuardTimer();
  detachListener();
}

export function hasSoloGuardHistoryState(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  return Boolean(
    window.history.state &&
      typeof window.history.state === 'object' &&
      (window.history.state as Record<string, unknown>)[SOLO_GUARD_KEY],
  );
}

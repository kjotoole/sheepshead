import assert from 'node:assert/strict';
import test from 'node:test';
import * as guard from '../soloBackGuard';

type Listener = (event: { stopImmediatePropagation?: () => void }) => void;

interface MockEnv {
  historyEntries: { state: Record<string, unknown> | null; url: string }[];
  historyIndex: number;
  dispatchPopState: () => { stopped: boolean };
  dispatchDocumentEvent: (type: string) => void;
  setLocation: (pathAndSearch: string) => void;
  replaceState: (state: Record<string, unknown> | null, path?: string) => void;
  goBack: () => { stopped: boolean };
  jumpToRootSkippingGuard: () => { stopped: boolean };
  currentUrl: () => string;
  currentState: () => Record<string, unknown> | null;
  waitMs: (ms: number) => Promise<void>;
  cleanup: () => void;
}

function installMockBrowser(initialPath = '/'): MockEnv {
  const origin = 'http://localhost:8081';
  const entries: { state: Record<string, unknown> | null; url: string }[] = [
    { state: { id: 'init:0' }, url: `${origin}${initialPath}` },
  ];
  let index = 0;

  const windowListeners = new Map<string, { fn: Listener; capture: boolean }[]>();
  const docListeners = new Map<string, { fn: Listener; capture: boolean }[]>();

  const parseUrl = (url: string) => new URL(url, origin);

  const mockLocation = {
    origin,
    get href() {
      return entries[index].url;
    },
    get pathname() {
      return parseUrl(entries[index].url).pathname;
    },
    get search() {
      return parseUrl(entries[index].url).search;
    },
    get hash() {
      return parseUrl(entries[index].url).hash;
    },
  };

  const mockHistory = {
    get state() {
      return entries[index].state;
    },
    pushState(state: Record<string, unknown> | null, _title: string, url?: string) {
      const nextUrl = url ? new URL(url, origin).href : entries[index].url;
      entries.splice(index + 1);
      entries.push({ state: state ? { ...state } : null, url: nextUrl });
      index = entries.length - 1;
    },
    replaceState(state: Record<string, unknown> | null, _title: string, url?: string) {
      const nextUrl = url ? new URL(url, origin).href : entries[index].url;
      entries[index] = { state: state ? { ...state } : null, url: nextUrl };
    },
    back() {
      if (index > 0) {
        index -= 1;
      }
      dispatchPopState();
    },
  };

  const dispatchPopState = () => {
    let stopped = false;
    const event = {
      stopImmediatePropagation() {
        stopped = true;
      },
    };
    const list = windowListeners.get('popstate') ?? [];
    for (const item of list) {
      if (stopped) break;
      item.fn(event);
    }
    return { stopped };
  };

  const dispatchDocumentEvent = (type: string) => {
    const list = docListeners.get(type) ?? [];
    for (const item of list) {
      item.fn({});
    }
  };

  const mockWindow = {
    location: mockLocation,
    history: mockHistory,
    addEventListener(type: string, fn: Listener, capture?: boolean) {
      const list = windowListeners.get(type) ?? [];
      list.push({ fn, capture: Boolean(capture) });
      windowListeners.set(type, list);
    },
    removeEventListener(type: string, fn: Listener) {
      const list = windowListeners.get(type) ?? [];
      windowListeners.set(
        type,
        list.filter((item) => item.fn !== fn),
      );
    },
  };

  const mockDocument = {
    addEventListener(type: string, fn: Listener, capture?: boolean) {
      const list = docListeners.get(type) ?? [];
      list.push({ fn, capture: Boolean(capture) });
      docListeners.set(type, list);
    },
    removeEventListener(type: string, fn: Listener) {
      const list = docListeners.get(type) ?? [];
      docListeners.set(
        type,
        list.filter((item) => item.fn !== fn),
      );
    },
  };

  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevDocument = g.document;
  g.window = mockWindow;
  g.document = mockDocument;

  return {
    historyEntries: entries,
    get historyIndex() {
      return index;
    },
    dispatchPopState,
    dispatchDocumentEvent,
    setLocation(pathAndSearch: string) {
      mockHistory.pushState({ id: `nav:${entries.length}` }, '', pathAndSearch);
    },
    replaceState(state: Record<string, unknown> | null, path?: string) {
      mockHistory.replaceState(state, '', path);
    },
    goBack() {
      if (index > 0) index -= 1;
      return dispatchPopState();
    },
    jumpToRootSkippingGuard() {
      entries.splice(1);
      index = 0;
      return dispatchPopState();
    },
    currentUrl: () => entries[index].url,
    currentState: () => entries[index].state,
    waitMs: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
    cleanup() {
      guard.disarmSoloBackGuard();
      if (prevWindow === undefined) delete g.window;
      else g.window = prevWindow;
      if (prevDocument === undefined) delete g.document;
      else g.document = prevDocument;
    },
  };
}

function loadFreshGuard(_env: MockEnv) {
  guard.disarmSoloBackGuard();
  return guard;
}

test('soloBackGuard intercepts normal back press on /play and keeps URL at table', async () => {
  const env = installMockBrowser('/');
  try {
    const guard = loadFreshGuard(env);
    let hits = 0;
    env.setLocation('/play?mode=solo-bots');
    const unregister = guard.registerSoloBackHandler(() => {
      hits += 1;
    });
    await env.waitMs(25);

    assert.equal(guard.hasSoloGuardHistoryState(), true);
    const res = env.goBack();
    assert.equal(res.stopped, true);
    assert.equal(hits, 1);
    assert.equal(new URL(env.currentUrl()).pathname, '/play');
    assert.equal(guard.hasSoloGuardHistoryState(), true);

    unregister();
    guard.disarmSoloBackGuard();
  } finally {
    env.cleanup();
  }
});

test('soloBackGuard intercepts skipped guard popstate straight to / both mounted and while loading', async () => {
  const env = installMockBrowser('/');
  try {
    const guard = loadFreshGuard(env);
    guard.armSoloBackGuard('/play?mode=solo-bots&resume=1');
    env.setLocation('/play?mode=solo-bots&resume=1');
    await env.waitMs(25);

    // Simulate Firefox mobile skipping straight back to / before PlayTable mounts
    const earlyPop = env.jumpToRootSkippingGuard();
    assert.equal(earlyPop.stopped, true);
    assert.equal(new URL(env.currentUrl()).pathname, '/play');
    assert.equal(new URL(env.currentUrl()).search, '?mode=solo-bots&resume=1');
    // Both base and guard /play entries must be restored above /
    assert.equal(env.historyIndex, 2);
    assert.equal(guard.hasSoloGuardHistoryState(), true);

    // Once PlayTable mounts, the pending Back press must replay immediately
    let hits = 0;
    const unregister = guard.registerSoloBackHandler(() => {
      hits += 1;
    });
    assert.equal(hits, 1);

    // Simulate skipped guard again while mounted
    const latePop = env.jumpToRootSkippingGuard();
    assert.equal(latePop.stopped, true);
    assert.equal(hits, 2);
    assert.equal(new URL(env.currentUrl()).pathname, '/play');

    unregister();
    guard.disarmSoloBackGuard();
  } finally {
    env.cleanup();
  }
});

test('soloBackGuard does not disarm on rapid double-back', async () => {
  const env = installMockBrowser('/');
  try {
    const guard = loadFreshGuard(env);
    let hits = 0;
    guard.armSoloBackGuard('/play?mode=solo-bots');
    env.setLocation('/play?mode=solo-bots');
    const unregister = guard.registerSoloBackHandler(() => {
      hits += 1;
    });
    await env.waitMs(25);

    // Two immediate Back presses back-to-back (0ms apart, well under old 600ms window)
    const first = env.goBack();
    assert.equal(first.stopped, true);
    assert.equal(hits, 1);
    assert.equal(new URL(env.currentUrl()).pathname, '/play');

    const second = env.goBack();
    assert.equal(second.stopped, true);
    assert.equal(hits, 2);
    assert.equal(new URL(env.currentUrl()).pathname, '/play');

    // Even jumping all the way to / immediately stays guarded
    const third = env.jumpToRootSkippingGuard();
    assert.equal(third.stopped, true);
    assert.equal(hits, 3);
    assert.equal(new URL(env.currentUrl()).pathname, '/play');

    unregister();
    guard.disarmSoloBackGuard();
  } finally {
    env.cleanup();
  }
});

test('soloBackGuard suspends for /settings round-trip and re-arms after delayed replaceState wipe', async () => {
  const env = installMockBrowser('/');
  try {
    const guard = loadFreshGuard(env);
    let hits = 0;
    guard.armSoloBackGuard('/play?mode=solo-bots');
    env.setLocation('/play?mode=solo-bots');
    const unregister1 = guard.registerSoloBackHandler(() => {
      hits += 1;
    });
    await env.waitMs(25);
    assert.equal(guard.hasSoloGuardHistoryState(), true);

    // Navigate to /settings: PlayTable blurs and suspends guard
    unregister1();
    env.setLocation('/settings?from=play');
    const backToPlay = env.goBack();
    assert.equal(backToPlay.stopped, false);
    assert.equal(hits, 0);
    assert.equal(new URL(env.currentUrl()).pathname, '/play');

    // PlayTable re-focuses and registers again
    const unregister2 = guard.registerSoloBackHandler(() => {
      hits += 1;
    });
    await env.waitMs(25);

    // Simulate Expo Router's delayed Firefox replaceState({ id }) stripping SOLO_GUARD_KEY at 70ms
    await env.waitMs(70);
    env.replaceState({ id: 'root:1' }, '/play?mode=solo-bots');
    assert.equal(guard.hasSoloGuardHistoryState(), false);

    // Wait past the 150ms recheck timer: guard must re-arm automatically
    await env.waitMs(140);
    assert.equal(guard.hasSoloGuardHistoryState(), true);

    // Now pressing Back must be intercepted
    const afterReturn = env.goBack();
    assert.equal(afterReturn.stopped, true);
    assert.equal(hits, 1);

    // Delayed return-from-Settings case: PlayTable re-registers BEFORE router.back() popstate fires
    unregister2();
    env.setLocation('/settings?from=play');
    const unregister3 = guard.registerSoloBackHandler(() => {
      hits += 1;
    });
    // Popstate lands on the pre-suspend guard entry: must be ignored once!
    const delayedReturn = env.goBack();
    assert.equal(delayedReturn.stopped, false);
    assert.equal(hits, 1);

    // User-gesture events (touchend/click) also re-arm if guard gets wiped
    env.replaceState({ id: 'root:1' }, '/play?mode=solo-bots');
    assert.equal(guard.hasSoloGuardHistoryState(), false);
    env.dispatchDocumentEvent('touchend');
    assert.equal(guard.hasSoloGuardHistoryState(), true);

    // Next real Back press MUST still be intercepted
    const afterDelayedReturn = env.goBack();
    assert.equal(afterDelayedReturn.stopped, true);
    assert.equal(hits, 2);

    unregister3();
    guard.disarmSoloBackGuard();
  } finally {
    env.cleanup();
  }
});

test('soloBackGuard normalizes trailing slash /play/, ignores stale guard flag while active, and disarms cleanly', async () => {
  const env = installMockBrowser('/');
  try {
    const guard = loadFreshGuard(env);
    let hits = 0;
    env.setLocation('/play/?mode=solo-bots');
    assert.equal(guard.isAtSoloTableUrl(), true);

    // Even if underlying entry already has a stale guard key, Back while active must still intercept
    env.replaceState({ id: 'root:1', [guard.SOLO_GUARD_KEY]: 'stale-token' }, '/play/?mode=solo-bots');
    const unregister = guard.registerSoloBackHandler(() => {
      hits += 1;
    });
    await env.waitMs(25);

    const res = env.goBack();
    assert.equal(res.stopped, true);
    assert.equal(hits, 1);

    // Disarm lets exit navigation proceed unblocked
    unregister();
    guard.disarmSoloBackGuard();
    const afterDisarm = env.goBack();
    assert.equal(afterDisarm.stopped, false);
    assert.equal(hits, 1);
  } finally {
    env.cleanup();
  }
});

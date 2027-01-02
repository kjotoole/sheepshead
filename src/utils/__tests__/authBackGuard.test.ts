import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appendAuthReturnParam,
  armAuthBackGuard,
  AUTH_BACK_GUARD_KEY,
  AUTH_BACK_ROOT_KEY,
  AUTH_GUARD_DEPTH_KEY,
  AUTH_REDIRECT_PENDING_KEY,
  consumePendingAuthRedirect,
  disarmAuthBackGuard,
  markPendingAuthRedirect,
  setAuthBackRedirectHandler,
} from '../authBackGuard';

type Listener = (event: { stopImmediatePropagation?: () => void; key?: string }) => void;

interface MockCloseWatcher {
  onclose: (() => void) | null;
  destroyed: boolean;
  destroy: () => void;
}

function installMockBrowser(
  initialPath = '/profile',
  opts?: { mobile?: boolean; withCloseWatcher?: boolean },
) {
  const origin = 'http://localhost:8081';
  const entries: { state: Record<string, unknown> | null; url: string }[] = [
    { state: { from: 'idp' }, url: `${origin}${initialPath}` },
  ];
  let index = 0;
  const sessionData = new Map<string, string>();
  const windowListeners = new Map<string, Listener[]>();
  const docListeners = new Map<string, Listener[]>();
  const watchers: MockCloseWatcher[] = [];
  let hasDialog = false;

  const parseUrl = (u: string) => new URL(u, origin);
  const dispatchPopState = () => {
    let stopped = false;
    const ev = {
      stopImmediatePropagation() {
        stopped = true;
      },
    };
    for (const fn of windowListeners.get('popstate') ?? []) {
      if (stopped) break;
      fn(ev);
    }
    return { stopped };
  };

  const mockWindow = {
    navigator: {
      userAgent: opts?.mobile
        ? 'Mozilla/5.0 (Android 15; Mobile; rv:149.0) Gecko/149.0 Firefox/149.0'
        : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/135.0.0.0 Safari/537.36',
    },
    matchMedia: () => ({ matches: false }),
    location: {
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
    },
    history: {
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
    },
    sessionStorage: {
      getItem: (k: string) => sessionData.get(k) ?? null,
      setItem: (k: string, v: string) => {
        sessionData.set(k, v);
      },
      removeItem: (k: string) => {
        sessionData.delete(k);
      },
    },
    ...(opts?.withCloseWatcher
      ? {
          CloseWatcher: class {
            onclose: (() => void) | null = null;
            destroyed = false;
            constructor() {
              watchers.push(this);
            }
            destroy() {
              this.destroyed = true;
            }
          },
        }
      : {}),
    addEventListener(type: string, fn: Listener) {
      const list = windowListeners.get(type) ?? [];
      list.push(fn);
      windowListeners.set(type, list);
    },
    removeEventListener(type: string, fn: Listener) {
      windowListeners.set(
        type,
        (windowListeners.get(type) ?? []).filter((x) => x !== fn),
      );
    },
  };

  const dispatchedDocKeys: string[] = [];
  const mockDocument = {
    querySelector(selector: string) {
      if (selector === '[role="dialog"]' && hasDialog) return {};
      return null;
    },
    dispatchEvent(event: { type?: string; key?: string }) {
      if (event?.key) dispatchedDocKeys.push(event.key);
      return true;
    },
    addEventListener(type: string, fn: Listener) {
      const list = docListeners.get(type) ?? [];
      list.push(fn);
      docListeners.set(type, list);
    },
    removeEventListener(type: string, fn: Listener) {
      docListeners.set(
        type,
        (docListeners.get(type) ?? []).filter((x) => x !== fn),
      );
    },
  };

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;
  const prevKeyboardEvent = (globalThis as { KeyboardEvent?: unknown }).KeyboardEvent;
  (globalThis as { window?: unknown }).window = mockWindow;
  (globalThis as { document?: unknown }).document = mockDocument;
  (globalThis as { KeyboardEvent?: unknown }).KeyboardEvent = class MockKeyboardEvent {
    type: string;
    key: string;
    bubbles: boolean;
    constructor(type: string, init?: { key?: string; bubbles?: boolean }) {
      this.type = type;
      this.key = init?.key ?? '';
      this.bubbles = Boolean(init?.bubbles);
    }
  };

  return {
    entries,
    sessionData,
    watchers,
    dispatchedDocKeys,
    setHasDialog(v: boolean) {
      hasDialog = v;
    },
    currentState: () => entries[index].state,
    currentUrl: () => entries[index].url,
    pushPath(path: string, state: Record<string, unknown> | null = {}) {
      mockWindow.history.pushState(state, '', path);
    },
    replacePath(path: string, state: Record<string, unknown> | null = {}) {
      mockWindow.history.replaceState(state, '', path);
    },
    goBack() {
      if (index > 0) index -= 1;
      return dispatchPopState();
    },
    dispatchDocEvent(type: string) {
      for (const fn of docListeners.get(type) ?? []) {
        fn({});
      }
    },
    cleanup() {
      disarmAuthBackGuard();
      setAuthBackRedirectHandler(null);
      if (prevWindow === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWindow;
      if (prevDocument === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = prevDocument;
      if (prevKeyboardEvent === undefined) delete (globalThis as { KeyboardEvent?: unknown }).KeyboardEvent;
      else (globalThis as { KeyboardEvent?: unknown }).KeyboardEvent = prevKeyboardEvent;
    },
  };
}

test('appendAuthReturnParam adds authReturn=1 across all routes including invite routes', () => {
  assert.equal(AUTH_REDIRECT_PENDING_KEY, 'sheepshead-auth-redirect-pending');
  assert.equal(AUTH_BACK_ROOT_KEY, 'sheepshead-auth-back-root');
  assert.equal(AUTH_BACK_GUARD_KEY, 'sheepshead-auth-back-guard');
  assert.equal(AUTH_GUARD_DEPTH_KEY, 'sheepshead-auth-guard-depth');
  assert.equal(appendAuthReturnParam('/profile'), '/profile?authReturn=1');
  assert.equal(appendAuthReturnParam('/'), '/?authReturn=1');
  assert.equal(appendAuthReturnParam('/#top'), '/?authReturn=1#top');
  assert.equal(appendAuthReturnParam('/multiplayer?tab=1#top'), '/multiplayer?tab=1&authReturn=1#top');
  assert.equal(
    appendAuthReturnParam('/join?code=K7P4M9TX2R&t=abcdefghijklmnop'),
    '/join?code=K7P4M9TX2R&t=abcdefghijklmnop&authReturn=1',
  );
  assert.equal(appendAuthReturnParam('/room?code=K7P4M9TX2R'), '/room?code=K7P4M9TX2R&authReturn=1');
});

test('markPendingAuthRedirect and consumePendingAuthRedirect handle sessionStorage TTL and URL scrubbing', () => {
  const env = installMockBrowser('/profile?authReturn=1&keep=yes');
  try {
    assert.equal(consumePendingAuthRedirect(1000), true);
    assert.equal(env.currentUrl(), 'http://localhost:8081/profile?keep=yes');

    // Second consume without marker returns false
    assert.equal(consumePendingAuthRedirect(1000), false);

    // sessionStorage marker valid within TTL
    markPendingAuthRedirect('/profile', 5000);
    assert.equal(consumePendingAuthRedirect(6000), true);
    assert.equal(env.sessionData.has(AUTH_REDIRECT_PENDING_KEY), false);

    // Expired marker returns false and is cleared
    markPendingAuthRedirect('/profile', 1000);
    assert.equal(consumePendingAuthRedirect(1000 + 16 * 60_000), false);
    assert.equal(env.sessionData.has(AUTH_REDIRECT_PENDING_KEY), false);

    // Future timestamp returns false and is cleared
    markPendingAuthRedirect('/profile', 5000);
    assert.equal(consumePendingAuthRedirect(4999), false);
    assert.equal(env.sessionData.has(AUTH_REDIRECT_PENDING_KEY), false);

    // Invalid/malformed JSON returns false and is cleared
    env.sessionData.set(AUTH_REDIRECT_PENDING_KEY, '{not-json');
    assert.equal(consumePendingAuthRedirect(5000), false);
    assert.equal(env.sessionData.has(AUTH_REDIRECT_PENDING_KEY), false);

    // Non-numeric startedAt returns false
    env.sessionData.set(AUTH_REDIRECT_PENDING_KEY, JSON.stringify({ startedAt: 'bad' }));
    assert.equal(consumePendingAuthRedirect(5000), false);
  } finally {
    env.cleanup();
  }
});

test('Expo Router replaceState preserves floor barrier and depth tracking across routes', () => {
  const env = installMockBrowser('/profile');
  try {
    let redirects = 0;
    setAuthBackRedirectHandler(() => {
      redirects += 1;
      env.replacePath('/', { id: 'lobby' });
    });

    armAuthBackGuard();
    assert.equal(env.entries.length, 2);
    assert.equal(env.entries[0].state?.[AUTH_BACK_ROOT_KEY], true);
    assert.equal(env.entries[0].state?.[AUTH_GUARD_DEPTH_KEY], 0);
    assert.equal(env.entries[1].state?.[AUTH_BACK_GUARD_KEY], true);
    assert.equal(env.entries[1].state?.[AUTH_GUARD_DEPTH_KEY], 1);

    // Expo Router calls replaceState({ id: 'new' }, '', '/?authReturn=1&keep=yes') — guard metadata survives AND authReturn=1 is scrubbed
    env.replacePath('/?authReturn=1&keep=yes', { id: 'new' });
    assert.equal(env.currentUrl(), 'http://localhost:8081/?keep=yes');
    assert.equal(env.currentState()?.id, 'new');
    assert.equal(env.currentState()?.[AUTH_BACK_GUARD_KEY], true);
    assert.equal(env.currentState()?.[AUTH_GUARD_DEPTH_KEY], 1);

    env.replacePath('/', { id: 'new' });
    assert.equal(env.currentUrl(), 'http://localhost:8081/');
    assert.equal(env.currentState()?.[AUTH_BACK_GUARD_KEY], true);
    assert.equal(env.currentState()?.[AUTH_GUARD_DEPTH_KEY], 1);

    // Multi-level in-app navigation: / -> /settings -> /training
    env.pushPath('/settings', { id: 'settings' });
    assert.equal(env.currentState()?.[AUTH_GUARD_DEPTH_KEY], 2);
    assert.equal(env.currentState()?.[AUTH_BACK_ROOT_KEY], undefined);
    assert.equal(env.currentState()?.[AUTH_BACK_GUARD_KEY], undefined);

    env.pushPath('/training', { id: 'training' });
    assert.equal(env.currentState()?.[AUTH_GUARD_DEPTH_KEY], 3);

    // Pop /training -> /settings -> / normally without intercepting
    const pop1 = env.goBack();
    assert.equal(pop1.stopped, false);
    assert.equal(env.currentUrl(), 'http://localhost:8081/settings');
    assert.equal(redirects, 0);

    const pop2 = env.goBack();
    assert.equal(pop2.stopped, false);
    assert.equal(env.currentUrl(), 'http://localhost:8081/');
    assert.equal(redirects, 0);

    // Pop at depth 0 floor -> intercepted!
    const pop3 = env.goBack();
    assert.equal(pop3.stopped, true);
    assert.equal(env.currentState()?.[AUTH_BACK_GUARD_KEY], true);
    assert.equal(env.currentState()?.[AUTH_GUARD_DEPTH_KEY], 1);
  } finally {
    env.cleanup();
  }
});

test('armAuthBackGuard redirects non-lobby floor pop to lobby and updates floor URL', () => {
  const env = installMockBrowser('/profile');
  try {
    let redirects = 0;
    setAuthBackRedirectHandler(() => {
      redirects += 1;
      env.replacePath('/', { id: 'lobby' });
    });

    armAuthBackGuard();
    const res = env.goBack();
    assert.equal(res.stopped, true);
    assert.equal(redirects, 1);
    assert.equal(env.currentUrl(), 'http://localhost:8081/');
    assert.equal(env.currentState()?.[AUTH_GUARD_DEPTH_KEY], 1);

    // Second Back still intercepts on lobby without re-redirecting
    const res2 = env.goBack();
    assert.equal(res2.stopped, true);
    assert.equal(redirects, 1);
    assert.equal(env.currentUrl(), 'http://localhost:8081/');
  } finally {
    env.cleanup();
  }
});

test('CloseWatcher shields mobile zero-tap Back, dispatches Escape on dialogs, pauses at depth>=2 and /play, and stays off on desktop', () => {
  // Desktop environment must NOT instantiate CloseWatcher
  const desktopEnv = installMockBrowser('/profile', { mobile: false, withCloseWatcher: true });
  try {
    armAuthBackGuard();
    assert.equal(desktopEnv.watchers.length, 0);
  } finally {
    desktopEnv.cleanup();
  }

  // Mobile environment arms CloseWatcher at depth <= 1
  const mobileEnv = installMockBrowser('/profile', { mobile: true, withCloseWatcher: true });
  try {
    let redirects = 0;
    setAuthBackRedirectHandler(() => {
      redirects += 1;
      mobileEnv.replacePath('/', { id: 'lobby' });
    });

    armAuthBackGuard();
    assert.equal(mobileEnv.watchers.length, 1);
    assert.equal(mobileEnv.watchers[0].destroyed, false);

    // When a modal dialog is open, CloseWatcher dispatches Escape instead of leaving /profile
    mobileEnv.setHasDialog(true);
    mobileEnv.watchers[0].onclose?.();
    assert.equal(redirects, 0);
    assert.deepEqual(mobileEnv.dispatchedDocKeys, ['Escape']);
    assert.equal(mobileEnv.watchers.length, 2);

    // Without dialog, CloseWatcher on /profile redirects to lobby and re-arms
    mobileEnv.setHasDialog(false);
    mobileEnv.watchers[1].onclose?.();
    assert.equal(redirects, 1);
    assert.equal(mobileEnv.currentUrl(), 'http://localhost:8081/');
    assert.ok(mobileEnv.watchers.length >= 3);

    // Navigating deeper (depth >= 2) destroys CloseWatcher so normal in-app Back works
    mobileEnv.pushPath('/settings', { id: 'settings' });
    assert.equal(mobileEnv.watchers[mobileEnv.watchers.length - 1].destroyed, true);

    // Popping back to depth 1 re-creates CloseWatcher
    const countBeforePop = mobileEnv.watchers.length;
    mobileEnv.goBack();
    assert.equal(mobileEnv.watchers.length, countBeforePop + 1);
    assert.equal(mobileEnv.watchers[mobileEnv.watchers.length - 1].destroyed, false);

    // Entering solo /play destroys CloseWatcher so soloBackGuard owns Back
    mobileEnv.pushPath('/play?mode=solo-bots', { [AUTH_BACK_ROOT_KEY]: true });
    assert.equal(mobileEnv.watchers[mobileEnv.watchers.length - 1].destroyed, true);
    const playRes = mobileEnv.goBack();
    assert.equal(playRes.stopped, false);
  } finally {
    mobileEnv.cleanup();
  }
});

test('armAuthBackGuard handles user-gesture re-arming when guard metadata is absent', () => {
  const env = installMockBrowser('/profile');
  try {
    armAuthBackGuard();
    env.entries[1] = { state: { wiped: true }, url: 'http://localhost:8081/profile' };
    env.dispatchDocEvent('click');
    assert.equal(env.currentState()?.[AUTH_BACK_GUARD_KEY], true);
    assert.equal(env.currentState()?.[AUTH_GUARD_DEPTH_KEY], 1);
  } finally {
    env.cleanup();
  }
});

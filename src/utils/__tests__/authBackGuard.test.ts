import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appendAuthReturnParam,
  armAuthBackGuard,
  AUTH_BACK_GUARD_KEY,
  AUTH_BACK_ROOT_KEY,
  AUTH_REDIRECT_PENDING_KEY,
  consumePendingAuthRedirect,
  disarmAuthBackGuard,
  markPendingAuthRedirect,
  setAuthBackRedirectHandler,
} from '../authBackGuard';

type Listener = (event: { stopImmediatePropagation?: () => void }) => void;

function installMockBrowser(initialPath = '/profile') {
  const origin = 'http://localhost:8081';
  const entries: { state: Record<string, unknown> | null; url: string }[] = [
    { state: { from: 'idp' }, url: `${origin}${initialPath}` },
  ];
  let index = 0;
  const sessionData = new Map<string, string>();
  const windowListeners = new Map<string, Listener[]>();
  const docListeners = new Map<string, Listener[]>();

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

  const mockDocument = {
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
  (globalThis as { window?: unknown }).window = mockWindow;
  (globalThis as { document?: unknown }).document = mockDocument;

  return {
    entries,
    sessionData,
    currentState: () => entries[index].state,
    currentUrl: () => entries[index].url,
    pushPath(path: string, state: Record<string, unknown> | null = {}) {
      mockWindow.history.pushState(state, '', path);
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
    },
  };
}

test('appendAuthReturnParam adds authReturn=1 except for invite routes', () => {
  assert.equal(AUTH_REDIRECT_PENDING_KEY, 'sheepshead-auth-redirect-pending');
  assert.equal(AUTH_BACK_ROOT_KEY, 'sheepshead-auth-back-root');
  assert.equal(AUTH_BACK_GUARD_KEY, 'sheepshead-auth-back-guard');
  assert.equal(appendAuthReturnParam('/profile'), '/profile?authReturn=1');
  assert.equal(appendAuthReturnParam('/'), '/?authReturn=1');
  assert.equal(appendAuthReturnParam('/#top'), '/?authReturn=1#top');
  assert.equal(appendAuthReturnParam('/multiplayer?tab=1#top'), '/multiplayer?tab=1&authReturn=1#top');
  assert.equal(appendAuthReturnParam('/join?code=K7P4M9TX2R&t=abcdefghijklmnop'), '/join?code=K7P4M9TX2R&t=abcdefghijklmnop');
  assert.equal(appendAuthReturnParam('/room?code=K7P4M9TX2R'), '/room?code=K7P4M9TX2R');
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

test('armAuthBackGuard intercepts Back on non-lobby post-auth route and redirects to lobby', () => {
  const env = installMockBrowser('/profile');
  try {
    let redirects = 0;
    setAuthBackRedirectHandler(() => {
      redirects += 1;
    });

    armAuthBackGuard();
    assert.equal(env.entries.length, 2);
    assert.equal(env.entries[0].state?.[AUTH_BACK_ROOT_KEY], true);
    assert.equal(env.entries[1].state?.[AUTH_BACK_GUARD_KEY], true);

    // Navigating to /settings should NOT pollute /settings with AUTH_BACK_ROOT_KEY
    env.pushPath('/settings', { screen: 'settings' });
    env.dispatchDocEvent('click');
    assert.equal(env.currentState()?.[AUTH_BACK_ROOT_KEY], undefined);
    assert.equal(env.currentState()?.[AUTH_BACK_GUARD_KEY], undefined);

    // Going back from /settings lands normally on /profile guard entry
    const res1 = env.goBack();
    assert.equal(res1.stopped, false);
    assert.equal(redirects, 0);
    assert.equal(env.currentState()?.[AUTH_BACK_GUARD_KEY], true);

    // Going back again hits AUTH_BACK_ROOT_KEY -> intercepted and redirected to lobby
    const res2 = env.goBack();
    assert.equal(res2.stopped, true);
    assert.equal(redirects, 1);
    assert.equal(env.currentState()?.[AUTH_BACK_GUARD_KEY], true);

    // Replacing state on the guarded pathname wipes AUTH_BACK_GUARD_KEY; user gesture restores it
    env.entries[1] = { state: { wiped: true }, url: 'http://localhost:8081/profile' };
    env.dispatchDocEvent('click');
    assert.equal(env.currentState()?.[AUTH_BACK_GUARD_KEY], true);
  } finally {
    env.cleanup();
  }
});

test('armAuthBackGuard stays on lobby without redirecting and yields on solo /play', () => {
  const env = installMockBrowser('/');
  try {
    let redirects = 0;
    setAuthBackRedirectHandler(() => {
      redirects += 1;
    });

    armAuthBackGuard();
    const res = env.goBack();
    assert.equal(res.stopped, true);
    assert.equal(redirects, 0);
    assert.equal(env.currentState()?.[AUTH_BACK_GUARD_KEY], true);

    // At solo /play, authBackGuard must NOT interfere
    env.pushPath('/play?mode=solo-bots', { [AUTH_BACK_ROOT_KEY]: true });
    const playRes = env.goBack();
    assert.equal(playRes.stopped, false);
    assert.equal(redirects, 0);
  } finally {
    env.cleanup();
  }
});

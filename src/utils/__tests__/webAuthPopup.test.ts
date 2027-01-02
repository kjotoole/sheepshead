import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildWebAuthPopupCallbackUrl,
  buildWebAuthPopupStartUrl,
  clearPendingPopupSessionNonce,
  createWebAuthPopupNonce,
  isIosStandalonePwa,
  isMobileOrStandaloneWebEnv,
  OAUTH_POPUP_CHANNEL_NAME,
  OAUTH_POPUP_SESSION_KEY,
  OAUTH_POPUP_STORAGE_KEY,
  OAUTH_POPUP_WINDOW_NAME,
  openWebAuthPopupWindow,
  parseWebAuthPopupResult,
  publishWebAuthPopupResult,
  readPendingPopupSessionNonce,
  shouldUseWebAuthPopup,
  waitForWebAuthPopup,
  type PopupWindowLike,
} from '../webAuthPopup';
import type { UserProfileRecord } from '../../engine/profiles';

function makeProfile(id = 'user_1'): UserProfileRecord {
  return {
    id,
    kind: 'registered',
    displayName: 'Test Player',
    email: 'test@example.com',
    createdAt: 1000,
    lastActiveAt: 2000,
    syncVersion: 3,
    linkedAccounts: [
      {
        provider: 'google',
        providerAccountId: 'g-1',
        displayName: 'Test Player',
        email: 'test@example.com',
        linkedAt: 1000,
        verified: true,
      },
    ],
    stats: {
      handsPlayed: 0,
      handsWon: 0,
      picks: 0,
      pickWins: 0,
      solos: 0,
      soloWins: 0,
      leastersWon: 0,
      totalPoints: 0,
      netScore: 0,
      bestHandScore: 0,
      currentStreak: 0,
      bestStreak: 0,
      lastPlayedAt: null,
    },
  };
}

function makeWaitHost() {
  const winListeners = new Map<string, ((event: unknown) => void)[]>();
  const docListeners = new Map<string, (() => void)[]>();
  const store = new Map<string, string>();
  const channels: {
    name: string;
    onmessage: ((event: { data: unknown }) => void) | null;
    closed: boolean;
    postMessage: (data: unknown) => void;
    close: () => void;
  }[] = [];

  let visibilityState = 'visible';
  let hasFocus = true;

  const host = {
    addEventListener(type: string, fn: (event: unknown) => void) {
      const list = winListeners.get(type) ?? [];
      list.push(fn);
      winListeners.set(type, list);
    },
    removeEventListener(type: string, fn: (event: unknown) => void) {
      winListeners.set(
        type,
        (winListeners.get(type) ?? []).filter((item) => item !== fn),
      );
    },
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
    document: {
      get visibilityState() {
        return visibilityState;
      },
      hasFocus: () => hasFocus,
      addEventListener(type: string, fn: () => void) {
        const list = docListeners.get(type) ?? [];
        list.push(fn);
        docListeners.set(type, list);
      },
      removeEventListener(type: string, fn: () => void) {
        docListeners.set(
          type,
          (docListeners.get(type) ?? []).filter((item) => item !== fn),
        );
      },
    },
    createBroadcastChannel(name: string) {
      const ch = {
        name,
        onmessage: null as ((event: { data: unknown }) => void) | null,
        closed: false,
        postMessage(data: unknown) {
          for (const other of channels) {
            if (!other.closed && other.name === name) {
              other.onmessage?.({ data });
            }
          }
        },
        close() {
          ch.closed = true;
        },
      };
      channels.push(ch);
      return ch;
    },
  };

  return {
    host,
    store,
    channels,
    setVisible(v: string) {
      visibilityState = v;
    },
    setFocused(f: boolean) {
      hasFocus = f;
    },
    emitStorage(key: string, newValue: string | null) {
      for (const fn of winListeners.get('storage') ?? []) {
        fn({ key, newValue });
      }
    },
    emitFocus() {
      for (const fn of winListeners.get('focus') ?? []) {
        fn({});
      }
    },
    emitVisibility() {
      for (const fn of docListeners.get('visibilitychange') ?? []) {
        fn();
      }
    },
    emitBroadcast(data: unknown) {
      for (const ch of channels) {
        if (!ch.closed && ch.name === OAUTH_POPUP_CHANNEL_NAME) {
          ch.onmessage?.({ data });
        }
      }
    },
    listenerCount() {
      let count = 0;
      for (const list of winListeners.values()) count += list.length;
      for (const list of docListeners.values()) count += list.length;
      return count;
    },
  };
}

function makePopup(closed = false): PopupWindowLike & { replacedUrls: string[]; closeCalls: number; store: Map<string, string> } {
  const store = new Map<string, string>();
  const popup = {
    closed,
    replacedUrls: [] as string[],
    closeCalls: 0,
    store,
    document: { title: '' },
    sessionStorage: {
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      getItem: (k: string) => store.get(k) ?? null,
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
    location: {
      replace(url: string) {
        popup.replacedUrls.push(url);
      },
    },
    close() {
      popup.closeCalls += 1;
      popup.closed = true;
    },
  };
  return popup;
}

test('isIosStandalonePwa and shouldUseWebAuthPopup detect standalone iOS correctly', () => {
  assert.equal(OAUTH_POPUP_CHANNEL_NAME, 'sheepshead-auth-popup');
  assert.equal(OAUTH_POPUP_STORAGE_KEY, 'sheepshead-auth-popup-result');
  assert.equal(OAUTH_POPUP_SESSION_KEY, 'sheepshead-oauth-popup');
  assert.equal(OAUTH_POPUP_WINDOW_NAME, 'sheepshead-oauth');
  assert.equal(isIosStandalonePwa(null), false);
  assert.equal(shouldUseWebAuthPopup(null), false);
  assert.equal(shouldUseWebAuthPopup({ navigator: { userAgent: 'Chrome' } }), false);

  // Classic iOS navigator.standalone
  const iosStandalone = {
    navigator: { standalone: true, userAgent: 'iPhone' },
    open: () => makePopup(),
  };
  assert.equal(isIosStandalonePwa(iosStandalone), true);
  assert.equal(shouldUseWebAuthPopup(iosStandalone), false);

  // Desktop macOS in browser mode (maxTouchPoints <= 1, not standalone) uses popup
  const macDesktop = {
    navigator: { platform: 'MacIntel', maxTouchPoints: 1, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Safari/605.1.15' },
    matchMedia: () => ({ matches: false }),
    open: () => makePopup(),
  };
  assert.equal(isIosStandalonePwa(macDesktop), false);
  assert.equal(isMobileOrStandaloneWebEnv(macDesktop), false);
  assert.equal(shouldUseWebAuthPopup(macDesktop), true);

  // Desktop macOS in standalone PWA mode uses redirect (NOT popup)
  const macStandalone = {
    navigator: { platform: 'MacIntel', maxTouchPoints: 1, userAgent: 'Macintosh' },
    matchMedia: (q: string) => ({ matches: q === '(display-mode: standalone)' }),
    open: () => makePopup(),
  };
  assert.equal(isIosStandalonePwa(macStandalone), false);
  assert.equal(isMobileOrStandaloneWebEnv(macStandalone), true);
  assert.equal(shouldUseWebAuthPopup(macStandalone), false);

  // iPadOS desktop-mode UA + touch (maxTouchPoints > 1) uses redirect even outside standalone
  const ipadDesktopUa = {
    navigator: { platform: 'MacIntel', maxTouchPoints: 2, userAgent: 'Macintosh' },
    matchMedia: () => ({ matches: false }),
    open: () => makePopup(),
  };
  assert.equal(isIosStandalonePwa(ipadDesktopUa), false);
  assert.equal(isMobileOrStandaloneWebEnv(ipadDesktopUa), true);
  assert.equal(shouldUseWebAuthPopup(ipadDesktopUa), false);

  // iPadOS desktop-mode UA + display-mode: standalone (maxTouchPoints > 1)
  const ipadStandalone = {
    navigator: { platform: 'MacIntel', maxTouchPoints: 2, userAgent: 'Macintosh' },
    matchMedia: (q: string) => ({ matches: q === '(display-mode: standalone)' }),
    open: () => makePopup(),
  };
  assert.equal(isIosStandalonePwa(ipadStandalone), true);
  assert.equal(shouldUseWebAuthPopup(ipadStandalone), false);

  // iOS Safari browser (NOT standalone) ALSO uses redirect (no unclosable mobile tab)
  const iosSafari = {
    navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)' },
    matchMedia: () => ({ matches: false }),
    open: () => makePopup(),
  };
  assert.equal(isIosStandalonePwa(iosSafari), false);
  assert.equal(isMobileOrStandaloneWebEnv(iosSafari), true);
  assert.equal(shouldUseWebAuthPopup(iosSafari), false);

  // Firefox Mobile (Android browser & PWA) uses redirect (never Custom Tab /auth/callback)
  const firefoxMobile = {
    navigator: { userAgent: 'Mozilla/5.0 (Android 15; Mobile; rv:149.0) Gecko/149.0 Firefox/149.0' },
    matchMedia: () => ({ matches: false }),
    open: () => makePopup(),
  };
  assert.equal(isMobileOrStandaloneWebEnv(firefoxMobile), true);
  assert.equal(shouldUseWebAuthPopup(firefoxMobile), false);

  // Firefox Mobile with "Desktop site" enabled (coarse-only pointer, no fine pointer)
  const firefoxMobileDesktopSite = {
    navigator: {
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:149.0) Gecko/20100101 Firefox/149.0',
      maxTouchPoints: 5,
    },
    matchMedia: (q: string) => ({ matches: q === '(pointer: coarse)' }),
    open: () => makePopup(),
  };
  assert.equal(isMobileOrStandaloneWebEnv(firefoxMobileDesktopSite), true);
  assert.equal(shouldUseWebAuthPopup(firefoxMobileDesktopSite), false);

  // Windows touch laptop (has BOTH coarse touch and fine trackpad/mouse) stays desktop popup
  const windowsTouchLaptop = {
    navigator: {
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/135.0.0.0 Safari/537.36',
      maxTouchPoints: 10,
    },
    matchMedia: (q: string) => ({
      matches: q === '(pointer: coarse)' || q === '(any-pointer: fine)',
    }),
    open: () => makePopup(),
  };
  assert.equal(isMobileOrStandaloneWebEnv(windowsTouchLaptop), false);
  assert.equal(shouldUseWebAuthPopup(windowsTouchLaptop), true);

  // userAgentData.mobile === true uses redirect
  const uaDataMobile = {
    navigator: { userAgent: 'Mozilla/5.0 Chrome/135.0', userAgentData: { mobile: true } },
    matchMedia: () => ({ matches: false }),
    open: () => makePopup(),
  };
  assert.equal(isMobileOrStandaloneWebEnv(uaDataMobile), true);
  assert.equal(shouldUseWebAuthPopup(uaDataMobile), false);

  // Android Chrome PWA (standalone, NOT iOS) uses redirect
  const androidPwa = {
    navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 15) Chrome/135.0', standalone: false },
    matchMedia: (q: string) => ({ matches: q === '(display-mode: standalone)' }),
    open: () => makePopup(),
  };
  assert.equal(isIosStandalonePwa(androidPwa), false);
  assert.equal(isMobileOrStandaloneWebEnv(androidPwa), true);
  assert.equal(shouldUseWebAuthPopup(androidPwa), false);

  // Fullscreen & minimal-ui PWAs use redirect
  for (const mode of ['(display-mode: fullscreen)', '(display-mode: minimal-ui)']) {
    const pwa = {
      navigator: { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/135.0' },
      matchMedia: (q: string) => ({ matches: q === mode }),
      open: () => makePopup(),
    };
    assert.equal(isMobileOrStandaloneWebEnv(pwa), true);
    assert.equal(shouldUseWebAuthPopup(pwa), false);
  }

  // matchMedia throws safely
  const throwingMedia = {
    navigator: { userAgent: 'iPhone' },
    matchMedia: () => {
      throw new Error('unsupported');
    },
    open: () => makePopup(),
  };
  assert.equal(isIosStandalonePwa(throwingMedia), false);
  assert.equal(isMobileOrStandaloneWebEnv(throwingMedia), true);
  assert.equal(shouldUseWebAuthPopup(throwingMedia), false);

  // Same-origin vs cross-origin API check (Desktop UA)
  const withOrigin = {
    navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:149.0) Gecko/20100101 Firefox/149.0' },
    location: { origin: 'https://sheepshead.me' },
    open: () => makePopup(),
  };
  assert.equal(shouldUseWebAuthPopup(withOrigin, 'https://sheepshead.me'), true);
  assert.equal(shouldUseWebAuthPopup(withOrigin, 'https://api.other.example'), false);
  assert.equal(shouldUseWebAuthPopup(withOrigin, 'http://[::invalid'), false);
});

test('createWebAuthPopupNonce, buildWebAuthPopupCallbackUrl, and buildWebAuthPopupStartUrl sanitize outputs', () => {
  const n1 = createWebAuthPopupNonce();
  const n2 = createWebAuthPopupNonce();
  assert.ok(/^[A-Za-z0-9_-]{24}$/.test(n1));
  assert.notEqual(n1, n2);

  assert.equal(
    buildWebAuthPopupCallbackUrl('https://sheepshead.me///', '/multiplayer', n1),
    `https://sheepshead.me/auth/callback?popup=1&nonce=${encodeURIComponent(n1)}&returnTo=%2Fmultiplayer`,
  );
  assert.equal(
    buildWebAuthPopupCallbackUrl('https://sheepshead.me', 'https://evil.example.com', n1),
    `https://sheepshead.me/auth/callback?popup=1&nonce=${encodeURIComponent(n1)}&returnTo=%2Fprofile`,
  );

  assert.equal(
    buildWebAuthPopupStartUrl('https://sheepshead.me///', 'google', '/multiplayer', n1),
    `https://sheepshead.me/api/auth/web-start?provider=google&returnTo=%2Fmultiplayer&nonce=${encodeURIComponent(n1)}`,
  );
  assert.equal(
    buildWebAuthPopupStartUrl('https://sheepshead.me', 'apple', 'https://evil.example.com', n1),
    `https://sheepshead.me/api/auth/web-start?provider=apple&returnTo=%2Fprofile&nonce=${encodeURIComponent(n1)}`,
  );
});

test('openWebAuthPopupWindow opens direct URL synchronously and refuses blank or about:blank', () => {
  let calledArgs: [string, string, string] | null = null;
  const popup = makePopup();
  const startUrl = 'https://sheepshead.me/api/auth/web-start?provider=google&returnTo=%2Fprofile&nonce=nonce_123456';
  const opened = openWebAuthPopupWindow(startUrl, {
    open: (url, target, features) => {
      calledArgs = [url, target, features];
      return popup;
    },
  });
  assert.equal(opened, popup);
  assert.deepEqual(calledArgs, [
    startUrl,
    OAUTH_POPUP_WINDOW_NAME,
    'popup=yes,width=520,height=680',
  ]);

  let blankOpenCalls = 0;
  const spyEnv = {
    open: () => {
      blankOpenCalls += 1;
      return popup;
    },
  };
  assert.equal(openWebAuthPopupWindow('', spyEnv), null);
  assert.equal(openWebAuthPopupWindow('   ', spyEnv), null);
  assert.equal(openWebAuthPopupWindow('about:blank', spyEnv), null);
  assert.equal(openWebAuthPopupWindow('ABOUT:BLANK', spyEnv), null);
  assert.equal(blankOpenCalls, 0);

  assert.equal(openWebAuthPopupWindow(startUrl, { open: () => null }), null);
  assert.equal(
    openWebAuthPopupWindow(startUrl, {
      open: () => {
        throw new Error('blocked');
      },
    }),
    null,
  );
});

test('readPendingPopupSessionNonce and clearPendingPopupSessionNonce validate values', () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    removeItem: (k: string) => {
      data.delete(k);
    },
  };
  assert.equal(readPendingPopupSessionNonce(storage), null);
  data.set(OAUTH_POPUP_SESSION_KEY, 'short');
  assert.equal(readPendingPopupSessionNonce(storage), null);
  data.set(OAUTH_POPUP_SESSION_KEY, '!validNonce12');
  assert.equal(readPendingPopupSessionNonce(storage), null);
  data.set(OAUTH_POPUP_SESSION_KEY, 'validNonce12!');
  assert.equal(readPendingPopupSessionNonce(storage), null);
  data.set(OAUTH_POPUP_SESSION_KEY, 'a'.repeat(129));
  assert.equal(readPendingPopupSessionNonce(storage), null);
  data.set(OAUTH_POPUP_SESSION_KEY, ' validNonce_1234 ');
  assert.equal(readPendingPopupSessionNonce(storage), 'validNonce_1234');
  clearPendingPopupSessionNonce(storage);
  assert.equal(readPendingPopupSessionNonce(storage), null);
});

test('parseWebAuthPopupResult and publishWebAuthPopupResult handle valid and invalid payloads', () => {
  assert.equal(parseWebAuthPopupResult('not-json'), null);
  assert.equal(parseWebAuthPopupResult(null), null);
  assert.equal(parseWebAuthPopupResult([]), null);
  assert.equal(parseWebAuthPopupResult({ type: 'other', nonce: 'validNonce12', ok: true, ts: 1 }), null);
  assert.equal(parseWebAuthPopupResult({ type: 'auth-popup-result', nonce: 'bad', ok: true, ts: 1 }), null);
  assert.equal(parseWebAuthPopupResult({ type: 'auth-popup-result', nonce: 'validNonce12', ok: 'yes', ts: 1 }), null);
  assert.equal(parseWebAuthPopupResult({ type: 'auth-popup-result', nonce: 'validNonce12', ok: true, ts: NaN }), null);

  const parsed = parseWebAuthPopupResult(
    JSON.stringify({
      type: 'auth-popup-result',
      nonce: 'validNonce12',
      ok: false,
      error: 'AccessDenied',
      returnTo: 'https://evil.example.com',
      ts: 12345,
    }),
  );
  assert.deepEqual(parsed, {
    type: 'auth-popup-result',
    nonce: 'validNonce12',
    ok: false,
    error: 'AccessDenied',
    returnTo: '/profile',
    ts: 12345,
  });

  // publishWebAuthPopupResult rejects short nonce
  assert.equal(publishWebAuthPopupResult({ nonce: 'bad', ok: true }), false);

  const stored = new Map<string, string>();
  const posted: unknown[] = [];
  const openerPosted: { msg: unknown; targetOrigin: string }[] = [];
  const ok = publishWebAuthPopupResult(
    { nonce: 'validNonce12', ok: true, returnTo: '/history' },
    {
      storage: { setItem: (k, v) => stored.set(k, v) },
      channel: { onmessage: null, postMessage: (d) => posted.push(d), close: () => {} },
      opener: { postMessage: (msg, targetOrigin) => openerPosted.push({ msg, targetOrigin }) },
      targetOrigin: 'https://sheepshead.me',
      nowFn: () => 5000,
    },
  );
  assert.equal(ok, true);
  assert.equal(posted.length, 1);
  assert.equal(openerPosted.length, 1);
  assert.equal(openerPosted[0].targetOrigin, 'https://sheepshead.me');
  assert.deepEqual(JSON.parse(stored.get(OAUTH_POPUP_STORAGE_KEY) ?? '{}'), {
    type: 'auth-popup-result',
    nonce: 'validNonce12',
    ok: true,
    returnTo: '/history',
    ts: 5000,
  });
});

test('waitForWebAuthPopup resolves on matching BroadcastChannel success and ignores wrong nonce', async () => {
  const env = makeWaitHost();
  const popup = makePopup();
  const profile = makeProfile('u_bc');

  const promise = waitForWebAuthPopup({
    popup,
    nonce: 'nonce_target_1',
    returnTo: '/profile',
    win: env.host,
    pollMs: 50,
    fetchSession: async () => ({
      authenticated: true,
      profile,
      syncVersion: 3,
      sessionExpiresAt: 99999,
    }),
  });

  // Wrong nonce must be ignored
  env.emitBroadcast({
    type: 'auth-popup-result',
    nonce: 'nonce_other_99',
    ok: true,
    returnTo: '/profile',
    ts: Date.now(),
  });
  await new Promise((r) => setTimeout(r, 20));

  env.emitBroadcast({
    type: 'auth-popup-result',
    nonce: 'nonce_target_1',
    ok: true,
    returnTo: '/multiplayer',
    ts: Date.now(),
  });

  const outcome = await promise;
  assert.equal(outcome.ok, true);
  if (outcome.ok) {
    assert.equal(outcome.returnTo, '/multiplayer');
    assert.equal(outcome.profile.id, 'u_bc');
    assert.equal(outcome.syncVersion, 3);
  }
  assert.equal(env.listenerCount(), 0);
  assert.equal(env.channels[0].closed, true);
});

test('waitForWebAuthPopup resolves on localStorage storage event error', async () => {
  const env = makeWaitHost();
  const popup = makePopup();

  const promise = waitForWebAuthPopup({
    popup,
    nonce: 'nonce_err_123',
    returnTo: '/profile',
    win: env.host,
    pollMs: 50,
    fetchSession: async () => null,
  });

  env.emitStorage(
    OAUTH_POPUP_STORAGE_KEY,
    JSON.stringify({
      type: 'auth-popup-result',
      nonce: 'nonce_err_123',
      ok: false,
      error: 'AccessDenied',
      returnTo: '/profile',
      ts: Date.now(),
    }),
  );

  const outcome = await promise;
  assert.equal(outcome.ok, false);
  if (!outcome.ok) {
    assert.equal(outcome.code, 'cancelled');
  }
  assert.equal(env.listenerCount(), 0);
});

test('waitForWebAuthPopup guards against COOP false popup.closed while user is on IdP', async () => {
  const env = makeWaitHost();
  // Simulate COOP severing opener so popup.closed reports true immediately
  const popup = makePopup(true);
  let now = 1000;
  env.setFocused(false);
  env.setVisible('hidden');

  const promise = waitForWebAuthPopup({
    popup,
    nonce: 'nonce_coop_123',
    returnTo: '/profile',
    win: env.host,
    nowFn: () => now,
    pollMs: 25,
    graceMs: 30,
    coopFocusMinElapsedMs: 1200,
    fetchSession: async () => ({
      authenticated: true,
      profile: makeProfile('u_coop'),
      syncVersion: 5,
    }),
  });

  // Still hidden / before elapsed threshold: must NOT cancel
  now = 1500;
  env.emitFocus();
  await new Promise((r) => setTimeout(r, 60));

  // Even after elapsed, unfocused tab must NOT cancel
  now = 3000;
  env.emitVisibility();
  await new Promise((r) => setTimeout(r, 60));

  // Now user returns to app, broadcast arrives before grace completes (via localStorage cache)
  env.setVisible('visible');
  env.setFocused(true);
  env.store.set(
    OAUTH_POPUP_STORAGE_KEY,
    JSON.stringify({
      type: 'auth-popup-result',
      nonce: 'nonce_coop_123',
      ok: true,
      returnTo: '/settings',
      ts: now,
    }),
  );
  env.emitFocus();

  const outcome = await promise;
  assert.equal(outcome.ok, true);
  if (outcome.ok) {
    assert.equal(outcome.returnTo, '/settings');
    assert.equal(outcome.profile.id, 'u_coop');
  }
});

test('waitForWebAuthPopup recovers cached localStorage result on focus even when popup.closed is false', async () => {
  const env = makeWaitHost();
  const popup = makePopup(false);
  const promise = waitForWebAuthPopup({
    popup,
    nonce: 'nonce_focus_123',
    returnTo: '/profile',
    win: env.host,
    pollMs: 50,
    fetchSession: async () => ({
      authenticated: true,
      profile: makeProfile('u_focus'),
      syncVersion: 7,
    }),
  });

  // Wrong-nonce cached entry must be ignored on focus
  env.store.set(
    OAUTH_POPUP_STORAGE_KEY,
    JSON.stringify({
      type: 'auth-popup-result',
      nonce: 'nonce_wrong_999',
      ok: true,
      returnTo: '/settings',
      ts: Date.now(),
    }),
  );
  env.emitFocus();
  await new Promise((r) => setTimeout(r, 20));

  env.store.set(
    OAUTH_POPUP_STORAGE_KEY,
    JSON.stringify({
      type: 'auth-popup-result',
      nonce: 'nonce_focus_123',
      ok: true,
      returnTo: '/history',
      ts: Date.now(),
    }),
  );
  env.emitFocus();

  const outcome = await promise;
  assert.equal(outcome.ok, true);
  if (outcome.ok) {
    assert.equal(outcome.returnTo, '/history');
    assert.equal(outcome.profile.id, 'u_focus');
    assert.equal(outcome.syncVersion, 7);
  }
});

test('waitForWebAuthPopup does not cancel when only visible or only focused', async () => {
  const env = makeWaitHost();
  const popup = makePopup(true);
  let now = 1000;
  let fetchCalls = 0;
  env.setVisible('visible');
  env.setFocused(false);

  const promise = waitForWebAuthPopup({
    popup,
    nonce: 'nonce_vis_only',
    returnTo: '/profile',
    win: env.host,
    nowFn: () => now,
    pollMs: 20,
    graceMs: 20,
    coopFocusMinElapsedMs: 100,
    fetchSession: async () => {
      fetchCalls += 1;
      return {
        authenticated: false,
      };
    },
  });

  now = 2000;
  env.emitVisibility();
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(fetchCalls, 0, 'Must not probe/cancel while unfocused');

  env.setVisible('hidden');
  env.setFocused(true);
  env.emitFocus();
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(fetchCalls, 0, 'Must not probe/cancel while hidden');

  // Complete cleanly once user actually returns with cached error (or auth)
  env.setVisible('visible');
  env.setFocused(true);
  env.store.set(
    OAUTH_POPUP_STORAGE_KEY,
    JSON.stringify({
      type: 'auth-popup-result',
      nonce: 'nonce_vis_only',
      ok: false,
      error: 'AccessDenied',
      returnTo: '/profile',
      ts: now,
    }),
  );
  env.emitFocus();

  const outcome = await promise;
  assert.equal(outcome.ok, false);
  if (!outcome.ok) {
    assert.equal(outcome.code, 'cancelled');
  }
  assert.equal(fetchCalls, 0);
});

test('waitForWebAuthPopup accepts same-origin window message events and rejects cross-origin ones', async () => {
  const env = makeWaitHost();
  const messageHost = {
    ...env.host,
    location: { origin: 'https://sheepshead.me' },
  };
  const winListeners = new Map<string, ((event: unknown) => void)[]>();
  messageHost.addEventListener = (type, fn) => {
    const list = winListeners.get(type) ?? [];
    list.push(fn);
    winListeners.set(type, list);
  };
  messageHost.removeEventListener = (type, fn) => {
    winListeners.set(
      type,
      (winListeners.get(type) ?? []).filter((item) => item !== fn),
    );
  };

  const promise = waitForWebAuthPopup({
    popup: makePopup(false),
    nonce: 'nonce_msg_1234',
    returnTo: '/profile',
    win: messageHost,
    pollMs: 50,
    fetchSession: async () => ({
      authenticated: true,
      profile: makeProfile('u_msg'),
      syncVersion: 9,
    }),
  });

  // Cross-origin message must be ignored
  for (const fn of winListeners.get('message') ?? []) {
    fn({
      origin: 'https://evil.example.com',
      data: {
        type: 'auth-popup-result',
        nonce: 'nonce_msg_1234',
        ok: true,
        returnTo: '/settings',
        ts: Date.now(),
      },
    });
  }
  await new Promise((r) => setTimeout(r, 20));

  for (const fn of winListeners.get('message') ?? []) {
    fn({
      origin: 'https://sheepshead.me',
      data: {
        type: 'auth-popup-result',
        nonce: 'nonce_msg_1234',
        ok: true,
        returnTo: '/multiplayer',
        ts: Date.now(),
      },
    });
  }

  const outcome = await promise;
  assert.equal(outcome.ok, true);
  if (outcome.ok) {
    assert.equal(outcome.returnTo, '/multiplayer');
    assert.equal(outcome.profile.id, 'u_msg');
  }
  assert.equal((winListeners.get('message') ?? []).length, 0);
});

test('waitForWebAuthPopup cancels cleanly when popup closes unauthenticated after grace period', async () => {
  const env = makeWaitHost();
  const popup = makePopup(true);
  let now = 1000;

  const promise = waitForWebAuthPopup({
    popup,
    nonce: 'nonce_cancel_1',
    returnTo: '/profile',
    win: env.host,
    nowFn: () => now,
    pollMs: 20,
    graceMs: 25,
    coopFocusMinElapsedMs: 100,
    fetchSession: async () => ({ authenticated: false }),
  });

  now = 1500;
  const outcome = await promise;
  assert.deepEqual(outcome, {
    ok: false,
    code: 'cancelled',
    error: 'Sign-in was cancelled.',
  });
});

test('waitForWebAuthPopup returns expired on timeout and server error when ok message has no session', async () => {
  const env1 = makeWaitHost();
  const timeoutOutcome = await waitForWebAuthPopup({
    popup: makePopup(false),
    nonce: 'nonce_timeout_1',
    returnTo: '/profile',
    win: env1.host,
    pollMs: 20,
    timeoutMs: 35,
    fetchSession: async () => ({ authenticated: false }),
  });
  assert.equal(timeoutOutcome.ok, false);
  if (!timeoutOutcome.ok) {
    assert.equal(timeoutOutcome.code, 'expired');
    assert.equal(timeoutOutcome.error, 'Sign-in timed out. Please try again.');
  }

  const envNet = makeWaitHost();
  const pNet = waitForWebAuthPopup({
    popup: makePopup(false),
    nonce: 'nonce_neterr_1',
    returnTo: '/profile',
    win: envNet.host,
    pollMs: 50,
    fetchSession: async () => {
      throw new Error('offline');
    },
  });
  envNet.emitBroadcast({
    type: 'auth-popup-result',
    nonce: 'nonce_neterr_1',
    ok: true,
    returnTo: '/profile',
    ts: Date.now(),
  });
  const netOutcome = await pNet;
  assert.deepEqual(netOutcome, {
    ok: false,
    code: 'network',
    error: 'Could not verify your sign-in session. Please try again.',
  });

  const env2 = makeWaitHost();
  const p2 = waitForWebAuthPopup({
    popup: makePopup(false),
    nonce: 'nonce_nosess_1',
    returnTo: '/profile',
    win: env2.host,
    pollMs: 50,
    fetchSession: async () => ({ authenticated: false }),
  });
  env2.emitBroadcast({
    type: 'auth-popup-result',
    nonce: 'nonce_nosess_1',
    ok: true,
    returnTo: '/profile',
    ts: Date.now(),
  });
  const noSessOutcome = await p2;
  assert.equal(noSessOutcome.ok, false);
  if (!noSessOutcome.ok) assert.equal(noSessOutcome.code, 'server');
});

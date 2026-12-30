import assert from 'node:assert/strict';
import test from 'node:test';
import { startMockKeycloakIdp } from '../../scripts/mock-keycloak-idp.mjs';
import { createAuthJsStoreAdapter } from '../authAdapter.mjs';
import { createAuthServer } from '../authServer.mjs';
import { createMemoryStore } from '../firestoreStore.mjs';

const silentLogger = {
  emit() {},
  debug() {},
  info() {},
  warn() {},
  error() {},
  critical() {},
};

function mergeSetCookies(jar, setCookies) {
  for (const sc of setCookies) {
    const first = sc.split(';')[0];
    const eq = first.indexOf('=');
    if (eq > 0) {
      const k = first.slice(0, eq).trim();
      const v = first.slice(eq + 1).trim();
      if (/Max-Age=0\b/i.test(sc) || v === '') {
        jar.delete(k);
      } else {
        jar.set(k, v);
      }
    }
  }
}

function cookieHeader(jar) {
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

test('Auth.js Express server supports providers, csrf, full Keycloak OIDC PKCE flow, profile sync, logout-others, and erasure', async () => {
  const idp = await startMockKeycloakIdp({ host: '127.0.0.1', port: 0 });
  const store = createMemoryStore();
  const authAdapter = createAuthJsStoreAdapter(store);
  const server = createAuthServer({
    store,
    authAdapter,
    authSecret: 'integration-test-secret-0123456789abcdef0123456789abcdef',
    googleClientId: 'test-google-id',
    googleClientSecret: 'test-google-secret',
    appleClientId: 'com.sheepsheadfold.test',
    appleClientSecret: 'test-apple-secret',
    keycloak: {
      clientId: idp.clientId,
      clientSecret: idp.clientSecret,
      issuer: idp.issuer,
    },
    allowKeycloakTestProvider: true,
    secureCookie: false,
    logger: silentLogger,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Public config & readiness
    const cfg = await (await fetch(`${baseUrl}/api/auth/config`)).json();
    assert.equal(cfg.ok, true);
    assert.equal(cfg.authEngine, 'authjs');
    assert.equal(cfg.oauthConfigured, true);
    assert.deepEqual(cfg.providers, { google: true, apple: true, keycloak: true });

    const ready = await (await fetch(`${baseUrl}/api/ready`)).json();
    assert.equal(ready.ok, true);
    assert.equal(ready.authEngine, 'authjs');

    // 2. Auth.js providers, csrf, session, and app /api/auth/me
    const providers = await (await fetch(`${baseUrl}/api/auth/providers`)).json();
    assert.ok(providers.google);
    assert.ok(providers.apple);
    assert.ok(providers.keycloak);

    const jar = new Map();
    const csrfResp = await fetch(`${baseUrl}/api/auth/csrf`);
    assert.equal(csrfResp.status, 200);
    assert.match(csrfResp.headers.get('cache-control') || '', /no-store/);
    mergeSetCookies(jar, csrfResp.headers.getSetCookie());
    const { csrfToken } = await csrfResp.json();
    assert.ok(csrfToken);

    const unauthSess = await (await fetch(`${baseUrl}/api/auth/session`)).json();
    assert.equal(unauthSess, null);
    const unauthMe = await (await fetch(`${baseUrl}/api/auth/me`)).json();
    assert.deepEqual(unauthMe, { authenticated: false });

    // 3. Initiate Keycloak sign-in via Auth.js POST with X-Auth-Return-Redirect
    const signInResp = await fetch(`${baseUrl}/api/auth/signin/keycloak`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Auth-Return-Redirect': '1',
        Cookie: cookieHeader(jar),
      },
      body: new URLSearchParams({
        csrfToken,
        callbackUrl: `${baseUrl}/profile`,
      }).toString(),
    });
    assert.equal(signInResp.status, 200);
    mergeSetCookies(jar, signInResp.headers.getSetCookie());
    const signInData = await signInResp.json();
    assert.ok(signInData.url.startsWith(`${idp.issuer}/protocol/openid-connect/auth`));

    // 4. Follow redirect to mock Keycloak login form and submit bob's credentials
    const kcFormHtml = await (await fetch(signInData.url)).text();
    const reqIdMatch = /name="reqId"\s+value="([^"]+)"/.exec(kcFormHtml);
    assert.ok(reqIdMatch);
    const kcLoginResp = await fetch(`${idp.issuer}/protocol/openid-connect/login`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        reqId: reqIdMatch[1],
        username: 'bob',
        password: 'sheepshead-test-pass',
      }).toString(),
    });
    assert.equal(kcLoginResp.status, 302);
    const callbackUrl = kcLoginResp.headers.get('location');
    assert.ok(callbackUrl.startsWith(`${baseUrl}/api/auth/callback/keycloak`));

    // 5. Complete Auth.js OIDC callback (verifies state, PKCE, RS256 id_token, nonce, and creates DB session)
    const cbResp = await fetch(callbackUrl, {
      redirect: 'manual',
      headers: { Cookie: cookieHeader(jar) },
    });
    assert.equal(cbResp.status, 302);
    mergeSetCookies(jar, cbResp.headers.getSetCookie());
    assert.equal(cbResp.headers.get('location'), `${baseUrl}/profile`);

    // 6. Verify Auth.js session & hydrated /api/auth/me profile
    const sess = await (
      await fetch(`${baseUrl}/api/auth/session`, { headers: { Cookie: cookieHeader(jar) } })
    ).json();
    assert.equal(sess?.user?.email, 'bob@sheepshead.test');

    const me = await (
      await fetch(`${baseUrl}/api/auth/me?includeState=1`, { headers: { Cookie: cookieHeader(jar) } })
    ).json();
    assert.equal(me.authenticated, true);
    assert.equal(me.profile.email, 'bob@sheepshead.test');
    assert.equal(me.profile.linkedAccounts[0].provider, 'keycloak');
    const userId = me.profile.id;

    // 7. Update profile with optimistic concurrency & verify stats regression guard
    const put1 = await fetch(`${baseUrl}/api/profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SheepsheadFold',
        Cookie: cookieHeader(jar),
      },
      body: JSON.stringify({
        expectedSyncVersion: me.profile.syncVersion,
        displayName: 'BobS',
        stats: { handsPlayed: 5, handsWon: 3 },
      }),
    });
    assert.equal(put1.status, 200);
    const put1Data = await put1.json();
    assert.equal(put1Data.profile.displayName, 'BobS');
    assert.equal(put1Data.profile.stats.handsPlayed, 5);

    const conflict = await fetch(`${baseUrl}/api/profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SheepsheadFold',
        Cookie: cookieHeader(jar),
      },
      body: JSON.stringify({ expectedSyncVersion: 1, displayName: 'Stale' }),
    });
    assert.equal(conflict.status, 409);

    // Cross-profile header scope mismatch -> 403
    const crossScope = await fetch(`${baseUrl}/api/profile`, {
      headers: {
        'X-Sheepshead-Profile-Id': 'other-user-123456',
        Cookie: cookieHeader(jar),
      },
    });
    assert.equal(crossScope.status, 403);

    // 8. Logout-others revokes extra DB sessions while preserving current session
    await authAdapter.createSession({
      sessionToken: 'second-device-token',
      userId,
      expires: new Date(Date.now() + 3600_000),
    });
    const logoutOthers = await fetch(`${baseUrl}/api/auth/logout-others`, {
      method: 'POST',
      headers: {
        'X-Requested-With': 'SheepsheadFold',
        Cookie: cookieHeader(jar),
      },
    });
    assert.equal(logoutOthers.status, 200);
    assert.equal((await logoutOthers.json()).revokedCount, 1);
    assert.equal(await authAdapter.getSessionAndUser('second-device-token'), null);

    // 9. Logout clears cookies, emits Clear-Site-Data, and revokes session
    const logoutResp = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: {
        'X-Requested-With': 'SheepsheadFold',
        Cookie: cookieHeader(jar),
      },
    });
    assert.equal(logoutResp.status, 200);
    assert.equal(logoutResp.headers.get('clear-site-data'), '"cookies", "cache"');
    const afterLogout = await fetch(`${baseUrl}/api/profile`, {
      headers: { Cookie: cookieHeader(jar) },
    });
    assert.equal(afterLogout.status, 401);

    // 10. Right-to-erasure via Bearer Auth.js session token
    await authAdapter.createSession({
      sessionToken: 'native-bearer-tok-0123456789abcdef',
      userId,
      expires: new Date(Date.now() + 3600_000),
    });
    const delResp = await fetch(`${baseUrl}/api/profile`, {
      method: 'DELETE',
      headers: {
        Authorization: 'Bearer native-bearer-tok-0123456789abcdef',
      },
    });
    assert.equal(delResp.status, 200);
    assert.deepEqual(await delResp.json(), { deleted: true });
    assert.equal(await authAdapter.getUser(userId), null);
    assert.equal(await store.getUser(userId), null);
  } finally {
    server.close();
    await idp.close();
  }
});

test('Auth.js native-start -> native-complete -> native-exchange single-use ticket flow', async () => {
  const idp = await startMockKeycloakIdp({ host: '127.0.0.1', port: 0 });
  const store = createMemoryStore();
  const server = createAuthServer({
    store,
    authSecret: 'native-test-secret-0123456789abcdef0123456789abcdef',
    keycloak: {
      clientId: idp.clientId,
      clientSecret: idp.clientSecret,
      issuer: idp.issuer,
    },
    allowKeycloakTestProvider: true,
    secureCookie: false,
    logger: silentLogger,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const badStart = await fetch(`${baseUrl}/api/auth/native-start?provider=nope`);
    assert.equal(badStart.status, 400);

    const jar = new Map();
    const startResp = await fetch(
      `${baseUrl}/api/auth/native-start?provider=keycloak&returnTo=/multiplayer`,
      { redirect: 'manual' },
    );
    assert.equal(startResp.status, 302);
    mergeSetCookies(jar, startResp.headers.getSetCookie());
    const authUrl = startResp.headers.get('location');
    assert.ok(authUrl.startsWith(`${idp.issuer}/protocol/openid-connect/auth`));

    const kcFormHtml = await (await fetch(authUrl)).text();
    const reqId = /name="reqId"\s+value="([^"]+)"/.exec(kcFormHtml)[1];
    const kcLogin = await fetch(`${idp.issuer}/protocol/openid-connect/login`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        reqId,
        username: 'alice',
        password: 'sheepshead-test-pass',
      }).toString(),
    });
    const cbResp = await fetch(kcLogin.headers.get('location'), {
      redirect: 'manual',
      headers: { Cookie: cookieHeader(jar) },
    });
    assert.equal(cbResp.status, 302);
    mergeSetCookies(jar, cbResp.headers.getSetCookie());

    const completeResp = await fetch(cbResp.headers.get('location'), {
      redirect: 'manual',
      headers: { Cookie: cookieHeader(jar) },
    });
    assert.equal(completeResp.status, 302);
    const appRedirect = completeResp.headers.get('location');
    assert.ok(appRedirect.startsWith('sheepshead://auth/callback?'));
    const ticket = new URL(appRedirect).searchParams.get('ticket');
    assert.ok(ticket);

    // Exchange once -> 200 with Bearer token
    const ex1 = await fetch(`${baseUrl}/api/auth/native-exchange`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SheepsheadFold',
      },
      body: JSON.stringify({ ticket }),
    });
    assert.equal(ex1.status, 200);
    const exData = await ex1.json();
    assert.equal(exData.authenticated, true);
    assert.equal(exData.returnTo, '/multiplayer');
    assert.ok(exData.sessionToken);

    // Replay same ticket -> 401
    const ex2 = await fetch(`${baseUrl}/api/auth/native-exchange`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SheepsheadFold',
      },
      body: JSON.stringify({ ticket }),
    });
    assert.equal(ex2.status, 401);
  } finally {
    server.close();
    await idp.close();
  }
});

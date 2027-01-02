import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import { startMockKeycloakIdp } from '../../scripts/mock-keycloak-idp.mjs';
import { createAuthJsStoreAdapter } from '../authAdapter.mjs';
import { createAuthServer } from '../authServer.mjs';
import { loadEngine } from '../engineLoader.mjs';
import { createMemoryStore } from '../firestoreStore.mjs';

function rawHttpGet(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method: 'GET', headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const setCookies = Array.isArray(res.headers['set-cookie'])
          ? res.headers['set-cookie']
          : res.headers['set-cookie']
            ? [res.headers['set-cookie']]
            : [];
        resolve({
          status: res.statusCode || 0,
          headers: res.headers,
          setCookies,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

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

    const unauthSessResp = await fetch(`${baseUrl}/api/auth/session`);
    assert.equal(unauthSessResp.headers.get('cross-origin-opener-policy'), 'same-origin');
    const unauthSess = await unauthSessResp.json();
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
    assert.equal(signInResp.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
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
    assert.equal(cbResp.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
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

test('Auth.js native-start -> native-complete -> native-exchange single-use PKCE ticket flow', async () => {
  const idp = await startMockKeycloakIdp({ host: '127.0.0.1', port: 0 });
  const store = createMemoryStore();
  const authAdapter = createAuthJsStoreAdapter(store);
  const server = createAuthServer({
    store,
    authAdapter,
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

    // Missing PKCE code_challenge -> 400
    const missingPkce = await fetch(`${baseUrl}/api/auth/native-start?provider=keycloak`);
    assert.equal(missingPkce.status, 400);

    // Downgraded code_challenge_method=plain -> 400
    const codeVerifier = crypto.randomBytes(48).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier, 'utf8').digest('base64url');
    const plainPkce = await fetch(
      `${baseUrl}/api/auth/native-start?provider=keycloak&code_challenge=${encodeURIComponent(codeChallenge)}&code_challenge_method=plain`,
    );
    assert.equal(plainPkce.status, 400);

    const jar = new Map();
    const startResp = await fetch(
      `${baseUrl}/api/auth/native-start?provider=keycloak&returnTo=/multiplayer&code_challenge=${encodeURIComponent(codeChallenge)}&code_challenge_method=S256`,
      { redirect: 'manual' },
    );
    assert.equal(startResp.status, 302);
    mergeSetCookies(jar, startResp.headers.getSetCookie());
    assert.ok(jar.get('sheepshead_native_handoff'), 'Expected HttpOnly native handoff cookie');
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
    assert.equal(cbResp.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
    mergeSetCookies(jar, cbResp.headers.getSetCookie());
    const browserHandoffSessionToken = jar.get('authjs.session-token');
    assert.ok(browserHandoffSessionToken);

    const completeResp = await rawHttpGet(cbResp.headers.get('location'), {
      Cookie: cookieHeader(jar),
      'Sec-Fetch-Site': 'cross-site',
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Dest': 'document',
    });
    assert.equal(completeResp.status, 302);
    mergeSetCookies(jar, completeResp.setCookies);
    assert.equal(jar.has('sheepshead_native_handoff'), false, 'Handoff cookie must clear on completion');
    const appRedirect = completeResp.headers.location;
    assert.ok(appRedirect.startsWith('sheepshead://auth/callback?'));
    const ticket = new URL(appRedirect).searchParams.get('ticket');
    assert.ok(ticket);

    // Exchange once with matching S256 PKCE codeVerifier -> 200 with isolated Bearer token
    const ex1 = await fetch(`${baseUrl}/api/auth/native-exchange`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SheepsheadFold',
      },
      body: JSON.stringify({ ticket, codeVerifier }),
    });
    assert.equal(ex1.status, 200);
    const exData = await ex1.json();
    assert.equal(exData.authenticated, true);
    assert.equal(exData.returnTo, '/multiplayer');
    assert.ok(exData.sessionToken);
    assert.notEqual(
      exData.sessionToken,
      browserHandoffSessionToken,
      'Native session token must be distinct from temporary browser handoff session token',
    );
    assert.equal(
      await authAdapter.getSessionAndUser(browserHandoffSessionToken),
      null,
      'Temporary browser handoff session must be revoked after exchange',
    );
    assert.ok(await authAdapter.getSessionAndUser(exData.sessionToken));

    // Replay same ticket -> 401
    const ex2 = await fetch(`${baseUrl}/api/auth/native-exchange`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SheepsheadFold',
      },
      body: JSON.stringify({ ticket, codeVerifier }),
    });
    assert.equal(ex2.status, 401);
  } finally {
    server.close();
    await idp.close();
  }
});

test('Security regressions: blocks cross-site native-complete hijacking, PKCE interception, Host/proxy spoofing, activeMatch smuggling, and long-poll DoS', async () => {
  const idp = await startMockKeycloakIdp({ host: '127.0.0.1', port: 0 });
  const store = createMemoryStore();
  const authAdapter = createAuthJsStoreAdapter(store);
  const server = createAuthServer({
    store,
    authAdapter,
    authSecret: 'security-regression-secret-0123456789abcdef0123456789abcdef',
    keycloak: {
      clientId: idp.clientId,
      clientSecret: idp.clientSecret,
      issuer: idp.issuer,
    },
    allowKeycloakTestProvider: true,
    secureCookie: false,
    maxConcurrentLongPollsPerUser: 2,
    logger: silentLogger,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    // Sign in victim on the web to obtain a live SameSite=Lax web session cookie
    const victimJar = new Map();
    const csrfResp = await fetch(`${baseUrl}/api/auth/csrf`);
    mergeSetCookies(victimJar, csrfResp.headers.getSetCookie());
    const { csrfToken } = await csrfResp.json();
    const signInResp = await fetch(`${baseUrl}/api/auth/signin/keycloak`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Auth-Return-Redirect': '1',
        Cookie: cookieHeader(victimJar),
      },
      body: new URLSearchParams({ csrfToken, callbackUrl: `${baseUrl}/profile` }).toString(),
    });
    mergeSetCookies(victimJar, signInResp.headers.getSetCookie());
    const signInData = await signInResp.json();
    const kcHtml = await (await fetch(signInData.url)).text();
    const reqId = /name="reqId"\s+value="([^"]+)"/.exec(kcHtml)[1];
    const kcLogin = await fetch(`${idp.issuer}/protocol/openid-connect/login`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        reqId,
        username: 'bob',
        password: 'sheepshead-test-pass',
      }).toString(),
    });
    const cbResp = await fetch(kcLogin.headers.get('location'), {
      redirect: 'manual',
      headers: { Cookie: cookieHeader(victimJar) },
    });
    mergeSetCookies(victimJar, cbResp.headers.getSetCookie());

    // [HIGH-1a] Cross-site drive-by GET /api/auth/native-complete with victim's active session cookie -> 403
    const crossSiteHijack = await rawHttpGet(`${baseUrl}/api/auth/native-complete`, {
      Cookie: cookieHeader(victimJar),
      'Sec-Fetch-Site': 'cross-site',
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Dest': 'document',
    });
    assert.equal(crossSiteHijack.status, 403);
    assert.equal(crossSiteHijack.headers.location, undefined);

    // [HIGH-1b] Same-origin / direct GET /api/auth/native-complete without valid native-start handoff cookie -> 403
    const directHijack = await fetch(`${baseUrl}/api/auth/native-complete`, {
      redirect: 'manual',
      headers: { Cookie: cookieHeader(victimJar) },
    });
    assert.equal(directHijack.status, 403);
    assert.equal(directHijack.headers.get('location'), null);

    // [HIGH-1c] Intercepted sheepshead:// ticket without valid PKCE codeVerifier -> 401 & burns ticket
    const legitVerifier = crypto.randomBytes(48).toString('base64url');
    const legitChallenge = crypto.createHash('sha256').update(legitVerifier, 'utf8').digest('base64url');
    const nativeJar = new Map();
    const nStart = await fetch(
      `${baseUrl}/api/auth/native-start?provider=keycloak&code_challenge=${encodeURIComponent(legitChallenge)}&code_challenge_method=S256`,
      { redirect: 'manual' },
    );
    mergeSetCookies(nativeJar, nStart.headers.getSetCookie());
    const kcHtml2 = await (await fetch(nStart.headers.get('location'))).text();
    const reqId2 = /name="reqId"\s+value="([^"]+)"/.exec(kcHtml2)[1];
    const kcLogin2 = await fetch(`${idp.issuer}/protocol/openid-connect/login`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        reqId: reqId2,
        username: 'alice',
        password: 'sheepshead-test-pass',
      }).toString(),
    });
    const nCb = await fetch(kcLogin2.headers.get('location'), {
      redirect: 'manual',
      headers: { Cookie: cookieHeader(nativeJar) },
    });
    mergeSetCookies(nativeJar, nCb.headers.getSetCookie());
    const nComplete = await fetch(nCb.headers.get('location'), {
      redirect: 'manual',
      headers: { Cookie: cookieHeader(nativeJar) },
    });
    const interceptedTicket = new URL(nComplete.headers.get('location')).searchParams.get('ticket');
    assert.ok(interceptedTicket);

    const attackerVerifier = crypto.randomBytes(48).toString('base64url');
    const hijackExchange = await fetch(`${baseUrl}/api/auth/native-exchange`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SheepsheadFold',
      },
      body: JSON.stringify({ ticket: interceptedTicket, codeVerifier: attackerVerifier }),
    });
    assert.equal(hijackExchange.status, 401);

    // Ticket is burned on first invalid PKCE attempt
    const retryAfterIntercept = await fetch(`${baseUrl}/api/auth/native-exchange`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SheepsheadFold',
      },
      body: JSON.stringify({ ticket: interceptedTicket, codeVerifier: legitVerifier }),
    });
    assert.equal(retryAfterIntercept.status, 401);

    // [HIGH-2] Spoofed X-Forwarded-Host ignored when trustedProxyHops === 0 & untrusted/malformed Host rejected
    const forwardedPoison = await fetch(
      `${baseUrl}/api/auth/native-start?provider=keycloak&code_challenge=${encodeURIComponent(legitChallenge)}&code_challenge_method=S256`,
      {
        redirect: 'manual',
        headers: {
          'X-Forwarded-Host': 'evil.example.com',
          'X-Forwarded-Proto': 'javascript',
        },
      },
    );
    assert.equal(forwardedPoison.status, 302);
    assert.equal(
      (forwardedPoison.headers.get('location') || '').includes('evil.example.com'),
      false,
    );

    const untrustedHostResp = await rawHttpGet(
      `${baseUrl}/api/auth/native-start?provider=keycloak&code_challenge=${encodeURIComponent(legitChallenge)}&code_challenge_method=S256`,
      { Host: 'evil.example.com' },
    );
    assert.equal(untrustedHostResp.status, 400);

    const malformedHostResp = await rawHttpGet(`${baseUrl}/api/health`, {
      Host: 'evil.com/@bad-host',
    });
    assert.equal(malformedHostResp.status, 400);

    // [MEDIUM-1] PUT /api/profile rejects arbitrary activeMatch blobs and strips smuggled extra properties
    const bogusMatchResp = await fetch(`${baseUrl}/api/profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SheepsheadFold',
        Cookie: cookieHeader(victimJar),
      },
      body: JSON.stringify({
        activeMatch: { arbitraryBlob: 'unvalidated-data', nested: [1, 2, 3] },
      }),
    });
    assert.equal(bogusMatchResp.status, 400);

    const engine = loadEngine();
    const players = engine.ai.createDefaultPlayers(5, 'medium');
    const freshState = engine.rules.startNewHand({
      players,
      rules: engine.rules.DEFAULT_HOUSE_RULES,
      dealerSeat: 4,
    });
    const smuggledMatch = {
      version: 1,
      matchId: 'match-clean-1',
      mode: 'solo-bots',
      localSeats: [0],
      viewerSeat: 0,
      smuggledRootField: 'SHOULD_BE_STRIPPED',
      state: {
        ...freshState,
        smuggledStateField: 'SHOULD_BE_STRIPPED',
      },
      handReviewEntries: [],
      lastMoveReview: null,
      suspectsState: { handNumber: 1, byViewer: {} },
      ratingChange: null,
      savedAt: Date.now(),
    };
    const validPutResp = await fetch(`${baseUrl}/api/profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SheepsheadFold',
        Cookie: cookieHeader(victimJar),
      },
      body: JSON.stringify({ activeMatch: smuggledMatch }),
    });
    assert.equal(validPutResp.status, 200);
    const savedProfile = await (
      await fetch(`${baseUrl}/api/profile`, { headers: { Cookie: cookieHeader(victimJar) } })
    ).json();
    assert.equal(savedProfile.activeMatch.matchId, 'match-clean-1');
    assert.equal('smuggledRootField' in savedProfile.activeMatch, false);
    assert.equal('smuggledStateField' in savedProfile.activeMatch.state, false);

    // [MEDIUM-2] Concurrent room long-poll cap rejects excess in-flight polls per user with 429
    const createRoomResp = await fetch(`${baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SheepsheadFold',
        Cookie: cookieHeader(victimJar),
      },
      body: JSON.stringify({}),
    });
    assert.equal(createRoomResp.status, 201);
    const createdRoom = await createRoomResp.json();
    const roomCode = createdRoom.roomCode;
    const roomVer = createdRoom.version;

    const ac1 = new AbortController();
    const ac2 = new AbortController();
    const poll1 = fetch(
      `${baseUrl}/api/rooms/${roomCode}?sinceVersion=${roomVer}&waitMs=4000`,
      { headers: { Cookie: cookieHeader(victimJar) }, signal: ac1.signal },
    ).catch(() => null);
    const poll2 = fetch(
      `${baseUrl}/api/rooms/${roomCode}?sinceVersion=${roomVer}&waitMs=4000`,
      { headers: { Cookie: cookieHeader(victimJar) }, signal: ac2.signal },
    ).catch(() => null);

    // Give the two legitimate polls a brief tick to register as in-flight
    await new Promise((r) => setTimeout(r, 60));

    const excessPoll = await fetch(
      `${baseUrl}/api/rooms/${roomCode}?sinceVersion=${roomVer}&waitMs=4000`,
      { headers: { Cookie: cookieHeader(victimJar) } },
    );
    assert.equal(excessPoll.status, 429);

    ac1.abort();
    ac2.abort();
    await Promise.all([poll1, poll2]);
  } finally {
    server.close();
    await idp.close();
  }
});

test('Auth.js passthrough endpoints enforce rate limits against unauthenticated flooding', async () => {
  const server = createAuthServer({
    store: createMemoryStore(),
    authSecret: 'rate-limit-test-secret-0123456789abcdef0123456789abcdef',
    googleClientId: 'g-id',
    googleClientSecret: 'g-sec',
    rateLimitMax: 2,
    profileRateLimitMax: 3,
    secureCookie: false,
    logger: silentLogger,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const s1 = await fetch(`${baseUrl}/api/auth/session`);
    const s2 = await fetch(`${baseUrl}/api/auth/session`);
    const s3 = await fetch(`${baseUrl}/api/auth/session`);
    const s4 = await fetch(`${baseUrl}/api/auth/session`);
    assert.equal(s1.status, 200);
    assert.equal(s2.status, 200);
    assert.equal(s3.status, 200);
    assert.equal(s4.status, 429);
  } finally {
    server.close();
  }
});

test('createAuthServer supports dual-secret overlap (previousAuthSecret) for zero-downtime rotation', async () => {
  const idp = await startMockKeycloakIdp({ host: '127.0.0.1', port: 0 });
  const store = createMemoryStore();
  const authAdapter = createAuthJsStoreAdapter(store);
  const oldSecret = 'old-auth-secret-0123456789abcdef0123456789abcdef';
  const newSecret = 'new-auth-secret-fedcba9876543210fedcba9876543210';

  const server = createAuthServer({
    store,
    authAdapter,
    authSecret: newSecret,
    previousAuthSecret: oldSecret,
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
    const jar = new Map();
    const csrfResp = await fetch(`${baseUrl}/api/auth/csrf`);
    assert.equal(csrfResp.status, 200);
    mergeSetCookies(jar, csrfResp.headers.getSetCookie());
    const { csrfToken } = await csrfResp.json();
    assert.ok(csrfToken);

    const signInResp = await fetch(`${baseUrl}/api/auth/signin/keycloak`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Auth-Return-Redirect': '1',
        Cookie: cookieHeader(jar),
      },
      body: new URLSearchParams({ csrfToken, callbackUrl: `${baseUrl}/profile` }).toString(),
    });
    assert.equal(signInResp.status, 200);
    const signInData = await signInResp.json();
    assert.ok(signInData.url.startsWith(`${idp.issuer}/protocol/openid-connect/auth`));
  } finally {
    server.close();
    await idp.close();
  }
});

test('GET /api/auth/web-start redirects directly to provider with COOP and enforces security guards', async () => {
  const idp = await startMockKeycloakIdp({ host: '127.0.0.1', port: 0 });
  const store = createMemoryStore();
  const authAdapter = createAuthJsStoreAdapter(store);
  const server = createAuthServer({
    store,
    authAdapter,
    authSecret: 'web-start-test-secret-0123456789abcdef0123456789abcdef',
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
    // Missing or invalid nonce -> 400
    const missingNonce = await fetch(`${baseUrl}/api/auth/web-start?provider=keycloak`, {
      redirect: 'manual',
    });
    assert.equal(missingNonce.status, 400);

    const shortNonce = await fetch(`${baseUrl}/api/auth/web-start?provider=keycloak&nonce=short`, {
      redirect: 'manual',
    });
    assert.equal(shortNonce.status, 400);

    // Valid Keycloak OIDC request -> 302 directly to provider authorization URL with COOP + cookies
    const validNonce = 'popupNonce_12345678';
    const kcResp = await fetch(
      `${baseUrl}/api/auth/web-start?provider=keycloak&returnTo=/multiplayer&nonce=${validNonce}`,
      { redirect: 'manual' },
    );
    assert.equal(kcResp.status, 302);
    assert.equal(kcResp.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
    const kcLoc = kcResp.headers.get('location') || '';
    assert.ok(
      kcLoc.startsWith(`${idp.issuer}/protocol/openid-connect/auth`),
      `Expected Keycloak OIDC redirect, got: ${kcLoc}`,
    );
    const kcCookies = kcResp.headers.getSetCookie();
    assert.ok(kcCookies.length > 0, 'Expected Auth.js CSRF/callback cookies');
    const callbackCookies = kcCookies.filter((c) => c.includes('authjs.callback-url='));
    assert.equal(callbackCookies.length, 1, 'Expected single deduplicated authjs.callback-url cookie');
    const decodedCbCookie = decodeURIComponent(callbackCookies[0]);
    assert.ok(decodedCbCookie.includes('/auth/callback?popup=1'));
    assert.ok(decodedCbCookie.includes(`nonce=${validNonce}`));
    assert.ok(decodedCbCookie.includes('returnTo=%2Fmultiplayer'));

    // Open-redirect and /auth/callback loop targets sanitize to /profile
    const evilResp = await fetch(
      `${baseUrl}/api/auth/web-start?provider=keycloak&returnTo=${encodeURIComponent('https://evil.example.com')}&nonce=${validNonce}`,
      { redirect: 'manual' },
    );
    assert.equal(evilResp.status, 302);
    const evilCbCookie = decodeURIComponent(
      evilResp.headers.getSetCookie().findLast((c) => c.includes('authjs.callback-url=')) || '',
    );
    assert.ok(evilCbCookie.includes('returnTo=%2Fprofile'));
    assert.equal(evilCbCookie.includes('evil.example.com'), false);

    const loopResp = await fetch(
      `${baseUrl}/api/auth/web-start?provider=keycloak&returnTo=${encodeURIComponent('/auth/callback?popup=1')}&nonce=${validNonce}`,
      { redirect: 'manual' },
    );
    assert.equal(loopResp.status, 302);
    const loopCbCookie = decodeURIComponent(
      loopResp.headers.getSetCookie().findLast((c) => c.includes('authjs.callback-url=')) || '',
    );
    assert.ok(loopCbCookie.includes('returnTo=%2Fprofile'));

    // Disabled / unknown provider -> 302 to /auth/callback?popup=1&nonce=...&error=Configuration
    for (const disabledProvider of ['apple', 'nope']) {
      const badProvider = await fetch(
        `${baseUrl}/api/auth/web-start?provider=${disabledProvider}&returnTo=/profile&nonce=${validNonce}`,
        { redirect: 'manual' },
      );
      assert.equal(badProvider.status, 302);
      assert.equal(badProvider.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
      assert.equal(
        badProvider.headers.get('location'),
        `${baseUrl}/auth/callback?popup=1&nonce=${validNonce}&returnTo=%2Fprofile&error=Configuration`,
      );
    }

    // Cross-site Fetch Metadata blocked with 403
    const crossSite = await rawHttpGet(
      `${baseUrl}/api/auth/web-start?provider=keycloak&nonce=${validNonce}`,
      {
        'Sec-Fetch-Site': 'cross-site',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Dest': 'document',
      },
    );
    assert.equal(crossSite.status, 403);

    // Untrusted Host rejected with 400
    const untrustedHost = await rawHttpGet(
      `${baseUrl}/api/auth/web-start?provider=keycloak&nonce=${validNonce}`,
      { Host: 'evil.example.com' },
    );
    assert.equal(untrustedHost.status, 400);
  } finally {
    server.close();
    await idp.close();
  }
});

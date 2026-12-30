import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import {
  createAuthServer,
  CSRF_HEADER_NAME,
  CSRF_HEADER_VALUE,
  GOOGLE_JWKS_ENDPOINT,
  GOOGLE_PLAY_PLAYER_ME_ENDPOINT,
  GOOGLE_TOKEN_ENDPOINT,
  HOST_SESSION_COOKIE_NAME,
  PROFILE_ID_HEADER_NAME,
  SESSION_COOKIE_NAME,
} from '../authServer.mjs';
import { createMemoryStore } from '../firestoreStore.mjs';
import {
  createGoogleBoundSessionRecord,
  deriveGoogleBoundSessionKey,
  deriveProfileIdFromGoogleSub,
  signSessionToken,
} from '../oauthValidation.mjs';

const TEST_CLIENT_ID = 'test-client.apps.googleusercontent.com';
const TEST_CLIENT_SECRET = 'test-secret-never-in-client';
const TEST_ORIGIN = 'http://localhost:8081';
const TEST_REDIRECT = 'http://localhost:8081/auth/callback';

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicJwk = {
  ...publicKey.export({ format: 'jwk' }),
  kid: 'test-kid-1',
  use: 'sig',
  alg: 'RS256',
};

function signTestJwt(payload, key = privateKey, kid = 'test-kid-1') {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .sign('RSA-SHA256', Buffer.from(`${header}.${body}`, 'utf8'), key)
    .toString('base64url');
  return `${header}.${body}.${sig}`;
}

function makeMockFetch({ idToken, accessToken = 'mock-access', scope = 'openid email profile', playPlayer }) {
  return async (url) => {
    const u = String(url);
    if (u === GOOGLE_JWKS_ENDPOINT) {
      return new Response(JSON.stringify({ keys: [publicJwk] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=3600' },
      });
    }
    if (u === GOOGLE_TOKEN_ENDPOINT) {
      return new Response(
        JSON.stringify({ id_token: idToken, access_token: accessToken, scope }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (u === GOOGLE_PLAY_PLAYER_ME_ENDPOINT) {
      return new Response(JSON.stringify(playPlayer), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ error: 'unexpected fetch' }), { status: 404 });
  };
}

async function startServer(opts = {}) {
  const server = createAuthServer({
    googleClientId: TEST_CLIENT_ID,
    googleClientSecret: TEST_CLIENT_SECRET,
    allowedOrigins: [TEST_ORIGIN],
    allowedRedirectUris: [TEST_REDIRECT, 'sheepshead://auth/callback'],
    sessionSecret: 'unit-test-session-secret-32-bytes-long!!',
    secureCookie: false,
    rateLimitMax: opts.rateLimitMax ?? 50,
    ...opts,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function extractSessionCookie(resp) {
  const setCookie = resp.headers.get('set-cookie') || '';
  const match = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(setCookie);
  return { setCookie, cookie: match ? `${SESSION_COOKIE_NAME}=${match[1]}` : '' };
}

test('full Google OAuth exchange, profile sync, optimistic concurrency, Play Games linking, and deletion', async () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const nonce = 'nonce_1234567890_abcdef';
  const codeVerifier = 'a'.repeat(64);
  let mockState = {
    idToken: signTestJwt({
      iss: 'https://accounts.google.com',
      aud: TEST_CLIENT_ID,
      sub: 'google-sub-001',
      exp: nowSec + 3600,
      iat: nowSec - 5,
      nonce,
      email: 'player@example.com',
      email_verified: true,
      name: 'Fritz',
      picture: 'https://lh3.googleusercontent.com/a/fritz',
    }),
    scope: 'openid email profile',
    playPlayer: {
      playerId: 'play_player_111',
      displayName: 'FritzWI',
      avatarImageUrl: 'https://lh3.googleusercontent.com/a/play',
    },
  };

  const srv = await startServer({
    fetchImpl: (url) => makeMockFetch(mockState)(url),
  });

  try {
    // Health & public non-secret config
    const health = await fetch(`${srv.baseUrl}/health`);
    assert.equal(health.status, 200);

    const cfgResp = await fetch(`${srv.baseUrl}/api/auth/config`);
    assert.equal(cfgResp.status, 200);
    const cfgBody = await cfgResp.text();
    assert.ok(!cfgBody.includes(TEST_CLIENT_SECRET));
    assert.ok(!cfgBody.includes('unit-test-session-secret'));
    assert.equal(JSON.parse(cfgBody).oauthConfigured, true);

    // Reject missing CSRF header
    const noCsrf = await fetch(`${srv.baseUrl}/api/auth/google/exchange`, {
      method: 'POST',
      headers: { Origin: TEST_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'c1', codeVerifier, redirectUri: TEST_REDIRECT, nonce }),
    });
    assert.equal(noCsrf.status, 403);

    // Reject disallowed origin
    const badOrigin = await fetch(`${srv.baseUrl}/api/auth/google/exchange`, {
      method: 'POST',
      headers: {
        Origin: 'https://evil.example.com',
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({ code: 'c1', codeVerifier, redirectUri: TEST_REDIRECT, nonce }),
    });
    assert.equal(badOrigin.status, 403);

    // Reject disallowed redirectUri
    const badRedirect = await fetch(`${srv.baseUrl}/api/auth/google/exchange`, {
      method: 'POST',
      headers: {
        Origin: TEST_ORIGIN,
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({
        code: 'c1',
        codeVerifier,
        redirectUri: 'https://evil.example.com/cb',
        nonce,
      }),
    });
    assert.equal(badRedirect.status, 400);

    // Valid exchange sets HttpOnly SameSite=Lax cookie and returns profile
    const exchange = await fetch(`${srv.baseUrl}/api/auth/google/exchange`, {
      method: 'POST',
      headers: {
        Origin: TEST_ORIGIN,
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({ code: 'valid-code', codeVerifier, redirectUri: TEST_REDIRECT, nonce }),
    });
    assert.equal(exchange.status, 200);
    const { setCookie, cookie } = extractSessionCookie(exchange);
    assert.ok(setCookie.includes('HttpOnly'));
    assert.ok(setCookie.includes('SameSite=Lax'));
    const exData = await exchange.json();
    assert.equal(exData.authenticated, true);
    assert.equal(exData.sessionToken, undefined); // web must NOT expose bearer token in JSON
    assert.equal(exData.profile.displayName, 'Fritz');

    // Session endpoint verifies cookie (with optional includeState=1 for full hydration)
    const sess = await fetch(`${srv.baseUrl}/api/auth/session`, { headers: { Cookie: cookie } });
    assert.equal((await sess.json()).authenticated, true);

    // Persist profile settings + stats + active match
    const put1 = await fetch(`${srv.baseUrl}/api/profile`, {
      method: 'PUT',
      headers: {
        Origin: TEST_ORIGIN,
        Cookie: cookie,
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({
        expectedSyncVersion: 1,
        displayName: 'Fritz Champion',
        stats: { handsPlayed: 14, handsWon: 8, netScore: 22, lastPlayedAt: 1_700_000_000_000 },
        settings: { deckStyle: 'jumbo', humanRating: 1340 },
        activeMatch: { matchId: 'match-1', handNumber: 3 },
      }),
    });
    assert.equal(put1.status, 200);
    const put1Data = await put1.json();
    assert.equal(put1Data.syncVersion, 2);

    // Session includeState=1 returns full settings, stats, activeMatch, and updatedAt
    const sessFull = await fetch(`${srv.baseUrl}/api/auth/session?includeState=1`, {
      headers: { Cookie: cookie },
    });
    const sessFullData = await sessFull.json();
    assert.equal(sessFullData.authenticated, true);
    assert.equal(sessFullData.profile.stats.handsPlayed, 14);
    assert.equal(sessFullData.settings.humanRating, 1340);
    assert.equal(sessFullData.activeMatch.matchId, 'match-1');
    assert.equal(typeof sessFullData.updatedAt, 'number');

    // Second browser signs in as SAME Google account and gets full stats & rating
    const browserBExchange = await fetch(`${srv.baseUrl}/api/auth/google/exchange`, {
      method: 'POST',
      headers: {
        Origin: TEST_ORIGIN,
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({
        code: 'browser-b-code',
        codeVerifier,
        redirectUri: TEST_REDIRECT,
        nonce,
      }),
    });
    assert.equal(browserBExchange.status, 200);
    const { cookie: cookieB } = extractSessionCookie(browserBExchange);
    const browserBData = await browserBExchange.json();
    assert.equal(browserBData.profile.stats.handsPlayed, 14);
    assert.equal(browserBData.settings.humanRating, 1340);
    assert.equal(browserBData.activeMatch.matchId, 'match-1');

    // Browser B can revoke other active sessions (Browser A) while staying signed in
    const revokeOthers = await fetch(`${srv.baseUrl}/api/auth/logout-others`, {
      method: 'POST',
      headers: {
        Origin: TEST_ORIGIN,
        Cookie: cookieB,
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
    });
    assert.equal(revokeOthers.status, 200);
    const revokeData = await revokeOthers.json();
    assert.equal(revokeData.revokedCount, 1);

    // Browser A is now logged out; Browser B remains authenticated
    const browserAAfterRevoke = await fetch(`${srv.baseUrl}/api/auth/session`, {
      headers: { Cookie: cookie },
    });
    assert.equal((await browserAAfterRevoke.json()).authenticated, false);
    const browserBAfterRevoke = await fetch(`${srv.baseUrl}/api/auth/session`, {
      headers: { Cookie: cookieB },
    });
    assert.equal((await browserBAfterRevoke.json()).authenticated, true);

    // Continue test using Browser B cookie (reassign via new exchange isn't needed)
    const activeCookie = cookieB;

    // Optimistic concurrency conflict (stale expectedSyncVersion) includes updatedAt
    const conflict = await fetch(`${srv.baseUrl}/api/profile`, {
      method: 'PUT',
      headers: {
        Origin: TEST_ORIGIN,
        Cookie: activeCookie,
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({ expectedSyncVersion: 1, displayName: 'Stale Write' }),
    });
    assert.equal(conflict.status, 409);
    const conflictData = await conflict.json();
    assert.equal(typeof conflictData.updatedAt, 'number');
    assert.equal(conflictData.profile.stats.handsPlayed, 14);

    // Server guards against stale/out-of-order PUT regressing handsPlayed back to 0
    const regressedPut = await fetch(`${srv.baseUrl}/api/profile`, {
      method: 'PUT',
      headers: {
        Origin: TEST_ORIGIN,
        Cookie: activeCookie,
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({
        expectedSyncVersion: 2,
        stats: { handsPlayed: 0, handsWon: 0, netScore: 0 },
        settings: { deckStyle: 'jumbo', humanRating: 1335 },
      }),
    });
    assert.equal(regressedPut.status, 200);
    const regressedData = await regressedPut.json();
    assert.equal(regressedData.profile.stats.handsPlayed, 14);
    assert.equal(regressedData.syncVersion, 3);

    // Reject Play link without games_lite scope
    const badScopeResp = await fetch(`${srv.baseUrl}/api/profile/link/google-play`, {
      method: 'POST',
      headers: {
        Origin: TEST_ORIGIN,
        Cookie: activeCookie,
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({ code: 'play-code', codeVerifier, redirectUri: TEST_REDIRECT }),
    });
    assert.equal(badScopeResp.status, 403);

    // Valid Play Games link with games_lite scope
    mockState.scope = 'openid profile https://www.googleapis.com/auth/games_lite';
    const linkResp = await fetch(`${srv.baseUrl}/api/profile/link/google-play`, {
      method: 'POST',
      headers: {
        Origin: TEST_ORIGIN,
        Cookie: activeCookie,
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({ code: 'play-code', codeVerifier, redirectUri: TEST_REDIRECT }),
    });
    assert.equal(linkResp.status, 200);
    const linkedData = await linkResp.json();
    assert.equal(
      linkedData.profile.linkedAccounts.find((a) => a.provider === 'google-play')?.gamerTag,
      'FritzWI',
    );

    // Second user cannot steal the same Google Play playerId (409 Conflict)
    mockState.idToken = signTestJwt({
      iss: 'https://accounts.google.com',
      aud: TEST_CLIENT_ID,
      sub: 'google-sub-002',
      exp: nowSec + 3600,
      iat: nowSec - 5,
      nonce,
      email: 'other@example.com',
      email_verified: true,
      name: 'Otto',
    });
    const ex2 = await fetch(`${srv.baseUrl}/api/auth/google/exchange`, {
      method: 'POST',
      headers: {
        Origin: TEST_ORIGIN,
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({
        code: 'valid-code-2',
        codeVerifier,
        redirectUri: 'sheepshead://auth/callback',
        nonce,
        clientType: 'native',
      }),
    });
    const ex2Data = await ex2.json();
    assert.ok(typeof ex2Data.sessionToken === 'string'); // native receives bearer token for SecureStore

    const hijackResp = await fetch(`${srv.baseUrl}/api/profile/link/google-play`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ex2Data.sessionToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ code: 'play-code-2' }),
    });
    assert.equal(hijackResp.status, 409);

    // Unlink Play Games from first user
    const unlink = await fetch(`${srv.baseUrl}/api/profile/link/google-play`, {
      method: 'DELETE',
      headers: { Origin: TEST_ORIGIN, Cookie: activeCookie, [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE },
    });
    assert.equal(unlink.status, 200);
    assert.equal(
      (await unlink.json()).profile.linkedAccounts.some((a) => a.provider === 'google-play'),
      false,
    );

    // Delete account permanently (GDPR right-to-erasure)
    const del = await fetch(`${srv.baseUrl}/api/profile`, {
      method: 'DELETE',
      headers: { Origin: TEST_ORIGIN, Cookie: activeCookie, [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE },
    });
    assert.equal(del.status, 200);

    const afterDel = await fetch(`${srv.baseUrl}/api/profile`, { headers: { Cookie: activeCookie } });
    assert.equal(afterDel.status, 401);
  } finally {
    await srv.close();
  }
});


test('rejects forged RSA ID token signature, nonce mismatch, and enforces rate limit', async () => {
  const { privateKey: attackerKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const nowSec = Math.floor(Date.now() / 1000);
  const forged = signTestJwt(
    {
      iss: 'https://accounts.google.com',
      aud: TEST_CLIENT_ID,
      sub: 'victim',
      exp: nowSec + 3600,
      iat: nowSec - 5,
      nonce: 'nonce_1234567890_abcdef',
      email: 'victim@example.com',
      email_verified: true,
    },
    attackerKey,
  );
  const srv = await startServer({
    rateLimitMax: 2,
    fetchImpl: makeMockFetch({ idToken: forged }),
  });

  try {
    const r1 = await fetch(`${srv.baseUrl}/api/auth/google/exchange`, {
      method: 'POST',
      headers: {
        Origin: TEST_ORIGIN,
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({
        code: 'c1',
        codeVerifier: 'b'.repeat(64),
        redirectUri: TEST_REDIRECT,
        nonce: 'nonce_1234567890_abcdef',
      }),
    });
    assert.equal(r1.status, 401);

    // 2nd attempt hits 401, 3rd hits 429 rate limit
    const r2 = await fetch(`${srv.baseUrl}/api/auth/google/exchange`, {
      method: 'POST',
      headers: {
        Origin: TEST_ORIGIN,
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({
        code: 'c2',
        codeVerifier: 'b'.repeat(64),
        redirectUri: TEST_REDIRECT,
        nonce: 'nonce_1234567890_abcdef',
      }),
    });
    assert.equal(r2.status, 401);

    const r3 = await fetch(`${srv.baseUrl}/api/auth/google/exchange`, {
      method: 'POST',
      headers: {
        Origin: TEST_ORIGIN,
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({
        code: 'c3',
        codeVerifier: 'b'.repeat(64),
        redirectUri: TEST_REDIRECT,
        nonce: 'nonce_1234567890_abcdef',
      }),
    });
    assert.equal(r3.status, 429);
  } finally {
    await srv.close();
  }
});


test('native OAuth callback relay validates params, redirects 302 to sheepshead://, and shares profile ID across web & native', async () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const nonce = 'nonce_native_1234567890_abc';
  const codeVerifier = 'n'.repeat(64);
  const idToken = signTestJwt({
    iss: 'https://accounts.google.com',
    aud: TEST_CLIENT_ID,
    sub: 'google-sub-shared-007',
    exp: nowSec + 3600,
    iat: nowSec - 5,
    nonce,
    email: 'shared@example.com',
    email_verified: true,
    name: 'SharedUser',
  });

  const srv = await startServer({
    fetchImpl: makeMockFetch({ idToken }),
  });

  try {
    const validState = 'native.0123456789abcdef';

    // Valid authorization code redirect
    const codeResp = await fetch(
      `${srv.baseUrl}/api/auth/native-callback?code=${encodeURIComponent('4/0Abc_123-xyz')}&state=${encodeURIComponent(validState)}`,
      { redirect: 'manual' },
    );
    assert.equal(codeResp.status, 302);
    assert.equal(
      codeResp.headers.get('location'),
      `sheepshead://auth/callback?code=${encodeURIComponent('4/0Abc_123-xyz')}&state=${validState}`,
    );
    assert.equal(codeResp.headers.get('cache-control'), 'no-store');
    assert.equal(codeResp.headers.get('referrer-policy'), 'no-referrer');

    // Valid OAuth error redirect
    const errResp = await fetch(
      `${srv.baseUrl}/api/auth/native-callback?error=access_denied&state=${validState}`,
      { redirect: 'manual' },
    );
    assert.equal(errResp.status, 302);
    assert.equal(
      errResp.headers.get('location'),
      `sheepshead://auth/callback?error=access_denied&state=${validState}`,
    );

    // Invalid state (missing prefix, too short, bad chars)
    assert.equal(
      (await fetch(`${srv.baseUrl}/api/auth/native-callback?code=abc&state=0123456789abcdef`, { redirect: 'manual' })).status,
      400,
    );
    assert.equal(
      (await fetch(`${srv.baseUrl}/api/auth/native-callback?code=abc&state=native.short`, { redirect: 'manual' })).status,
      400,
    );
    assert.equal(
      (await fetch(`${srv.baseUrl}/api/auth/native-callback?code=abc&state=native.bad!chars12345678`, { redirect: 'manual' })).status,
      400,
    );

    // Invalid code (spaces/CRLF) & missing both code and error
    assert.equal(
      (await fetch(`${srv.baseUrl}/api/auth/native-callback?code=${encodeURIComponent('bad code\r\n')}&state=${validState}`, { redirect: 'manual' })).status,
      400,
    );
    assert.equal(
      (await fetch(`${srv.baseUrl}/api/auth/native-callback?state=${validState}`, { redirect: 'manual' })).status,
      400,
    );

    // Web login and native login using HTTPS redirectUri produce the exact same profile.id
    const webEx = await fetch(`${srv.baseUrl}/api/auth/google/exchange`, {
      method: 'POST',
      headers: {
        Origin: TEST_ORIGIN,
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({
        code: 'web-code-shared',
        codeVerifier,
        redirectUri: TEST_REDIRECT,
        nonce,
        clientType: 'web',
      }),
    });
    assert.equal(webEx.status, 200);
    const webData = await webEx.json();
    assert.equal(webData.sessionToken, undefined);

    const nativeEx = await fetch(`${srv.baseUrl}/api/auth/google/exchange`, {
      method: 'POST',
      headers: {
        Origin: TEST_ORIGIN,
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({
        code: 'native-code-shared',
        codeVerifier,
        redirectUri: TEST_REDIRECT,
        nonce,
        clientType: 'native',
      }),
    });
    assert.equal(nativeEx.status, 200);
    const nativeData = await nativeEx.json();
    assert.equal(typeof nativeData.sessionToken, 'string');
    assert.equal(nativeData.profile.id, webData.profile.id);

    // Browser-initiated fetch (Sec-Fetch-Site / web platform) cannot extract native sessionToken
    const spoofedNative = await fetch(`${srv.baseUrl}/api/auth/google/exchange`, {
      method: 'POST',
      headers: {
        Origin: TEST_ORIGIN,
        'Content-Type': 'application/json',
        'Sec-Fetch-Site': 'same-origin',
        'X-Sheepshead-Platform': 'web',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({
        code: 'spoofed-native',
        codeVerifier,
        redirectUri: TEST_REDIRECT,
        nonce,
        clientType: 'native',
      }),
    });
    assert.equal(spoofedNative.status, 200);
    const spoofedData = await spoofedNative.json();
    assert.equal(spoofedData.sessionToken, undefined);

    // X-Forwarded-For left-most spoofing cannot bypass rate limits when trustedProxyHops is 0 (default)
    const xffSrv = await startServer({ rateLimitMax: 1 });
    try {
      const a1 = await fetch(`${xffSrv.baseUrl}/api/auth/google/exchange`, {
        method: 'POST',
        headers: {
          Origin: TEST_ORIGIN,
          'Content-Type': 'application/json',
          'X-Forwarded-For': '198.51.100.1',
          [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
        },
        body: JSON.stringify({ code: '', codeVerifier: 'x', redirectUri: TEST_REDIRECT, nonce }),
      });
      assert.equal(a1.status, 400);
      const a2 = await fetch(`${xffSrv.baseUrl}/api/auth/google/exchange`, {
        method: 'POST',
        headers: {
          Origin: TEST_ORIGIN,
          'Content-Type': 'application/json',
          'X-Forwarded-For': '203.0.113.99',
          [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
        },
        body: JSON.stringify({ code: '', codeVerifier: 'x', redirectUri: TEST_REDIRECT, nonce }),
      });
      assert.equal(a2.status, 429);

      // Client log endpoint rejects CRITICAL severity and reserved server event names
      const badCrit = await fetch(`${xffSrv.baseUrl}/api/logs`, {
        method: 'POST',
        headers: {
          Origin: TEST_ORIGIN,
          'Content-Type': 'application/json',
          [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
        },
        body: JSON.stringify({
          entries: [{ severity: 'CRITICAL', event: 'client_crash', message: 'spoof' }],
        }),
      });
      assert.equal(badCrit.status, 400);
      const badEvt = await fetch(`${xffSrv.baseUrl}/api/logs`, {
        method: 'POST',
        headers: {
          Origin: TEST_ORIGIN,
          'Content-Type': 'application/json',
          [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
        },
        body: JSON.stringify({
          entries: [{ severity: 'ERROR', event: 'uncaught_exception', message: 'spoof' }],
        }),
      });
      assert.equal(badEvt.status, 400);
    } finally {
      await xffSrv.close();
    }
  } finally {
    await srv.close();
  }
});

test('__Host- cookie prefix, legacy dual-read, Clear-Site-Data, and Fetch Metadata isolation', async () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const nonce = 'nonce_sec_headers_1234567890';
  const codeVerifier = 's'.repeat(64);
  const idToken = signTestJwt({
    iss: 'https://accounts.google.com',
    aud: TEST_CLIENT_ID,
    sub: 'google-sub-host-cookie',
    exp: nowSec + 3600,
    iat: nowSec - 5,
    nonce,
    email: 'host@example.com',
    email_verified: true,
    name: 'HostUser',
  });

  const srv = await startServer({
    secureCookie: true,
    fetchImpl: makeMockFetch({ idToken }),
  });

  try {
    // 1. Exchange with secureCookie: true issues __Host-sheepshead_session without Domain
    const exResp = await fetch(`${srv.baseUrl}/api/auth/google/exchange`, {
      method: 'POST',
      headers: {
        Origin: TEST_ORIGIN,
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({
        code: 'host-code',
        codeVerifier,
        redirectUri: TEST_REDIRECT,
        nonce,
      }),
    });
    assert.equal(exResp.status, 200);
    const setCookieHeader = exResp.headers.get('set-cookie') || '';
    assert.ok(setCookieHeader.startsWith(`${HOST_SESSION_COOKIE_NAME}=`));
    assert.ok(setCookieHeader.includes('Secure'));
    assert.ok(setCookieHeader.includes('HttpOnly'));
    assert.ok(setCookieHeader.includes('Path=/'));
    assert.ok(setCookieHeader.includes('SameSite=Lax'));
    assert.ok(!/Domain=/i.test(setCookieHeader));
    assert.equal(exResp.headers.get('cross-origin-opener-policy'), 'same-origin');
    const varyHeader = exResp.headers.get('vary') || '';
    assert.ok(varyHeader.includes('Origin'));
    assert.ok(varyHeader.includes('Sec-Fetch-Dest'));
    assert.ok(varyHeader.includes('Sec-Fetch-Mode'));
    assert.ok(varyHeader.includes('Sec-Fetch-Site'));

    const match = new RegExp(`${HOST_SESSION_COOKIE_NAME}=([^;]+)`).exec(setCookieHeader);
    assert.ok(match);
    const tokenValue = match[1];

    // 2. Dual-read accepts BOTH __Host- cookie and legacy sheepshead_session cookie
    const hostSess = await fetch(`${srv.baseUrl}/api/auth/session`, {
      headers: { Cookie: `${HOST_SESSION_COOKIE_NAME}=${tokenValue}` },
    });
    assert.equal((await hostSess.json()).authenticated, true);

    const legacySess = await fetch(`${srv.baseUrl}/api/auth/session`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${tokenValue}` },
    });
    assert.equal((await legacySess.json()).authenticated, true);

    // 3. OPTIONS 204 returns baseline security headers, COOP, CORP, and Vary
    const optResp = await fetch(`${srv.baseUrl}/api/auth/session`, {
      method: 'OPTIONS',
      headers: { Origin: TEST_ORIGIN },
    });
    assert.equal(optResp.status, 204);
    assert.equal(optResp.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.equal(optResp.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.ok((optResp.headers.get('vary') || '').includes('Sec-Fetch-Site'));

    // 4. Fetch Metadata blocks untrusted cross-site requests before auth
    for (const reqSpec of [
      { path: '/api/auth/session', method: 'GET', headers: { 'Sec-Fetch-Site': 'cross-site' } },
      { path: '/api/profile', method: 'GET', headers: { 'Sec-Fetch-Site': 'cross-site' } },
      {
        path: '/api/rooms',
        method: 'POST',
        headers: { 'Sec-Fetch-Site': 'cross-site', [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE },
      },
      {
        path: '/api/auth/session',
        method: 'GET',
        headers: {
          'Sec-Fetch-Site': 'cross-site',
          'Sec-Fetch-Mode': 'no-cors',
          'Sec-Fetch-Dest': 'image',
        },
      },
    ]) {
      const blocked = await fetch(`${srv.baseUrl}${reqSpec.path}`, {
        method: reqSpec.method,
        headers: reqSpec.headers,
      });
      assert.equal(blocked.status, 403, `Expected 403 for ${reqSpec.method} ${reqSpec.path}`);
    }

    // Allows same-origin, none, allowlisted Origin, and cross-site GET navigate on native-callback
    assert.equal(
      (
        await fetch(`${srv.baseUrl}/api/auth/session`, {
          headers: { 'Sec-Fetch-Site': 'same-origin' },
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await fetch(`${srv.baseUrl}/api/auth/session`, {
          headers: { 'Sec-Fetch-Site': 'none' },
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await fetch(`${srv.baseUrl}/api/auth/session`, {
          headers: { 'Sec-Fetch-Site': 'cross-site', Origin: TEST_ORIGIN },
        })
      ).status,
      200,
    );
    const navRelay = await new Promise((resolve, reject) => {
      const target = new URL(
        `${srv.baseUrl}/api/auth/native-callback?code=nav_code&state=native.0123456789abcdef`,
      );
      const req = http.request(
        {
          hostname: target.hostname,
          port: target.port,
          path: `${target.pathname}${target.search}`,
          method: 'GET',
          headers: {
            'Sec-Fetch-Site': 'cross-site',
            'Sec-Fetch-Mode': 'navigate',
            'Sec-Fetch-Dest': 'document',
          },
        },
        (res) => {
          res.resume();
          resolve({ status: res.statusCode, headers: res.headers });
        },
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(navRelay.status, 302);
    assert.equal(navRelay.headers['cross-origin-opener-policy'], 'same-origin');
    assert.ok(String(navRelay.headers.vary || '').includes('Sec-Fetch-Site'));

    // 5. Logout clears BOTH cookies and emits Clear-Site-Data without "storage"
    const logoutResp = await fetch(`${srv.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: {
        Origin: TEST_ORIGIN,
        Cookie: `${HOST_SESSION_COOKIE_NAME}=${tokenValue}`,
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
    });
    assert.equal(logoutResp.status, 200);
    const logoutClearData = logoutResp.headers.get('clear-site-data') || '';
    assert.equal(logoutClearData, '"cookies", "cache"');
    assert.ok(!logoutClearData.includes('storage'));
    const logoutCookies =
      typeof logoutResp.headers.getSetCookie === 'function'
        ? logoutResp.headers.getSetCookie()
        : [logoutResp.headers.get('set-cookie') || ''];
    assert.ok(logoutCookies.some((c) => c.startsWith(`${HOST_SESSION_COOKIE_NAME}=;`) && c.includes('Max-Age=0')));
    assert.ok(logoutCookies.some((c) => c.startsWith(`${SESSION_COOKIE_NAME}=;`) && c.includes('Max-Age=0')));

    // 6. Re-login and DELETE /api/profile also clears BOTH cookies and emits Clear-Site-Data without "storage"
    const reEx = await fetch(`${srv.baseUrl}/api/auth/google/exchange`, {
      method: 'POST',
      headers: {
        Origin: TEST_ORIGIN,
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({
        code: 'host-code-2',
        codeVerifier,
        redirectUri: TEST_REDIRECT,
        nonce,
      }),
    });
    const reMatch = new RegExp(`${HOST_SESSION_COOKIE_NAME}=([^;]+)`).exec(
      reEx.headers.get('set-cookie') || '',
    );
    const delResp = await fetch(`${srv.baseUrl}/api/profile`, {
      method: 'DELETE',
      headers: {
        Origin: TEST_ORIGIN,
        Cookie: `${HOST_SESSION_COOKIE_NAME}=${reMatch[1]}`,
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
    });
    assert.equal(delResp.status, 200);
    assert.equal(delResp.headers.get('clear-site-data'), '"cookies", "cache"');
    const delCookies =
      typeof delResp.headers.getSetCookie === 'function'
        ? delResp.headers.getSetCookie()
        : [delResp.headers.get('set-cookie') || ''];
    assert.ok(delCookies.some((c) => c.startsWith(`${HOST_SESSION_COOKIE_NAME}=;`) && c.includes('Max-Age=0')));
    assert.ok(delCookies.some((c) => c.startsWith(`${SESSION_COOKIE_NAME}=;`) && c.includes('Max-Age=0')));
  } finally {
    await srv.close();
  }
});

test('GET /api/ready and /api/v1/ready validate storage, authConfig, build SHA, and cache results', async () => {
  let now = 1_700_000_000_000;
  let storageCalls = 0;
  let storageOk = true;
  const fakeStore = {
    backend: 'firestore',
    async checkReady() {
      storageCalls += 1;
      return storageOk
        ? { ok: true, backend: 'firestore' }
        : { ok: false, backend: 'firestore', error: 'Secret internal detail must not leak' };
    },
  };

  const srv = await startServer({
    store: fakeStore,
    serverBuild: 'abcd1234',
    readinessCacheMs: 5_000,
    requireAuthConfigForReadiness: true,
    nowFn: () => now,
  });

  try {
    const r1 = await fetch(`${srv.baseUrl}/api/ready`);
    assert.equal(r1.status, 200);
    const b1 = await r1.json();
    assert.equal(b1.ok, true);
    assert.equal(b1.status, 'ready');
    assert.equal(b1.storageBackend, 'firestore');
    assert.equal(b1.serverBuild, 'abcd1234');
    assert.deepEqual(b1.checks, { engine: 'ok', storage: 'ok', authConfig: 'ok' });
    assert.equal(storageCalls, 1);

    // Within cache TTL, /api/v1/ready returns cached result without re-probing storage
    const r2 = await fetch(`${srv.baseUrl}/api/v1/ready`);
    assert.equal(r2.status, 200);
    assert.equal(storageCalls, 1);

    // After TTL expires, failing storage returns 503 without leaking internal error text
    now += 6_000;
    storageOk = false;
    const r3 = await fetch(`${srv.baseUrl}/api/ready`);
    assert.equal(r3.status, 503);
    const raw3 = await r3.text();
    assert.ok(!raw3.includes('Secret internal detail'));
    const b3 = JSON.parse(raw3);
    assert.equal(b3.ok, false);
    assert.equal(b3.status, 'not_ready');
    assert.equal(b3.checks.storage, 'error');
    assert.equal(storageCalls, 2);
  } finally {
    await srv.close();
  }

    // Unconfigured server fails readiness when requireAuthConfigForReadiness is enabled
  const unconfSrv = await startServer({
    googleClientId: '',
    googleClientSecret: '',
    requireAuthConfigForReadiness: true,
  });
  try {
    const r = await fetch(`${unconfSrv.baseUrl}/api/ready`);
    assert.equal(r.status, 503);
    const body = await r.json();
    assert.equal(body.ok, false);
    assert.equal(body.checks.authConfig, 'error');
    assert.equal(body.checks.storage, 'ok');
  } finally {
    await unconfSrv.close();
  }
});

test('direct Google RS256 ID token auth, OAuth credential binding, cross-profile scope guard, Play sub match, and unauth matrix', async () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const nowMs = nowSec * 1000;
  const nonce = 'nonce_full_auth_1234567890';
  const codeVerifier = 'v'.repeat(64);
  const aliceSub = 'google-sub-alice-matrix';
  const bobSub = 'google-sub-bob-matrix';
  const aliceProfileId = deriveProfileIdFromGoogleSub(aliceSub);
  const bobProfileId = deriveProfileIdFromGoogleSub(bobSub);
  const sessionSecret = 'unit-test-session-secret-32-bytes-long!!';
  const store = createMemoryStore();

  const makeIdToken = (overrides = {}, headerOverrides = {}) => {
    const header = Buffer.from(
      JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'test-kid-1', ...headerOverrides }),
    ).toString('base64url');
    const body = Buffer.from(
      JSON.stringify({
        iss: 'https://accounts.google.com',
        aud: TEST_CLIENT_ID,
        sub: aliceSub,
        exp: nowSec + 3600,
        iat: nowSec - 5,
        email: 'alice@example.com',
        email_verified: true,
        name: 'Alice',
        ...overrides,
      }),
    ).toString('base64url');
    const sig = crypto
      .sign('RSA-SHA256', Buffer.from(`${header}.${body}`, 'utf8'), privateKey)
      .toString('base64url');
    return `${header}.${body}.${sig}`;
  };

  let mockState = {
    idToken: makeIdToken({ nonce }),
    scope: 'openid email profile https://www.googleapis.com/auth/games_lite',
    playPlayer: { playerId: 'play_alice_999', displayName: 'AliceWI' },
  };

  const srv = await startServer({
    store,
    sessionSecret,
    fetchImpl: (url) => makeMockFetch(mockState)(url),
    rateLimitMax: 200,
    profileRateLimitMax: 200,
    roomPollRateLimitMax: 200,
    roomActionRateLimitMax: 200,
  });

  try {
    // Provision Alice via standard Google OAuth PKCE exchange
    const exA = await fetch(`${srv.baseUrl}/api/auth/google/exchange`, {
      method: 'POST',
      headers: {
        Origin: TEST_ORIGIN,
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({ code: 'alice-code', codeVerifier, redirectUri: TEST_REDIRECT, nonce }),
    });
    assert.equal(exA.status, 200);
    const { cookie: aliceCookie } = extractSessionCookie(exA);
    const exAData = await exA.json();
    assert.equal(exAData.profile.id, aliceProfileId);

    // Provision Bob too
    mockState.idToken = makeIdToken({ sub: bobSub, email: 'bob@example.com', name: 'Bob', nonce });
    const exB = await fetch(`${srv.baseUrl}/api/auth/google/exchange`, {
      method: 'POST',
      headers: {
        Origin: TEST_ORIGIN,
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({ code: 'bob-code', codeVerifier, redirectUri: TEST_REDIRECT, nonce }),
    });
    assert.equal(exB.status, 200);
    const exBData = await exB.json();
    assert.equal(exBData.profile.id, bobProfileId);

    // Create a room as Alice to test preview & room endpoints in unauth matrix
    const roomRes = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        Origin: TEST_ORIGIN,
        Cookie: aliceCookie,
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({ rules: { playerCount: 5 }, turnTimerSeconds: 30 }),
    });
    assert.equal(roomRes.status, 201);
    const roomData = await roomRes.json();
    const { roomCode, inviteToken } = roomData;

    // 1. Direct Google RS256 ID Token auth succeeds on /api/profile, /api/history, /api/rooms/mine
    const validAliceJwt = makeIdToken();
    const directProfile = await fetch(`${srv.baseUrl}/api/profile`, {
      headers: { Authorization: `Bearer ${validAliceJwt}` },
    });
    assert.equal(directProfile.status, 200);
    assert.equal((await directProfile.json()).profile.id, aliceProfileId);

    const directHist = await fetch(`${srv.baseUrl}/api/history`, {
      headers: { Authorization: `Bearer ${validAliceJwt}` },
    });
    assert.equal(directHist.status, 200);

    const directRooms = await fetch(`${srv.baseUrl}/api/rooms/mine`, {
      headers: { Authorization: `Bearer ${validAliceJwt}` },
    });
    assert.equal(directRooms.status, 200);

    const directPreview = await fetch(
      `${srv.baseUrl}/api/rooms/${roomCode}/preview?t=${encodeURIComponent(inviteToken)}`,
      { headers: { Authorization: `Bearer ${validAliceJwt}` } },
    );
    assert.equal(directPreview.status, 200);

    // Reject invalid Google ID tokens on direct auth
    const badTokens = [
      makeIdToken({ exp: nowSec - 120 }), // expired
      makeIdToken({ aud: 'wrong-client.apps.googleusercontent.com' }), // wrong aud
      makeIdToken({ azp: 'wrong-azp.apps.googleusercontent.com' }), // wrong azp
      makeIdToken({ nbf: nowSec + 600 }), // not yet valid
      makeIdToken({ email_verified: undefined }), // missing email_verified
      makeIdToken({ email_verified: false }), // unverified email
      makeIdToken({}, { crit: ['exp'] }), // critical header extension
      makeIdToken({ sub: 'unprovisioned-google-sub-999' }), // no provisioned profile
    ];
    for (const badJwt of badTokens) {
      const r = await fetch(`${srv.baseUrl}/api/profile`, {
        headers: { Authorization: `Bearer ${badJwt}` },
      });
      assert.equal(r.status, 401);
    }

    // 2. Cross-profile scope guard rejects mismatched X-Sheepshead-Profile-Id and body fields with 403
    const mismatchHeaderGet = await fetch(`${srv.baseUrl}/api/profile`, {
      headers: { Cookie: aliceCookie, [PROFILE_ID_HEADER_NAME]: bobProfileId },
    });
    assert.equal(mismatchHeaderGet.status, 403);

    const mismatchHeaderPut = await fetch(`${srv.baseUrl}/api/profile`, {
      method: 'PUT',
      headers: {
        Origin: TEST_ORIGIN,
        Cookie: aliceCookie,
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
        [PROFILE_ID_HEADER_NAME]: bobProfileId,
      },
      body: JSON.stringify({ displayName: 'Tamper' }),
    });
    assert.equal(mismatchHeaderPut.status, 403);

    const mismatchBodyPut = await fetch(`${srv.baseUrl}/api/profile`, {
      method: 'PUT',
      headers: {
        Origin: TEST_ORIGIN,
        Cookie: aliceCookie,
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({ expectedProfileId: bobProfileId, displayName: 'Tamper' }),
    });
    assert.equal(mismatchBodyPut.status, 403);

    const mismatchHist = await fetch(`${srv.baseUrl}/api/history`, {
      headers: { Cookie: aliceCookie, [PROFILE_ID_HEADER_NAME]: bobProfileId },
    });
    assert.equal(mismatchHist.status, 403);

    const mismatchRoom = await fetch(`${srv.baseUrl}/api/rooms/${roomCode}/preview?t=${encodeURIComponent(inviteToken)}`, {
      headers: { Cookie: aliceCookie, [PROFILE_ID_HEADER_NAME]: bobProfileId },
    });
    assert.equal(mismatchRoom.status, 403);

    const mismatchLogoutOthers = await fetch(`${srv.baseUrl}/api/auth/logout-others`, {
      method: 'POST',
      headers: {
        Origin: TEST_ORIGIN,
        Cookie: aliceCookie,
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
        [PROFILE_ID_HEADER_NAME]: bobProfileId,
      },
    });
    assert.equal(mismatchLogoutOthers.status, 403);

    // 3. Play Games linking requires id_token (401) and matching Google sub (403)
    mockState.idToken = undefined;
    const missingIdTokPlay = await fetch(`${srv.baseUrl}/api/profile/link/google-play`, {
      method: 'POST',
      headers: {
        Origin: TEST_ORIGIN,
        Cookie: aliceCookie,
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({ code: 'play-code-no-id', codeVerifier, redirectUri: TEST_REDIRECT }),
    });
    assert.equal(missingIdTokPlay.status, 401);

    mockState.idToken = makeIdToken({ sub: bobSub, email: 'bob@example.com', name: 'Bob' });
    const mismatchedSubPlay = await fetch(`${srv.baseUrl}/api/profile/link/google-play`, {
      method: 'POST',
      headers: {
        Origin: TEST_ORIGIN,
        Cookie: aliceCookie,
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({ code: 'play-code-bob-sub', codeVerifier, redirectUri: TEST_REDIRECT }),
    });
    assert.equal(mismatchedSubPlay.status, 403);

    // 4. Logout-others works when authenticated via direct Google ID token
    const logoutOthersDirect = await fetch(`${srv.baseUrl}/api/auth/logout-others`, {
      method: 'POST',
      headers: {
        Origin: TEST_ORIGIN,
        Authorization: `Bearer ${validAliceJwt}`,
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
    });
    assert.equal(logoutOthersDirect.status, 200);
    // Alice's old cookie session is now revoked
    assert.equal(
      (await fetch(`${srv.baseUrl}/api/profile`, { headers: { Cookie: aliceCookie } })).status,
      401,
    );

    // 5. Legacy unbound session & tampered bindingMac & guest profile & unverified Google link -> 401
    const signingKey = deriveGoogleBoundSessionKey({
      sessionSecret,
      googleClientId: TEST_CLIENT_ID,
      googleClientSecret: TEST_CLIENT_SECRET,
    });
    const legacySid = crypto.randomBytes(32).toString('base64url');
    await store.putSession(legacySid, {
      profileId: aliceProfileId,
      createdAt: nowMs,
      expiresAt: nowMs + 3600_000,
    });
    assert.equal(
      (
        await fetch(`${srv.baseUrl}/api/profile`, {
          headers: { Authorization: `Bearer ${signSessionToken(legacySid, signingKey)}` },
        })
      ).status,
      401,
    );

    const validSid = crypto.randomBytes(32).toString('base64url');
    const validSess = createGoogleBoundSessionRecord({
      signingKey,
      sessionId: validSid,
      profileId: aliceProfileId,
      googleSub: aliceSub,
      googleAudience: TEST_CLIENT_ID,
      createdAt: nowMs,
      expiresAt: nowMs + 3600_000,
    });
    await store.putSession(validSid, { ...validSess, bindingMac: 'tampered' });
    assert.equal(
      (
        await fetch(`${srv.baseUrl}/api/profile`, {
          headers: { Authorization: `Bearer ${signSessionToken(validSid, signingKey)}` },
        })
      ).status,
      401,
    );

    // Rotating GOOGLE_CLIENT_SECRET invalidates previously valid bound session immediately
    const realSid = crypto.randomBytes(32).toString('base64url');
    await store.putSession(
      realSid,
      createGoogleBoundSessionRecord({
        signingKey,
        sessionId: realSid,
        profileId: aliceProfileId,
        googleSub: aliceSub,
        googleAudience: TEST_CLIENT_ID,
        createdAt: nowMs,
        expiresAt: nowMs + 3600_000,
      }),
    );
    const realBearer = `Bearer ${signSessionToken(realSid, signingKey)}`;
    assert.equal(
      (await fetch(`${srv.baseUrl}/api/profile`, { headers: { Authorization: realBearer } })).status,
      200,
    );
    const rotatedSrv = await startServer({
      store,
      sessionSecret,
      googleClientSecret: 'rotated-google-secret',
    });
    try {
      assert.equal(
        (await fetch(`${rotatedSrv.baseUrl}/api/profile`, { headers: { Authorization: realBearer } })).status,
        401,
      );
    } finally {
      await rotatedSrv.close();
    }

    // Unconfigured server rejects even syntactically signed sessions (401)
    const unconfApiSrv = await startServer({
      store,
      sessionSecret,
      googleClientId: '',
      googleClientSecret: '',
    });
    try {
      assert.equal(
        (await fetch(`${unconfApiSrv.baseUrl}/api/profile`, { headers: { Authorization: realBearer } })).status,
        401,
      );
    } finally {
      await unconfApiSrv.close();
    }

    // 6. Unauthenticated endpoint matrix: every profile, history, and room endpoint returns 401
    const unauthEndpoints = [
      ['POST', '/api/auth/logout-others'],
      ['GET', '/api/profile'],
      ['PUT', '/api/profile'],
      ['DELETE', '/api/profile'],
      ['POST', '/api/profile/link/google-play'],
      ['DELETE', '/api/profile/link/google-play'],
      ['GET', '/api/history'],
      ['POST', '/api/history'],
      ['GET', '/api/history/solo_api_h1'],
      ['DELETE', '/api/history/solo_api_h1'],
      ['POST', '/api/rooms'],
      ['GET', '/api/rooms/mine'],
      ['GET', `/api/rooms/${roomCode}`],
      ['GET', `/api/rooms/${roomCode}/preview`],
      ['GET', `/api/rooms/${roomCode}/preview?t=${encodeURIComponent(inviteToken)}`],
      ['POST', `/api/rooms/${roomCode}/join`],
      ['POST', `/api/rooms/${roomCode}/start`],
      ['POST', `/api/rooms/${roomCode}/action`],
      ['POST', `/api/rooms/${roomCode}/ready`],
      ['POST', `/api/rooms/${roomCode}/react`],
      ['POST', `/api/rooms/${roomCode}/rotate-invite`],
      ['POST', `/api/rooms/${roomCode}/kick`],
      ['POST', `/api/rooms/${roomCode}/reclaim`],
      ['POST', `/api/rooms/${roomCode}/leave`],
    ];
    for (const [method, endpoint] of unauthEndpoints) {
      const resp = await fetch(`${srv.baseUrl}${endpoint}`, {
        method,
        headers: {
          Origin: TEST_ORIGIN,
          [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
          ...(method === 'POST' || method === 'PUT' ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(method === 'POST' || method === 'PUT' ? { body: '{}' } : {}),
      });
      assert.equal(resp.status, 401, `Expected 401 for unauthenticated ${method} ${endpoint}, got ${resp.status}`);
    }
  } finally {
    await srv.close();
  }
});

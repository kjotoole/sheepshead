import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  buildAuthJsConfig,
  evaluateAuthSignInPolicy,
  generateAppleClientSecret,
  resolveAuthProvidersConfig,
  resolveSafeAuthRedirect,
  sanitizeAuthAvatarUrl,
  sanitizeAuthDisplayName,
  sanitizeAuthEmail,
} from '../authConfig.mjs';

test('generateAppleClientSecret creates a valid verifiable ES256 Apple JWT', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const escapedPem = privatePem.replace(/\n/g, '\\n');

  const nowSec = 1_790_000_000;
  const jwt = generateAppleClientSecret({
    clientId: 'com.sheepsheadfold.web',
    teamId: 'TEAM123456',
    keyId: 'KEY1234567',
    privateKeyPem: escapedPem,
    nowSeconds: nowSec,
  });

  const [headerB64, payloadB64, sigB64] = jwt.split('.');
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  assert.equal(header.alg, 'ES256');
  assert.equal(header.kid, 'KEY1234567');
  assert.equal(payload.iss, 'TEAM123456');
  assert.equal(payload.aud, 'https://appleid.apple.com');
  assert.equal(payload.sub, 'com.sheepsheadfold.web');
  assert.equal(payload.iat, nowSec);
  assert.equal(payload.exp, nowSec + 150 * 24 * 60 * 60);

  const ok = crypto.verify(
    'sha256',
    Buffer.from(`${headerB64}.${payloadB64}`, 'utf8'),
    { key: publicKey, dsaEncoding: 'ieee-p1363' },
    Buffer.from(sigB64, 'base64url'),
  );
  assert.equal(ok, true);

  assert.throws(() => generateAppleClientSecret({ clientId: 'a' }), /requires/);
});

test('resolveAuthProvidersConfig disables Keycloak in production unless explicitly allowed', () => {
  const prod = resolveAuthProvidersConfig({}, {
    NODE_ENV: 'production',
    AUTH_GOOGLE_ID: 'gid',
    AUTH_GOOGLE_SECRET: 'gsec',
    AUTH_KEYCLOAK_ID: 'kid',
    AUTH_KEYCLOAK_SECRET: 'ksec',
    AUTH_KEYCLOAK_ISSUER: 'http://127.0.0.1:8085/realms/test',
  });
  assert.equal(prod.availability.google, true);
  assert.equal(prod.availability.apple, false);
  assert.equal(prod.availability.keycloak, false);

  const allowed = resolveAuthProvidersConfig({}, {
    NODE_ENV: 'production',
    ALLOW_KEYCLOAK_TEST_PROVIDER: '1',
    AUTH_KEYCLOAK_ID: 'kid',
    AUTH_KEYCLOAK_SECRET: 'ksec',
    AUTH_KEYCLOAK_ISSUER: 'http://127.0.0.1:8085/realms/test/',
  });
  assert.equal(allowed.availability.keycloak, true);
  assert.equal(allowed.keycloak?.issuer, 'http://127.0.0.1:8085/realms/test');
});

test('evaluateAuthSignInPolicy enforces email verification per provider', () => {
  assert.equal(evaluateAuthSignInPolicy({ account: { provider: 'google' }, profile: { email_verified: true } }), true);
  assert.equal(evaluateAuthSignInPolicy({ account: { provider: 'google' }, profile: { email_verified: false } }), false);

  assert.equal(evaluateAuthSignInPolicy({ account: { provider: 'apple' }, profile: { sub: 'a1' } }), true);
  assert.equal(evaluateAuthSignInPolicy({ account: { provider: 'apple' }, profile: { sub: 'a1', email: 'a@b.com', email_verified: 'true' } }), true);
  assert.equal(evaluateAuthSignInPolicy({ account: { provider: 'apple' }, profile: { sub: 'a1', email: 'a@b.com', email_verified: false } }), false);

  assert.equal(evaluateAuthSignInPolicy({ account: { provider: 'keycloak' }, profile: { sub: 'k1', email_verified: true } }), true);
  assert.equal(evaluateAuthSignInPolicy({ account: { provider: 'keycloak' }, profile: { sub: 'k1', email_verified: false } }), false);
  assert.equal(evaluateAuthSignInPolicy({ account: { provider: 'unknown' }, profile: { sub: 'x' } }), false);
});

test('resolveSafeAuthRedirect blocks open redirects and validates invite params', () => {
  const base = 'https://app.example.com';
  assert.equal(resolveSafeAuthRedirect('/', base), `${base}/`);
  assert.equal(resolveSafeAuthRedirect('/profile', base), `${base}/profile`);
  assert.equal(resolveSafeAuthRedirect('/settings', base), `${base}/settings`);
  assert.equal(resolveSafeAuthRedirect('/play', base), `${base}/play`);
  assert.equal(resolveSafeAuthRedirect('/multiplayer', base), `${base}/multiplayer`);
  assert.equal(resolveSafeAuthRedirect('https://app.example.com/history', base), `${base}/history`);
  assert.equal(resolveSafeAuthRedirect('https://evil.example.com/phish', base), `${base}/profile`);
  assert.equal(resolveSafeAuthRedirect('//evil.example.com', base), `${base}/profile`);
  assert.equal(resolveSafeAuthRedirect('/join?code=K7P4M9TX2R&t=abcdefghijklmnop', base), `${base}/join?code=K7P4M9TX2R&t=abcdefghijklmnop`);
  assert.equal(resolveSafeAuthRedirect('/join?code=K7P4M9TX2R&t=abcdefghijklmnop&authReturn=1', base), `${base}/join?code=K7P4M9TX2R&t=abcdefghijklmnop&authReturn=1`);
  assert.equal(resolveSafeAuthRedirect('/join?code=K7P4M9TX2R&t=abcdefghijklmnop&authReturn=0&evil=1', base), `${base}/join?code=K7P4M9TX2R&t=abcdefghijklmnop`);
  assert.equal(resolveSafeAuthRedirect('/room?code=K7P4M9TX2R&authReturn=1', base), `${base}/room?code=K7P4M9TX2R&authReturn=1`);
  assert.equal(resolveSafeAuthRedirect('/join?code=K7P4M9TX2RX&t=abcdefghijklmnop', base), `${base}/profile`);
  assert.equal(resolveSafeAuthRedirect('/join?code=K7P4M9TX2R&t=short', base), `${base}/profile`);
  assert.equal(resolveSafeAuthRedirect('/join?code=BAD', base), `${base}/profile`);
  assert.equal(resolveSafeAuthRedirect('/api/auth/native-complete?returnTo=/multiplayer&provider=google', base), `${base}/api/auth/native-complete?returnTo=%2Fmultiplayer&provider=google`);
  const validHandoff = 'h'.repeat(32);
  assert.equal(
    resolveSafeAuthRedirect(`/api/auth/native-complete?returnTo=/play&provider=google&handoff=${validHandoff}`, base),
    `${base}/api/auth/native-complete?returnTo=%2Fplay&provider=google&handoff=${validHandoff}`,
  );
  assert.equal(
    resolveSafeAuthRedirect('/api/auth/native-complete?returnTo=/play&provider=google&handoff=too-short', base),
    `${base}/api/auth/native-complete?returnTo=%2Fplay&provider=google`,
  );
  assert.equal(
    resolveSafeAuthRedirect(`/api/auth/native-complete?returnTo=/play&provider=google&handoff=${'h'.repeat(129)}`, base),
    `${base}/api/auth/native-complete?returnTo=%2Fplay&provider=google`,
  );
  assert.equal(
    resolveSafeAuthRedirect(`/api/auth/native-complete?returnTo=/play&provider=google&handoff=${'h'.repeat(31)}!`, base),
    `${base}/api/auth/native-complete?returnTo=%2Fplay&provider=google`,
  );

  // /auth/callback popup & error sanitization
  assert.equal(
    resolveSafeAuthRedirect('/auth/callback?popup=1&nonce=abcDEF12_34-xy&returnTo=/multiplayer', base),
    `${base}/auth/callback?popup=1&nonce=abcDEF12_34-xy&returnTo=%2Fmultiplayer`,
  );
  assert.equal(
    resolveSafeAuthRedirect('/auth/callback?popup=1&nonce=short&returnTo=/settings&extra=drop', base),
    `${base}/auth/callback?popup=1&returnTo=%2Fsettings`,
  );
  assert.equal(
    resolveSafeAuthRedirect('/auth/callback?popup=0&nonce=abcDEF123456&returnTo=https://evil.example.com/phish', base),
    `${base}/auth/callback?nonce=abcDEF123456&returnTo=%2Fprofile`,
  );
  assert.equal(
    resolveSafeAuthRedirect('/auth/callback?popup=1&returnTo=//evil.example.com/x', base),
    `${base}/auth/callback?popup=1&returnTo=%2Fprofile`,
  );
  assert.equal(
    resolveSafeAuthRedirect('/auth/callback?popup=1&returnTo=/auth/callback?popup=1', base),
    `${base}/auth/callback?popup=1&returnTo=%2Fprofile`,
  );
  assert.equal(
    resolveSafeAuthRedirect('/auth/callback?popup=1&returnTo=/api/auth/native-complete', base),
    `${base}/auth/callback?popup=1&returnTo=%2Fprofile`,
  );
  assert.equal(
    resolveSafeAuthRedirect('/auth/callback?popup=1&error=AccessDenied', base),
    `${base}/auth/callback?popup=1&error=AccessDenied`,
  );
  assert.equal(
    resolveSafeAuthRedirect('/auth/callback?error=bad!error', base),
    `${base}/auth/callback`,
  );
  assert.equal(
    resolveSafeAuthRedirect('/auth/callback', base),
    `${base}/auth/callback`,
  );
});

test('sanitizers strip unsafe characters and disallow untrusted avatar hosts', () => {
  assert.equal(sanitizeAuthDisplayName('  Bob\u202E  Test  '), 'Bob Test');
  assert.equal(sanitizeAuthEmail('  USER@Example.COM '), 'user@example.com');
  assert.equal(sanitizeAuthEmail('user@example.com extra'), undefined);
  assert.equal(sanitizeAuthEmail('not-an-email'), undefined);
  assert.equal(sanitizeAuthAvatarUrl('https://lh3.googleusercontent.com/pic#hash'), 'https://lh3.googleusercontent.com/pic');
  assert.equal(sanitizeAuthAvatarUrl('http://lh3.googleusercontent.com/pic'), undefined);
  assert.equal(sanitizeAuthAvatarUrl('https://evil.example.com/pic.png'), undefined);
});

test('buildAuthJsConfig configures secure database sessions and provider cookies', () => {
  const cfg = buildAuthJsConfig({
    adapter: {},
    providersConfig: resolveAuthProvidersConfig({
      googleClientId: 'gid',
      googleClientSecret: 'gsec',
      appleClientId: 'aid',
      appleClientSecret: 'asec',
    }),
    secret: 'test-secret-0123456789abcdef0123456789abcdef',
    secureCookie: true,
  });
  assert.equal(cfg.basePath, '/api/auth');
  assert.equal(cfg.session.strategy, 'database');
  assert.equal(cfg.cookies.sessionToken.name, '__Secure-authjs.session-token');
  assert.equal(cfg.cookies.csrfToken.name, '__Host-authjs.csrf-token');
  assert.equal(cfg.providers.length, 2);
});

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  ALLOWED_GOOGLE_ISSUERS,
  computeSessionBindingMac,
  createGoogleBoundSessionRecord,
  deriveGoogleBoundSessionKey,
  deriveProfileIdFromGoogleSub,
  PROFILE_ID_HEADER_NAME,
  SAFE_ACCOUNT_ID_RE,
  SAFE_GOOGLE_PROFILE_ID_RE,
  SESSION_ID_RE,
  SHA256_HEX_RE,
  sha256Hex,
  signSessionToken,
  timingSafeEqualStr,
  validateGoogleBoundSession,
  validateProvisionedGoogleProfile,
  verifyProfileScopeMatch,
  verifySessionToken,
} from '../oauthValidation.mjs';

const CLIENT_ID = 'client-123.apps.googleusercontent.com';
const CLIENT_SECRET = 'secret-xyz-456';
const SESSION_SECRET = 'session-secret-0123456789-abcdef';
const GOOGLE_SUB = 'google-sub-123456';
const SESSION_ID = crypto.randomBytes(32).toString('base64url');

function makeUserRecord(sub = GOOGLE_SUB, overrides = {}) {
  const profileId = deriveProfileIdFromGoogleSub(sub);
  return {
    profile: {
      id: profileId,
      kind: 'registered',
      displayName: 'Fritz',
      linkedAccounts: [
        {
          provider: 'google',
          providerAccountId: sub,
          verified: true,
        },
      ],
      ...overrides,
    },
  };
}

test('constants, sha256Hex, timingSafeEqualStr, and deriveProfileIdFromGoogleSub', () => {
  assert.equal(ALLOWED_GOOGLE_ISSUERS.has('https://accounts.google.com'), true);
  assert.equal(ALLOWED_GOOGLE_ISSUERS.has('accounts.google.com'), true);
  assert.equal(ALLOWED_GOOGLE_ISSUERS.has('https://evil.example.com'), false);
  assert.equal(PROFILE_ID_HEADER_NAME, 'x-sheepshead-profile-id');
  const abcHash = sha256Hex('abc');
  assert.equal(abcHash, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(SHA256_HEX_RE.test(abcHash), true);
  assert.equal(SHA256_HEX_RE.test(`x${abcHash}`), false);
  assert.equal(SHA256_HEX_RE.test(`${abcHash}x`), false);
  assert.equal(SAFE_ACCOUNT_ID_RE.test(GOOGLE_SUB), true);
  assert.equal(SAFE_ACCOUNT_ID_RE.test('bad sub with spaces'), false);
  assert.equal(SESSION_ID_RE.test(SESSION_ID), true);
  assert.equal(SESSION_ID_RE.test(`!${SESSION_ID}`), false);
  assert.equal(SESSION_ID_RE.test(`${SESSION_ID}!`), false);
  assert.equal(SESSION_ID_RE.test('short'), false);

  assert.equal(timingSafeEqualStr('abc', 'abc'), true);
  assert.equal(timingSafeEqualStr('abc', 'abd'), false);
  assert.equal(timingSafeEqualStr('abc', 'abcd'), false);
  assert.equal(timingSafeEqualStr('abc', 123), false);
  assert.equal(timingSafeEqualStr(null, 'abc'), false);

  const pid = deriveProfileIdFromGoogleSub(GOOGLE_SUB);
  assert.equal(SAFE_GOOGLE_PROFILE_ID_RE.test(pid), true);
  assert.equal(SAFE_GOOGLE_PROFILE_ID_RE.test(`x${pid}`), false);
  assert.equal(SAFE_GOOGLE_PROFILE_ID_RE.test(`${pid}x`), false);
  assert.equal(pid, deriveProfileIdFromGoogleSub(GOOGLE_SUB));
  assert.notEqual(pid, deriveProfileIdFromGoogleSub('other-sub'));
  assert.equal(deriveProfileIdFromGoogleSub(''), null);
  assert.equal(deriveProfileIdFromGoogleSub('invalid/sub'), null);
  assert.equal(deriveProfileIdFromGoogleSub(null), null);
});

test('deriveGoogleBoundSessionKey fails closed and rotates on any credential change', () => {
  assert.equal(deriveGoogleBoundSessionKey(), null);
  assert.equal(
    deriveGoogleBoundSessionKey({ sessionSecret: '', googleClientId: CLIENT_ID, googleClientSecret: CLIENT_SECRET }),
    null,
  );
  assert.equal(
    deriveGoogleBoundSessionKey({ sessionSecret: '   ', googleClientId: CLIENT_ID, googleClientSecret: CLIENT_SECRET }),
    null,
  );
  assert.equal(
    deriveGoogleBoundSessionKey({ sessionSecret: SESSION_SECRET, googleClientId: '  ', googleClientSecret: CLIENT_SECRET }),
    null,
  );
  assert.equal(
    deriveGoogleBoundSessionKey({ sessionSecret: SESSION_SECRET, googleClientId: CLIENT_ID, googleClientSecret: '   ' }),
    null,
  );

  const k1 = deriveGoogleBoundSessionKey({
    sessionSecret: SESSION_SECRET,
    googleClientId: CLIENT_ID,
    googleClientSecret: CLIENT_SECRET,
  });
  const k2 = deriveGoogleBoundSessionKey({
    sessionSecret: `  ${SESSION_SECRET}  `,
    googleClientId: `  ${CLIENT_ID}  `,
    googleClientSecret: `  ${CLIENT_SECRET}  `,
  });
  assert.ok(Buffer.isBuffer(k1));
  assert.equal(k1.equals(k2), true);

  const kRotClient = deriveGoogleBoundSessionKey({
    sessionSecret: SESSION_SECRET,
    googleClientId: 'rotated.apps.googleusercontent.com',
    googleClientSecret: CLIENT_SECRET,
  });
  const kRotSecret = deriveGoogleBoundSessionKey({
    sessionSecret: SESSION_SECRET,
    googleClientId: CLIENT_ID,
    googleClientSecret: 'rotated-secret',
  });
  const kRotSession = deriveGoogleBoundSessionKey({
    sessionSecret: 'rotated-session-secret',
    googleClientId: CLIENT_ID,
    googleClientSecret: CLIENT_SECRET,
  });
  assert.equal(k1.equals(kRotClient), false);
  assert.equal(k1.equals(kRotSecret), false);
  assert.equal(k1.equals(kRotSession), false);
});

test('signSessionToken and verifySessionToken reject invalid inputs and rotated keys', () => {
  const key = deriveGoogleBoundSessionKey({
    sessionSecret: SESSION_SECRET,
    googleClientId: CLIENT_ID,
    googleClientSecret: CLIENT_SECRET,
  });
  const otherKey = deriveGoogleBoundSessionKey({
    sessionSecret: SESSION_SECRET,
    googleClientId: CLIENT_ID,
    googleClientSecret: 'different-secret',
  });

  assert.equal(signSessionToken(SESSION_ID, null), null);
  assert.equal(signSessionToken('short', key), null);
  assert.equal(signSessionToken(123, key), null);

  const token = signSessionToken(SESSION_ID, key);
  assert.equal(verifySessionToken(token, key), SESSION_ID);
  assert.equal(verifySessionToken(token, otherKey), null);
  assert.equal(verifySessionToken(token, null), null);
  assert.equal(verifySessionToken(null, key), null);
  assert.equal(verifySessionToken('no-dot-token', key), null);
  assert.equal(verifySessionToken('.mac', key), null);
  assert.equal(verifySessionToken(`${SESSION_ID}.`, key), null);
  assert.equal(verifySessionToken('short.mac', key), null);
  assert.equal(verifySessionToken(`${token}tampered`, key), null);
});

test('computeSessionBindingMac and createGoogleBoundSessionRecord validate all invariants', () => {
  const key = deriveGoogleBoundSessionKey({
    sessionSecret: SESSION_SECRET,
    googleClientId: CLIENT_ID,
    googleClientSecret: CLIENT_SECRET,
  });
  const profileId = deriveProfileIdFromGoogleSub(GOOGLE_SUB);
  const subHash = sha256Hex(GOOGLE_SUB);

  assert.equal(
    computeSessionBindingMac({
      signingKey: null,
      sessionId: SESSION_ID,
      profileId,
      googleSubHash: subHash,
      googleAudience: CLIENT_ID,
    }),
    null,
  );
  assert.equal(
    computeSessionBindingMac({
      signingKey: key,
      sessionId: 'bad',
      profileId,
      googleSubHash: subHash,
      googleAudience: CLIENT_ID,
    }),
    null,
  );
  assert.equal(
    computeSessionBindingMac({
      signingKey: key,
      sessionId: SESSION_ID,
      profileId: 'guest',
      googleSubHash: subHash,
      googleAudience: CLIENT_ID,
    }),
    null,
  );
  assert.equal(
    computeSessionBindingMac({
      signingKey: key,
      sessionId: SESSION_ID,
      profileId,
      googleSubHash: 'not-a-sha256',
      googleAudience: CLIENT_ID,
    }),
    null,
  );
  assert.equal(
    computeSessionBindingMac({
      signingKey: key,
      sessionId: SESSION_ID,
      profileId,
      googleSubHash: subHash,
      googleAudience: '  ',
    }),
    null,
  );

  const mac = computeSessionBindingMac({
    signingKey: key,
    sessionId: SESSION_ID,
    profileId,
    googleSubHash: subHash,
    googleAudience: CLIENT_ID,
  });
  assert.ok(typeof mac === 'string' && mac.length >= 32);
  assert.notEqual(
    mac,
    computeSessionBindingMac({
      signingKey: key,
      sessionId: SESSION_ID,
      profileId,
      googleSubHash: subHash,
      googleAudience: 'other-client.apps.googleusercontent.com',
    }),
  );

  assert.throws(
    () =>
      createGoogleBoundSessionRecord({
        signingKey: null,
        sessionId: SESSION_ID,
        profileId,
        googleSub: GOOGLE_SUB,
        googleAudience: CLIENT_ID,
        createdAt: 1000,
        expiresAt: 2000,
      }),
    /signing key is required/,
  );
  assert.throws(
    () =>
      createGoogleBoundSessionRecord({
        signingKey: key,
        sessionId: 'bad',
        profileId,
        googleSub: GOOGLE_SUB,
        googleAudience: CLIENT_ID,
        createdAt: 1000,
        expiresAt: 2000,
      }),
    /Invalid sessionId/,
  );
  assert.throws(
    () =>
      createGoogleBoundSessionRecord({
        signingKey: key,
        sessionId: SESSION_ID,
        profileId: 'guest',
        googleSub: GOOGLE_SUB,
        googleAudience: CLIENT_ID,
        createdAt: 1000,
        expiresAt: 2000,
      }),
    /Invalid Google profileId/,
  );
  assert.throws(
    () =>
      createGoogleBoundSessionRecord({
        signingKey: key,
        sessionId: SESSION_ID,
        profileId,
        googleSub: 'different-sub',
        googleAudience: CLIENT_ID,
        createdAt: 1000,
        expiresAt: 2000,
      }),
    /subject does not match profileId/,
  );
  assert.throws(
    () =>
      createGoogleBoundSessionRecord({
        signingKey: key,
        sessionId: SESSION_ID,
        profileId,
        googleSub: GOOGLE_SUB,
        googleAudience: '   ',
        createdAt: 1000,
        expiresAt: 2000,
      }),
    /audience is required/,
  );
  assert.throws(
    () =>
      createGoogleBoundSessionRecord({
        signingKey: key,
        sessionId: SESSION_ID,
        profileId,
        googleSub: GOOGLE_SUB,
        googleAudience: null,
        createdAt: 1000,
        expiresAt: 2000,
      }),
    /audience is required/,
  );
  assert.throws(
    () =>
      createGoogleBoundSessionRecord({
        signingKey: key,
        sessionId: SESSION_ID,
        profileId,
        googleSub: GOOGLE_SUB,
        googleAudience: CLIENT_ID,
        createdAt: Number.NaN,
        expiresAt: 2000,
      }),
    /Invalid session timestamps/,
  );
  assert.throws(
    () =>
      createGoogleBoundSessionRecord({
        signingKey: key,
        sessionId: SESSION_ID,
        profileId,
        googleSub: GOOGLE_SUB,
        googleAudience: CLIENT_ID,
        createdAt: 1000,
        expiresAt: Number.POSITIVE_INFINITY,
      }),
    /Invalid session timestamps/,
  );
  assert.throws(
    () =>
      createGoogleBoundSessionRecord({
        signingKey: key,
        sessionId: SESSION_ID,
        profileId,
        googleSub: GOOGLE_SUB,
        googleAudience: CLIENT_ID,
        createdAt: 2000,
        expiresAt: 2000,
      }),
    /Invalid session timestamps/,
  );

  const rec = createGoogleBoundSessionRecord({
    signingKey: key,
    sessionId: SESSION_ID,
    profileId,
    googleSub: GOOGLE_SUB,
    googleAudience: `  ${CLIENT_ID}  `,
    createdAt: 1000,
    expiresAt: 5000,
    googleVerifiedAt: 1500,
  });
  assert.deepEqual(rec, {
    profileId,
    authProvider: 'google',
    googleSubHash: subHash,
    googleAudience: CLIENT_ID,
    googleVerifiedAt: 1500,
    bindingMac: mac,
    createdAt: 1000,
    expiresAt: 5000,
  });

  const recCustomVerified = createGoogleBoundSessionRecord({
    signingKey: key,
    sessionId: SESSION_ID,
    profileId,
    googleSub: GOOGLE_SUB,
    googleAudience: CLIENT_ID,
    createdAt: 1000,
    expiresAt: 5000,
    googleVerifiedAt: Number.NaN,
  });
  assert.equal(recCustomVerified.googleVerifiedAt, 1000);
});

test('validateProvisionedGoogleProfile enforces registered kind, verified Google link, and subject match', () => {
  const user = makeUserRecord(GOOGLE_SUB);
  const pid = user.profile.id;
  const subHash = sha256Hex(GOOGLE_SUB);

  assert.deepEqual(
    validateProvisionedGoogleProfile(user, { expectedProfileId: pid, expectedGoogleSubHash: subHash }),
    { ok: true, googleSub: GOOGLE_SUB },
  );

  // Ignores null / non-google linkedAccounts entries before finding the verified Google account
  assert.deepEqual(
    validateProvisionedGoogleProfile(
      makeUserRecord(GOOGLE_SUB, {
        linkedAccounts: [
          null,
          { provider: 'google-play', providerAccountId: 'play_1', verified: true },
          { provider: 'google', providerAccountId: GOOGLE_SUB, verified: true },
        ],
      }),
      { expectedProfileId: pid, expectedGoogleSubHash: subHash },
    ),
    { ok: true, googleSub: GOOGLE_SUB },
  );

  assert.deepEqual(
    validateProvisionedGoogleProfile(null, { expectedProfileId: pid, expectedGoogleSubHash: subHash }),
    { ok: false, reason: 'Profile record not found' },
  );
  assert.deepEqual(
    validateProvisionedGoogleProfile({ profile: 'not-an-object' }, { expectedProfileId: pid, expectedGoogleSubHash: subHash }),
    { ok: false, reason: 'Profile record not found' },
  );
  assert.deepEqual(
    validateProvisionedGoogleProfile(makeUserRecord(GOOGLE_SUB, { kind: 'guest' }), {
      expectedProfileId: pid,
      expectedGoogleSubHash: subHash,
    }),
    { ok: false, reason: 'Only registered Google profiles may access server APIs' },
  );
  assert.deepEqual(
    validateProvisionedGoogleProfile(makeUserRecord(GOOGLE_SUB, { id: 'guest' }), {
      expectedProfileId: 'guest',
      expectedGoogleSubHash: subHash,
    }),
    { ok: false, reason: 'Invalid provisioned profile identifier' },
  );
  assert.deepEqual(
    validateProvisionedGoogleProfile(user, {
      expectedProfileId: deriveProfileIdFromGoogleSub('other-sub'),
      expectedGoogleSubHash: subHash,
    }),
    { ok: false, reason: 'Profile identifier mismatch' },
  );
  assert.deepEqual(
    validateProvisionedGoogleProfile(user, {
      expectedProfileId: pid,
      expectedGoogleSubHash: 'bad-hash',
    }),
    { ok: false, reason: 'Invalid Google subject hash' },
  );
  assert.deepEqual(
    validateProvisionedGoogleProfile(makeUserRecord(GOOGLE_SUB, { linkedAccounts: null }), {
      expectedProfileId: pid,
      expectedGoogleSubHash: subHash,
    }),
    { ok: false, reason: 'Profile is missing linked Google account metadata' },
  );
  assert.deepEqual(
    validateProvisionedGoogleProfile(makeUserRecord(GOOGLE_SUB, { linkedAccounts: [] }), {
      expectedProfileId: pid,
      expectedGoogleSubHash: subHash,
    }),
    { ok: false, reason: 'Profile has no linked Google account' },
  );
  assert.deepEqual(
    validateProvisionedGoogleProfile(
      makeUserRecord(GOOGLE_SUB, {
        linkedAccounts: [{ provider: 'google', providerAccountId: GOOGLE_SUB, verified: false }],
      }),
      { expectedProfileId: pid, expectedGoogleSubHash: subHash },
    ),
    { ok: false, reason: 'Linked Google account is not verified' },
  );
  assert.deepEqual(
    validateProvisionedGoogleProfile(
      makeUserRecord(GOOGLE_SUB, {
        linkedAccounts: [{ provider: 'google', providerAccountId: 'bad/sub', verified: true }],
      }),
      { expectedProfileId: pid, expectedGoogleSubHash: subHash },
    ),
    { ok: false, reason: 'Linked Google account subject is invalid' },
  );
  assert.deepEqual(
    validateProvisionedGoogleProfile(
      makeUserRecord(GOOGLE_SUB, {
        linkedAccounts: [{ provider: 'google', providerAccountId: 'other-sub', verified: true }],
      }),
      { expectedProfileId: pid, expectedGoogleSubHash: subHash },
    ),
    { ok: false, reason: 'Linked Google subject does not derive provisioned profile ID' },
  );
  assert.deepEqual(
    validateProvisionedGoogleProfile(user, {
      expectedProfileId: pid,
      expectedGoogleSubHash: sha256Hex('other-sub'),
    }),
    { ok: false, reason: 'Linked Google subject does not match authenticated credential' },
  );
});

test('validateGoogleBoundSession catches expiry, tampering, credential rotation, and missing fields', () => {
  const key = deriveGoogleBoundSessionKey({
    sessionSecret: SESSION_SECRET,
    googleClientId: CLIENT_ID,
    googleClientSecret: CLIENT_SECRET,
  });
  const rotatedKey = deriveGoogleBoundSessionKey({
    sessionSecret: SESSION_SECRET,
    googleClientId: CLIENT_ID,
    googleClientSecret: 'new-secret',
  });
  const user = makeUserRecord(GOOGLE_SUB);
  const sess = createGoogleBoundSessionRecord({
    signingKey: key,
    sessionId: SESSION_ID,
    profileId: user.profile.id,
    googleSub: GOOGLE_SUB,
    googleAudience: CLIENT_ID,
    createdAt: 1000,
    expiresAt: 10_000,
  });

  // Accepts session when matching client ID is the 2nd entry alongside blank/non-string entries
  const ok = validateGoogleBoundSession(sess, user, {
    signingKey: key,
    sessionId: SESSION_ID,
    allowedClientIds: ['', null, 'other.apps.googleusercontent.com', CLIENT_ID],
    now: 5000,
  });
  assert.deepEqual(ok, {
    ok: true,
    googleSub: GOOGLE_SUB,
    googleAudience: CLIENT_ID,
    profileId: user.profile.id,
  });

  // Missing signing key / client IDs / session
  assert.deepEqual(
    validateGoogleBoundSession(sess, user, { signingKey: null, sessionId: SESSION_ID, allowedClientIds: [CLIENT_ID], now: 5000 }),
    { ok: false, reason: 'Google OAuth credentials are not configured' },
  );
  assert.deepEqual(
    validateGoogleBoundSession(sess, user, { signingKey: key, sessionId: SESSION_ID, allowedClientIds: ['   ', null], now: 5000 }),
    { ok: false, reason: 'No allowlisted Google OAuth client IDs configured' },
  );
  assert.deepEqual(
    validateGoogleBoundSession(sess, user, { signingKey: key, sessionId: SESSION_ID, allowedClientIds: 'not-array', now: 5000 }),
    { ok: false, reason: 'No allowlisted Google OAuth client IDs configured' },
  );
  assert.deepEqual(
    validateGoogleBoundSession(null, user, { signingKey: key, sessionId: SESSION_ID, allowedClientIds: [CLIENT_ID], now: 5000 }),
    { ok: false, reason: 'Session record missing' },
  );

  // Expired (boundary === now) and invalid expiresAt
  assert.deepEqual(
    validateGoogleBoundSession(sess, user, {
      signingKey: key,
      sessionId: SESSION_ID,
      allowedClientIds: [CLIENT_ID],
      now: 10_000,
    }),
    { ok: false, expired: true, reason: 'Session expired' },
  );
  assert.deepEqual(
    validateGoogleBoundSession({ ...sess, expiresAt: Number.NaN }, user, {
      signingKey: key,
      sessionId: SESSION_ID,
      allowedClientIds: [CLIENT_ID],
      now: 5000,
    }),
    { ok: false, expired: true, reason: 'Session expired' },
  );

  // Legacy session without authProvider / googleSubHash / googleAudience / bindingMac
  assert.deepEqual(
    validateGoogleBoundSession({ ...sess, authProvider: undefined }, user, { signingKey: key, sessionId: SESSION_ID, allowedClientIds: [CLIENT_ID], now: 5000 }),
    { ok: false, reason: 'Session is not bound to Google OAuth' },
  );
  assert.deepEqual(
    validateGoogleBoundSession({ ...sess, profileId: 'guest' }, user, { signingKey: key, sessionId: SESSION_ID, allowedClientIds: [CLIENT_ID], now: 5000 }),
    { ok: false, reason: 'Session profileId is invalid' },
  );
  assert.deepEqual(
    validateGoogleBoundSession({ ...sess, googleSubHash: 'bad' }, user, { signingKey: key, sessionId: SESSION_ID, allowedClientIds: [CLIENT_ID], now: 5000 }),
    { ok: false, reason: 'Session Google subject hash is missing or invalid' },
  );
  assert.deepEqual(
    validateGoogleBoundSession({ ...sess, googleAudience: '   ' }, user, { signingKey: key, sessionId: SESSION_ID, allowedClientIds: [CLIENT_ID], now: 5000 }),
    { ok: false, reason: 'Session Google audience is missing' },
  );
  assert.deepEqual(
    validateGoogleBoundSession(sess, user, { signingKey: key, sessionId: SESSION_ID, allowedClientIds: ['other.apps.googleusercontent.com'], now: 5000 }),
    { ok: false, reason: 'Session Google audience is not allowlisted' },
  );
  assert.deepEqual(
    validateGoogleBoundSession({ ...sess, bindingMac: 'tampered' }, user, { signingKey: key, sessionId: SESSION_ID, allowedClientIds: [CLIENT_ID], now: 5000 }),
    { ok: false, reason: 'Session Google OAuth binding verification failed' },
  );
  assert.deepEqual(
    validateGoogleBoundSession(sess, user, { signingKey: rotatedKey, sessionId: SESSION_ID, allowedClientIds: [CLIENT_ID], now: 5000 }),
    { ok: false, reason: 'Session Google OAuth binding verification failed' },
  );

  // Tampered profileId pointing to a different valid user record
  const otherUser = makeUserRecord('other-google-sub');
  assert.deepEqual(
    validateGoogleBoundSession({ ...sess, profileId: otherUser.profile.id }, otherUser, {
      signingKey: key,
      sessionId: SESSION_ID,
      allowedClientIds: [CLIENT_ID],
      now: 5000,
    }),
    { ok: false, reason: 'Session Google OAuth binding verification failed' },
  );
  // Valid bindingMac but invalid profile record propagates profile reason
  assert.deepEqual(
    validateGoogleBoundSession(sess, makeUserRecord(GOOGLE_SUB, { kind: 'guest' }), {
      signingKey: key,
      sessionId: SESSION_ID,
      allowedClientIds: [CLIENT_ID],
      now: 5000,
    }),
    { ok: false, reason: 'Only registered Google profiles may access server APIs' },
  );
});

test('verifyProfileScopeMatch allows omitted/empty and enforces exact constant-time match', () => {
  const pid = deriveProfileIdFromGoogleSub(GOOGLE_SUB);
  assert.deepEqual(verifyProfileScopeMatch(undefined, pid), { ok: true });
  assert.deepEqual(verifyProfileScopeMatch(null, pid), { ok: true });
  assert.deepEqual(verifyProfileScopeMatch('', pid), { ok: true });
  assert.deepEqual(verifyProfileScopeMatch('   ', pid), { ok: true });
  assert.deepEqual(verifyProfileScopeMatch(pid, pid), { ok: true });
  assert.deepEqual(verifyProfileScopeMatch(` ${pid} `, pid), { ok: true });
  assert.deepEqual(verifyProfileScopeMatch(123, pid), {
    ok: false,
    reason: 'Requested profileId must be a string',
  });
  assert.deepEqual(verifyProfileScopeMatch(deriveProfileIdFromGoogleSub('other'), pid), {
    ok: false,
    reason: 'Requested profile does not match the authenticated Google account',
  });
  assert.deepEqual(verifyProfileScopeMatch('guest', pid), {
    ok: false,
    reason: 'Requested profile does not match the authenticated Google account',
  });
});

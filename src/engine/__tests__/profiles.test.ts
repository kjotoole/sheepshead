import assert from 'node:assert/strict';
import test from 'node:test';
import {
  base64UrlToBytes,
  buildGoogleAuthorizationUrl,
  buildNativeOAuthCallbackUrl,
  bytesToBase64Url,
  canStartGuestPlay,
  computeCodeChallengeS256,
  computeCodeChallengeS256Sync,
  createEmptyCareerStats,
  createGuestProfile,
  createInitialProfileStore,
  createProfileFromGoogleIdentity,
  decodeAndValidateIdTokenClaims,
  deriveProfileIdFromGoogleSub,
  deriveProfileIdFromGoogleSubSync,
  generateOAuthRequestParams,
  getAuthProviderLabel,
  getLinkedAccount,
  getPrimaryAuthProvider,
  getProfileStorageKeys,
  getSafeReturnRoute,
  GUEST_PROFILE_ID,
  hasMeaningfulGuestProgress,
  hasVerifiedAuthAccount,
  isNativeOAuthState,
  isOAuthPendingRequestFresh,
  LEGACY_ACTIVE_MATCH_STORAGE_KEY,
  LEGACY_SETTINGS_STORAGE_KEY,
  linkGooglePlayAccount,
  mapAuthJsErrorCodeToMessage,
  maskEmailForDisplay,
  mergeGuestProfileIntoRegistered,
  NATIVE_OAUTH_STATE_PREFIX,
  OAUTH_PENDING_TTL_MS,
  recordCareerHandResult,
  removeProfileFromStore,
  sanitizeAuthErrorForUi,
  sanitizeEmail,
  sanitizeGoogleAvatarUrl,
  sanitizeProfileIdForKey,
  sha256Pure,
  unlinkProviderFromProfile,
  upsertProfileInStore,
  utf8ToBytes,
  validateProfileStore,
  verifyConstantTimeEqual,
} from '../profiles';

function makeFakeJwt(header: Record<string, unknown>, payload: Record<string, unknown>): string {
  const h = bytesToBase64Url(utf8ToBytes(JSON.stringify(header)));
  const p = bytesToBase64Url(utf8ToBytes(JSON.stringify(payload)));
  return `${h}.${p}.fake_sig_for_claim_tests`;
}

test('pure SHA-256 matches FIPS 180-4 test vector and PKCE RFC 7636 Appendix B vector', async () => {
  const abcDigest = sha256Pure(utf8ToBytes('abc'));
  const abcHex = Array.from(abcDigest, (b) => b.toString(16).padStart(2, '0')).join('');
  assert.equal(abcHex, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');

  // RFC 7636 Appendix B PKCE S256 vector
  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  const expectedChallenge = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
  assert.equal(computeCodeChallengeS256Sync(verifier), expectedChallenge);
  assert.equal(await computeCodeChallengeS256(verifier), expectedChallenge);

  // Base64URL round-trip
  const sample = utf8ToBytes('Sheepshead Fold ♣♠♥♦');
  const encoded = bytesToBase64Url(sample);
  const decoded = base64UrlToBytes(encoded);
  assert.ok(decoded);
  assert.deepEqual(decoded, sample);
  assert.equal(base64UrlToBytes('bad+chars/='), null);
});

test('generateOAuthRequestParams, constant-time verify, and TTL freshness enforce CSRF/PKCE invariants', async () => {
  const params = await generateOAuthRequestParams({ now: 1_000_000 });
  assert.equal(params.codeChallengeMethod, 'S256');
  assert.ok(params.state.length >= 40);
  assert.ok(params.nonce.length >= 40);
  assert.ok(params.codeVerifier.length >= 43 && params.codeVerifier.length <= 128);
  assert.equal(params.codeChallenge, await computeCodeChallengeS256(params.codeVerifier));

  assert.equal(verifyConstantTimeEqual(params.state, params.state), true);
  assert.equal(verifyConstantTimeEqual(params.state, `${params.state}x`), false);
  assert.equal(verifyConstantTimeEqual('abcdef', 'abcdeg'), false);

  const pending = {
    state: params.state,
    nonce: params.nonce,
    codeVerifier: params.codeVerifier,
    provider: 'google' as const,
    intent: 'sign-in' as const,
    redirectUri: 'https://example.com/auth/callback',
    returnTo: '/profile',
    createdAt: 1_000_000,
  };
  assert.equal(isOAuthPendingRequestFresh(pending, 1_000_000 + 5000), true);
  assert.equal(isOAuthPendingRequestFresh(pending, 1_000_000 + OAUTH_PENDING_TTL_MS + 1), false);
  assert.equal(isOAuthPendingRequestFresh({ ...pending, createdAt: 1_000_000 + 120_000 }, 1_000_000), false);
  assert.equal(isOAuthPendingRequestFresh({ ...pending, codeVerifier: 'short' }, 1_000_000), false);
});

test('buildGoogleAuthorizationUrl uses S256 PKCE, select_account, and games_lite scope for Play linking', () => {
  const signInUrl = new URL(
    buildGoogleAuthorizationUrl({
      clientId: '123.apps.googleusercontent.com',
      redirectUri: 'https://app.example.com/auth/callback',
      state: 'state_value_1234567890',
      nonce: 'nonce_value_1234567890',
      codeChallenge: 'challenge_1234567890',
      intent: 'sign-in',
    }),
  );
  assert.equal(signInUrl.origin, 'https://accounts.google.com');
  assert.equal(signInUrl.searchParams.get('response_type'), 'code');
  assert.equal(signInUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(signInUrl.searchParams.get('access_type'), 'online');
  assert.equal(signInUrl.searchParams.get('scope'), 'openid email profile');

  const playUrl = new URL(
    buildGoogleAuthorizationUrl({
      clientId: '123.apps.googleusercontent.com',
      redirectUri: 'https://app.example.com/auth/callback',
      state: 'state_value_1234567890',
      nonce: 'nonce_value_1234567890',
      codeChallenge: 'challenge_1234567890',
      intent: 'link-google-play',
    }),
  );
  assert.ok(new Set((playUrl.searchParams.get('scope') ?? '').split(/\s+/)).has('https://www.googleapis.com/auth/games_lite'));
});

test('decodeAndValidateIdTokenClaims validates iss, aud, exp, nonce, alg, and email_verified', () => {
  const nowSec = 1_700_000_000;
  const validJwt = makeFakeJwt(
    { alg: 'RS256', kid: 'k1' },
    {
      iss: 'https://accounts.google.com',
      aud: 'client-123',
      sub: '112233445566',
      exp: nowSec + 3600,
      iat: nowSec - 10,
      nonce: 'nonce-abc-1234567890',
      email: 'Alice@Example.com',
      email_verified: true,
      name: 'Alice\u202E',
      picture: 'https://lh3.googleusercontent.com/a/photo123',
    },
  );
  const ok = decodeAndValidateIdTokenClaims(validJwt, {
    expectedClientId: 'client-123',
    expectedNonce: 'nonce-abc-1234567890',
    nowSeconds: nowSec,
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.claims.sub, '112233445566');
    assert.equal(ok.claims.email, 'alice@example.com');
    assert.equal(ok.claims.name, 'Alice');
    assert.equal(ok.claims.picture, 'https://lh3.googleusercontent.com/a/photo123');
  }

  // Reject wrong alg (alg: none attack)
  const noneJwt = makeFakeJwt(
    { alg: 'none' },
    { iss: 'https://accounts.google.com', aud: 'client-123', sub: '1', exp: nowSec + 100 },
  );
  assert.equal(decodeAndValidateIdTokenClaims(noneJwt, { nowSeconds: nowSec }).ok, false);

  // Reject wrong audience / nonce / expired / issuer / unverified email
  assert.equal(
    decodeAndValidateIdTokenClaims(validJwt, { expectedClientId: 'wrong', nowSeconds: nowSec }).ok,
    false,
  );
  assert.equal(
    decodeAndValidateIdTokenClaims(validJwt, {
      expectedClientId: 'client-123',
      expectedNonce: 'wrong-nonce',
      nowSeconds: nowSec,
    }).ok,
    false,
  );
  assert.equal(
    decodeAndValidateIdTokenClaims(validJwt, {
      expectedClientId: 'client-123',
      nowSeconds: nowSec + 9999,
    }).ok,
    false,
  );

  const badIssJwt = makeFakeJwt(
    { alg: 'RS256' },
    { iss: 'https://evil.example.com', aud: 'client-123', sub: '1', exp: nowSec + 100 },
  );
  assert.equal(decodeAndValidateIdTokenClaims(badIssJwt, { nowSeconds: nowSec }).ok, false);

  const unverifiedEmailJwt = makeFakeJwt(
    { alg: 'RS256' },
    {
      iss: 'https://accounts.google.com',
      aud: 'client-123',
      sub: '1',
      exp: nowSec + 100,
      email: 'a@b.com',
      email_verified: false,
    },
  );
  assert.equal(decodeAndValidateIdTokenClaims(unverifiedEmailJwt, { nowSeconds: nowSec }).ok, false);
});

test('avatar URL allowlist, email sanitizer/masking, and open-redirect guard block malicious inputs', () => {
  assert.equal(
    sanitizeGoogleAvatarUrl('https://lh3.googleusercontent.com/a/ACg8oc'),
    'https://lh3.googleusercontent.com/a/ACg8oc',
  );
  assert.equal(sanitizeGoogleAvatarUrl('http://lh3.googleusercontent.com/a/x'), undefined);
  assert.equal(sanitizeGoogleAvatarUrl('https://evil.com/tracker.png'), undefined);
  assert.equal(sanitizeGoogleAvatarUrl('https://user:pass@lh3.googleusercontent.com/a/x'), undefined);
  assert.equal(sanitizeGoogleAvatarUrl('javascript:alert(1)'), undefined);
  assert.equal(
    sanitizeGoogleAvatarUrl('https://lh3.googleusercontent.com.evil.com/a/x'),
    undefined,
  );

  assert.equal(sanitizeEmail('  Kevin@Example.COM '), 'kevin@example.com');
  assert.equal(sanitizeEmail('not-an-email'), undefined);
  assert.equal(maskEmailForDisplay('kevin@example.com'), 'k***n@example.com');
  assert.equal(maskEmailForDisplay('ab@x.co'), 'a***@x.co');

  // Open-redirect protection
  assert.equal(getSafeReturnRoute('/profile'), '/profile');
  assert.equal(getSafeReturnRoute('/play?mode=solo-bots'), '/play');
  assert.equal(getSafeReturnRoute('//evil.com/phish'), '/profile');
  assert.equal(getSafeReturnRoute('https://evil.com'), '/profile');
  assert.equal(getSafeReturnRoute('/\\evil.com'), '/profile');
  assert.equal(getSafeReturnRoute('/unknown-route'), '/profile');
  assert.equal(canStartGuestPlay(), true);
});

test('profile storage keys preserve guest legacy keys and isolate registered profiles', async () => {
  const guestKeys = getProfileStorageKeys(GUEST_PROFILE_ID);
  assert.equal(guestKeys.settingsKey, LEGACY_SETTINGS_STORAGE_KEY);
  assert.equal(guestKeys.activeMatchKey, LEGACY_ACTIVE_MATCH_STORAGE_KEY);

  const idA = deriveProfileIdFromGoogleSubSync('google-sub-alice');
  const idAAsync = await deriveProfileIdFromGoogleSub('google-sub-alice');
  const idB = deriveProfileIdFromGoogleSubSync('google-sub-bob');
  assert.equal(idA, idAAsync);
  assert.notEqual(idA, idB);
  assert.ok(!idA.includes('alice'));

  const keysA = getProfileStorageKeys(idA);
  const keysB = getProfileStorageKeys(idB);
  assert.notEqual(keysA.settingsKey, keysB.settingsKey);
  assert.notEqual(keysA.activeMatchKey, keysB.activeMatchKey);
  assert.notEqual(keysA.settingsKey, guestKeys.settingsKey);

  // Path traversal / injection attempt falls back safely to guest
  assert.equal(sanitizeProfileIdForKey('../../evil'), GUEST_PROFILE_ID);
});

test('profile lifecycle: Google creation, Play link/unlink, career stats, guest merge, and validation', () => {
  const guest = createGuestProfile(100);
  assert.equal(guest.id, GUEST_PROFILE_ID);
  assert.throws(() => linkGooglePlayAccount(guest, { playerId: 'p1', displayName: 'Tag' }));

  const googleUser = createProfileFromGoogleIdentity(
    {
      sub: '123456789012345',
      name: 'Klara',
      email: 'klara@example.com',
      avatarUrl: 'https://lh3.googleusercontent.com/a/klara',
    },
    200,
  );
  assert.equal(googleUser.kind, 'registered');
  assert.equal(getLinkedAccount(googleUser, 'google')?.verified, true);
  assert.equal(getLinkedAccount(googleUser, 'google-play'), null);

  const linked = linkGooglePlayAccount(
    googleUser,
    {
      playerId: 'g_play_998877',
      displayName: 'KlaraWI',
      gamerTag: 'KlaraWI',
      scopes: ['https://www.googleapis.com/auth/games_lite'],
    },
    300,
  );
  assert.equal(getLinkedAccount(linked, 'google-play')?.gamerTag, 'KlaraWI');
  assert.equal(linked.syncVersion, googleUser.syncVersion + 1);

  assert.throws(() => unlinkProviderFromProfile(linked, 'google'));
  const unlinked = unlinkProviderFromProfile(linked, 'google-play', 400);
  assert.equal(getLinkedAccount(unlinked, 'google-play'), null);

  // Career stats & guest merge
  let guestStats = createEmptyCareerStats();
  guestStats = recordCareerHandResult(guestStats, 4, {
    isPicker: true,
    isSolo: true,
    trickPoints: 72,
    playedAt: 500,
  });
  guestStats = recordCareerHandResult(guestStats, -2, { trickPoints: 30, playedAt: 600 });
  assert.equal(guestStats.handsPlayed, 2);
  assert.equal(guestStats.handsWon, 1);
  assert.equal(guestStats.solos, 1);
  assert.equal(guestStats.soloWins, 1);
  assert.equal(guestStats.bestStreak, 1);
  assert.equal(guestStats.currentStreak, 0);
  assert.equal(guestStats.netScore, 2);
  assert.equal(guestStats.bestHandScore, 4);

  assert.equal(hasMeaningfulGuestProgress({ guestStats }), true);
  const merged = mergeGuestProfileIntoRegistered(linked, { ...guest, stats: guestStats }, 700);
  assert.equal(merged.stats.handsPlayed, 2);
  assert.equal(merged.stats.solos, 1);

  // Store validation & prototype pollution defense
  let store = createInitialProfileStore(100);
  store = upsertProfileInStore(store, merged);
  store = { ...store, activeProfileId: merged.id };
  const validated = validateProfileStore(JSON.parse(JSON.stringify(store)));
  assert.ok(validated);
  assert.equal(validated.activeProfileId, merged.id);
  assert.equal(validated.profiles.length, 2);

  // Reject poisoned root
  const poisoned = JSON.parse('{"version":1,"__proto__":{"polluted":true},"profiles":[]}');
  assert.equal(validateProfileStore(poisoned), null);

  // Guest profile cannot be deleted
  const afterGuestDelete = removeProfileFromStore(store, GUEST_PROFILE_ID);
  assert.ok(afterGuestDelete.profiles.some((p) => p.id === GUEST_PROFILE_ID));

  // Deleting registered user reverts active profile to guest
  const afterUserDelete = removeProfileFromStore(store, merged.id);
  assert.equal(afterUserDelete.activeProfileId, GUEST_PROFILE_ID);
  assert.equal(afterUserDelete.profiles.length, 1);
});

test('isNativeOAuthState and buildNativeOAuthCallbackUrl strictly validate native relay params', () => {
  const validState = `${NATIVE_OAUTH_STATE_PREFIX}0123456789abcdef_XYZ`;
  assert.equal(isNativeOAuthState(validState), true);
  assert.equal(isNativeOAuthState('0123456789abcdef_XYZ'), false);
  assert.equal(isNativeOAuthState('native.short'), false);
  assert.equal(isNativeOAuthState(`${NATIVE_OAUTH_STATE_PREFIX}bad!chars\r\n12345678`), false);
  assert.equal(isNativeOAuthState(undefined), false);

  const codeUrl = buildNativeOAuthCallbackUrl({
    code: '4/0Abc_123-xyz~.+',
    state: validState,
  });
  assert.ok(codeUrl);
  const parsedCode = new URL(codeUrl);
  assert.equal(parsedCode.protocol, 'sheepshead:');
  assert.equal(parsedCode.hostname, 'auth');
  assert.equal(parsedCode.pathname, '/callback');
  assert.equal(parsedCode.searchParams.get('code'), '4/0Abc_123-xyz~.+');
  assert.equal(parsedCode.searchParams.get('state'), validState);

  const errUrl = buildNativeOAuthCallbackUrl({
    error: 'access_denied',
    state: validState,
  });
  assert.equal(errUrl, `sheepshead://auth/callback?error=access_denied&state=${validState}`);

  // Reject non-native state, short state, CRLF/injection, missing code+error
  assert.equal(
    buildNativeOAuthCallbackUrl({ code: 'abc123', state: '0123456789abcdef_XYZ' }),
    null,
  );
  assert.equal(
    buildNativeOAuthCallbackUrl({ code: 'abc123', state: 'native.too_short' }),
    null,
  );
  assert.equal(
    buildNativeOAuthCallbackUrl({ code: 'abc\r\nLocation:https://evil.com', state: validState }),
    null,
  );
  assert.equal(
    buildNativeOAuthCallbackUrl({ error: 'access_denied&foo=bar', state: validState }),
    null,
  );
  assert.equal(
    buildNativeOAuthCallbackUrl({ state: validState }),
    null,
  );
});

test('sanitizeGoogleAvatarUrl and getSafeReturnRoute reject consecutive unsafe bidi/control strings (no /g lastIndex bug)', () => {
  const evilAvatar = 'https://lh3.googleusercontent.com/a/\u202Eevil';
  assert.equal(sanitizeGoogleAvatarUrl(evilAvatar), undefined);
  assert.equal(sanitizeGoogleAvatarUrl(evilAvatar), undefined);
  assert.equal(sanitizeGoogleAvatarUrl(evilAvatar), undefined);

  const evilRoute = '/profile\u202E';
  assert.equal(getSafeReturnRoute(evilRoute, '/'), '/');
  assert.equal(getSafeReturnRoute(evilRoute, '/'), '/');
  assert.equal(getSafeReturnRoute(evilRoute, '/'), '/');
});

test('getSafeReturnRoute permits /history and getProfileStorageKeys isolates handHistoryKey', () => {
  assert.equal(getSafeReturnRoute('/history', '/'), '/history');
  const guestKeys = getProfileStorageKeys(GUEST_PROFILE_ID);
  const userKeys = getProfileStorageKeys('google_0123456789abcdef01234567');
  assert.equal(guestKeys.handHistoryKey, 'sheepshead_club_hand_history_v1');
  assert.notEqual(userKeys.handHistoryKey, guestKeys.handHistoryKey);
  assert.ok(userKeys.handHistoryKey.includes('google_0123456789abcdef01234567'));
});

test('sanitizeAuthErrorForUi replaces technical jargon with friendly messages', () => {
  const fb = 'Could not sign in. Please try again.';
  assert.equal(sanitizeAuthErrorForUi(null, fb), fb);
  assert.equal(sanitizeAuthErrorForUi('', fb), fb);
  assert.equal(
    sanitizeAuthErrorForUi('Google email is not verified', fb),
    'Please verify your Google email address before signing in.',
  );
  assert.equal(sanitizeAuthErrorForUi('Signing key not found in Google JWKS', fb), fb);
  assert.equal(sanitizeAuthErrorForUi('ID token nonce mismatch', fb), fb);
  assert.equal(sanitizeAuthErrorForUi('Google OAuth server credentials are not configured', fb), fb);
  assert.equal(sanitizeAuthErrorForUi('Unsupported API version', fb), fb);
  assert.equal(sanitizeAuthErrorForUi('Origin not allowed', fb), fb);
  assert.equal(sanitizeAuthErrorForUi('Please try again later.', fb), 'Please try again later.');
});

test('Auth.js primary provider helpers, labels, and error mapping cover Google, Apple, and Keycloak', () => {
  const guest = createGuestProfile(100);
  assert.equal(getPrimaryAuthProvider(guest), null);
  assert.equal(getPrimaryAuthProvider(null), null);
  assert.equal(hasVerifiedAuthAccount(guest), false);

  const googleUser = createProfileFromGoogleIdentity(
    { sub: 'g-1', name: 'Gina', email: 'gina@example.com' },
    100,
  );
  assert.equal(getPrimaryAuthProvider(googleUser), 'google');
  assert.equal(hasVerifiedAuthAccount(googleUser), true);

  const appleUser = {
    ...googleUser,
    linkedAccounts: [
      {
        provider: 'apple' as const,
        providerAccountId: 'a-1',
        displayName: 'Alex',
        linkedAt: 100,
        verified: true,
      },
    ],
  };
  assert.equal(getPrimaryAuthProvider(appleUser), 'apple');
  assert.equal(hasVerifiedAuthAccount(appleUser), true);

  const keycloakUser = {
    ...googleUser,
    linkedAccounts: [
      {
        provider: 'keycloak' as const,
        providerAccountId: 'k-1',
        displayName: 'Bob',
        linkedAt: 100,
        verified: true,
      },
    ],
  };
  assert.equal(getPrimaryAuthProvider(keycloakUser), 'keycloak');
  assert.equal(hasVerifiedAuthAccount(keycloakUser), true);

  const unverifiedUser = {
    ...appleUser,
    linkedAccounts: [{ ...appleUser.linkedAccounts[0], verified: false }],
  };
  assert.equal(getPrimaryAuthProvider(unverifiedUser), null);
  assert.equal(hasVerifiedAuthAccount(unverifiedUser), false);

  assert.equal(getAuthProviderLabel('google'), 'Google');
  assert.equal(getAuthProviderLabel('apple'), 'Apple');
  assert.equal(getAuthProviderLabel('keycloak'), 'Keycloak');

  assert.ok(/another sign-in method/i.test(mapAuthJsErrorCodeToMessage('OAuthAccountNotLinked')));
  assert.ok(/declined|not verified/i.test(mapAuthJsErrorCodeToMessage('AccessDenied')));
  assert.ok(/Could not finish signing in/i.test(mapAuthJsErrorCodeToMessage('OAuthCallbackError')));
  assert.ok(/Could not finish signing in/i.test(mapAuthJsErrorCodeToMessage('OAuthSignin')));
  assert.ok(/not configured/i.test(mapAuthJsErrorCodeToMessage('Configuration')));
  assert.ok(/expired/i.test(mapAuthJsErrorCodeToMessage('Verification')));
  assert.ok(/Guest/i.test(mapAuthJsErrorCodeToMessage('Unknown')));
  assert.ok(/Guest/i.test(mapAuthJsErrorCodeToMessage(undefined)));

  assert.throws(() => unlinkProviderFromProfile(appleUser, 'apple'));
  assert.throws(() => unlinkProviderFromProfile(keycloakUser, 'keycloak'));
});

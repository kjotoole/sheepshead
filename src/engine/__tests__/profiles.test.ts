import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bytesToBase64Url,
  computeCodeChallengeS256,
  createEmptyCareerStats,
  createGuestProfile,
  createInitialProfileStore,
  generateOAuthRequestParams,
  getAuthProviderLabel,
  getLinkedAccount,
  getPrimaryAuthProvider,
  getProfileStorageKeys,
  getSafeReturnRoute,
  getSecureRandomBytes,
  GUEST_PROFILE_ID,
  hasMeaningfulGuestProgress,
  hasVerifiedAuthAccount,
  LEGACY_ACTIVE_MATCH_STORAGE_KEY,
  LEGACY_SETTINGS_STORAGE_KEY,
  mapAuthJsErrorCodeToMessage,
  maskEmailForDisplay,
  mergeGuestProfileIntoRegistered,
  recordCareerHandResult,
  removeProfileFromStore,
  sanitizeAuthErrorForUi,
  sanitizeEmail,
  sanitizeGoogleAvatarUrl,
  sanitizeProfileIdForKey,
  sha256Bytes,
  unlinkProviderFromProfile,
  upsertProfileInStore,
  UserProfileRecord,
  utf8ToBytes,
  validateProfileStore,
  validateUserProfile,
} from '../profiles';

function makeRegisteredProfile(
  overrides: {
    id?: string;
    provider?: 'google' | 'apple' | 'keycloak';
    providerAccountId?: string;
    displayName?: string;
    email?: string;
    avatarUrl?: string;
    withGooglePlay?: boolean;
    now?: number;
  } = {},
): UserProfileRecord {
  const now = overrides.now ?? 200;
  const provider = overrides.provider ?? 'google';
  const id = overrides.id ?? `${provider}_0123456789abcdef01234567`;
  const linkedAccounts: Record<string, unknown>[] = [
    {
      provider,
      providerAccountId: overrides.providerAccountId ?? '123456789012345',
      email: overrides.email,
      displayName: overrides.displayName ?? 'Klara',
      avatarUrl: overrides.avatarUrl,
      linkedAt: now,
      verified: true,
    },
  ];
  if (overrides.withGooglePlay) {
    linkedAccounts.push({
      provider: 'google-play',
      providerAccountId: 'g_play_998877',
      displayName: 'KlaraWI',
      gamerTag: 'KlaraWI',
      scopes: ['https://www.googleapis.com/auth/games_lite'],
      linkedAt: now + 100,
      verified: true,
    });
  }
  const validated = validateUserProfile({
    id,
    kind: 'registered',
    displayName: overrides.displayName ?? 'Klara',
    email: overrides.email,
    avatarUrl: overrides.avatarUrl,
    linkedAccounts,
    stats: createEmptyCareerStats(),
    createdAt: now,
    lastActiveAt: now,
    syncVersion: 1,
  });
  assert.ok(validated, 'fixture profile must pass validateUserProfile');
  return validated;
}

test('utf8ToBytes, bytesToBase64Url, sha256Bytes, and PKCE S256 match RFC 7636 Appendix B vector', async () => {
  const sample = utf8ToBytes('Sheepshead Fold ♣♠♥♦');
  const encoded = bytesToBase64Url(sample);
  assert.equal(encoded.includes('+'), false);
  assert.equal(encoded.includes('/'), false);
  assert.equal(encoded.includes('='), false);

  const abcDigest = await sha256Bytes(utf8ToBytes('abc'));
  const abcHex = Array.from(abcDigest, (b) => b.toString(16).padStart(2, '0')).join('');
  assert.equal(abcHex, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');

  // Custom sha256Impl override (used by native expo-crypto)
  const webSha256 = async (bytes: Uint8Array): Promise<Uint8Array> => {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', copy));
  };
  const customDigest = await sha256Bytes(utf8ToBytes('abc'), webSha256);
  assert.deepEqual(customDigest, abcDigest);

  // RFC 7636 Appendix B PKCE S256 vector
  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  const expectedChallenge = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
  assert.equal(await computeCodeChallengeS256(verifier), expectedChallenge);
  assert.equal(await computeCodeChallengeS256(verifier, webSha256), expectedChallenge);
});

test('generateOAuthRequestParams and getSecureRandomBytes produce valid PKCE params with injectable crypto', async () => {
  const defaultBytes = getSecureRandomBytes(16);
  assert.equal(defaultBytes.length, 16);

  let shaCalls = 0;
  let randomCalls = 0;
  const params = await generateOAuthRequestParams({
    now: 1_000_000,
    getRandomBytes: (len) => {
      randomCalls += 1;
      return Uint8Array.from({ length: len }, (_, i) => (i * 13 + 7) % 256);
    },
    sha256: async (bytes) => {
      shaCalls += 1;
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', copy));
    },
  });
  assert.equal(params.codeChallengeMethod, 'S256');
  assert.equal(params.createdAt, 1_000_000);
  assert.equal(randomCalls, 3);
  assert.equal(shaCalls, 1);
  assert.ok(params.codeVerifier.length >= 43 && params.codeVerifier.length <= 128);
  assert.equal(params.codeChallenge, await computeCodeChallengeS256(params.codeVerifier));

  const fallbackParams = await generateOAuthRequestParams({ now: 2_000_000 });
  assert.equal(fallbackParams.codeChallengeMethod, 'S256');
  assert.equal(fallbackParams.createdAt, 2_000_000);
  assert.equal(
    fallbackParams.codeChallenge,
    await computeCodeChallengeS256(fallbackParams.codeVerifier),
  );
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
  assert.equal(getSafeReturnRoute('/history', '/'), '/history');
  assert.equal(getSafeReturnRoute('/play?mode=solo-bots'), '/play');
  assert.equal(getSafeReturnRoute('//evil.com/phish'), '/profile');
  assert.equal(getSafeReturnRoute('https://evil.com'), '/profile');
  assert.equal(getSafeReturnRoute('/\\evil.com'), '/profile');
  assert.equal(getSafeReturnRoute('/unknown-route'), '/profile');
});

test('profile storage keys preserve guest legacy keys and isolate registered profiles', () => {
  const guestKeys = getProfileStorageKeys(GUEST_PROFILE_ID);
  assert.equal(guestKeys.settingsKey, LEGACY_SETTINGS_STORAGE_KEY);
  assert.equal(guestKeys.activeMatchKey, LEGACY_ACTIVE_MATCH_STORAGE_KEY);
  assert.equal(guestKeys.handHistoryKey, 'sheepshead_club_hand_history_v1');

  const idA = 'google_0123456789abcdef01234567';
  const idB = 'apple_fedcba9876543210fedcba98';
  const keysA = getProfileStorageKeys(idA);
  const keysB = getProfileStorageKeys(idB);
  assert.notEqual(keysA.settingsKey, keysB.settingsKey);
  assert.notEqual(keysA.activeMatchKey, keysB.activeMatchKey);
  assert.notEqual(keysA.handHistoryKey, guestKeys.handHistoryKey);
  assert.ok(keysA.handHistoryKey.includes(idA));

  // Path traversal / injection attempt falls back safely to guest
  assert.equal(sanitizeProfileIdForKey('../../evil'), GUEST_PROFILE_ID);
});

test('profile lifecycle: validation, Play unlink, career stats, guest merge, and store guards', () => {
  const guest = createGuestProfile(100);
  assert.equal(guest.id, GUEST_PROFILE_ID);

  const linked = makeRegisteredProfile({
    email: 'klara@example.com',
    avatarUrl: 'https://lh3.googleusercontent.com/a/klara',
    withGooglePlay: true,
    now: 200,
  });
  assert.equal(linked.kind, 'registered');
  assert.equal(getLinkedAccount(linked, 'google')?.verified, true);
  assert.equal(getLinkedAccount(linked, 'google-play')?.gamerTag, 'KlaraWI');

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

  const googleUser = makeRegisteredProfile({
    provider: 'google',
    providerAccountId: 'g-1',
    displayName: 'Gina',
    email: 'gina@example.com',
    now: 100,
  });
  assert.equal(getPrimaryAuthProvider(googleUser), 'google');
  assert.equal(hasVerifiedAuthAccount(googleUser), true);

  const appleUser = makeRegisteredProfile({
    id: 'apple_0123456789abcdef01234567',
    provider: 'apple',
    providerAccountId: 'a-1',
    displayName: 'Alex',
    now: 100,
  });
  assert.equal(getPrimaryAuthProvider(appleUser), 'apple');
  assert.equal(hasVerifiedAuthAccount(appleUser), true);

  const keycloakUser = makeRegisteredProfile({
    id: 'keycloak_0123456789abcdef01234567',
    provider: 'keycloak',
    providerAccountId: 'k-1',
    displayName: 'Bob',
    now: 100,
  });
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

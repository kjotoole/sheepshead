import crypto from 'node:crypto';

export const ALLOWED_GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
export const SAFE_GOOGLE_PROFILE_ID_RE = /^google_[a-f0-9]{24}$/;
export const SAFE_ACCOUNT_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
export const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
export const SESSION_ID_RE = /^[A-Za-z0-9_-]{32,64}$/;
export const PROFILE_ID_HEADER_NAME = 'x-sheepshead-profile-id';

/**
 * Returns the lowercase hex SHA-256 digest of a UTF-8 string.
 */
export function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

/**
 * Constant-time string equality check using SHA-256-safe UTF-8 byte comparison.
 */
export function timingSafeEqualStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Deterministically derives the canonical opaque profile ID from a verified Google `sub`.
 */
export function deriveProfileIdFromGoogleSub(googleSub) {
  if (typeof googleSub !== 'string' || !SAFE_ACCOUNT_ID_RE.test(googleSub)) {
    return null;
  }
  const hash = crypto
    .createHash('sha256')
    .update(`sheepshead-fold:google:v1:${googleSub}`, 'utf8')
    .digest('hex');
  return `google_${hash.slice(0, 24)}`;
}

/**
 * Derives the HMAC signing key for server sessions by binding `SESSION_SECRET` to the
 * server's configured Google OAuth client credentials (`GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET`).
 * Rotating or removing any Google OAuth credential immediately invalidates existing sessions.
 */
export function deriveGoogleBoundSessionKey({ sessionSecret, googleClientId, googleClientSecret } = {}) {
  const sec = typeof sessionSecret === 'string' ? sessionSecret.trim() : '';
  const cid = typeof googleClientId === 'string' ? googleClientId.trim() : '';
  const csec = typeof googleClientSecret === 'string' ? googleClientSecret.trim() : '';
  if (!sec || !cid || !csec) return null;
  return crypto
    .createHmac('sha256', sec)
    .update(`sheepshead-oauth-session-key:v2:${cid}:${csec}`, 'utf8')
    .digest();
}

/**
 * Signs an opaque session ID using the Google-OAuth-bound session key.
 */
export function signSessionToken(sessionId, signingKey) {
  if (!signingKey || typeof sessionId !== 'string' || !SESSION_ID_RE.test(sessionId)) {
    return null;
  }
  const mac = crypto.createHmac('sha256', signingKey).update(sessionId, 'utf8').digest('base64url');
  return `${sessionId}.${mac}`;
}

/**
 * Verifies a signed opaque session token and returns its raw session ID if valid.
 */
export function verifySessionToken(token, signingKey) {
  if (!signingKey || typeof token !== 'string') return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const sessionId = token.slice(0, dot);
  const mac = token.slice(dot + 1);
  if (!SESSION_ID_RE.test(sessionId) || !mac) return null;
  const expectedMac = crypto
    .createHmac('sha256', signingKey)
    .update(sessionId, 'utf8')
    .digest('base64url');
  if (!timingSafeEqualStr(mac, expectedMac)) return null;
  return sessionId;
}

/**
 * Computes the server-side MAC binding a stored session record to a specific Google subject,
 * OAuth client audience, and provisioned profile ID.
 */
export function computeSessionBindingMac({
  signingKey,
  sessionId,
  profileId,
  googleSubHash,
  googleAudience,
} = {}) {
  if (
    !signingKey ||
    typeof sessionId !== 'string' ||
    !SESSION_ID_RE.test(sessionId) ||
    typeof profileId !== 'string' ||
    !SAFE_GOOGLE_PROFILE_ID_RE.test(profileId) ||
    typeof googleSubHash !== 'string' ||
    !SHA256_HEX_RE.test(googleSubHash) ||
    typeof googleAudience !== 'string' ||
    !googleAudience.trim()
  ) {
    return null;
  }
  return crypto
    .createHmac('sha256', signingKey)
    .update(
      `sheepshead-google-binding:v1:${sessionId}:${profileId}:${googleSubHash}:${googleAudience}`,
      'utf8',
    )
    .digest('base64url');
}

/**
 * Builds a complete Google-OAuth-bound session record suitable for storage.
 */
export function createGoogleBoundSessionRecord({
  signingKey,
  sessionId,
  profileId,
  googleSub,
  googleAudience,
  createdAt,
  expiresAt,
  googleVerifiedAt = createdAt,
} = {}) {
  if (!signingKey) {
    throw new Error('Google-bound session signing key is required');
  }
  if (typeof sessionId !== 'string' || !SESSION_ID_RE.test(sessionId)) {
    throw new Error('Invalid sessionId');
  }
  if (typeof profileId !== 'string' || !SAFE_GOOGLE_PROFILE_ID_RE.test(profileId)) {
    throw new Error('Invalid Google profileId');
  }
  const derivedId = deriveProfileIdFromGoogleSub(googleSub);
  if (!derivedId || !timingSafeEqualStr(derivedId, profileId)) {
    throw new Error('Google subject does not match profileId');
  }
  const cleanAudience = typeof googleAudience === 'string' ? googleAudience.trim() : '';
  if (!cleanAudience) {
    throw new Error('Google OAuth audience is required');
  }
  if (
    typeof createdAt !== 'number' ||
    !Number.isFinite(createdAt) ||
    typeof expiresAt !== 'number' ||
    !Number.isFinite(expiresAt) ||
    expiresAt <= createdAt
  ) {
    throw new Error('Invalid session timestamps');
  }
  const safeVerifiedAt =
    typeof googleVerifiedAt === 'number' && Number.isFinite(googleVerifiedAt)
      ? googleVerifiedAt
      : createdAt;
  const googleSubHash = sha256Hex(googleSub);
  const bindingMac = computeSessionBindingMac({
    signingKey,
    sessionId,
    profileId,
    googleSubHash,
    googleAudience: cleanAudience,
  });
  if (!bindingMac) {
    throw new Error('Failed to compute Google session binding MAC');
  }
  return {
    profileId,
    authProvider: 'google',
    googleSubHash,
    googleAudience: cleanAudience,
    googleVerifiedAt: safeVerifiedAt,
    bindingMac,
    createdAt,
    expiresAt,
  };
}

/**
 * Verifies that a loaded user record is a legitimately provisioned registered Google profile
 * matching both the expected opaque profile ID and expected Google subject hash.
 */
export function validateProvisionedGoogleProfile(
  userRecord,
  { expectedProfileId, expectedGoogleSubHash } = {},
) {
  const profile = userRecord?.profile;
  if (!profile || typeof profile !== 'object') {
    return { ok: false, reason: 'Profile record not found' };
  }
  if (profile.kind !== 'registered') {
    return { ok: false, reason: 'Only registered Google profiles may access server APIs' };
  }
  if (typeof profile.id !== 'string' || !SAFE_GOOGLE_PROFILE_ID_RE.test(profile.id)) {
    return { ok: false, reason: 'Invalid provisioned profile identifier' };
  }
  if (
    typeof expectedProfileId !== 'string' ||
    !timingSafeEqualStr(profile.id, expectedProfileId)
  ) {
    return { ok: false, reason: 'Profile identifier mismatch' };
  }
  if (typeof expectedGoogleSubHash !== 'string' || !SHA256_HEX_RE.test(expectedGoogleSubHash)) {
    return { ok: false, reason: 'Invalid Google subject hash' };
  }
  if (!Array.isArray(profile.linkedAccounts)) {
    return { ok: false, reason: 'Profile is missing linked Google account metadata' };
  }
  const googleAccount = profile.linkedAccounts.find(
    (acct) => acct && typeof acct === 'object' && acct.provider === 'google',
  );
  if (!googleAccount) {
    return { ok: false, reason: 'Profile has no linked Google account' };
  }
  if (googleAccount.verified !== true) {
    return { ok: false, reason: 'Linked Google account is not verified' };
  }
  const googleSub = googleAccount.providerAccountId;
  if (typeof googleSub !== 'string' || !SAFE_ACCOUNT_ID_RE.test(googleSub)) {
    return { ok: false, reason: 'Linked Google account subject is invalid' };
  }
  const derivedProfileId = deriveProfileIdFromGoogleSub(googleSub);
  if (!derivedProfileId || !timingSafeEqualStr(derivedProfileId, profile.id)) {
    return { ok: false, reason: 'Linked Google subject does not derive provisioned profile ID' };
  }
  if (!timingSafeEqualStr(sha256Hex(googleSub), expectedGoogleSubHash)) {
    return { ok: false, reason: 'Linked Google subject does not match authenticated credential' };
  }
  return { ok: true, googleSub };
}

/**
 * Validates that a stored session is unexpired, bound to an allowlisted Google OAuth client ID
 * and current server OAuth credentials via HMAC bindingMac, and points to a valid registered
 * Google profile matching the exact same Google subject.
 */
export function validateGoogleBoundSession(
  sess,
  userRecord,
  { signingKey, sessionId, allowedClientIds, now = Date.now() } = {},
) {
  if (!signingKey) {
    return { ok: false, reason: 'Google OAuth credentials are not configured' };
  }
  const clientIdList = Array.isArray(allowedClientIds)
    ? allowedClientIds.filter((id) => typeof id === 'string' && id.trim().length > 0)
    : [];
  if (clientIdList.length === 0) {
    return { ok: false, reason: 'No allowlisted Google OAuth client IDs configured' };
  }
  if (!sess || typeof sess !== 'object') {
    return { ok: false, reason: 'Session record missing' };
  }
  if (typeof sess.expiresAt !== 'number' || !Number.isFinite(sess.expiresAt) || sess.expiresAt <= now) {
    return { ok: false, expired: true, reason: 'Session expired' };
  }
  if (sess.authProvider !== 'google') {
    return { ok: false, reason: 'Session is not bound to Google OAuth' };
  }
  if (typeof sess.profileId !== 'string' || !SAFE_GOOGLE_PROFILE_ID_RE.test(sess.profileId)) {
    return { ok: false, reason: 'Session profileId is invalid' };
  }
  if (typeof sess.googleSubHash !== 'string' || !SHA256_HEX_RE.test(sess.googleSubHash)) {
    return { ok: false, reason: 'Session Google subject hash is missing or invalid' };
  }
  if (typeof sess.googleAudience !== 'string' || !sess.googleAudience.trim()) {
    return { ok: false, reason: 'Session Google audience is missing' };
  }
  const audienceAllowed = clientIdList.some((cid) =>
    timingSafeEqualStr(sess.googleAudience, cid),
  );
  if (!audienceAllowed) {
    return { ok: false, reason: 'Session Google audience is not allowlisted' };
  }
  const expectedMac = computeSessionBindingMac({
    signingKey,
    sessionId,
    profileId: sess.profileId,
    googleSubHash: sess.googleSubHash,
    googleAudience: sess.googleAudience,
  });
  if (!expectedMac || typeof sess.bindingMac !== 'string' || !timingSafeEqualStr(sess.bindingMac, expectedMac)) {
    return { ok: false, reason: 'Session Google OAuth binding verification failed' };
  }
  const profileCheck = validateProvisionedGoogleProfile(userRecord, {
    expectedProfileId: sess.profileId,
    expectedGoogleSubHash: sess.googleSubHash,
  });
  if (!profileCheck.ok) {
    return { ok: false, reason: profileCheck.reason };
  }
  return {
    ok: true,
    googleSub: profileCheck.googleSub,
    googleAudience: sess.googleAudience,
    profileId: sess.profileId,
  };
}

/**
 * Ensures an optional caller-supplied target profile ID strictly matches the
 * authenticated Google profile ID so clients cannot read/write across profiles.
 */
export function verifyProfileScopeMatch(requestedProfileId, authenticatedProfileId) {
  if (requestedProfileId === undefined || requestedProfileId === null) {
    return { ok: true };
  }
  if (typeof requestedProfileId !== 'string') {
    return { ok: false, reason: 'Requested profileId must be a string' };
  }
  const trimmed = requestedProfileId.trim();
  if (!trimmed) {
    return { ok: true };
  }
  if (typeof authenticatedProfileId !== 'string' || !timingSafeEqualStr(trimmed, authenticatedProfileId)) {
    return { ok: false, reason: 'Requested profile does not match the authenticated Google account' };
  }
  return { ok: true };
}

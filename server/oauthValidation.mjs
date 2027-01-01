import crypto from 'node:crypto';

export const PROFILE_ID_HEADER_NAME = 'x-sheepshead-profile-id';

/**
 * Returns the lowercase hex SHA-256 digest of a UTF-8 string.
 */
export function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

/**
 * Constant-time string equality check using UTF-8 byte comparison.
 */
export function timingSafeEqualStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Ensures an optional caller-supplied target profile ID strictly matches the
 * authenticated profile ID so clients cannot read/write across profiles.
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
    return { ok: false, reason: 'Requested profile does not match the authenticated account' };
  }
  return { ok: true };
}

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PROFILE_ID_HEADER_NAME,
  sha256Hex,
  timingSafeEqualStr,
  verifyProfileScopeMatch,
} from '../oauthValidation.mjs';

test('constants, sha256Hex, and timingSafeEqualStr', () => {
  assert.equal(PROFILE_ID_HEADER_NAME, 'x-sheepshead-profile-id');
  assert.equal(
    sha256Hex('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
  assert.equal(timingSafeEqualStr('abc', 'abc'), true);
  assert.equal(timingSafeEqualStr('abc', 'abd'), false);
  assert.equal(timingSafeEqualStr('abc', 'abcd'), false);
  assert.equal(timingSafeEqualStr('abc', 123), false);
  assert.equal(timingSafeEqualStr(null, 'abc'), false);
});

test('verifyProfileScopeMatch allows omitted/empty and enforces exact constant-time match', () => {
  const pid = 'user_0123456789abcdef';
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
  assert.deepEqual(verifyProfileScopeMatch('user_different_id_000', pid), {
    ok: false,
    reason: 'Requested profile does not match the authenticated account',
  });
  assert.deepEqual(verifyProfileScopeMatch(pid, 123), {
    ok: false,
    reason: 'Requested profile does not match the authenticated account',
  });
  assert.deepEqual(verifyProfileScopeMatch('guest', pid), {
    ok: false,
    reason: 'Requested profile does not match the authenticated account',
  });
});

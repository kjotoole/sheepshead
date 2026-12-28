import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatErrorForLog,
  isChunkLoadError,
  sanitizeLogContext,
  sanitizeLogString,
  sanitizeRouteForLog,
  validateClientLogBatch,
  validateClientLogEntry,
} from '../logging';

test('isChunkLoadError detects stale-bundle dynamic import errors across browsers', () => {
  assert.equal(isChunkLoadError(new Error('Loading chunk 42 failed.')), true);
  assert.equal(
    isChunkLoadError(
      new TypeError('Failed to fetch dynamically imported module: https://app.example/_expo/static/js/web/settings-abc.js'),
    ),
    true,
  );
  assert.equal(
    isChunkLoadError(new TypeError('error loading dynamically imported module')),
    true,
  );
  assert.equal(isChunkLoadError(new Error('Importing a module script failed.')), true);
  const named = new Error('Chunk failure');
  named.name = 'ChunkLoadError';
  assert.equal(isChunkLoadError(named), true);
  assert.equal(isChunkLoadError(new Error('GET /_expo/static/js/web/settings-4de129f4.js 404')), true);

  assert.equal(isChunkLoadError(new Error('Cannot read properties of undefined')), false);
  assert.equal(isChunkLoadError(null), false);
  assert.equal(isChunkLoadError(undefined), false);
});

test('sanitizeLogString redacts secrets, tokens, emails, OAuth params, and CRLF', () => {
  const dirty =
    'Fail\r\nfor user alice@example.com with Bearer secretToken123 at /auth/callback?code=4/abc&state=xyz123 and eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature123';
  const clean = sanitizeLogString(dirty, 500);
  assert.equal(clean.includes('\n'), false);
  assert.equal(clean.includes('\r'), false);
  assert.equal(clean.includes('alice@example.com'), false);
  assert.equal(clean.includes('secretToken123'), false);
  assert.equal(clean.includes('4/abc'), false);
  assert.equal(clean.includes('xyz123'), false);
  assert.equal(clean.includes('eyJhbGciOiJSUzI1NiJ9'), false);
  assert.ok(/\[REDACTED_EMAIL\]/.test(clean));
  assert.ok(/Bearer \[REDACTED\]/.test(clean));
  assert.ok(/code=\[REDACTED\]/.test(clean));
  assert.ok(/state=\[REDACTED\]/.test(clean));
  assert.ok(/\[REDACTED_JWT\]/.test(clean));
});

test('sanitizeRouteForLog strips query strings and hashes', () => {
  assert.equal(
    sanitizeRouteForLog('/auth/callback?code=secret&state=csrf#frag'),
    '/auth/callback',
  );
  assert.equal(sanitizeRouteForLog('/settings?tab=cpu'), '/settings');
  assert.equal(sanitizeRouteForLog(''), undefined);
});

test('sanitizeLogContext redacts sensitive keys and drops prototype pollution keys', () => {
  const raw = JSON.parse(
    '{"ok":true,"status":401,"email":"bob@example.com","access_token":"tok","__proto__":{"polluted":true},"codeVerifier":"ver"}',
  );
  const out = sanitizeLogContext(raw);
  assert.ok(out);
  assert.equal(out.ok, true);
  assert.equal(out.status, 401);
  assert.equal(out.email, '[REDACTED]');
  assert.equal(out.access_token, '[REDACTED]');
  assert.equal(out.codeVerifier, '[REDACTED]');
  assert.equal(Object.prototype.hasOwnProperty.call(out, '__proto__'), false);
});

test('validateClientLogEntry and validateClientLogBatch enforce schema and bounds', () => {
  const valid = validateClientLogEntry({
    severity: 'ERROR',
    event: 'chunk_load_error',
    message: 'Failed to load settings chunk',
    timestamp: '2026-12-23T04:44:05.000Z',
    route: '/settings?tab=cpu',
    platform: 'web',
    context: { status: 404, isChunkLoadError: true, token: 'must-redact' },
  });
  assert.ok(valid);
  assert.equal(valid.route, '/settings');
  assert.equal(valid.context?.token, '[REDACTED]');

  assert.equal(
    validateClientLogEntry({ severity: 'DEBUG_BAD', event: 'x', message: 'm' }),
    null,
  );
  assert.equal(
    validateClientLogEntry({ severity: 'ERROR', event: 'bad event!', message: 'm' }),
    null,
  );
  assert.equal(validateClientLogBatch({ entries: [] }), null);
  assert.equal(
    validateClientLogBatch({
      entries: Array.from({ length: 6 }, (_, i) => ({
        severity: 'INFO',
        event: `ev_${i}`,
        message: 'ok',
        timestamp: '2026-12-23T04:44:05.000Z',
      })),
    }),
    null,
  );
  assert.equal(formatErrorForLog(new Error('boom')).errorName, 'Error');
  const redactedInvite = sanitizeLogString('Opened /join?code=ABCDEFGHJK&t=SecretInviteToken12345', 200);
  assert.ok(!redactedInvite.includes('SecretInviteToken12345'));
  assert.ok(!redactedInvite.includes('ABCDEFGHJK'));
});

test('logging helpers handle truncation, allowNewlines, context value types, and formatErrorForLog variants', () => {
  assert.equal(sanitizeLogString(123, 50), '');
  assert.equal(sanitizeLogString('line1\r\nline2', 50, { allowNewlines: true }), 'line1\nline2');
  const truncated = sanitizeLogString('x'.repeat(20), 10);
  assert.equal(truncated.length, 10);
  assert.ok(truncated.endsWith('…'));

  assert.equal(sanitizeRouteForLog(null), undefined);
  assert.equal(sanitizeRouteForLog('   '), undefined);
  assert.equal(sanitizeRouteForLog('/?a=1'), '/');

  assert.equal(sanitizeLogContext('not-an-object'), undefined);
  assert.equal(sanitizeLogContext({}), undefined);
  const ctx = sanitizeLogContext({
    nil: null,
    undef: undefined,
    flag: false,
    num: 42,
    badNum: Number.NaN,
    err: new Error('boom'),
    obj: { toString: () => 'custom' },
  });
  assert.ok(ctx);
  assert.equal(ctx.nil, null);
  assert.equal(ctx.undef, null);
  assert.equal(ctx.flag, false);
  assert.equal(ctx.num, 42);
  assert.equal(ctx.badNum, 'NaN');
  assert.equal(ctx.err, 'Error: boom');
  assert.equal(ctx.obj, 'custom');

  // formatErrorForLog non-Error variants
  assert.deepEqual(formatErrorForLog('raw string error'), {
    errorName: 'Error',
    errorMessage: 'raw string error',
  });
  const plainErr = formatErrorForLog({ name: 'CustomErr', message: 'oops', stack: 'at foo' });
  assert.equal(plainErr.errorName, 'CustomErr');
  assert.equal(plainErr.errorMessage, 'oops');
  assert.equal(plainErr.stack, 'at foo');
  const barePlain = formatErrorForLog({});
  assert.equal(barePlain.errorName, 'Error');
  assert.equal(barePlain.errorMessage, 'Non-Error object thrown');
  assert.equal(formatErrorForLog(42).errorName, 'UnknownError');
});

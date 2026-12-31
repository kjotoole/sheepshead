import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuthServer, CSRF_HEADER_NAME, CSRF_HEADER_VALUE } from '../authServer.mjs';
import { createMemoryStore } from '../firestoreStore.mjs';
import {
  createStructuredLogger,
  isReservedServerEvent,
  sanitizePathForLog,
  validateClientLogBatch,
} from '../logger.mjs';

test('structured logger emits single-line Cloud Logging JSON with redaction and trace', () => {
  const lines = [];
  const logger = createStructuredLogger({
    service: 'test-svc',
    env: 'test',
    sink: (line, severity, record) => lines.push({ line, severity, record }),
  });

  logger.warn('oauth_callback_failed', 'Denied alice@example.com code=secret123\r\nforged', {
    requestId: 'req123',
    trace: 'projects/p/traces/abc',
    context: { email: 'alice@example.com', status: 401, codeVerifier: 'abc' },
  });

  assert.equal(lines.length, 1);
  assert.equal(lines[0].severity, 'WARNING');
  const parsed = JSON.parse(lines[0].line);
  assert.equal(parsed.severity, 'WARNING');
  assert.equal(parsed.event, 'oauth_callback_failed');
  assert.equal(parsed['logging.googleapis.com/labels'].service, 'test-svc');
  assert.equal(parsed['logging.googleapis.com/trace'], 'projects/p/traces/abc');
  assert.equal(parsed.message.includes('alice@example.com'), false);
  assert.equal(parsed.message.includes('secret123'), false);
  assert.equal(parsed.message.includes('\n'), false);
  assert.equal(parsed.context.email, '[REDACTED]');
  assert.equal(parsed.context.codeVerifier, '[REDACTED]');
  assert.equal(parsed.context.status, 401);
  assert.equal(sanitizePathForLog('/auth/callback?code=abc&state=123'), '/auth/callback');
  assert.equal(validateClientLogBatch({ entries: 'bad' }), null);

  for (const reserved of [
    'authjs_signin_denied',
    'authjs_error',
    'profile_scope_mismatch',
    'fetch_metadata_rejected',
    'host_rejected',
    'missing_auth_secret',
    'db_fresh_start_failed',
    'room_created',
    'firestore_project_unresolved',
    'server_shutdown',
  ]) {
    assert.equal(isReservedServerEvent(reserved), true, `Expected ${reserved} to be reserved`);
    assert.equal(
      validateClientLogBatch({
        entries: [{ severity: 'WARNING', event: reserved, message: 'spoofed audit event' }],
      }),
      null,
    );
  }
});

test('POST /api/logs accepts validated client logs, enforces CSRF, rejects bad payloads, and rate-limits', async () => {
  const emitted = [];
  const logger = createStructuredLogger({
    service: 'test-auth',
    env: 'test',
    sink: (_line, severity, record) => emitted.push({ severity, record }),
  });

  const server = createAuthServer({
    store: createMemoryStore(),
    logger,
    logRateLimitMax: 2,
    allowedOrigins: ['http://localhost:8081'],
    sessionSecret: 'test-secret-value-at-least-32-chars-long',
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. CSRF header required
    const noCsrf = await fetch(`${baseUrl}/api/logs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8081' },
      body: JSON.stringify({
        entries: [{ severity: 'ERROR', event: 'chunk_load_error', message: '404 chunk' }],
      }),
    });
    assert.equal(noCsrf.status, 403);

    // 2. Valid batch succeeds with 204 and emits structured client log with redacted context
    const okResp = await fetch(`${baseUrl}/api/logs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:8081',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
        'X-Cloud-Trace-Context': '105445aa7843bc8bf206b12000100000/1;o=1',
      },
      body: JSON.stringify({
        entries: [
          {
            severity: 'ERROR',
            event: 'chunk_load_error',
            message: 'Failed to load /_expo/static/js/web/settings-abc.js?token=xyz',
            route: '/settings?tab=cpu',
            platform: 'web',
            context: { isChunkLoadError: true, email: 'user@example.com' },
          },
        ],
      }),
    });
    assert.equal(okResp.status, 204);
    const clientEntry = emitted.find((e) => e.record.event === 'chunk_load_error');
    assert.ok(clientEntry);
    assert.equal(clientEntry.severity, 'ERROR');
    assert.equal(clientEntry.record['logging.googleapis.com/labels'].component, 'client');
    assert.equal(clientEntry.record.route, '/settings');
    assert.equal(clientEntry.record.context.email, '[REDACTED]');
    assert.equal(clientEntry.record.message.includes('xyz'), false);
    assert.equal(clientEntry.record.requestId, '105445aa7843bc8b');

    // 3. Invalid payload rejected with 400 (consumes 2nd rate limit slot)
    const badResp = await fetch(`${baseUrl}/api/logs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:8081',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({
        entries: [{ severity: 'BOGUS', event: 'bad', message: 'nope' }],
      }),
    });
    assert.equal(badResp.status, 400);

    // 4. Rate limit enforced (3rd request returns 429)
    const limitedResp = await fetch(`${baseUrl}/api/logs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:8081',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({
        entries: [{ severity: 'INFO', event: 'ok', message: 'ping' }],
      }),
    });
    assert.equal(limitedResp.status, 429);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

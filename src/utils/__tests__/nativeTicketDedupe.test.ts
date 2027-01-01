import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createTicketExchangeDeduplicator,
  type TicketExchangeOutcome,
} from '../nativeTicketDedupe';

interface TestResult extends TicketExchangeOutcome {
  value?: string;
}

async function expectRejectsMessage(fn: () => Promise<unknown>, pattern: RegExp): Promise<void> {
  let rejected = false;
  try {
    await fn();
  } catch (err) {
    rejected = true;
    const msg = err instanceof Error ? err.message : String(err);
    assert.ok(pattern.test(msg), `Expected error "${msg}" to match ${pattern}`);
  }
  assert.ok(rejected, `Expected promise to reject matching ${pattern}`);
}

test('coalesces concurrent calls for the same ticket to a single executor invocation', async () => {
  const deduper = createTicketExchangeDeduplicator<TestResult>();
  let calls = 0;
  let resolveFn!: (v: TestResult) => void;
  const deferred = new Promise<TestResult>((resolve) => {
    resolveFn = resolve;
  });

  const p1 = deduper.run('ticket-abc', () => {
    calls += 1;
    return deferred;
  });
  const p2 = deduper.run('ticket-abc', () => {
    calls += 1;
    return Promise.resolve({ ok: true, value: 'second' });
  });

  assert.equal(calls, 1);
  resolveFn({ ok: true, value: 'first' });

  const [r1, r2] = await Promise.all([p1, p2]);
  assert.deepEqual(r1, { ok: true, value: 'first' });
  assert.deepEqual(r2, { ok: true, value: 'first' });
  assert.equal(calls, 1);
});

test('caches settled ok and non-network error outcomes within TTL and expires after TTL', async () => {
  let now = 1_000;
  const deduper = createTicketExchangeDeduplicator<TestResult>({
    ttlMs: 5_000,
    nowFn: () => now,
  });
  let okCalls = 0;
  const ok1 = await deduper.run('ticket-ok', async () => {
    okCalls += 1;
    return { ok: true, value: `ok-${okCalls}` };
  });
  now = 5_999;
  const ok2 = await deduper.run('ticket-ok', async () => {
    okCalls += 1;
    return { ok: true, value: `ok-${okCalls}` };
  });
  assert.equal(okCalls, 1);
  assert.deepEqual(ok1, { ok: true, value: 'ok-1' });
  assert.deepEqual(ok2, { ok: true, value: 'ok-1' });

  // Exactly at expiresAt -> expired, should re-execute
  now = 6_000;
  const ok3 = await deduper.run('ticket-ok', async () => {
    okCalls += 1;
    return { ok: true, value: `ok-${okCalls}` };
  });
  assert.equal(okCalls, 2);
  assert.deepEqual(ok3, { ok: true, value: 'ok-2' });

  // Non-network failure (e.g. 'server', 'csrf', 'expired') is cached within TTL
  let errCalls = 0;
  const err1 = await deduper.run('ticket-server-err', async () => {
    errCalls += 1;
    return { ok: false, code: 'server', value: `err-${errCalls}` };
  });
  now = 7_000;
  const err2 = await deduper.run('ticket-server-err', async () => {
    errCalls += 1;
    return { ok: false, code: 'server', value: `err-${errCalls}` };
  });
  assert.equal(errCalls, 1);
  assert.deepEqual(err1, err2);
});

test('evicts network errors and rejections immediately so retries run cleanly', async () => {
  const deduper = createTicketExchangeDeduplicator<TestResult>({ ttlMs: 30_000 });
  let netCalls = 0;

  const first = await deduper.run('ticket-net', async () => {
    netCalls += 1;
    return { ok: false, code: 'network', value: 'offline' };
  });
  assert.deepEqual(first, { ok: false, code: 'network', value: 'offline' });

  const second = await deduper.run('ticket-net', async () => {
    netCalls += 1;
    return { ok: true, value: 'recovered' };
  });
  assert.equal(netCalls, 2);
  assert.deepEqual(second, { ok: true, value: 'recovered' });

  let rejectCalls = 0;
  await expectRejectsMessage(
    () =>
      deduper.run('ticket-reject', async () => {
        rejectCalls += 1;
        throw new Error('boom');
      }),
    /boom/,
  );
  const recovered = await deduper.run('ticket-reject', async () => {
    rejectCalls += 1;
    return { ok: true, value: 'after-reject' };
  });
  assert.equal(rejectCalls, 2);
  assert.deepEqual(recovered, { ok: true, value: 'after-reject' });

  let syncThrowCalls = 0;
  await expectRejectsMessage(
    () =>
      deduper.run('ticket-sync-throw', () => {
        syncThrowCalls += 1;
        throw new Error('sync-boom');
      }),
    /sync-boom/,
  );
  const afterSyncThrow = await deduper.run('ticket-sync-throw', async () => {
    syncThrowCalls += 1;
    return { ok: true, value: 'after-sync-throw' };
  });
  assert.equal(syncThrowCalls, 2);
  assert.deepEqual(afterSyncThrow, { ok: true, value: 'after-sync-throw' });
});

test('does not evict a newer entry replaced via clear() on synchronous throw', async () => {
  const deduper = createTicketExchangeDeduplicator<TestResult>({ ttlMs: 30_000 });
  let calls = 0;
  await expectRejectsMessage(
    () =>
      deduper.run('ticket-sync-race', () => {
        calls += 1;
        deduper.clear();
        void deduper.run('ticket-sync-race', async () => {
          calls += 1;
          return { ok: true, value: 'inner' };
        });
        throw new Error('outer-sync-boom');
      }),
    /outer-sync-boom/,
  );
  const cached = await deduper.run('ticket-sync-race', async () => {
    calls += 1;
    return { ok: true, value: 'should-not-run' };
  });
  assert.equal(calls, 2);
  assert.deepEqual(cached, { ok: true, value: 'inner' });
});

test('does not evict a newer entry replaced via clear() when an old rejection settles', async () => {
  const deduper = createTicketExchangeDeduplicator<TestResult>({ ttlMs: 30_000 });
  let rejectOld!: (err: Error) => void;
  const oldPromise = deduper.run(
    'ticket-race',
    () =>
      new Promise<TestResult>((_resolve, reject) => {
        rejectOld = reject;
      }),
  );

  deduper.clear();

  let newCalls = 0;
  const newOk = await deduper.run('ticket-race', async () => {
    newCalls += 1;
    return { ok: true, value: 'new-entry' };
  });
  assert.deepEqual(newOk, { ok: true, value: 'new-entry' });

  rejectOld(new Error('stale failure'));
  await expectRejectsMessage(() => oldPromise, /stale failure/);

  const cachedNew = await deduper.run('ticket-race', async () => {
    newCalls += 1;
    return { ok: true, value: 'should-not-run' };
  });
  assert.equal(newCalls, 1);
  assert.deepEqual(cachedNew, { ok: true, value: 'new-entry' });
});

test('does not evict a newer entry replaced via clear() when an old network error resolves', async () => {
  const deduper = createTicketExchangeDeduplicator<TestResult>({ ttlMs: 30_000 });
  let resolveOld!: (val: TestResult) => void;
  const oldPromise = deduper.run(
    'ticket-net-race',
    () =>
      new Promise<TestResult>((resolve) => {
        resolveOld = resolve;
      }),
  );

  deduper.clear();

  let newCalls = 0;
  await deduper.run('ticket-net-race', async () => {
    newCalls += 1;
    return { ok: true, value: 'fresh' };
  });

  resolveOld({ ok: false, code: 'network' });
  await oldPromise;

  const cached = await deduper.run('ticket-net-race', async () => {
    newCalls += 1;
    return { ok: true, value: 'unexpected' };
  });
  assert.equal(newCalls, 1);
  assert.deepEqual(cached, { ok: true, value: 'fresh' });
});

test('evicts oldest entries when exceeding maxEntries and keeps distinct tickets separate', async () => {
  const deduper = createTicketExchangeDeduplicator<TestResult>({ maxEntries: 2, ttlMs: 30_000 });
  const calls: string[] = [];

  await deduper.run('t1', async () => {
    calls.push('t1');
    return { ok: true, value: 'v1' };
  });
  await deduper.run('t2', async () => {
    calls.push('t2');
    return { ok: true, value: 'v2' };
  });
  // Adding t3 should evict t1 (oldest)
  await deduper.run('t3', async () => {
    calls.push('t3');
    return { ok: true, value: 'v3' };
  });

  // t2 should still be cached
  await deduper.run('t2', async () => {
    calls.push('t2-again');
    return { ok: true, value: 'v2b' };
  });
  // t1 should have been evicted and must re-run
  await deduper.run('t1', async () => {
    calls.push('t1-again');
    return { ok: true, value: 'v1b' };
  });

  assert.deepEqual(calls, ['t1', 't2', 't3', 't1-again']);
});

test('handles maxEntries=0 safely without infinite loop and clears entries on clear()', async () => {
  const deduper = createTicketExchangeDeduplicator<TestResult>({ maxEntries: 0 });
  let calls = 0;
  const r = await deduper.run('t0', async () => {
    calls += 1;
    return { ok: true, value: 'ok' };
  });
  assert.deepEqual(r, { ok: true, value: 'ok' });
  assert.equal(calls, 1);

  deduper.clear();
  const r2 = await deduper.run('t0', async () => {
    calls += 1;
    return { ok: true, value: 'ok2' };
  });
  assert.equal(calls, 2);
  assert.deepEqual(r2, { ok: true, value: 'ok2' });
});

test('uses settled timestamp when computing TTL expiration', async () => {
  let now = 1_000;
  const deduper = createTicketExchangeDeduplicator<TestResult>({
    ttlMs: 5_000,
    nowFn: () => now,
  });
  let resolveFn!: (val: TestResult) => void;
  const p = deduper.run(
    'ticket-slow',
    () =>
      new Promise<TestResult>((resolve) => {
        resolveFn = resolve;
      }),
  );

  // Advances 4s while in flight
  now = 5_000;
  resolveFn({ ok: true, value: 'slow' });
  await p;

  // 4s after settle (9_000 < 10_000) -> still cached
  let calls = 1;
  now = 9_000;
  const cached = await deduper.run('ticket-slow', async () => {
    calls += 1;
    return { ok: true, value: 're-run' };
  });
  assert.equal(calls, 1);
  assert.deepEqual(cached, { ok: true, value: 'slow' });
});

test('does not prune an in-flight entry even when clock advances past ttlMs', async () => {
  let now = 1_000;
  const deduper = createTicketExchangeDeduplicator<TestResult>({
    ttlMs: 5_000,
    nowFn: () => now,
  });
  let resolveInFlight!: (val: TestResult) => void;
  let calls = 0;

  const p1 = deduper.run('in-flight', () => {
    calls += 1;
    return new Promise<TestResult>((resolve) => {
      resolveInFlight = resolve;
    });
  });

  // Advance clock far past TTL while p1 is still in flight
  now = 100_000;
  await deduper.run('other-ticket', async () => ({ ok: true, value: 'other' }));

  // p1 must still be coalesced (not pruned)
  const p2 = deduper.run('in-flight', async () => {
    calls += 1;
    return { ok: true, value: 'duplicate' };
  });
  assert.equal(calls, 1);

  resolveInFlight({ ok: true, value: 'original' });
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.deepEqual(r1, { ok: true, value: 'original' });
  assert.deepEqual(r2, { ok: true, value: 'original' });
});

test('uses real Date.now() when nowFn is omitted and expires with ttlMs=0', async () => {
  const deduper = createTicketExchangeDeduplicator<TestResult>({ ttlMs: 0 });
  let calls = 0;
  await deduper.run('default-clock', async () => {
    calls += 1;
    return { ok: true, value: 'first' };
  });
  await deduper.run('default-clock', async () => {
    calls += 1;
    return { ok: true, value: 'second' };
  });
  assert.equal(calls, 2);
});

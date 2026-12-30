import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import v8 from 'node:v8';
import zlib from 'node:zlib';
import { createAuthServer } from '../server/authServer.mjs';
import { createMemoryStore } from '../server/firestoreStore.mjs';
import {
  createGoogleBoundSessionRecord,
  deriveGoogleBoundSessionKey,
  deriveProfileIdFromGoogleSub,
  signSessionToken,
} from '../server/oauthValidation.mjs';
import {
  computeStats,
  evaluateBudgets,
  formatBytes,
  formatMs,
  formatNumber,
  loadBudgets,
  renderMarkdownTable,
  writeJsonReport,
} from './perf-lib.mjs';

const PERF_GOOGLE_CLIENT_ID = 'perf-test.apps.googleusercontent.com';
const PERF_GOOGLE_CLIENT_SECRET = 'perf-test-google-secret';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const BUDGETS_PATH = path.join(__dirname, 'budgets.json');

const IS_QUICK = process.env.PERF_QUICK === '1' || process.argv.includes('--quick');

function parseBaseUrlArg() {
  const cliArg = process.argv.find((a) => a.startsWith('--base-url='));
  if (cliArg) return cliArg.slice('--base-url='.length).trim();
  return (process.env.PERF_BASE_URL || '').trim();
}

const silentLogger = {
  emit() {},
  debug() {},
  info() {},
  warn() {},
  error() {},
  notice() {},
  critical() {},
};

function makeSignedSessionHeader(signingKey, sessionId) {
  return `Bearer ${signSessionToken(sessionId, signingKey)}`;
}

async function seedUser(store, sessionSecret, now, idx) {
  const googleSub = `perf-google-sub-${idx}`;
  const profileId = deriveProfileIdFromGoogleSub(googleSub);
  const signingKey = deriveGoogleBoundSessionKey({
    sessionSecret,
    googleClientId: PERF_GOOGLE_CLIENT_ID,
    googleClientSecret: PERF_GOOGLE_CLIENT_SECRET,
  });
  const sessionId = crypto.randomBytes(32).toString('base64url');
  const record = {
    profile: {
      id: profileId,
      kind: 'registered',
      displayName: `PerfP${idx + 1}`,
      email: `perf${idx}@test.local`,
      createdAt: now,
      lastActiveAt: now,
      linkedAccounts: [
        {
          provider: 'google',
          providerAccountId: googleSub,
          displayName: `PerfP${idx + 1}`,
          email: `perf${idx}@test.local`,
          linkedAt: now,
          verified: true,
        },
      ],
      stats: {
        handsPlayed: 42,
        handsWon: 24,
        picks: 15,
        pickWins: 10,
        solos: 2,
        soloWins: 1,
        leastersWon: 1,
        totalPoints: 2600,
        netScore: 18,
        bestHandScore: 6,
        currentStreak: 2,
        bestStreak: 5,
        lastPlayedAt: now,
      },
      syncVersion: 1,
    },
    settings: {
      settingsVersion: 2,
      humanRating: 1200 + (idx % 10) * 20,
      humanAvatarId: 'human-classic',
      deckStyle: 'classic',
      deckColorMode: '4-color',
    },
    activeMatch: null,
    updatedAt: now,
  };
  await store.putUser(profileId, record);
  await store.putSession(
    sessionId,
    createGoogleBoundSessionRecord({
      signingKey,
      sessionId,
      profileId,
      googleSub,
      googleAudience: PERF_GOOGLE_CLIENT_ID,
      createdAt: now,
      expiresAt: now + 3600_000,
    }),
  );
  return {
    authHeader: makeSignedSessionHeader(signingKey, sessionId),
    profileId,
    record,
    syncVersion: 1,
  };
}

function createKeepAliveRequest(baseUrl) {
  const parsedBase = new URL(baseUrl);
  const isHttps = parsedBase.protocol === 'https:';
  const transport = isHttps ? https : http;
  const agent = new transport.Agent({
    keepAlive: true,
    maxSockets: 64,
    maxFreeSockets: 32,
  });

  async function request(urlPath, { method = 'GET', headers = {}, body, timeoutMs = 15_000 } = {}) {
    const url = new URL(urlPath, parsedBase);
    const bodyBuf =
      body !== undefined
        ? Buffer.isBuffer(body)
          ? body
          : Buffer.from(JSON.stringify(body), 'utf8')
        : null;
    const reqHeaders = {
      'Accept-Encoding': 'gzip, deflate, br',
      ...headers,
    };
    if (bodyBuf) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = String(bodyBuf.byteLength);
    }

    const t0 = performance.now();
    return new Promise((resolve, reject) => {
      const req = transport.request(
        {
          hostname: url.hostname,
          port: url.port || (isHttps ? 443 : 80),
          path: `${url.pathname}${url.search}`,
          method,
          headers: reqHeaders,
          agent,
          timeout: timeoutMs,
        },
        (res) => {
          const chunks = [];
          res.on('data', (chunk) => chunks.push(chunk));
          res.on('end', () => {
            const elapsedMs = performance.now() - t0;
            const rawBuf = Buffer.concat(chunks);
            const transferBytes = rawBuf.byteLength;
            const encoding = String(res.headers['content-encoding'] || '').toLowerCase();
            let decodedBuf = rawBuf;
            try {
              if (encoding === 'gzip') decodedBuf = zlib.gunzipSync(rawBuf);
              else if (encoding === 'deflate') decodedBuf = zlib.inflateSync(rawBuf);
              else if (encoding === 'br') decodedBuf = zlib.brotliDecompressSync(rawBuf);
            } catch {
              decodedBuf = rawBuf;
            }
            const rawText = decodedBuf.toString('utf8');
            let json = null;
            if ((res.headers['content-type'] || '').includes('application/json')) {
              try {
                json = JSON.parse(rawText);
              } catch {
                json = null;
              }
            }
            resolve({
              status: res.statusCode || 0,
              headers: res.headers,
              text: rawText,
              json,
              elapsedMs,
              bytes: transferBytes,
            });
          });
        },
      );

      req.on('timeout', () => {
        req.destroy(new Error(`Request timeout after ${timeoutMs}ms: ${method} ${urlPath}`));
      });
      req.on('error', reject);
      if (bodyBuf) req.write(bodyBuf);
      req.end();
    });
  }

  return {
    request,
    destroy: () => agent.destroy(),
  };
}

async function runBurst({ totalRequests, concurrency, fn }) {
  const latencies = [];
  let errors = 0;
  let nextIdx = 0;
  const t0 = performance.now();

  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= totalRequests) return;
      try {
        const ms = await fn(idx);
        latencies.push(ms);
      } catch {
        errors++;
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, totalRequests) }, () => worker());
  await Promise.all(workers);

  const totalMs = performance.now() - t0;
  const stats = computeStats(latencies);
  const rps = totalMs > 0 ? (latencies.length / totalMs) * 1000 : 0;
  return {
    totalRequests,
    succeeded: latencies.length,
    errors,
    totalMs: Number(totalMs.toFixed(1)),
    rps: Number(rps.toFixed(1)),
    stats,
  };
}

function pickLegalAction(view) {
  const gs = view.game;
  const seat = view.viewerSeat;
  if (gs.phase === 'picking') return { type: 'pick', pick: gs.handNumber % 2 === 1 };
  if (gs.phase === 'burying') {
    const h = gs.hands[seat];
    return { type: 'bury', cardIds: [h[0].id, h[1].id] };
  }
  if (gs.phase === 'calling') {
    const opts = view.viewerPrivate.callableOptions;
    const std = opts.find((o) => o.type === 'call' && !o.isUnknown);
    return { type: 'call', option: std || opts.find((o) => o.type === 'alone') || opts[0] };
  }
  if (gs.phase === 'cracking') return { type: 'crack', crack: false };
  if (gs.phase === 'playing') return { type: 'play-card', cardId: view.viewerPrivate.legalPlayIds[0] };
  return null;
}

async function runLiveMode(baseUrl) {
  const reportPath = path.join(ROOT_DIR, 'reports', 'perf', 'api-live.json');
  const client = createKeepAliveRequest(baseUrl);
  const endpoints = [
    { key: 'live_health', path: '/health', expectText: 'ok' },
    { key: 'live_root', path: '/', expectHtml: true },
    { key: 'live_play', path: '/play', expectHtml: true },
    { key: 'live_apiHealth', path: '/api/health', expectJson: (j) => j?.ok === true },
    {
      key: 'live_authConfig',
      path: '/api/auth/config',
      expectJson: (j) => j?.ok === true && j?.oauthConfigured === true,
    },
    {
      key: 'live_authSession',
      path: '/api/auth/session',
      expectJson: (j) => typeof j?.authenticated === 'boolean',
    },
  ];

  const metrics = {};
  const details = {};
  let totalErrors = 0;
  let assetCacheCheck = null;

  try {
    for (const ep of endpoints) {
      // Polite warmup (2 sequential requests)
      for (let w = 0; w < 2; w++) {
        await client.request(ep.path);
      }

      const burst = await runBurst({
        totalRequests: 8,
        concurrency: 2,
        fn: async () => {
          const res = await client.request(ep.path);
          if (res.status !== 200) {
            throw new Error(`${ep.path} returned ${res.status}`);
          }
          if (ep.expectText && !res.text.includes(ep.expectText)) {
            throw new Error(`${ep.path} missing expected text`);
          }
          if (ep.expectHtml && !res.text.toLowerCase().includes('<!doctype html>')) {
            throw new Error(`${ep.path} did not return HTML`);
          }
          if (ep.expectJson && !ep.expectJson(res.json)) {
            throw new Error(`${ep.path} failed JSON assertion`);
          }
          if (ep.key === 'live_root' && !assetCacheCheck) {
            const match = /src=["'](\/_expo\/static\/js\/web\/[^"']+\.js)["']/.exec(res.text);
            if (match) {
              const jsRes = await client.request(match[1]);
              assetCacheCheck = {
                path: match[1],
                status: jsRes.status,
                contentEncoding: jsRes.headers['content-encoding'] || 'none',
                cacheControl: jsRes.headers['cache-control'] || 'none',
                transferBytes: jsRes.bytes,
              };
            }
          }
          return res.elapsedMs;
        },
      });

      totalErrors += burst.errors;
      metrics[`${ep.key}P50Ms`] = Number(burst.stats.p50.toFixed(1));
      metrics[`${ep.key}P95Ms`] = Number(burst.stats.p95.toFixed(1));
      details[ep.key] = {
        path: ep.path,
        succeeded: burst.succeeded,
        errors: burst.errors,
        p50Ms: Number(burst.stats.p50.toFixed(1)),
        p95Ms: Number(burst.stats.p95.toFixed(1)),
        p99Ms: Number(burst.stats.p99.toFixed(1)),
      };
    }

    metrics.live_errorCount = totalErrors;

    const budgets = loadBudgets(BUDGETS_PATH);
    const evaluation = evaluateBudgets(metrics, budgets.apiLive);
    const report = {
      suite: 'api-live',
      timestamp: new Date().toISOString(),
      baseUrl,
      passed: evaluation.passed,
      metrics,
      directions: Object.fromEntries(Object.keys(metrics).map((k) => [k, 'lower'])),
      details,
      assetCacheCheck,
      budgets: evaluation,
    };

    writeJsonReport(reportPath, report);

    console.log(`\n=== Live Cloud Run Endpoint Latency (${baseUrl}) ===`);
    console.log(
      renderMarkdownTable(
        ['Endpoint', 'p50', 'p95', 'Errors', 'Status'],
        Object.values(details).map((d) => [
          d.path,
          formatMs(d.p50Ms),
          formatMs(d.p95Ms),
          d.errors,
          d.errors === 0 ? 'OK' : 'FAIL',
        ]),
      ),
    );
    if (assetCacheCheck) {
      console.log(
        `\nStatic JS header check: ${assetCacheCheck.path} -> HTTP ${assetCacheCheck.status}, ` +
          `Content-Encoding: ${assetCacheCheck.contentEncoding}, Cache-Control: ${assetCacheCheck.cacheControl}, ` +
          `wire: ${formatBytes(assetCacheCheck.transferBytes)}`,
      );
    }
    console.log(`Report written: ${reportPath}`);

    if (!evaluation.passed) {
      console.error('\n[perf:api:live] FAILED budget checks:');
      for (const f of evaluation.failures) {
        console.error(`  - ${f.label}: ${f.reason}`);
      }
      process.exit(1);
    }
    console.log('\n[perf:api:live] PASS');
  } finally {
    client.destroy();
  }
}

async function runLocalMode() {
  const reportPath = path.join(ROOT_DIR, 'reports', 'perf', 'api.json');
  const sessionSecret = crypto.randomBytes(32).toString('base64url');
  const store = createMemoryStore();
  let fakeNow = Date.parse('2026-12-23T18:00:00Z');

  const server = createAuthServer({
    store,
    googleClientId: PERF_GOOGLE_CLIENT_ID,
    googleClientSecret: PERF_GOOGLE_CLIENT_SECRET,
    sessionSecret,
    secureCookie: false,
    nowFn: () => fakeNow,
    logger: silentLogger,
    rateLimitMax: 100_000,
    roomPollRateLimitMax: 100_000,
    roomActionRateLimitMax: 100_000,
    reconnectingThresholdMs: 300_000,
    disconnectThresholdMs: 600_000,
    disconnectBankMs: 60_000,
    longPollCheckIntervalMs: 100,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const client = createKeepAliveRequest(baseUrl);
  const elDelay = monitorEventLoopDelay({ resolution: 10 });
  elDelay.enable();

  const burstRequests = IS_QUICK ? 120 : 250;
  const burstConcurrency = IS_QUICK ? 10 : 20;
  const roomCount = IS_QUICK ? 4 : 8;
  const handsPerRoom = IS_QUICK ? 2 : 3;
  const humansPerRoom = 3;

  let errorCount = 0;

  try {
    // Seed users for auth burst and concurrent rooms
    const burstUsers = [];
    for (let i = 0; i < 20; i++) {
      burstUsers.push(await seedUser(store, sessionSecret, fakeNow, i));
    }
    const roomUsers = [];
    for (let i = 0; i < roomCount * humansPerRoom; i++) {
      roomUsers.push(await seedUser(store, sessionSecret, fakeNow, 100 + i));
    }

    // Warmup before baseline heap snapshot
    for (let w = 0; w < 20; w++) {
      const r = await client.request('/api/health');
      assert.equal(r.status, 200);
      const s = await client.request('/api/auth/session', {
        headers: { Authorization: burstUsers[w % burstUsers.length].authHeader },
      });
      assert.equal(s.status, 200);
    }

    const memBaseline = process.memoryUsage();
    const eluStart = performance.eventLoopUtilization();

    // 2A: Stateless & Auth/Profile bursts
    const healthBurst = await runBurst({
      totalRequests: burstRequests,
      concurrency: burstConcurrency,
      fn: async () => {
        const res = await client.request('/api/health');
        if (res.status !== 200) throw new Error(`health ${res.status}`);
        return res.elapsedMs;
      },
    });
    errorCount += healthBurst.errors;

    const sessionBurst = await runBurst({
      totalRequests: burstRequests,
      concurrency: burstConcurrency,
      fn: async (idx) => {
        const u = burstUsers[idx % burstUsers.length];
        const res = await client.request('/api/auth/session', {
          headers: { Authorization: u.authHeader },
        });
        if (res.status !== 200 || !res.json?.authenticated) {
          throw new Error(`session ${res.status}`);
        }
        return res.elapsedMs;
      },
    });
    errorCount += sessionBurst.errors;

    // Serialize PUT /api/profile per user (to honor syncVersion optimistic concurrency) across concurrent users
    const profileLatencies = [];
    let profileErrors = 0;
    const perUserUpdates = IS_QUICK ? 4 : 10;
    const profileT0 = performance.now();
    await Promise.all(
      burstUsers.map(async (u) => {
        for (let k = 0; k < perUserUpdates; k++) {
          try {
            const payload = {
              displayName: u.record.profile.displayName,
              expectedSyncVersion: u.syncVersion,
              stats: {
                ...u.record.profile.stats,
                handsPlayed: u.record.profile.stats.handsPlayed + k + 1,
                netScore: u.record.profile.stats.netScore + (k % 3 === 0 ? 2 : -1),
              },
              settings: {
                ...u.record.settings,
                humanRating: 1200 + k,
              },
            };
            const res = await client.request('/api/profile', {
              method: 'PUT',
              headers: {
                Authorization: u.authHeader,
                'X-Requested-With': 'SheepsheadFold',
              },
              body: payload,
            });
            if (res.status !== 200) {
              throw new Error(`profile put ${res.status}: ${res.text}`);
            }
            if (typeof res.json?.profile?.syncVersion === 'number') {
              u.syncVersion = res.json.profile.syncVersion;
            } else {
              u.syncVersion += 1;
            }
            profileLatencies.push(res.elapsedMs);
          } catch {
            profileErrors++;
          }
        }
      }),
    );
    const profileTotalMs = performance.now() - profileT0;
    const profileStats = computeStats(profileLatencies);
    const profilePutRps = profileTotalMs > 0 ? (profileLatencies.length / profileTotalMs) * 1000 : 0;
    errorCount += profileErrors;

    // 2B: Concurrent 5P Multiplayer Rooms + real Long-Poll Wakeup Latency
    const actionLatencies = [];
    const longPollWakeups = [];
    let totalActions = 0;
    let roomsCompleted = 0;

    const roomsT0 = performance.now();
    await Promise.all(
      Array.from({ length: roomCount }, async (_, rIdx) => {
        const players = roomUsers.slice(rIdx * humansPerRoom, (rIdx + 1) * humansPerRoom);
        const created = await client.request('/api/rooms', {
          method: 'POST',
          headers: {
            Authorization: players[0].authHeader,
            'X-Requested-With': 'SheepsheadFold',
          },
          body: {
            rules: {
              playerCount: 5,
              partnerRule: 'called-ace',
              allPassRule: 'leasters',
              allowCracking: true,
              allowCallTen: true,
              allowUnknown: true,
            },
            turnTimerSeconds: 60,
          },
        });
        assert.equal(created.status, 201, `room ${rIdx} create failed: ${created.text}`);
        const { roomCode, inviteToken } = created.json;

        for (let i = 1; i < players.length; i++) {
          const j = await client.request(`/api/rooms/${roomCode}/join`, {
            method: 'POST',
            headers: {
              Authorization: players[i].authHeader,
              'X-Requested-With': 'SheepsheadFold',
            },
            body: { inviteToken },
          });
          assert.equal(j.status, 200, `room ${rIdx} join failed: ${j.text}`);
        }

        const started = await client.request(`/api/rooms/${roomCode}/start`, {
          method: 'POST',
          headers: {
            Authorization: players[0].authHeader,
            'X-Requested-With': 'SheepsheadFold',
          },
          body: {},
        });
        assert.equal(started.status, 200, `room ${rIdx} start failed: ${started.text}`);

        for (let hand = 1; hand <= handsPerRoom; hand++) {
          let finished = false;
          for (let step = 0; step < 120; step++) {
            const views = await Promise.all(
              players.map((p) =>
                client.request(`/api/rooms/${roomCode}`, {
                  headers: {
                    Authorization: p.authHeader,
                    'X-Requested-With': 'SheepsheadFold',
                  },
                }),
              ),
            );
            for (const v of views) {
              assert.equal(v.status, 200);
            }

            const refView = views[0].json;
            if (refView.game.phase === 'hand-over') {
              const sum = refView.game.lastHandResult.seatDeltas.reduce((a, b) => a + b, 0);
              assert.equal(sum, 0, `room ${rIdx} h${hand}: non-zero-sum deltas`);
              finished = true;
              break;
            }

            const turnSeat = refView.game.turnSeat;
            const actorIdx = views.findIndex(
              (v) =>
                v.json.viewerSeat === turnSeat &&
                v.json.seats[turnSeat]?.seatType === 'remote-human',
            );
            if (actorIdx < 0) {
              fakeNow += 2_000;
              continue;
            }

            const sinceVersion = refView.version;
            const waiters = players
              .filter((_, i) => i !== actorIdx)
              .map((p) => ({ player: p }));

            let tSubmit = 0;
            const waiterPromises = waiters.map(async (w) => {
              const res = await client.request(
                `/api/rooms/${roomCode}?sinceVersion=${sinceVersion}&waitMs=4000`,
                {
                  headers: {
                    Authorization: w.player.authHeader,
                    'X-Requested-With': 'SheepsheadFold',
                  },
                },
              );
              const wokeAt = performance.now();
              if (res.status !== 200) throw new Error(`long-poll ${res.status}`);
              if (res.json?.unchanged) {
                throw new Error(`long-poll timed out unchanged on room ${roomCode} v${sinceVersion}`);
              }
              return tSubmit > 0 ? Math.max(0, wokeAt - tSubmit) : 0;
            });

            // Let waiters register in roomService subscriber set before submitting the action
            await new Promise((r) => setTimeout(r, 15));

            const action = pickLegalAction(views[actorIdx].json);
            const clientActionId = `perf_${rIdx}_${hand}_${step}_${crypto.randomBytes(3).toString('hex')}`;
            tSubmit = performance.now();
            const actRes = await client.request(`/api/rooms/${roomCode}/action`, {
              method: 'POST',
              headers: {
                Authorization: players[actorIdx].authHeader,
                'X-Requested-With': 'SheepsheadFold',
              },
              body: { action, clientActionId },
            });
            assert.equal(actRes.status, 200, `room ${rIdx} action failed: ${actRes.text}`);
            actionLatencies.push(actRes.elapsedMs);
            totalActions++;

            const wakeupMs = await Promise.all(waiterPromises);
            for (const ms of wakeupMs) {
              longPollWakeups.push(ms);
            }
          }
          assert.equal(finished, true, `room ${rIdx} hand ${hand} did not finish`);

          if (hand < handsPerRoom) {
            const next = await client.request(`/api/rooms/${roomCode}/ready`, {
              method: 'POST',
              headers: {
                Authorization: players[0].authHeader,
                'X-Requested-With': 'SheepsheadFold',
              },
              body: { forceDeal: true },
            });
            assert.equal(next.status, 200);
          }
        }
        roomsCompleted++;
      }),
    );
    const roomsElapsedMs = performance.now() - roomsT0;

    // 2C: Memory & event-loop health
    elDelay.disable();
    const eluDelta = performance.eventLoopUtilization(eluStart);
    const memAfter = process.memoryUsage();
    const heapStats = v8.getHeapStatistics();
    const actionStats = computeStats(actionLatencies);
    const wakeupStats = computeStats(longPollWakeups);

    const eventLoopDelayP50Ms = elDelay.percentile(50) / 1e6;
    const eventLoopDelayP95Ms = elDelay.percentile(95) / 1e6;
    const eventLoopDelayP99Ms = elDelay.percentile(99) / 1e6;
    const eventLoopDelayMaxMs = elDelay.max / 1e6;

    const metrics = {
      healthRps: healthBurst.rps,
      healthP50Ms: Number(healthBurst.stats.p50.toFixed(2)),
      healthP95Ms: Number(healthBurst.stats.p95.toFixed(2)),
      healthP99Ms: Number(healthBurst.stats.p99.toFixed(2)),
      sessionRps: sessionBurst.rps,
      sessionP50Ms: Number(sessionBurst.stats.p50.toFixed(2)),
      sessionP95Ms: Number(sessionBurst.stats.p95.toFixed(2)),
      sessionP99Ms: Number(sessionBurst.stats.p99.toFixed(2)),
      profilePutRps: Number(profilePutRps.toFixed(1)),
      profilePutP50Ms: Number(profileStats.p50.toFixed(2)),
      profilePutP95Ms: Number(profileStats.p95.toFixed(2)),
      profilePutP99Ms: Number(profileStats.p99.toFixed(2)),
      actionP50Ms: Number(actionStats.p50.toFixed(2)),
      actionP95Ms: Number(actionStats.p95.toFixed(2)),
      actionP99Ms: Number(actionStats.p99.toFixed(2)),
      longPollWakeupP50Ms: Number(wakeupStats.p50.toFixed(2)),
      longPollWakeupP95Ms: Number(wakeupStats.p95.toFixed(2)),
      longPollWakeupP99Ms: Number(wakeupStats.p99.toFixed(2)),
      eventLoopDelayP50Ms: Number(eventLoopDelayP50Ms.toFixed(2)),
      eventLoopDelayP95Ms: Number(eventLoopDelayP95Ms.toFixed(2)),
      eventLoopDelayP99Ms: Number(eventLoopDelayP99Ms.toFixed(2)),
      eventLoopDelayMaxMs: Number(eventLoopDelayMaxMs.toFixed(2)),
      eventLoopUtilization: Number(eluDelta.utilization.toFixed(3)),
      rssBytes: memAfter.rss,
      heapUsedBytes: memAfter.heapUsed,
      heapTotalBytes: memAfter.heapTotal,
      heapGrowthBytes: memAfter.heapUsed - memBaseline.heapUsed,
      heapSizeLimitBytes: heapStats.heap_size_limit,
      errorCount,
    };

    const directions = {
      healthRps: 'higher',
      sessionRps: 'higher',
      profilePutRps: 'higher',
    };
    for (const k of Object.keys(metrics)) {
      if (!directions[k]) directions[k] = 'lower';
    }

    const budgets = loadBudgets(BUDGETS_PATH);
    const evaluation = evaluateBudgets(metrics, budgets.api);

    const report = {
      suite: 'api',
      timestamp: new Date().toISOString(),
      mode: IS_QUICK ? 'quick' : 'full',
      nodeVersion: process.version,
      config: {
        burstRequests,
        burstConcurrency,
        roomCount,
        handsPerRoom,
        humansPerRoom,
      },
      summary: {
        roomsCompleted,
        totalActions,
        longPollWakeupsCount: longPollWakeups.length,
        roomsElapsedMs: Number(roomsElapsedMs.toFixed(1)),
      },
      passed: evaluation.passed,
      metrics,
      directions,
      budgets: evaluation,
    };

    writeJsonReport(reportPath, report);

    console.log(`\n=== Backend API Load, Long-Poll & Soak (${report.mode}) ===`);
    console.log(
      renderMarkdownTable(
        ['Workload', 'Throughput', 'p50', 'p95', 'p99', 'Errors'],
        [
          ['GET /api/health', `${formatNumber(metrics.healthRps)} req/s`, formatMs(metrics.healthP50Ms), formatMs(metrics.healthP95Ms), formatMs(metrics.healthP99Ms), healthBurst.errors],
          ['GET /api/auth/session', `${formatNumber(metrics.sessionRps)} req/s`, formatMs(metrics.sessionP50Ms), formatMs(metrics.sessionP95Ms), formatMs(metrics.sessionP99Ms), sessionBurst.errors],
          ['PUT /api/profile', `${formatNumber(metrics.profilePutRps)} req/s`, formatMs(metrics.profilePutP50Ms), formatMs(metrics.profilePutP95Ms), formatMs(metrics.profilePutP99Ms), profileErrors],
          [`POST /action (${roomCount}x5P rooms)`, `${totalActions} actions`, formatMs(metrics.actionP50Ms), formatMs(metrics.actionP95Ms), formatMs(metrics.actionP99Ms), 0],
          ['Long-poll wakeup', `${longPollWakeups.length} wakeups`, formatMs(metrics.longPollWakeupP50Ms), formatMs(metrics.longPollWakeupP95Ms), formatMs(metrics.longPollWakeupP99Ms), 0],
        ],
      ),
    );
    console.log(
      `\nEvent loop delay: p50=${formatMs(metrics.eventLoopDelayP50Ms)}, p95=${formatMs(metrics.eventLoopDelayP95Ms)}, ` +
        `p99=${formatMs(metrics.eventLoopDelayP99Ms)}, max=${formatMs(metrics.eventLoopDelayMaxMs)}, ELU=${(metrics.eventLoopUtilization * 100).toFixed(1)}%`,
    );
    console.log(
      `Memory: RSS=${formatBytes(metrics.rssBytes)} (Cloud Run limit 256.00 MiB), ` +
        `heapUsed=${formatBytes(metrics.heapUsedBytes)}, heapGrowth=${formatBytes(metrics.heapGrowthBytes)}`,
    );
    console.log(`Report written: ${reportPath}`);

    if (!evaluation.passed) {
      console.error('\n[perf:api] FAILED budget checks:');
      for (const f of evaluation.failures) {
        console.error(`  - ${f.label}: ${f.reason}`);
      }
      process.exit(1);
    }
    console.log('\n[perf:api] PASS');
  } finally {
    elDelay.disable();
    client.destroy();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
}

async function main() {
  const baseUrl = parseBaseUrlArg();
  if (baseUrl) {
    await runLiveMode(baseUrl);
  } else {
    await runLocalMode();
  }
}

main().catch((err) => {
  console.error('[perf:api] Error:', err);
  process.exit(1);
});

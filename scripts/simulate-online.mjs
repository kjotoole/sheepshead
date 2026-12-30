import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createAuthServer } from '../server/authServer.mjs';
import { createMemoryStore } from '../server/firestoreStore.mjs';
import {
  createGoogleBoundSessionRecord,
  deriveGoogleBoundSessionKey,
  deriveProfileIdFromGoogleSub,
  signSessionToken,
} from '../server/oauthValidation.mjs';

const SIM_GOOGLE_CLIENT_ID = 'sim-online.apps.googleusercontent.com';
const SIM_GOOGLE_CLIENT_SECRET = 'sim-online-google-secret';

function makeSignedSessionHeader(signingKey, sessionId) {
  return `Bearer ${signSessionToken(sessionId, signingKey)}`;
}

async function seedUser(store, sessionSecret, now, idx, rating = 1200) {
  const googleSub = `simonline-sub-${idx}`;
  const profileId = deriveProfileIdFromGoogleSub(googleSub);
  const signingKey = deriveGoogleBoundSessionKey({
    sessionSecret,
    googleClientId: SIM_GOOGLE_CLIENT_ID,
    googleClientSecret: SIM_GOOGLE_CLIENT_SECRET,
  });
  const sessionId = crypto.randomBytes(32).toString('base64url');
  await store.putUser(profileId, {
    profile: {
      id: profileId,
      kind: 'registered',
      displayName: `Player${idx + 1}`,
      email: `p${idx}@secret.sim.local`,
      createdAt: now,
      lastActiveAt: now,
      linkedAccounts: [
        {
          provider: 'google',
          providerAccountId: googleSub,
          displayName: `Player${idx + 1}`,
          email: `p${idx}@secret.sim.local`,
          linkedAt: now,
          verified: true,
        },
      ],
      stats: {
        handsPlayed: 0,
        handsWon: 0,
        picks: 0,
        pickWins: 0,
        solos: 0,
        soloWins: 0,
        leastersWon: 0,
        totalPoints: 0,
        netScore: 0,
        bestHandScore: 0,
        currentStreak: 0,
        bestStreak: 0,
        lastPlayedAt: now,
      },
      syncVersion: 1,
    },
    settings: { humanRating: rating, humanAvatarId: 'human-classic' },
    activeMatch: null,
    updatedAt: now,
  });
  await store.putSession(
    sessionId,
    createGoogleBoundSessionRecord({
      signingKey,
      sessionId,
      profileId,
      googleSub,
      googleAudience: SIM_GOOGLE_CLIENT_ID,
      createdAt: now,
      expiresAt: now + 3600_000,
    }),
  );
  return {
    authHeader: makeSignedSessionHeader(signingKey, sessionId),
    profileId,
    name: `Player${idx + 1}`,
  };
}

function collectKeyNames(obj, out = new Set()) {
  if (!obj || typeof obj !== 'object') return out;
  if (Array.isArray(obj)) {
    for (const item of obj) collectKeyNames(item, out);
    return out;
  }
  for (const [k, v] of Object.entries(obj)) {
    out.add(k);
    collectKeyNames(v, out);
  }
  return out;
}

function assertZeroLeaks(view, rawRoom, viewerSeat, label) {
  const keys = collectKeyNames(view);
  for (const forbidden of ['email', 'inviteTokenHash', 'inviteTokenEnc', 'profileId', 'replacedHuman']) {
    assert.equal(keys.has(forbidden), false, `${label}: leaked key "${forbidden}"`);
  }
  if (!view.game) return;
  assert.deepEqual(view.game.blind, [], `${label}: blind must be empty`);
  for (let s = 0; s < rawRoom.gameState.hands.length; s++) {
    if (s === viewerSeat) continue;
    assert.deepEqual(view.game.hands[s], [], `${label}: opponent seat ${s} hand must be empty`);
  }
  if (view.game.phase !== 'hand-over' && view.game.pickerSeat !== viewerSeat) {
    assert.deepEqual(view.game.buried, [], `${label}: buried must be hidden from non-picker`);
  }
  if (
    view.game.phase !== 'hand-over' &&
    !view.game.goingAlone &&
    !view.game.partnerRevealed &&
    rawRoom.gameState.partnerSeat !== viewerSeat
  ) {
    assert.equal(view.game.partnerSeat, null, `${label}: secret partnerSeat must be null`);
  }
}

async function reqJson(baseUrl, path, { method = 'GET', auth, body, delayMs = 0 } = {}) {
  if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
  const headers = { 'X-Requested-With': 'SheepsheadFold' };
  if (auth) headers.Authorization = auth;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const resp = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await resp.json().catch(() => null);
  return { status: resp.status, data };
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

async function runScenario(scenario) {
  let fakeNow = Date.parse('2026-12-23T18:00:00Z');
  const sessionSecret = crypto.randomBytes(32).toString('base64url');
  const store = createMemoryStore();
  const silentLog = {
    emit: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
    notice: () => {},
    critical: () => {},
  };

  const server = createAuthServer({
    store,
    googleClientId: SIM_GOOGLE_CLIENT_ID,
    googleClientSecret: SIM_GOOGLE_CLIENT_SECRET,
    sessionSecret,
    secureCookie: false,
    nowFn: () => fakeNow,
    logger: silentLog,
    rateLimitMax: 5000,
    roomPollRateLimitMax: 10000,
    roomActionRateLimitMax: 5000,
    reconnectingThresholdMs: 5_000,
    disconnectThresholdMs: 10_000,
    disconnectBankMs: 60_000,
    longPollCheckIntervalMs: 100,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const t0 = Date.now();
  let totalActions = 0;
  let idempotentRetries = 0;
  let disconnectsTriggered = 0;
  let botTakeovers = 0;
  let humanReclaims = 0;
  let spurious409s = 0;

  try {
    const users = [];
    for (let i = 0; i < scenario.humans; i++) {
      users.push(await seedUser(store, sessionSecret, fakeNow, i, 1150 + i * 50));
    }

    const created = await reqJson(baseUrl, '/api/rooms', {
      method: 'POST',
      auth: users[0].authHeader,
      body: {
        rules: {
          playerCount: scenario.playerCount,
          partnerRule: 'called-ace',
          allPassRule: 'leasters',
          allowCracking: true,
          allowCallTen: true,
          allowUnknown: true,
        },
        turnTimerSeconds: 60,
      },
    });
    assert.equal(created.status, 201);
    const { roomCode, inviteToken } = created.data;

    for (let i = 1; i < users.length; i++) {
      const j = await reqJson(baseUrl, `/api/rooms/${roomCode}/join`, {
        method: 'POST',
        auth: users[i].authHeader,
        body: { inviteToken },
      });
      assert.equal(j.status, 200);
    }

    const started = await reqJson(baseUrl, `/api/rooms/${roomCode}/start`, {
      method: 'POST',
      auth: users[0].authHeader,
      body: {},
    });
    assert.equal(started.status, 200);

    for (let hand = 1; hand <= scenario.hands; hand++) {
      let handDone = false;
      for (let step = 0; step < 120; step++) {
        // Optional simulated disconnect & reconnect / takeover+reclaim on scenario.testDisconnect
        if (scenario.testDisconnect && hand === 1 && step === 2 && users.length >= 2) {
          disconnectsTriggered += 1;
          fakeNow += 12_000; // Cross 10s disconnect threshold
          const hostView = await reqJson(baseUrl, `/api/rooms/${roomCode}`, { auth: users[0].authHeader });
          assert.equal(hostView.status, 200);
          assert.equal(hostView.data.seats[1].connectionStatus, 'disconnected');

          // Advance past remaining 60s bank to force bot takeover
          fakeNow += 62_000;
          const afterTakeover = await reqJson(baseUrl, `/api/rooms/${roomCode}`, { auth: users[0].authHeader });
          assert.equal(afterTakeover.status, 200);
          if (afterTakeover.data.seats[1].seatType === 'bot' && afterTakeover.data.seats[1].botReplacedHuman) {
            botTakeovers += 1;
            const reclaim = await reqJson(baseUrl, `/api/rooms/${roomCode}/reclaim`, {
              method: 'POST',
              auth: users[1].authHeader,
              body: {},
            });
            assert.equal(reclaim.status, 200);
            assert.equal(reclaim.data.seats[1].seatType, 'remote-human');
            assert.equal(reclaim.data.seats[1].disconnectBankRemainingMs, 0);
            humanReclaims += 1;
          }
        }

        const views = await Promise.all(
          users.map((u, i) =>
            reqJson(baseUrl, `/api/rooms/${roomCode}`, {
              auth: u.authHeader,
              delayMs: scenario.latencyMs[i % scenario.latencyMs.length],
            }),
          ),
        );
        const rawRoom = (await store.getRoom(roomCode)).room;
        for (let i = 0; i < users.length; i++) {
          assert.equal(views[i].status, 200);
          assertZeroLeaks(views[i].data, rawRoom, views[i].data.viewerSeat, `${scenario.name} h${hand} s${step} u${i}`);
        }

        const refView = views[0].data;
        if (refView.game.phase === 'hand-over') {
          const sum = refView.game.lastHandResult.seatDeltas.reduce((a, b) => a + b, 0);
          assert.equal(sum, 0, `${scenario.name} h${hand}: non-zero sum deltas`);
          handDone = true;
          break;
        }

        const turnSeat = refView.game.turnSeat;
        const actorIdx = views.findIndex((v) => v.data.viewerSeat === turnSeat && v.data.seats[turnSeat]?.seatType === 'remote-human');
        if (actorIdx < 0) {
          fakeNow += 2_000;
          continue;
        }

        const act = pickLegalAction(views[actorIdx].data);
        const clientActionId = `sim_${hand}_${step}_${crypto.randomBytes(4).toString('hex')}`;
        const actRes = await reqJson(baseUrl, `/api/rooms/${roomCode}/action`, {
          method: 'POST',
          auth: users[actorIdx].authHeader,
          body: { action: act, clientActionId },
          delayMs: scenario.latencyMs[actorIdx % scenario.latencyMs.length],
        });
        totalActions += 1;
        if (actRes.status === 409) spurious409s += 1;
        assert.equal(actRes.status, 200, `${scenario.name} h${hand} s${step} action failed: ${JSON.stringify(actRes.data)}`);

        // Simulate duplicate idempotent retry on flaky connections
        if (scenario.retryRate && step % 5 === 0) {
          const dup = await reqJson(baseUrl, `/api/rooms/${roomCode}/action`, {
            method: 'POST',
            auth: users[actorIdx].authHeader,
            body: { action: act, clientActionId },
          });
          assert.equal(dup.status, 200, `${scenario.name}: idempotent retry must return 200`);
          idempotentRetries += 1;
        }
      }
      assert.equal(handDone, true, `${scenario.name}: hand ${hand} did not finish`);

      if (hand < scenario.hands) {
        const nextHand = await reqJson(baseUrl, `/api/rooms/${roomCode}/ready`, {
          method: 'POST',
          auth: users[0].authHeader,
          body: { forceDeal: true },
        });
        assert.equal(nextHand.status, 200);
      }
    }

    return {
      name: scenario.name,
      hands: scenario.hands,
      totalActions,
      idempotentRetries,
      disconnectsTriggered,
      botTakeovers,
      humanReclaims,
      spurious409s,
      elapsedMs: Date.now() - t0,
    };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function main() {
  const scenarios = [
    { name: '5H+0B fast', playerCount: 5, humans: 5, hands: 3, latencyMs: [1, 2, 3, 2, 1], retryRate: false, testDisconnect: false },
    { name: '3H+2B mobile-4g', playerCount: 5, humans: 3, hands: 3, latencyMs: [5, 15, 25], retryRate: true, testDisconnect: true },
    { name: '2H+3B slow-3g', playerCount: 5, humans: 2, hands: 4, latencyMs: [20, 40], retryRate: true, testDisconnect: false },
    { name: '3P 2H+1B mixed', playerCount: 3, humans: 2, hands: 3, latencyMs: [5, 20], retryRate: true, testDisconnect: true },
  ];

  console.log('Running online multiplayer simulation suite...');
  for (const s of scenarios) {
    const r = await runScenario(s);
    console.log(
      `PASS ${r.name}: ${r.hands} hands, ${r.totalActions} actions, ${r.idempotentRetries} retries, ` +
        `${r.disconnectsTriggered} dc / ${r.botTakeovers} takeover / ${r.humanReclaims} reclaim, ` +
        `${r.spurious409s} 409s (${r.elapsedMs}ms)`,
    );
  }
  console.log('All online simulation scenarios passed with zero leaks and zero-sum scoring.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { createAuthServer } from '../authServer.mjs';
import { createMemoryStore } from '../firestoreStore.mjs';
import {
  createGoogleBoundSessionRecord,
  deriveGoogleBoundSessionKey,
  deriveProfileIdFromGoogleSub,
  signSessionToken,
} from '../oauthValidation.mjs';

const TEST_GOOGLE_CLIENT_ID = 'test-lat.apps.googleusercontent.com';
const TEST_GOOGLE_CLIENT_SECRET = 'test-lat-google-secret';

function makeSignedSessionHeader(signingKey, sessionId) {
  return `Bearer ${signSessionToken(sessionId, signingKey)}`;
}

async function seedUser(store, sessionSecret, now, opts) {
  const googleSub = `sub-${opts.profileId}`;
  const profileId = deriveProfileIdFromGoogleSub(googleSub);
  const signingKey = deriveGoogleBoundSessionKey({
    sessionSecret,
    googleClientId: TEST_GOOGLE_CLIENT_ID,
    googleClientSecret: TEST_GOOGLE_CLIENT_SECRET,
  });
  const sessionId = crypto.randomBytes(32).toString('base64url');
  await store.putUser(profileId, {
    profile: {
      id: profileId,
      kind: 'registered',
      displayName: opts.displayName,
      email: opts.email,
      createdAt: now,
      lastActiveAt: now,
      linkedAccounts: [
        {
          provider: 'google',
          providerAccountId: googleSub,
          displayName: opts.displayName,
          email: opts.email,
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
    settings: { humanRating: opts.rating ?? 1200, humanAvatarId: 'human-classic' },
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
      googleAudience: TEST_GOOGLE_CLIENT_ID,
      createdAt: now,
      expiresAt: now + 3600_000,
    }),
  );
  return {
    authHeader: makeSignedSessionHeader(signingKey, sessionId),
    profileId,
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

async function reqJson(baseUrl, path, { method = 'GET', auth, body, delayMs = 0 } = {}) {
  if (delayMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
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

function assertNoSecretLeakInEvents(view, rawRoom, viewerSeat, contextLabel) {
  const events = view.recentEvents || [];
  const eventsJson = JSON.stringify(events);
  const keys = collectKeyNames(events);

  for (const forbidden of [
    'hands',
    'blind',
    'buried',
    'underCardId',
    'partnerSeat',
    'email',
    'profileId',
    'inviteToken',
    'inviteTokenHash',
    'inviteTokenEnc',
  ]) {
    assert.equal(keys.has(forbidden), false, `${contextLabel}: forbidden key "${forbidden}" leaked in recentEvents`);
  }

  // Ensure no unplayed blind card or opponent unplayed hand card appears in recentEvents
  const playedCardIds = new Set();
  for (const t of rawRoom.gameState.completedTricks || []) {
    for (const p of t.plays || []) playedCardIds.add(p.card.id);
  }
  for (const p of rawRoom.gameState.currentTrick?.plays || []) {
    playedCardIds.add(p.card.id);
  }

  for (const card of rawRoom.gameState.blind || []) {
    if (!playedCardIds.has(card.id)) {
      assert.equal(
        eventsJson.includes(`"${card.id}"`),
        false,
        `${contextLabel}: unplayed blind card ${card.id} leaked in recentEvents`,
      );
    }
  }
  for (let s = 0; s < rawRoom.gameState.hands.length; s++) {
    if (s === viewerSeat) continue;
    for (const card of rawRoom.gameState.hands[s] || []) {
      if (!playedCardIds.has(card.id)) {
        assert.equal(
          eventsJson.includes(`"${card.id}"`),
          false,
          `${contextLabel}: opponent seat ${s} unplayed card ${card.id} leaked in recentEvents`,
        );
      }
    }
  }
}

test('latency simulation: 20 full 5P hands with jittery heartbeats, batched 3-bot chains, zero spurious 409s, zero leaks', async () => {
  let fakeNow = Date.parse('2026-12-23T17:00:00Z');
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
    googleClientId: TEST_GOOGLE_CLIENT_ID,
    googleClientSecret: TEST_GOOGLE_CLIENT_SECRET,
    sessionSecret,
    secureCookie: false,
    nowFn: () => fakeNow,
    logger: silentLog,
    rateLimitMax: 2000,
    roomPollRateLimitMax: 5000,
    roomActionRateLimitMax: 2000,
    reconnectingThresholdMs: 12_000,
    disconnectThresholdMs: 120_000,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const alice = await seedUser(store, sessionSecret, fakeNow, {
      profileId: 'google_sim_alice_1111111111111',
      displayName: 'Alice',
      email: 'alice.sim@secret.example.com',
      rating: 1320,
    });
    const bob = await seedUser(store, sessionSecret, fakeNow, {
      profileId: 'google_sim_bob_222222222222222',
      displayName: 'Bob',
      email: 'bob.sim@secret.example.com',
      rating: 1240,
    });

    const created = await reqJson(baseUrl, '/api/rooms', {
      method: 'POST',
      auth: alice.authHeader,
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
    assert.equal(created.status, 201);
    const roomCode = created.data.roomCode;
    const inviteToken = created.data.inviteToken;

    const joined = await reqJson(baseUrl, `/api/rooms/${roomCode}/join`, {
      method: 'POST',
      auth: bob.authHeader,
      body: { inviteToken },
    });
    assert.equal(joined.status, 200);

    const started = await reqJson(baseUrl, `/api/rooms/${roomCode}/start`, {
      method: 'POST',
      auth: alice.authHeader,
      body: {},
    });
    assert.equal(started.status, 200);

    const latencyProfiles = [2, 15, 35, 5]; // compact wall-clock latency jitter across hands
    let handsCompleted = 0;
    let totalActions = 0;
    let spurious409s = 0;
    let maxBatchedBotSteps = 0;
    let heartbeatVersionBumps = 0;

    for (let hand = 1; hand <= 20; hand++) {
      let reachedHandOver = false;

      for (let step = 0; step < 80; step++) {
        const latency = latencyProfiles[(hand + step) % latencyProfiles.length];

        // Trigger heartbeat poll from the OTHER player right before acting to mimic real 8s heartbeats!
        const beforePoll = await reqJson(baseUrl, `/api/rooms/${roomCode}`, {
          auth: alice.authHeader,
        });
        assert.equal(beforePoll.status, 200);
        const versionBeforeHeartbeat = beforePoll.data.version;
        fakeNow += 9_000; // exceeds HEARTBEAT_WRITE_THROTTLE_MS (8s) so Bob writes lastSeenAt

        const [aPoll, bPoll] = await Promise.all([
          reqJson(baseUrl, `/api/rooms/${roomCode}`, { auth: alice.authHeader, delayMs: 1 }),
          reqJson(baseUrl, `/api/rooms/${roomCode}`, { auth: bob.authHeader, delayMs: 2 }),
        ]);
        assert.equal(aPoll.status, 200);
        assert.equal(bPoll.status, 200);

        // If no game tick fired (still waiting on a human whose 60s timer hasn't expired), heartbeat MUST NOT bump version!
        if (
          aPoll.data.game.phase !== 'hand-over' &&
          aPoll.data.game.phase !== 'trick-over' &&
          aPoll.data.game.turnSeat < 2 &&
          bPoll.data.game.turnSeat < 2 &&
          aPoll.data.game.turnSeat === beforePoll.data.game.turnSeat &&
          aPoll.data.game.phase === beforePoll.data.game.phase
        ) {
          if (bPoll.data.version !== versionBeforeHeartbeat) {
            heartbeatVersionBumps += 1;
          }
        }

        // Exact convergence between both humans
        assert.equal(aPoll.data.game.phase, bPoll.data.game.phase);
        assert.equal(
          aPoll.data.game.currentTrick.plays.length,
          bPoll.data.game.currentTrick.plays.length,
        );

        const rawRoom = (await store.getRoom(roomCode)).room;
        assertNoSecretLeakInEvents(aPoll.data, rawRoom, 0, `hand ${hand} step ${step} alice`);
        assertNoSecretLeakInEvents(bPoll.data, rawRoom, 1, `hand ${hand} step ${step} bob`);

        if (aPoll.data.game.phase === 'hand-over') {
          const deltas = aPoll.data.game.lastHandResult.seatDeltas;
          const sum = deltas.reduce((a, b) => a + b, 0);
          assert.equal(sum, 0, `hand ${hand} deltas must be zero-sum, got ${JSON.stringify(deltas)}`);
          reachedHandOver = true;
          handsCompleted += 1;
          break;
        }

        const turnSeat = aPoll.data.game.turnSeat;
        assert.notEqual(
          turnSeat >= 2 && aPoll.data.game.phase !== 'trick-over' && aPoll.data.game.phase !== 'hand-over',
          true,
          `server should never leave turn resting on a bot seat (hand ${hand}, seat ${turnSeat}, phase ${aPoll.data.game.phase})`,
        );

        const actor =
          turnSeat === 0
            ? { auth: alice.authHeader, view: aPoll.data, seat: 0 }
            : { auth: bob.authHeader, view: bPoll.data, seat: 1 };
        const gs = actor.view.game;
        let act = null;
        if (gs.phase === 'picking') {
          act = { type: 'pick', pick: (hand + actor.seat) % 2 === 0 };
        } else if (gs.phase === 'burying') {
          const h = gs.hands[actor.seat];
          act = { type: 'bury', cardIds: [h[0].id, h[1].id] };
        } else if (gs.phase === 'calling') {
          const opts = actor.view.viewerPrivate.callableOptions;
          const stdCall = opts.find((o) => o.type === 'call' && !o.isUnknown);
          act = { type: 'call', option: stdCall || opts.find((o) => o.type === 'alone') || opts[0] };
        } else if (gs.phase === 'cracking') {
          act = { type: 'crack', crack: false };
        } else if (gs.phase === 'playing') {
          act = { type: 'play-card', cardId: actor.view.viewerPrivate.legalPlayIds[0] };
        }
        assert.ok(act, `expected legal action in phase ${gs.phase}`);

        // Send reaction concurrently occasionally to prove non-turn version bumps don't trigger 409!
        const prevEventSeq = actor.view.eventSeq || 0;
        const concurrentReaction =
          step % 7 === 0
            ? reqJson(baseUrl, `/api/rooms/${roomCode}/react`, {
                method: 'POST',
                auth: actor.seat === 0 ? bob.authHeader : alice.authHeader,
                body: { reactionId: 'nice' },
              })
            : Promise.resolve(null);

        const [actRes] = await Promise.all([
          reqJson(baseUrl, `/api/rooms/${roomCode}/action`, {
            method: 'POST',
            auth: actor.auth,
            // Deliberately send stale expectedVersion from before heartbeat/reaction!
            body: { expectedVersion: Math.max(1, versionBeforeHeartbeat - 1), action: act },
            delayMs: latency,
          }),
          concurrentReaction,
        ]);

        totalActions += 1;
        if (actRes.status === 409) {
          spurious409s += 1;
        }
        assert.equal(
          actRes.status,
          200,
          `hand ${hand} step ${step} action ${act.type} failed (${actRes.status}): ${JSON.stringify(actRes.data)}`,
        );

        const freshEvents = (actRes.data.recentEvents || []).filter((e) => e.seq > prevEventSeq);
        const botStepsInSingleCall = freshEvents.filter((e) => e.seat === undefined || e.seat >= 2).length;
        if (botStepsInSingleCall > maxBatchedBotSteps) {
          maxBatchedBotSteps = botStepsInSingleCall;
        }

        const rawAfter = (await store.getRoom(roomCode)).room;
        assertNoSecretLeakInEvents(actRes.data, rawAfter, actor.seat, `hand ${hand} post-action`);
      }

      assert.equal(reachedHandOver, true, `hand ${hand} did not complete within 80 steps`);

      if (hand < 20) {
        const nextHandRes = await reqJson(baseUrl, `/api/rooms/${roomCode}/ready`, {
          method: 'POST',
          auth: alice.authHeader,
          body: { forceDeal: true },
        });
        assert.equal(nextHandRes.status, 200);
        assert.equal(nextHandRes.data.game.handNumber, hand + 1);
      }
    }

    assert.equal(handsCompleted, 20);
    assert.equal(heartbeatVersionBumps, 0, 'heartbeat-only polls must never bump room.version');
    assert.equal(spurious409s, 0, 'heartbeats/reactions/stale expectedVersion must cause zero 409s');
    assert.ok(totalActions >= 40);
    assert.ok(
      maxBatchedBotSteps >= 3,
      `expected server to batch 3+ consecutive bot steps in 1 POST, max seen was ${maxBatchedBotSteps}`,
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

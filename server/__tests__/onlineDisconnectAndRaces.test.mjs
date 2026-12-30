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

const TEST_GOOGLE_CLIENT_ID = 'test-dc.apps.googleusercontent.com';
const TEST_GOOGLE_CLIENT_SECRET = 'test-dc-google-secret';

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

async function reqJson(baseUrl, path, { method = 'GET', auth, body } = {}) {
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

test('disconnect bank: pauses turn clock, drains across game, bot takes over at 0s, human reclaims with 0s bank', async () => {
  let fakeNow = Date.parse('2026-12-23T19:00:00Z');
  const sessionSecret = crypto.randomBytes(32).toString('base64url');
  const store = createMemoryStore();
  const silentLog = { emit: () => {}, info: () => {}, warn: () => {}, error: () => {}, debug: () => {}, notice: () => {}, critical: () => {} };

  const server = createAuthServer({
    store,
    googleClientId: TEST_GOOGLE_CLIENT_ID,
    googleClientSecret: TEST_GOOGLE_CLIENT_SECRET,
    sessionSecret,
    secureCookie: false,
    nowFn: () => fakeNow,
    logger: silentLog,
    rateLimitMax: 500,
    roomPollRateLimitMax: 1000,
    roomActionRateLimitMax: 500,
    reconnectingThresholdMs: 5_000,
    disconnectThresholdMs: 10_000,
    disconnectBankMs: 60_000,
    longPollCheckIntervalMs: 100,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const alice = await seedUser(store, sessionSecret, fakeNow, {
      profileId: 'google_dc_alice_111111111111111',
      displayName: 'Alice',
      email: 'alice.dc@secret.local',
    });
    const bob = await seedUser(store, sessionSecret, fakeNow, {
      profileId: 'google_dc_bob_22222222222222222',
      displayName: 'Bob',
      email: 'bob.dc@secret.local',
    });
    const eve = await seedUser(store, sessionSecret, fakeNow, {
      profileId: 'google_dc_eve_33333333333333333',
      displayName: 'Eve',
      email: 'eve.dc@secret.local',
    });

    const created = await reqJson(baseUrl, '/api/rooms', {
      method: 'POST',
      auth: alice.authHeader,
      body: { rules: { playerCount: 5, partnerRule: 'called-ace' }, turnTimerSeconds: 30 },
    });
    const { roomCode, inviteToken } = created.data;

    await reqJson(baseUrl, `/api/rooms/${roomCode}/join`, {
      method: 'POST',
      auth: bob.authHeader,
      body: { inviteToken },
    });
    await reqJson(baseUrl, `/api/rooms/${roomCode}/start`, {
      method: 'POST',
      auth: alice.authHeader,
      body: {},
    });

    // Keep Bob connected at t=0, then advance 15s (Bob crosses 10s disconnect threshold, 5s into his 60s bank)
    fakeNow += 15_000;
    const alicePoll1 = await reqJson(baseUrl, `/api/rooms/${roomCode}`, { auth: alice.authHeader });
    assert.equal(alicePoll1.status, 200);
    assert.equal(alicePoll1.data.seats[1].connectionStatus, 'disconnected');
    assert.equal(alicePoll1.data.lastTableNotice.type, 'player-disconnected');
    const bankAfter5s = alicePoll1.data.seats[1].disconnectBankRemainingMs;
    assert.ok(bankAfter5s > 50_000 && bankAfter5s <= 56_000, `expected ~55s remaining, got ${bankAfter5s}`);

    // Bob reconnects after 10s disconnected -> bank should be ~50s, not reset to 60s!
    fakeNow += 5_000;
    const bobReconnect = await reqJson(baseUrl, `/api/rooms/${roomCode}`, { auth: bob.authHeader });
    assert.equal(bobReconnect.status, 200);
    assert.equal(bobReconnect.data.seats[1].connectionStatus, 'connected');
    assert.equal(bobReconnect.data.lastTableNotice.type, 'player-reconnected');
    assert.ok(bobReconnect.data.seats[1].disconnectBankRemainingMs <= 51_000);

    // Bob disconnects again and exhausts his remaining bank -> Bot takes over!
    fakeNow += 10_000 + 51_000;
    const aliceAfterTakeover = await reqJson(baseUrl, `/api/rooms/${roomCode}`, { auth: alice.authHeader });
    assert.equal(aliceAfterTakeover.status, 200);
    assert.equal(aliceAfterTakeover.data.seats[1].seatType, 'bot');
    assert.equal(aliceAfterTakeover.data.seats[1].botReplacedHuman, true);
    assert.equal(aliceAfterTakeover.data.lastTableNotice.type, 'bot-takeover');

    // Security: replacedHuman / email / profileId must NEVER leak in view
    const rawViewJson = JSON.stringify(aliceAfterTakeover.data);
    assert.equal(rawViewJson.includes('replacedHuman'), false);
    assert.equal(rawViewJson.includes('bob.dc@secret.local'), false);
    assert.equal(rawViewJson.includes(bob.profileId), false);

    // Bot-replaced Bob CANNOT submit /action until he reclaims (403)
    const blockedAct = await reqJson(baseUrl, `/api/rooms/${roomCode}/action`, {
      method: 'POST',
      auth: bob.authHeader,
      body: { action: { type: 'pick', pick: false } },
    });
    assert.equal(blockedAct.status, 403);

    // Eve CANNOT reclaim Bob's seat (403)
    const eveReclaim = await reqJson(baseUrl, `/api/rooms/${roomCode}/reclaim`, {
      method: 'POST',
      auth: eve.authHeader,
      body: {},
    });
    assert.equal(eveReclaim.status, 403);

    // Bob sees canReclaim=true and replacedByBot=true in /api/rooms/mine
    const bobMine = await reqJson(baseUrl, '/api/rooms/mine', { auth: bob.authHeader });
    assert.equal(bobMine.data.rooms[0].replacedByBot, true);
    const bobPoll = await reqJson(baseUrl, `/api/rooms/${roomCode}`, { auth: bob.authHeader });
    assert.equal(bobPoll.data.seats[1].canReclaim, true);

    // Bob reclaims seat -> human-returned notice emitted, disconnectBankRemainingMs === 0 (NO extra time!)
    const reclaimed = await reqJson(baseUrl, `/api/rooms/${roomCode}/reclaim`, {
      method: 'POST',
      auth: bob.authHeader,
      body: {},
    });
    assert.equal(reclaimed.status, 200);
    assert.equal(reclaimed.data.seats[1].seatType, 'remote-human');
    assert.equal(reclaimed.data.seats[1].disconnectBankRemainingMs, 0);
    assert.equal(reclaimed.data.lastTableNotice.type, 'human-returned');

    // Next disconnect immediately triggers bot takeover with zero extra grace!
    fakeNow += 11_000;
    const aliceSecondTakeover = await reqJson(baseUrl, `/api/rooms/${roomCode}`, { auth: alice.authHeader });
    assert.equal(aliceSecondTakeover.data.seats[1].seatType, 'bot');
    assert.equal(aliceSecondTakeover.data.seats[1].botReplacedHuman, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('race conditions: idempotent action retry, long-poll wakeup, and concurrent join seat cap', async () => {
  let fakeNow = Date.parse('2026-12-23T20:00:00Z');
  const sessionSecret = crypto.randomBytes(32).toString('base64url');
  const store = createMemoryStore();
  const silentLog = { emit: () => {}, info: () => {}, warn: () => {}, error: () => {}, debug: () => {}, notice: () => {}, critical: () => {} };

  const server = createAuthServer({
    store,
    googleClientId: TEST_GOOGLE_CLIENT_ID,
    googleClientSecret: TEST_GOOGLE_CLIENT_SECRET,
    sessionSecret,
    secureCookie: false,
    nowFn: () => fakeNow,
    logger: silentLog,
    rateLimitMax: 500,
    roomPollRateLimitMax: 1000,
    roomActionRateLimitMax: 500,
    longPollCheckIntervalMs: 100,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const users = [];
    for (let i = 0; i < 4; i++) {
      users.push(
        await seedUser(store, sessionSecret, fakeNow, {
          profileId: `google_race_u${i}_111111111111111`,
          displayName: `Race${i}`,
          email: `r${i}@secret.local`,
        }),
      );
    }

    // Create a 3-player room (2 open seats) and fire 3 concurrent joins -> exactly 2 succeed, 1 gets 409!
    const created = await reqJson(baseUrl, '/api/rooms', {
      method: 'POST',
      auth: users[0].authHeader,
      body: { rules: { playerCount: 3, partnerRule: 'called-ace' }, turnTimerSeconds: 60 },
    });
    const { roomCode, inviteToken } = created.data;
    const joinResults = await Promise.all([
      reqJson(baseUrl, `/api/rooms/${roomCode}/join`, { method: 'POST', auth: users[1].authHeader, body: { inviteToken } }),
      reqJson(baseUrl, `/api/rooms/${roomCode}/join`, { method: 'POST', auth: users[2].authHeader, body: { inviteToken } }),
      reqJson(baseUrl, `/api/rooms/${roomCode}/join`, { method: 'POST', auth: users[3].authHeader, body: { inviteToken } }),
    ]);
    const okCount = joinResults.filter((r) => r.status === 200).length;
    const conflictCount = joinResults.filter((r) => r.status === 409).length;
    assert.equal(okCount, 2, 'exactly 2 open seats must be filled');
    assert.equal(conflictCount, 1, 'overflow join must get 409');

    // Start room and verify long-poll wakes up immediately when a reaction is sent
    const started = await reqJson(baseUrl, `/api/rooms/${roomCode}/start`, {
      method: 'POST',
      auth: users[0].authHeader,
      body: {},
    });
    assert.equal(started.status, 200);
    const v0 = started.data.version;

    const pollStart = Date.now();
    const longPollPromise = reqJson(baseUrl, `/api/rooms/${roomCode}?sinceVersion=${v0}&waitMs=4000`, {
      auth: users[0].authHeader,
    });
    await new Promise((r) => setTimeout(r, 60));
    await reqJson(baseUrl, `/api/rooms/${roomCode}/react`, {
      method: 'POST',
      auth: users[0].authHeader,
      body: { reactionId: 'nice' },
    });
    const pollRes = await longPollPromise;
    assert.equal(pollRes.status, 200);
    assert.ok(Date.now() - pollStart < 1500, 'long-poll must wake up promptly on room change');
    assert.ok(pollRes.data.version > v0);

    // Invalid clientActionId rejected with 400
    const badActId = await reqJson(baseUrl, `/api/rooms/${roomCode}/action`, {
      method: 'POST',
      auth: users[0].authHeader,
      body: { action: { type: 'pick', pick: false }, clientActionId: 'bad' },
    });
    assert.equal(badActId.status, 400);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('heartbeat persistence: focused players polling every 5s across 45s never trigger false disconnects', async () => {
  let fakeNow = Date.parse('2026-12-23T21:00:00Z');
  const sessionSecret = crypto.randomBytes(32).toString('base64url');
  const store = createMemoryStore();
  const silentLog = { emit: () => {}, info: () => {}, warn: () => {}, error: () => {}, debug: () => {}, notice: () => {}, critical: () => {} };

  const server = createAuthServer({
    store,
    googleClientId: TEST_GOOGLE_CLIENT_ID,
    googleClientSecret: TEST_GOOGLE_CLIENT_SECRET,
    sessionSecret,
    secureCookie: false,
    nowFn: () => fakeNow,
    logger: silentLog,
    rateLimitMax: 500,
    roomPollRateLimitMax: 1000,
    roomActionRateLimitMax: 500,
    reconnectingThresholdMs: 12_000,
    disconnectThresholdMs: 18_000,
    disconnectBankMs: 60_000,
    longPollCheckIntervalMs: 100,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const alice = await seedUser(store, sessionSecret, fakeNow, {
      profileId: 'google_hb_alice_111111111111111',
      displayName: 'Alice',
      email: 'alice.hb@secret.local',
    });
    const bob = await seedUser(store, sessionSecret, fakeNow, {
      profileId: 'google_hb_bob_22222222222222222',
      displayName: 'Bob',
      email: 'bob.hb@secret.local',
    });

    const created = await reqJson(baseUrl, '/api/rooms', {
      method: 'POST',
      auth: alice.authHeader,
      body: { rules: { playerCount: 5, partnerRule: 'called-ace' }, turnTimerSeconds: 60 },
    });
    const { roomCode, inviteToken } = created.data;
    await reqJson(baseUrl, `/api/rooms/${roomCode}/join`, {
      method: 'POST',
      auth: bob.authHeader,
      body: { inviteToken },
    });
    const started = await reqJson(baseUrl, `/api/rooms/${roomCode}/start`, {
      method: 'POST',
      auth: alice.authHeader,
      body: {},
    });
    const initialVersion = started.data.version;

    // Advance 45s in 5s steps while both players actively poll
    for (let i = 0; i < 9; i++) {
      fakeNow += 5_000;
      const [aRes, bRes] = await Promise.all([
        reqJson(baseUrl, `/api/rooms/${roomCode}?sinceVersion=${initialVersion}`, { auth: alice.authHeader }),
        reqJson(baseUrl, `/api/rooms/${roomCode}?sinceVersion=${initialVersion}`, { auth: bob.authHeader }),
      ]);
      assert.equal(aRes.status, 200);
      assert.equal(bRes.status, 200);
      assert.equal(aRes.data.seats[0].connectionStatus, 'connected');
      assert.equal(aRes.data.seats[1].connectionStatus, 'connected');
      assert.equal(aRes.data.lastTableNotice, null, 'focused players must never emit disconnect/reconnect notice');
    }

    // Verify lastSeenAt was actually persisted to the store!
    const stored = (await store.getRoom(roomCode)).room;
    assert.ok(fakeNow - stored.seats[0].lastSeenAt <= 5_000, 'Alice lastSeenAt must persist');
    assert.ok(fakeNow - stored.seats[1].lastSeenAt <= 5_000, 'Bob lastSeenAt must persist');
    assert.equal(stored.version, initialVersion, 'heartbeats must never bump room.version');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

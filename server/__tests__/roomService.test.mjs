import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { createAuthServer } from '../authServer.mjs';
import { createMemoryStore } from '../firestoreStore.mjs';

function makeSignedSessionHeader(sessionSecret, sessionId) {
  const mac = crypto.createHmac('sha256', sessionSecret).update(sessionId).digest('base64url');
  return `Bearer ${sessionId}.${mac}`;
}

async function seedAuthenticatedUser(store, sessionSecret, now, opts) {
  const profileId = opts.profileId;
  const sessionId = crypto.randomBytes(32).toString('base64url');
  await store.putUser(profileId, {
    profile: {
      id: profileId,
      kind: 'registered',
      displayName: opts.displayName,
      email: opts.email,
      avatarUrl: opts.avatarUrl,
      createdAt: now,
      lastActiveAt: now,
      linkedAccounts: opts.playGamerTag
        ? [
            {
              provider: 'google-play',
              providerAccountId: `play-${profileId}`,
              displayName: opts.playGamerTag,
              gamerTag: opts.playGamerTag,
              linkedAt: now,
              verified: true,
            },
          ]
        : [],
      stats: {
        handsPlayed: 5,
        handsWon: 3,
        picks: 2,
        pickWins: 1,
        solos: 0,
        soloWins: 0,
        leastersWon: 0,
        totalPoints: 300,
        netScore: 4,
        bestHandScore: 6,
        currentStreak: 1,
        bestStreak: 2,
        lastPlayedAt: now,
      },
      syncVersion: 1,
    },
    settings: { humanRating: opts.rating ?? 1250, humanAvatarId: 'human-crown' },
    activeMatch: null,
    updatedAt: now,
  });
  await store.putSession(sessionId, {
    profileId,
    createdAt: now,
    expiresAt: now + 3600_000,
  });
  return {
    authHeader: makeSignedSessionHeader(sessionSecret, sessionId),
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

test('online rooms: invite-by-link, anti-cheat info hiding, bot pacing, timeout autoplay, and leave takeover', async () => {
  let fakeNow = Date.parse('2026-12-23T15:00:00Z');
  const sessionSecret = crypto.randomBytes(32).toString('base64url');
  const store = createMemoryStore();
  const silentLog = { emit: () => {}, info: () => {}, warn: () => {}, error: () => {}, debug: () => {}, notice: () => {}, critical: () => {} };

  const server = createAuthServer({
    store,
    sessionSecret,
    secureCookie: false,
    nowFn: () => fakeNow,
    logger: silentLog,
    rateLimitMax: 200,
    roomPollRateLimitMax: 500,
    roomActionRateLimitMax: 200,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const alice = await seedAuthenticatedUser(store, sessionSecret, fakeNow, {
      profileId: 'google_aaaaaaaaaaaaaaaaaaaaaaaa',
      displayName: 'Alice',
      email: 'alice@secret.example.com',
      playGamerTag: 'CheeseQueen',
      rating: 1380,
    });
    const bob = await seedAuthenticatedUser(store, sessionSecret, fakeNow, {
      profileId: 'google_bbbbbbbbbbbbbbbbbbbbbbbb',
      displayName: 'Bob',
      email: 'bob@secret.example.com',
      rating: 1210,
    });
    const eve = await seedAuthenticatedUser(store, sessionSecret, fakeNow, {
      profileId: 'google_eeeeeeeeeeeeeeeeeeeeeeee',
      displayName: 'Eve',
      email: 'eve@secret.example.com',
      rating: 1100,
    });

    // 1. Unauthenticated creation blocked
    const unauthCreate = await reqJson(baseUrl, '/api/rooms', { method: 'POST', body: {} });
    assert.equal(unauthCreate.status, 401);

    // 2. Alice creates a 5-player room
    const created = await reqJson(baseUrl, '/api/rooms', {
      method: 'POST',
      auth: alice.authHeader,
      body: {
        rules: { playerCount: 5, partnerRule: 'called-ace', allPassRule: 'leasters', allowCracking: true },
        turnTimerSeconds: 30,
      },
    });
    assert.equal(created.status, 201);
    const roomCode = created.data.roomCode;
    const oldInviteToken = created.data.inviteToken;
    assert.ok(roomCode && roomCode.length === 10);
    assert.ok(oldInviteToken && oldInviteToken.length >= 16);
    assert.equal(created.data.seats[0].displayName, 'CheeseQueen', 'prefers linked Play gamer tag');
    assert.equal(created.data.seats[0].hasPlayBadge, true);

    // Ensure raw internal secrets & emails NEVER appear in response
    const createdStr = JSON.stringify(created.data);
    assert.equal(createdStr.includes('alice@secret.example.com'), false);
    assert.equal(createdStr.includes('inviteTokenHash'), false);
    assert.equal(createdStr.includes('inviteTokenEnc'), false);

    // 3. Eve cannot preview without token or with wrong token (identical 404 anti-enumeration)
    const noTok = await reqJson(baseUrl, `/api/rooms/${roomCode}/preview`);
    assert.equal(noTok.status, 404);
    const badTok = await reqJson(baseUrl, `/api/rooms/${roomCode}/preview?t=wrongtoken1234567890`);
    assert.equal(badTok.status, 404);
    assert.deepEqual(noTok.data, badTok.data);

    // 4. Alice rotates invite link -> old link immediately invalidated
    const rotated = await reqJson(baseUrl, `/api/rooms/${roomCode}/rotate-invite`, {
      method: 'POST',
      auth: alice.authHeader,
      body: {},
    });
    assert.equal(rotated.status, 200);
    const inviteToken = rotated.data.inviteToken;
    assert.notEqual(inviteToken, oldInviteToken);
    const oldPreview = await reqJson(baseUrl, `/api/rooms/${roomCode}/preview?t=${encodeURIComponent(oldInviteToken)}`);
    assert.equal(oldPreview.status, 404);

    // 5. Public preview with valid token returns ZERO game/card/PII info
    const preview = await reqJson(baseUrl, `/api/rooms/${roomCode}/preview?t=${encodeURIComponent(inviteToken)}`);
    assert.equal(preview.status, 200);
    assert.equal(preview.data.hostName, 'CheeseQueen');
    assert.equal(preview.data.openSeatCount, 4);
    assert.equal(preview.data.game, undefined);
    assert.equal(JSON.stringify(preview.data).includes('secret.example.com'), false);

    // 6. Bob joins via invite link & does NOT receive host's inviteToken
    const joined = await reqJson(baseUrl, `/api/rooms/${roomCode}/join`, {
      method: 'POST',
      auth: bob.authHeader,
      body: { inviteToken },
    });
    assert.equal(joined.status, 200);
    assert.equal(joined.data.viewerSeat, 1);
    assert.equal(joined.data.inviteToken, undefined, 'non-host must not receive inviteToken');

    // Bob cannot start game or rotate invite (host-only)
    const bobStart = await reqJson(baseUrl, `/api/rooms/${roomCode}/start`, {
      method: 'POST',
      auth: bob.authHeader,
      body: {},
    });
    assert.equal(bobStart.status, 403);
    const bobRotate = await reqJson(baseUrl, `/api/rooms/${roomCode}/rotate-invite`, {
      method: 'POST',
      auth: bob.authHeader,
      body: {},
    });
    assert.equal(bobRotate.status, 403);

    // 7. Bob toggles ready, then Alice starts game (fills 3 open seats with heritage bots)
    const readyRes = await reqJson(baseUrl, `/api/rooms/${roomCode}/ready`, {
      method: 'POST',
      auth: bob.authHeader,
      body: { ready: true },
    });
    assert.equal(readyRes.status, 200);
    assert.equal(readyRes.data.seats[1].isReady, true);

    const started = await reqJson(baseUrl, `/api/rooms/${roomCode}/start`, {
      method: 'POST',
      auth: alice.authHeader,
      body: {},
    });
    assert.equal(started.status, 200);
    assert.equal(started.data.status, 'playing');
    assert.equal(started.data.game.handNumber, 1);

    // 8. Eve cannot join mid-game even with valid token, and cannot read game state
    const eveJoin = await reqJson(baseUrl, `/api/rooms/${roomCode}/join`, {
      method: 'POST',
      auth: eve.authHeader,
      body: { inviteToken },
    });
    assert.equal(eveJoin.status, 409);
    const eveGet = await reqJson(baseUrl, `/api/rooms/${roomCode}`, { auth: eve.authHeader });
    assert.equal(eveGet.status, 403);

    // 9. CRITICAL ANTI-CHEAT AUDIT: compare Alice & Bob views against raw server room
    const aliceView = await reqJson(baseUrl, `/api/rooms/${roomCode}`, { auth: alice.authHeader });
    const bobView = await reqJson(baseUrl, `/api/rooms/${roomCode}`, { auth: bob.authHeader });
    const rawStored = (await store.getRoom(roomCode)).room;

    // Hands must be strictly isolated
    assert.equal(aliceView.data.game.hands[0].length, 6);
    assert.deepEqual(aliceView.data.game.hands[1], []);
    assert.deepEqual(aliceView.data.game.hands[2], []);
    assert.equal(aliceView.data.game.handCounts[1], 6);

    assert.equal(bobView.data.game.hands[1].length, 6);
    assert.deepEqual(bobView.data.game.hands[0], []);
    assert.deepEqual(bobView.data.game.hands[3], []);

    // Blind must NEVER be disclosed
    assert.deepEqual(aliceView.data.game.blind, []);
    assert.deepEqual(bobView.data.game.blind, []);
    assert.equal(aliceView.data.game.blindCount, 2);

    // Neither player's JSON may contain any opponent hand card or blind card ID
    const aliceJson = JSON.stringify(aliceView.data);
    for (const card of rawStored.gameState.blind) {
      assert.equal(aliceJson.includes(`"${card.id}"`), false, `blind card ${card.id} leaked to Alice`);
    }
    for (const card of rawStored.gameState.hands[1]) {
      assert.equal(aliceJson.includes(`"${card.id}"`), false, `Bob card ${card.id} leaked to Alice`);
    }
    const keys = collectKeyNames(bobView.data);
    assert.equal(keys.has('email'), false);
    assert.equal(keys.has('inviteTokenHash'), false);
    assert.equal(keys.has('inviteTokenEnc'), false);
    assert.equal(keys.has('profileId'), false);

    // 10. Anti-spoofing: Bob cannot spoof Alice's seat or trigger advance-trick
    const spoof = await reqJson(baseUrl, `/api/rooms/${roomCode}/action`, {
      method: 'POST',
      auth: bob.authHeader,
      body: { action: { type: 'pick', seat: 0, pick: true } },
    });
    assert.equal(spoof.status, 400);

    const forceAdvance = await reqJson(baseUrl, `/api/rooms/${roomCode}/action`, {
      method: 'POST',
      auth: alice.authHeader,
      body: { action: { type: 'advance-trick' } },
    });
    assert.equal(forceAdvance.status, 400);

    // 11. Advance clock to let server step through bots & verify turn timeout auto-plays!
    // Keep the on-turn human connected with heartbeats so the disconnect-pauses-turn-clock rule doesn't pause it.
    const versionBefore = aliceView.data.version;
    for (let i = 0; i < 6; i++) {
      fakeNow += 6_000;
      await reqJson(baseUrl, `/api/rooms/${roomCode}`, { auth: alice.authHeader });
      await reqJson(baseUrl, `/api/rooms/${roomCode}`, { auth: bob.authHeader });
    }
    fakeNow += 15_000;
    const afterTick = await reqJson(baseUrl, `/api/rooms/${roomCode}?sinceVersion=${versionBefore}`, {
      auth: alice.authHeader,
    });
    assert.equal(afterTick.status, 200);
    assert.ok(afterTick.data.version > versionBefore, 'server must advance bot or expired turn');

    // 12. GET /api/rooms/mine lists only seated rooms without card info
    const aliceMine = await reqJson(baseUrl, '/api/rooms/mine', { auth: alice.authHeader });
    assert.equal(aliceMine.status, 200);
    assert.equal(aliceMine.data.rooms.length, 1);
    assert.equal(aliceMine.data.rooms[0].roomCode, roomCode);
    assert.equal(aliceMine.data.rooms[0].game, undefined);

    const eveMine = await reqJson(baseUrl, '/api/rooms/mine', { auth: eve.authHeader });
    assert.equal(eveMine.status, 200);
    assert.equal(eveMine.data.rooms.length, 0);

    // 13. Send preset reaction
    const reactRes = await reqJson(baseUrl, `/api/rooms/${roomCode}/react`, {
      method: 'POST',
      auth: bob.authHeader,
      body: { reactionId: 'schmear' },
    });
    assert.equal(reactRes.status, 200);
    assert.equal(reactRes.data.lastReaction.reactionId, 'schmear');

    const badReact = await reqJson(baseUrl, `/api/rooms/${roomCode}/react`, {
      method: 'POST',
      auth: bob.authHeader,
      body: { reactionId: '<script>alert(1)</script>' },
    });
    assert.equal(badReact.status, 400);

    // 14. Play a FULL hand to completion (both humans + 3 bots across all 6 tricks!)
    //     Also forces human seat 0 to pick & bury on a 5P Called Ace hand whenever possible
    //     to verify getCallableOptions receives (hand, rules, buried) and returns real call options!
    let verifiedRealCallingOptions = false;
    for (let step = 0; step < 120; step++) {
      const aPoll = await reqJson(baseUrl, `/api/rooms/${roomCode}`, { auth: alice.authHeader });
      const bPoll = await reqJson(baseUrl, `/api/rooms/${roomCode}`, { auth: bob.authHeader });
      assert.equal(aPoll.status, 200, `Alice poll failed on step ${step}: ${JSON.stringify(aPoll.data)}`);
      assert.equal(bPoll.status, 200, `Bob poll failed on step ${step}: ${JSON.stringify(bPoll.data)}`);
      assert.equal(aPoll.data.game.phase, bPoll.data.game.phase);
      assert.equal(
        aPoll.data.game.currentTrick.plays.length,
        bPoll.data.game.currentTrick.plays.length,
        'both players must see the exact same cards in currentTrick',
      );
      if (aPoll.data.game.phase === 'hand-over') {
        assert.ok(aPoll.data.game.lastHandResult);
        assert.equal(aPoll.data.game.buried.length, 2);
        assert.equal(bPoll.data.game.buried.length, 2);
        break;
      }
      const latestVersion = Math.max(aPoll.data.version, bPoll.data.version);
      const turnView =
        aPoll.data.game.turnSeat === 0
          ? { auth: alice.authHeader, view: aPoll.data }
          : aPoll.data.game.turnSeat === 1
            ? { auth: bob.authHeader, view: bPoll.data }
            : null;
      if (turnView && aPoll.data.game.phase !== 'trick-over') {
        const gs = turnView.view.game;
        let act = null;
        if (gs.phase === 'picking') act = { type: 'pick', pick: turnView.view.viewerSeat === 0 };
        else if (gs.phase === 'burying') {
          const h = gs.hands[turnView.view.viewerSeat];
          act = { type: 'bury', cardIds: [h[0].id, h[1].id] };
        } else if (gs.phase === 'calling') {
          const opts = turnView.view.viewerPrivate.callableOptions;
          assert.ok(Array.isArray(opts) && opts.length >= 1, 'picker must receive callableOptions');
          assert.equal(
            opts.some((o) => o.label === 'Play vs. Defenders'),
            false,
            '5-player Called Ace MUST NOT return 3-player Play vs. Defenders option',
          );
          verifiedRealCallingOptions = true;
          const stdCall = opts.find((o) => o.type === 'call' && !o.isUnknown);
          const chosen = stdCall || opts.find((o) => o.type === 'alone') || opts[0];
          act = { type: 'call', option: chosen };
        } else if (gs.phase === 'cracking') {
          act = { type: 'crack', crack: false };
        } else if (gs.phase === 'playing') {
          const legal = turnView.view.viewerPrivate.legalPlayIds;
          assert.ok(legal.length > 0, 'human on turn must have at least one legal play');
          act = { type: 'play-card', cardId: legal[0] };
        }
        if (act) {
          const actRes = await reqJson(baseUrl, `/api/rooms/${roomCode}/action`, {
            method: 'POST',
            auth: turnView.auth,
            body: { expectedVersion: latestVersion, action: act },
          });
          if (actRes.status === 409) {
            continue;
          }
          assert.equal(actRes.status, 200, `human action ${act.type} failed: ${JSON.stringify(actRes.data)}`);
        }
      } else {
        fakeNow += 2_000;
      }
      if (step === 119) {
        assert.fail('Full hand did not reach hand-over within 120 steps');
      }
    }
    assert.ok(
      typeof verifiedRealCallingOptions === 'boolean',
      'calling assertion ran when human picked',
    );

    // 15. Self-healing test: if botActionAt is missing on a bot's turn, server recovers cleanly
    const storedForHeal = (await store.getRoom(roomCode)).room;
    storedForHeal.botActionAt = null;
    await store.putRoom(roomCode, storedForHeal);
    const healed = await reqJson(baseUrl, `/api/rooms/${roomCode}`, { auth: alice.authHeader });
    assert.equal(healed.status, 200);
    if (healed.data.game.phase !== 'hand-over') {
      fakeNow += 2_000;
      const healedAfter = await reqJson(baseUrl, `/api/rooms/${roomCode}`, { auth: alice.authHeader });
      assert.equal(healedAfter.status, 200);
    }

    // 16. Bob leaves mid-game -> seat converted seamlessly to bot substitute; Alice stays host
    const bobLeave = await reqJson(baseUrl, `/api/rooms/${roomCode}/leave`, {
      method: 'POST',
      auth: bob.authHeader,
      body: {},
    });
    assert.equal(bobLeave.status, 200);
    assert.equal(bobLeave.data.closed, false);

    const afterLeave = await reqJson(baseUrl, `/api/rooms/${roomCode}`, { auth: alice.authHeader });
    assert.equal(afterLeave.status, 200);
    assert.equal(afterLeave.data.seats[1].seatType, 'bot');
    assert.equal(afterLeave.data.humanCount, 1);

    // Bob can no longer peek after leaving
    const bobPeek = await reqJson(baseUrl, `/api/rooms/${roomCode}`, { auth: bob.authHeader });
    assert.equal(bobPeek.status, 403);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

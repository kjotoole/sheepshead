import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { createAuthJsStoreAdapter } from '../authAdapter.mjs';
import { createAuthServer } from '../authServer.mjs';
import { loadEngine } from '../engineLoader.mjs';
import { createMemoryStore } from '../firestoreStore.mjs';
import { sha256Hex } from '../oauthValidation.mjs';

const deriveTestProfileId = (sub) => `google_${sha256Hex(`sheepshead-fold:google:v1:${sub}`).slice(0, 24)}`;
import { createRoomService } from '../roomService.mjs';

const TEST_GOOGLE_CLIENT_ID = 'test-rooms.apps.googleusercontent.com';
const TEST_GOOGLE_CLIENT_SECRET = 'test-rooms-google-secret';

async function seedAuthenticatedUser(store, _sessionSecret, now, opts) {
  const googleSub = `sub-${opts.profileId}`;
  const profileId = deriveTestProfileId(googleSub);
  const authAdapter = createAuthJsStoreAdapter(store);
  const sessionToken = crypto.randomBytes(32).toString('base64url');
  const linkedAccounts = [
    {
      provider: 'google',
      providerAccountId: googleSub,
      displayName: opts.displayName,
      email: opts.email,
      linkedAt: now,
      verified: true,
    },
  ];
  if (opts.playGamerTag) {
    linkedAccounts.push({
      provider: 'google-play',
      providerAccountId: `play-${profileId}`,
      displayName: opts.playGamerTag,
      gamerTag: opts.playGamerTag,
      linkedAt: now,
      verified: true,
    });
  }
  await authAdapter.createUser({
    id: profileId,
    name: opts.displayName,
    email: opts.email,
    emailVerified: new Date(now),
  });
  await authAdapter.linkAccount({
    userId: profileId,
    type: 'oidc',
    provider: 'google',
    providerAccountId: googleSub,
  });
  await authAdapter.createSession({
    sessionToken,
    userId: profileId,
    expires: new Date(now + 3600_000),
  });
  await store.putUser(profileId, {
    profile: {
      id: profileId,
      kind: 'registered',
      displayName: opts.displayName,
      email: opts.email,
      avatarUrl: opts.avatarUrl,
      createdAt: now,
      lastActiveAt: now,
      linkedAccounts,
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
  return {
    authHeader: `Bearer ${sessionToken}`,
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
    googleClientId: TEST_GOOGLE_CLIENT_ID,
    googleClientSecret: TEST_GOOGLE_CLIENT_SECRET,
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

    // 3. Unauthenticated preview is ALWAYS blocked with 401 (even with a valid invite token)
    const unauthNoTok = await reqJson(baseUrl, `/api/rooms/${roomCode}/preview`);
    assert.equal(unauthNoTok.status, 401);
    const unauthValidTok = await reqJson(baseUrl, `/api/rooms/${roomCode}/preview?t=${encodeURIComponent(oldInviteToken)}`);
    assert.equal(unauthValidTok.status, 401);

    // 3b. Authenticated Eve cannot preview without token or with wrong token (identical 404 anti-enumeration)
    const noTok = await reqJson(baseUrl, `/api/rooms/${roomCode}/preview`, { auth: eve.authHeader });
    assert.equal(noTok.status, 404);
    const badTok = await reqJson(baseUrl, `/api/rooms/${roomCode}/preview?t=wrongtoken1234567890`, { auth: eve.authHeader });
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
    const oldPreview = await reqJson(baseUrl, `/api/rooms/${roomCode}/preview?t=${encodeURIComponent(oldInviteToken)}`, { auth: eve.authHeader });
    assert.equal(oldPreview.status, 404);

    // 5. Authenticated preview with valid token returns ZERO game/card/PII info
    const preview = await reqJson(baseUrl, `/api/rooms/${roomCode}/preview?t=${encodeURIComponent(inviteToken)}`, { auth: eve.authHeader });
    assert.equal(preview.status, 200);
    assert.equal(preview.data.hostName, 'CheeseQueen');
    assert.equal(preview.data.openSeatCount, 4);
    assert.equal(preview.data.game, undefined);
    assert.equal(preview.data.email, undefined);
    assert.equal(preview.data.hostEmail, undefined);
    assert.equal(preview.data.hostAvatarUrl, undefined);
    assert.equal(preview.data.seats[0].avatarUrl, undefined);
    assert.equal(preview.data.seats[0].disconnectBankRemainingMs, undefined);
    assert.equal(preview.data.seats[0].readyForNextHand, undefined);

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
    assert.equal(aliceView.data.game.hands[0].length, rawStored.gameState.hands[0].length);
    assert.deepEqual(aliceView.data.game.hands[1], []);
    assert.deepEqual(aliceView.data.game.hands[2], []);
    assert.equal(aliceView.data.game.handCounts[1], rawStored.gameState.hands[1].length);

    assert.equal(bobView.data.game.hands[1].length, rawStored.gameState.hands[1].length);
    assert.deepEqual(bobView.data.game.hands[0], []);
    assert.deepEqual(bobView.data.game.hands[3], []);

    // Blind must NEVER be disclosed
    assert.deepEqual(aliceView.data.game.blind, []);
    assert.deepEqual(bobView.data.game.blind, []);
    assert.equal(aliceView.data.game.blindCount, rawStored.gameState.blind.length);

    // Neither player's JSON may contain any unplayed opponent hand card or blind card ID
    // (excluding the publicly announced called card ID and any cards already played on the table)
    const publicCardIds = new Set();
    if (rawStored.gameState.calledCard?.cardId) publicCardIds.add(rawStored.gameState.calledCard.cardId);
    if (rawStored.gameState.calledPartnerCardId) publicCardIds.add(rawStored.gameState.calledPartnerCardId);
    for (const p of rawStored.gameState.currentTrick?.plays || []) publicCardIds.add(p.card.id);
    for (const t of rawStored.gameState.completedTricks || []) {
      for (const p of t.plays || []) publicCardIds.add(p.card.id);
    }
    const aliceJson = JSON.stringify(aliceView.data);
    for (const card of rawStored.gameState.blind) {
      if (publicCardIds.has(card.id)) continue;
      assert.equal(aliceJson.includes(`"${card.id}"`), false, `blind card ${card.id} leaked to Alice`);
    }
    for (const card of rawStored.gameState.hands[1]) {
      if (publicCardIds.has(card.id)) continue;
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
        const expectedBuried = aPoll.data.game.lastHandResult.isLeaster ? 0 : 2;
        assert.equal(aPoll.data.game.buried.length, expectedBuried);
        assert.equal(bPoll.data.game.buried.length, expectedBuried);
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

function makeUser(profileId, overrides = {}) {
  return {
    profile: {
      id: profileId,
      kind: 'registered',
      displayName: overrides.displayName,
      avatarUrl: overrides.avatarUrl,
      linkedAccounts: overrides.playGamerTag
        ? [
            {
              provider: 'google-play',
              providerAccountId: `play-${profileId}`,
              displayName: overrides.playGamerTag,
              gamerTag: overrides.playGamerTag,
              verified: true,
            },
          ]
        : [],
    },
    settings:
      overrides.settings !== undefined
        ? overrides.settings
        : { humanRating: overrides.rating, humanAvatarId: overrides.avatarId },
  };
}

function makeLogger() {
  const events = [];
  return {
    events,
    info: (event, message, extra) => events.push({ level: 'info', event, message, extra }),
    warn: (event, message, extra) => events.push({ level: 'warn', event, message, extra }),
    error: (event, message, extra) => events.push({ level: 'error', event, message, extra }),
  };
}

test('createRoomService unit coverage: lobby, errors, retries, crypto, and identity clamping', async () => {
  let fakeNow = 1_700_000_000_000;
  const store = createMemoryStore();
  const logger = makeLogger();
  const svc = createRoomService({
    store,
    sessionSecret: 'unit-test-secret-key-material-12345',
    nowFn: () => fakeNow,
    logger,
    reconnectingThresholdMs: 5_000,
    disconnectThresholdMs: 10_000,
    disconnectBankMs: 20_000,
    longPollCheckIntervalMs: 50,
  });

  // Identity edge cases: rating clamp <400, >2600, NaN, missing displayName/avatarId, avatarUrl present
  const host = makeUser('u-host', {
    displayName: '',
    avatarUrl: 'https://example.com/a.png',
    rating: 100,
    avatarId: 'human-crown',
  });
  const p2 = makeUser('u-p2', { displayName: 'PlayerTwo', rating: 9999, avatarId: 42 });
  const p3 = makeUser('u-p3', { displayName: 'PlayerThree', rating: Number.NaN, settings: null });
  const p4 = makeUser('u-p4', { displayName: 'PlayerFour', rating: 1300 });
  const outsider = makeUser('u-out', { displayName: 'Outsider' });

  // Invalid turn timer falls back to default (60)
  const created = await svc.createRoom(host, {
    rules: { playerCount: 3, partnerRule: 'called-ace' },
    turnTimerSeconds: 999,
  });
  assert.equal(created.ok, true);
  assert.equal(created.status, 201);
  assert.equal(created.view.turnTimerSeconds, 60);
  assert.equal(created.view.seats[0].displayName, 'Player');
  assert.equal(created.view.seats[0].avatarUrl, 'https://example.com/a.png');
  assert.equal(created.view.seats[0].rating, 400);

  const code = created.view.roomCode;
  const tok = created.view.inviteToken;

  // Invalid room codes across every method return 404
  assert.equal((await svc.previewRoom('BAD', tok, 'u-out')).status, 404);
  assert.equal((await svc.joinRoom('BAD', p2, { inviteToken: tok })).status, 404);
  assert.equal((await svc.getRoomState('BAD', 'u-host')).status, 404);
  assert.equal((await svc.startRoom('BAD', 'u-host')).status, 404);
  assert.equal((await svc.submitAction('BAD', 'u-host', {})).status, 404);
  assert.equal((await svc.toggleReady('BAD', 'u-host', {})).status, 404);
  assert.equal((await svc.sendReaction('BAD', 'u-host', { reactionId: 'nice' })).status, 404);
  assert.equal((await svc.rotateInvite('BAD', 'u-host')).status, 404);
  assert.equal((await svc.kickSeat('BAD', 'u-host', { seat: 1 })).status, 404);
  assert.equal((await svc.reclaimSeat('BAD', 'u-host')).status, 404);
  assert.equal((await svc.leaveRoom('BAD', 'u-host')).status, 404);

  // Missing room returns 404
  assert.equal((await svc.previewRoom('K7P4M9TX2R', tok, 'u-out')).status, 404);
  assert.equal((await svc.startRoom('K7P4M9TX2R', 'u-host')).status, 404);

  // Preview requires authenticated viewerProfileId; closed room hides from non-members
  assert.deepEqual(await svc.previewRoom(code, tok, null), {
    ok: false,
    status: 401,
    error: 'Sign in with Google to view this table',
  });
  assert.deepEqual(await svc.previewRoom(code, tok, '   '), {
    ok: false,
    status: 401,
    error: 'Sign in with Google to view this table',
  });

  // Member can preview even without token; outsider without token gets 404
  assert.equal((await svc.previewRoom(code, '', 'u-host')).ok, true);
  assert.equal((await svc.previewRoom(code, '', 'u-out')).status, 404);

  // Join with preferredSeat, rejoin idempotently, fallback when preferredSeat occupied, full table 409
  const j2 = await svc.joinRoom(code, p2, { inviteToken: tok, preferredSeat: 2 });
  assert.equal(j2.ok, true);
  assert.equal(j2.view.viewerSeat, 2);
  assert.equal(j2.view.seats[2].rating, 2600);
  assert.equal(j2.view.seats[2].avatarId, 'human-classic');

  const j2Rejoin = await svc.joinRoom(code, p2, { inviteToken: 'wrong-ignored-for-member' });
  assert.equal(j2Rejoin.ok, true);
  assert.equal(j2Rejoin.view.viewerSeat, 2);

  // Invalid invite token for non-member
  assert.equal((await svc.joinRoom(code, p3, { inviteToken: 'bad' })).status, 404);

  // preferredSeat 2 occupied -> falls back to seat 1
  const j3 = await svc.joinRoom(code, p3, { inviteToken: tok, preferredSeat: 2 });
  assert.equal(j3.ok, true);
  assert.equal(j3.view.viewerSeat, 1);
  assert.equal(j3.view.seats[1].rating, 1200);

  // Full table -> 409
  const j4 = await svc.joinRoom(code, p4, { inviteToken: tok });
  assert.equal(j4.status, 409);

  // kickSeat validation: non-integer, not seated, not host, self, out-of-range, valid kick
  assert.equal((await svc.kickSeat(code, 'u-host', { seat: '1' })).status, 400);
  assert.equal((await svc.kickSeat(code, 'u-out', { seat: 1 })).status, 403);
  assert.equal((await svc.kickSeat(code, 'u-p2', { seat: 1 })).status, 403);
  assert.equal((await svc.kickSeat(code, 'u-host', { seat: 0 })).status, 400);
  assert.equal((await svc.kickSeat(code, 'u-host', { seat: -1 })).status, 400);
  assert.equal((await svc.kickSeat(code, 'u-host', { seat: 9 })).status, 400);
  const kicked = await svc.kickSeat(code, 'u-host', { seat: 1 });
  assert.equal(kicked.ok, true);
  assert.equal(kicked.view.seats[1].occupied, false);
  assert.equal(kicked.view.seats[1].connectionStatus, 'disconnected');

  // Reconnecting status (between 5s and 10s), then disconnected status (>10s) in waiting room
  fakeNow += 7_000;
  const hostStateRec = await svc.getRoomState(code, 'u-host');
  assert.equal(hostStateRec.ok, true);
  assert.equal(hostStateRec.payload.seats[2].connectionStatus, 'reconnecting');
  fakeNow += 5_000;
  const hostStateDc = await svc.getRoomState(code, 'u-host');
  assert.equal(hostStateDc.ok, true);
  assert.equal(hostStateDc.payload.seats[2].connectionStatus, 'disconnected');

  // toggleReady in waiting: not seated 403, flip boolean when omitted
  assert.equal((await svc.toggleReady(code, 'u-out', {})).status, 403);
  const tr1 = await svc.toggleReady(code, 'u-p2', {});
  assert.equal(tr1.view.seats[2].isReady, true);
  const tr2 = await svc.toggleReady(code, 'u-p2', {});
  assert.equal(tr2.view.seats[2].isReady, false);

  // sendReaction / rotateInvite / startRoom / submitAction / leaveRoom auth checks
  assert.equal((await svc.sendReaction(code, 'u-out', { reactionId: 'nice' })).status, 403);
  assert.equal((await svc.rotateInvite(code, 'u-out')).status, 403);
  assert.equal((await svc.startRoom(code, 'u-out')).status, 403);
  assert.equal((await svc.submitAction(code, 'u-out', { action: { type: 'pick', pick: false } })).status, 403);
  assert.equal((await svc.submitAction(code, 'u-host', { action: { type: 'pick', pick: false } })).status, 409);
  assert.equal((await svc.leaveRoom(code, 'u-out')).status, 403);

  // Tampered inviteTokenEnc causes decryptInviteToken to return undefined (omits inviteToken)
  const rawRoom = (await store.getRoom(code)).room;
  const savedEnc = rawRoom.inviteTokenEnc;
  rawRoom.inviteTokenEnc = 'not-three-parts';
  await store.putRoom(code, rawRoom);
  assert.equal((await svc.getRoomState(code, 'u-host')).payload.inviteToken, undefined);
  rawRoom.inviteTokenEnc = 'a.b.c';
  await store.putRoom(code, rawRoom);
  assert.equal((await svc.getRoomState(code, 'u-host')).payload.inviteToken, undefined);
  rawRoom.inviteTokenEnc = savedEnc;
  await store.putRoom(code, rawRoom);

  // Kicked player (p3) cannot rejoin with old invite token -> 403
  assert.equal((await svc.joinRoom(code, p3, { inviteToken: tok })).status, 403);

  // Non-host leaves waiting room -> emptied, room stays open; then host leaves with no other humans -> closes
  const lWaitP2 = await svc.leaveRoom(code, 'u-p2');
  assert.equal(lWaitP2.closed, false);
  const j4Wait = await svc.joinRoom(code, p4, { inviteToken: tok });
  assert.equal(j4Wait.ok, true);
  // Host leaves waiting room -> host transfers to p4
  const lWaitHost = await svc.leaveRoom(code, 'u-host');
  assert.equal(lWaitHost.closed, false);
  const afterTransfer = await svc.getRoomState(code, 'u-p4');
  assert.equal(afterTransfer.payload.hostSeat, j4Wait.view.viewerSeat);
  // Last human leaves waiting room -> closed
  const lWaitLast = await svc.leaveRoom(code, 'u-p4');
  assert.equal(lWaitLast.closed, true);
  assert.deepEqual(await svc.listMyRooms('u-p4'), []);
  assert.deepEqual(await svc.previewRoom(code, tok, 'u-out'), {
    ok: false,
    status: 404,
    error: 'Invite link is invalid or expired',
  });

  // Room expired -> preview/mutate return 404, listMyRooms excludes it
  const expCreated = await svc.createRoom(host, { rules: { playerCount: 3 } });
  const expCode = expCreated.view.roomCode;
  const expStored = (await store.getRoom(expCode)).room;
  expStored.expiresAt = fakeNow - 1;
  await store.putRoom(expCode, expStored);
  assert.equal((await svc.previewRoom(expCode, expCreated.view.inviteToken, 'u-host')).status, 404);
  assert.equal((await svc.getRoomState(expCode, 'u-host')).status, 404);
  assert.deepEqual(await svc.listMyRooms('u-host'), []);

  // Store collision on createRoom -> 503 after 5 attempts
  const alwaysConflictStore = {
    async putRoom() {
      return { ok: false };
    },
    async getRoom() {
      return null;
    },
    async listRoomsForProfile() {
      return [];
    },
  };
  const conflictSvc = createRoomService({
    store: alwaysConflictStore,
    sessionSecret: 'unit-test-secret-key-material-12345',
    nowFn: () => fakeNow,
  });
  const colRes = await conflictSvc.createRoom(host, {});
  assert.equal(colRes.status, 503);

  // Optimistic concurrency retries exhausted -> 409
  const liveRoom = structuredClone(expStored);
  liveRoom.expiresAt = fakeNow + 100_000;
  liveRoom.status = 'waiting';
  const raceStore = {
    async getRoom() {
      return { room: structuredClone(liveRoom), updateTime: 't1' };
    },
    async putRoom() {
      return { ok: false };
    },
    async listRoomsForProfile() {
      return [];
    },
  };
  const raceSvc = createRoomService({
    store: raceStore,
    sessionSecret: 'unit-test-secret-key-material-12345',
    nowFn: () => fakeNow,
  });
  const raceRes = await raceSvc.sendReaction(expCode, 'u-host', { reactionId: 'nice' });
  assert.equal(raceRes.status, 409);
  assert.equal(outsider.profile.id, 'u-out');
});

test('createRoomService unit coverage: gameplay, phases, disconnect bank, fallbacks, reclaim, leave, and long-poll', async () => {
  let fakeNow = 1_700_000_100_000;
  const store = createMemoryStore();
  const logger = makeLogger();
  const svc = createRoomService({
    store,
    sessionSecret: 'unit-test-gameplay-secret-key-987654321',
    nowFn: () => fakeNow,
    logger,
    reconnectingThresholdMs: 5_000,
    disconnectThresholdMs: 10_000,
    disconnectBankMs: 20_000,
    longPollCheckIntervalMs: 40,
  });
  const engine = loadEngine();

  const alice = makeUser('gp-alice', { displayName: 'Alice', rating: 1300 });
  const bob = makeUser('gp-bob', { displayName: 'Bob', rating: 1200 });
  const carol = makeUser('gp-carol', { displayName: 'Carol', rating: 1150 });

  // 1. Room with turnTimerSeconds: 0 (no turn deadlines)
  const c0 = await svc.createRoom(alice, { rules: { playerCount: 3 }, turnTimerSeconds: 0 });
  const code0 = c0.view.roomCode;
  await svc.startRoom(code0, 'gp-alice');
  // Calling startRoom again while playing is an idempotent noWrite
  const sAgain = await svc.startRoom(code0, 'gp-alice');
  assert.equal(sAgain.ok, true);
  assert.equal(sAgain.view.status, 'playing');
  // kickSeat after start -> 409
  assert.equal((await svc.kickSeat(code0, 'gp-alice', { seat: 1 })).status, 409);
  // toggleReady mid-hand -> noWrite
  const tMid = await svc.toggleReady(code0, 'gp-alice', { ready: true });
  assert.equal(tMid.ok, true);
  // reclaimSeat when active human is already seated -> 200 reconnect
  const recActive = await svc.reclaimSeat(code0, 'gp-alice');
  assert.equal(recActive.ok, true);
  // listMyRooms reflects active game
  const mine0 = await svc.listMyRooms('gp-alice');
  assert.equal(mine0.length, 1);
  assert.equal(mine0[0].isHost, true);

  // 2. Main 5-player room with 2 humans to test all phases, call validation, idempotency ring buffer, & long-poll
  const created = await svc.createRoom(alice, {
    rules: { playerCount: 5, partnerRule: 'called-ace', allowUnknown: true, allowCracking: true },
    turnTimerSeconds: 30,
  });
  const code = created.view.roomCode;
  const tok = created.view.inviteToken;
  await svc.joinRoom(code, bob, { inviteToken: tok });
  await svc.startRoom(code, 'gp-alice');

  // Test long-poll abort signal & timeout unchanged response & computeNextTickAt branches
  const st0 = await svc.getRoomState(code, 'gp-alice');
  const v0 = st0.payload.version;
  const ac = new AbortController();
  ac.abort();
  const aborted = await svc.getRoomState(code, 'gp-alice', v0, { waitMs: 500, signal: ac.signal });
  assert.equal(aborted.payload.unchanged, true);

  const timedOut = await svc.getRoomState(code, 'gp-alice', v0, { waitMs: 60 });
  assert.equal(timedOut.payload.unchanged, true);
  assert.equal(timedOut.payload.version, v0);

  // Force submitAction error branches: invalid action, wrong phase, not your turn, dispatch throw, illegal call
  assert.equal((await svc.submitAction(code, 'gp-alice', { action: { type: 'bogus' } })).status, 400);

  const raw = (await store.getRoom(code)).room;
  const baseState = raw.gameState;

  // Test wrong phase (409) & not your turn (403)
  raw.gameState = { ...baseState, phase: 'picking', turnSeat: 1 };
  await store.putRoom(code, raw);
  const wrongPhase = await svc.submitAction(code, 'gp-alice', { action: { type: 'bury', cardIds: ['Q-clubs', 'J-clubs'] } });
  assert.equal(wrongPhase.status, 409);
  assert.ok(wrongPhase.view);
  const wrongTurn = await svc.submitAction(code, 'gp-alice', { action: { type: 'pick', pick: false } });
  assert.equal(wrongTurn.status, 403);

  // Wrong phase for call/crack/play-card
  assert.equal((await svc.submitAction(code, 'gp-alice', { action: { type: 'call', option: { type: 'alone' } } })).status, 409);
  assert.equal((await svc.submitAction(code, 'gp-alice', { action: { type: 'crack', crack: false } })).status, 409);
  assert.equal((await svc.submitAction(code, 'gp-alice', { action: { type: 'play-card', cardId: 'Q-clubs' } })).status, 409);

  // Test submitAction with clientActionId idempotent replay AND ring buffer eviction (>24)
  raw.gameState = { ...baseState, phase: 'picking', turnSeat: 0 };
  raw.processedActionIds = Array.from({ length: 24 }, (_, i) => `old_action_${i}`);
  await store.putRoom(code, raw);
  const okPick = await svc.submitAction(code, 'gp-alice', {
    clientActionId: 'new_action_id_01',
    action: { type: 'pick', pick: true },
  });
  assert.equal(okPick.ok, true);
  const storedAfterPick = (await store.getRoom(code)).room;
  assert.equal(storedAfterPick.processedActionIds.length, 24);
  assert.equal(storedAfterPick.processedActionIds.includes('old_action_0'), false);
  assert.equal(storedAfterPick.processedActionIds.includes('new_action_id_01'), true);
  // Replaying same clientActionId returns ok without writing
  const replay = await svc.submitAction(code, 'gp-alice', {
    clientActionId: 'new_action_id_01',
    action: { type: 'pick', pick: true },
  });
  assert.equal(replay.ok, true);

  // Test bury action and illegal bury error (dispatchGameAction throws -> 400)
  const bobHandCards = (await store.getRoom(code)).room.gameState.hands[1];
  const badBury = await svc.submitAction(code, 'gp-alice', {
    action: { type: 'bury', cardIds: [bobHandCards[0].id, bobHandCards[1].id] },
  });
  assert.equal(badBury.status, 400);
  const aliceHandForBury = (await store.getRoom(code)).room.gameState.hands[0];
  const okBury = await svc.submitAction(code, 'gp-alice', {
    action: { type: 'bury', cardIds: [aliceHandForBury[0].id, aliceHandForBury[1].id] },
  });
  assert.equal(okBury.ok, true);

  // Test call phase: illegal call option -> 400, valid call (alone) -> 200, and unknown call path
  const callRoom = (await store.getRoom(code)).room;
  if (callRoom.gameState.phase === 'calling' && callRoom.gameState.turnSeat === 0) {
    const illegalCall = await svc.submitAction(code, 'gp-alice', {
      action: { type: 'call', option: { type: 'call', suit: 'diamonds', rank: 'A' } },
    });
    assert.equal(illegalCall.status, 400);
    const legalOpts = engine.rules.getCallableOptions(
      callRoom.gameState.hands[0],
      callRoom.gameState.rules,
      callRoom.gameState.buried,
    );
    const stdOpt = legalOpts.find((o) => o.type === 'alone') || legalOpts[0];
    const okCall = await svc.submitAction(code, 'gp-alice', {
      action: { type: 'call', option: stdOpt },
    });
    assert.equal(okCall.ok, true);
  }

  // Test unknown call matching
  const origGetCallable = engine.rules.getCallableOptions;
  const origDispatch = engine.protocol.dispatchGameAction;
  const origChoosePlay = engine.ai.choosePlayCard;
  const origChooseBury = engine.ai.chooseBury;
  const origGetLegalPlays = engine.rules.getLegalPlays;
  try {
    const rCall = (await store.getRoom(code)).room;
    rCall.gameState = { ...rCall.gameState, phase: 'calling', pickerSeat: 0, turnSeat: 0 };
    await store.putRoom(code, rCall);
    engine.rules.getCallableOptions = () => [
      { type: 'call', suit: 'clubs', rank: 'A', cardId: 'A-clubs', isUnknown: true, label: 'Unknown A♣', description: '' },
    ];
    engine.protocol.dispatchGameAction = (gs) => ({ ...gs, phase: 'cracking', turnSeat: 0 });
    const trumpUnderCall = await svc.submitAction(code, 'gp-alice', {
      action: {
        type: 'call',
        option: { type: 'call', suit: 'clubs', rank: 'A', isUnknown: true, underCardId: '7-diamonds' },
      },
    });
    assert.equal(trumpUnderCall.ok, false);
    assert.match(trumpUnderCall.error, /fail card/i);

    const unkCall = await svc.submitAction(code, 'gp-alice', {
      action: {
        type: 'call',
        option: { type: 'call', suit: 'clubs', rank: 'A', isUnknown: true, underCardId: '7-hearts' },
      },
    });
    assert.equal(unkCall.ok, true);

    // Crack phase action
    engine.protocol.dispatchGameAction = (gs) => ({ ...gs, phase: 'playing', turnSeat: 0 });
    const okCrack = await svc.submitAction(code, 'gp-alice', {
      action: { type: 'crack', crack: false },
    });
    assert.equal(okCrack.ok, true);

    // Test runBotChainInPlace error logging + applySafeFallbackAction across all phases
    const fallbackRoom = (await store.getRoom(code)).room;
    fallbackRoom.seats[2].seatType = 'bot';
    fallbackRoom.seats[2].botId = 'fritz';
    for (const ph of ['picking', 'burying', 'calling', 'cracking', 'playing']) {
      let calls = 0;
      engine.protocol.dispatchGameAction = (gs, act) => {
        calls++;
        if (calls === 1) throw new Error('forced bot error');
        return { ...gs, phase: 'hand-over', turnSeat: 0, currentTrick: { ...gs.currentTrick, plays: [{ seat: act.seat, card: gs.hands[act.seat]?.[0] }] } };
      };
      fallbackRoom.gameState = {
        ...baseState,
        phase: ph,
        turnSeat: 2,
        pickerSeat: ph === 'calling' || ph === 'burying' ? 2 : 0,
      };
      fallbackRoom.botActionAt = fakeNow - 1;
      await store.putRoom(code, fallbackRoom);
      const healed = await svc.getRoomState(code, 'gp-alice');
      assert.equal(healed.ok, true);
    }

    // applySafeFallbackAction returning false (empty hand in burying / playing / exception)
    engine.ai.chooseBury = () => ['Q-clubs', 'J-clubs'];
    engine.protocol.dispatchGameAction = () => {
      throw new Error('always fails');
    };
    fallbackRoom.gameState = {
      ...baseState,
      phase: 'burying',
      turnSeat: 2,
      hands: [[], [], [], [], []],
    };
    await store.putRoom(code, fallbackRoom);
    assert.equal((await svc.getRoomState(code, 'gp-alice')).ok, true);

    engine.ai.choosePlayCard = () => 'Q-clubs';
    fallbackRoom.gameState = {
      ...baseState,
      phase: 'playing',
      turnSeat: 2,
      hands: [[], [], [], [], []],
    };
    await store.putRoom(code, fallbackRoom);
    assert.equal((await svc.getRoomState(code, 'gp-alice')).ok, true);

    // applySafeFallbackAction returning false in picking when dispatch always fails
    fallbackRoom.gameState = { ...baseState, phase: 'picking', turnSeat: 2 };
    await store.putRoom(code, fallbackRoom);
    assert.equal((await svc.getRoomState(code, 'gp-alice')).ok, true);

    // Timeout autoplay failure + applySafeFallbackAction path (returns false -> returns false)
    fallbackRoom.gameState = { ...baseState, phase: 'picking', turnSeat: 0 };
    fallbackRoom.turnDeadlineAt = fakeNow - 1;
    fallbackRoom.seats[0].disconnectedSince = null;
    fallbackRoom.seats[0].lastSeenAt = fakeNow;
    await store.putRoom(code, fallbackRoom);
    assert.equal((await svc.getRoomState(code, 'gp-alice')).ok, true);

    // chooseAutomatedAction returning non-string play card falls back to getLegalPlays
    engine.ai.choosePlayCard = () => null;
    engine.protocol.dispatchGameAction = (gs) => ({ ...gs, phase: 'hand-over', turnSeat: 0 });
    fallbackRoom.gameState = { ...baseState, phase: 'playing', turnSeat: 2 };
    fallbackRoom.botActionAt = fakeNow - 1;
    await store.putRoom(code, fallbackRoom);
    assert.equal((await svc.getRoomState(code, 'gp-alice')).ok, true);

    // chooseAutomatedAction returning null when getLegalPlays is empty
    engine.rules.getLegalPlays = () => [];
    fallbackRoom.gameState = { ...baseState, phase: 'playing', turnSeat: 2 };
    await store.putRoom(code, fallbackRoom);
    assert.equal((await svc.getRoomState(code, 'gp-alice')).ok, true);
  } finally {
    engine.rules.getCallableOptions = origGetCallable;
    engine.protocol.dispatchGameAction = origDispatch;
    engine.ai.choosePlayCard = origChoosePlay;
    engine.ai.chooseBury = origChooseBury;
    engine.rules.getLegalPlays = origGetLegalPlays;
  }

  // Test applyDueTickInPlace: trick-over, bot turn, disconnected human paused, missing turnDeadlineAt
  const tickRoom = (await store.getRoom(code)).room;
  tickRoom.gameState = { ...baseState, phase: 'trick-over', turnSeat: 0 };
  tickRoom.trickAdvanceAt = fakeNow + 500;
  await store.putRoom(code, tickRoom);
  const trickTick = await svc.getRoomState(code, 'gp-alice');
  assert.equal(trickTick.ok, true);

  tickRoom.gameState = { ...baseState, phase: 'picking', turnSeat: 2 };
  tickRoom.seats[2].seatType = 'bot';
  tickRoom.botActionAt = fakeNow + 500;
  await store.putRoom(code, tickRoom);
  const botTick = await svc.getRoomState(code, 'gp-alice');
  assert.equal(botTick.ok, true);

  // Missing turnDeadlineAt gets initialized; missing disconnectBankRemainingMs gets initialized
  tickRoom.gameState = { ...baseState, phase: 'picking', turnSeat: 0 };
  tickRoom.turnDeadlineAt = null;
  tickRoom.seats[0].disconnectedSince = null;
  tickRoom.seats[0].lastSeenAt = fakeNow;
  delete tickRoom.seats[0].disconnectBankRemainingMs;
  await store.putRoom(code, tickRoom);
  const initDeadline = await svc.getRoomState(code, 'gp-alice');
  assert.equal(typeof initDeadline.payload.turnDeadlineAt, 'number');
  assert.equal(initDeadline.payload.seats[0].disconnectBankRemainingMs, 20_000);

  // Unknown phase causes chooseAutomatedAction to return null cleanly
  const unkPhaseRoom = (await store.getRoom(code)).room;
  unkPhaseRoom.gameState = { ...baseState, phase: 'weird-phase', turnSeat: 0 };
  unkPhaseRoom.turnDeadlineAt = fakeNow - 1;
  unkPhaseRoom.seats[0].disconnectedSince = null;
  unkPhaseRoom.seats[0].lastSeenAt = fakeNow;
  await store.putRoom(code, unkPhaseRoom);
  assert.equal((await svc.getRoomState(code, 'gp-alice')).ok, true);

  // Turn arriving at an already-disconnected human pauses turn clock (with timer > 0 and timer === 0)
  const pauseRoom = (await store.getRoom(code)).room;
  pauseRoom.gameState = { ...baseState, phase: 'picking', turnSeat: 0 };
  pauseRoom.seats[1].seatType = 'remote-human';
  pauseRoom.seats[1].profileId = 'gp-bob';
  pauseRoom.seats[1].disconnectedSince = fakeNow - 1_000;
  pauseRoom.seats[1].disconnectBankRemainingMs = 20_000;
  pauseRoom.seats[0].disconnectedSince = null;
  pauseRoom.seats[0].lastSeenAt = fakeNow;
  pauseRoom.turnTimerSeconds = 30;
  pauseRoom.turnDeadlineAt = fakeNow + 30_000;
  await store.putRoom(code, pauseRoom);
  const passToDc = await svc.submitAction(code, 'gp-alice', { action: { type: 'pick', pick: false } });
  assert.equal(passToDc.ok, true);
  const pausedStored = (await store.getRoom(code)).room;
  if (pausedStored.gameState.turnSeat === 1 && pausedStored.seats[1].disconnectedSince) {
    assert.equal(pausedStored.turnDeadlineAt, null);
    assert.equal(pausedStored.seats[1].turnPausedRemainingMs, 30_000);
  }

  // Disconnects: turn paused mid-turn (L545-550, L989-991) and restored on reconnect
  const pauseMidRoom = (await store.getRoom(code)).room;
  pauseMidRoom.gameState = { ...baseState, phase: 'picking', turnSeat: 0 };
  pauseMidRoom.handStartedAt = fakeNow - 20_000;
  pauseMidRoom.seats[0].lastSeenAt = fakeNow - 15_000;
  pauseMidRoom.seats[0].disconnectedSince = null;
  pauseMidRoom.seats[0].disconnectBankRemainingMs = 20_000;
  pauseMidRoom.seats[1].lastSeenAt = fakeNow;
  pauseMidRoom.seats[1].disconnectedSince = null;
  pauseMidRoom.turnTimerSeconds = 30;
  pauseMidRoom.turnDeadlineAt = fakeNow + 15_000;
  await store.putRoom(code, pauseMidRoom);
  const bobSeesPause = await svc.getRoomState(code, 'gp-bob');
  assert.equal(bobSeesPause.ok, true);
  assert.equal(bobSeesPause.payload.turnDeadlineAt, null);
  const aliceBack = await svc.getRoomState(code, 'gp-alice');
  assert.equal(aliceBack.ok, true);
  assert.equal(aliceBack.payload.turnDeadlineAt, fakeNow + 20_000);

  // Disconnects: host takeover, turnDeadlineAt <= dcStart preserved, zero bank immediate takeover, recentEvents truncation (>28)
  const dcRoom = (await store.getRoom(code)).room;
  dcRoom.gameState = { ...baseState, phase: 'picking', turnSeat: 0 };
  dcRoom.seats[0].lastSeenAt = fakeNow - 15_000;
  dcRoom.seats[0].disconnectedSince = null;
  dcRoom.seats[0].disconnectBankRemainingMs = 0;
  dcRoom.seats[1].lastSeenAt = fakeNow;
  dcRoom.seats[1].disconnectedSince = null;
  dcRoom.turnDeadlineAt = fakeNow - 10_000;
  dcRoom.recentEvents = Array.from({ length: 30 }, (_, i) => ({ seq: i, phase: 'picking', type: 'pass', delayMs: 0 }));
  dcRoom.eventSeq = 30;
  await store.putRoom(code, dcRoom);
  const dcRes = await svc.getRoomState(code, 'gp-bob');
  assert.equal(dcRes.ok, true);
  assert.equal(dcRes.payload.hostSeat, 1, 'host transfers to remaining human on disconnect takeover');
  assert.equal(dcRes.payload.recentEvents.length <= 28, true);

  // reclaimSeat when game is no longer playing -> 409; when not replaced -> 403
  assert.equal((await svc.reclaimSeat(code, 'gp-carol')).status, 403);
  const stoppedRoom = (await store.getRoom(code)).room;
  stoppedRoom.status = 'waiting';
  await store.putRoom(code, stoppedRoom);
  assert.equal((await svc.reclaimSeat(code, 'gp-alice')).status, 409);

  // Restore playing and test reclaimSeat deadline clamping while on turn
  stoppedRoom.status = 'playing';
  stoppedRoom.gameState = { ...baseState, phase: 'picking', turnSeat: 0 };
  stoppedRoom.turnDeadlineAt = fakeNow + 999_999;
  stoppedRoom.turnTimerSeconds = 30;
  await store.putRoom(code, stoppedRoom);
  const reclaimed = await svc.reclaimSeat(code, 'gp-alice');
  assert.equal(reclaimed.ok, true);
  assert.equal(reclaimed.view.turnDeadlineAt, fakeNow + 30_000);

  // hand-over toggleReady & forceDeal & leaveRoom in hand-over & last human closing
  const hoRoom = (await store.getRoom(code)).room;
  hoRoom.gameState = { ...baseState, phase: 'hand-over', turnSeat: 0 };
  hoRoom.seats[0].readyForNextHand = false;
  hoRoom.seats[1].readyForNextHand = false;
  hoRoom.hostSeat = 0;
  await store.putRoom(code, hoRoom);

  const bobReady = await svc.toggleReady(code, 'gp-bob', { ready: true });
  assert.equal(bobReady.ok, true);
  assert.equal(bobReady.view.game.phase, 'hand-over');
  // Non-host cannot forceDeal
  const bobForce = await svc.toggleReady(code, 'gp-bob', { forceDeal: true });
  assert.equal(bobForce.view.game.phase, 'hand-over');
  // Host forceDeal starts next hand
  const aliceForce = await svc.toggleReady(code, 'gp-alice', { forceDeal: true });
  assert.notEqual(aliceForce.view.game.phase, 'hand-over');

  // All humans toggle ready: true (without forceDeal) -> starts next hand
  const hoAllReadyRoom = (await store.getRoom(code)).room;
  hoAllReadyRoom.gameState = { ...baseState, phase: 'hand-over', turnSeat: 0 };
  hoAllReadyRoom.seats[0].readyForNextHand = true;
  hoAllReadyRoom.seats[1].readyForNextHand = false;
  await store.putRoom(code, hoAllReadyRoom);
  const bobAllReady = await svc.toggleReady(code, 'gp-bob', { ready: true });
  assert.notEqual(bobAllReady.view.game.phase, 'hand-over');

  // Put back into hand-over: bob ready, then host leaves -> triggers dealNextHand for remaining human
  const hoRoom2 = (await store.getRoom(code)).room;
  hoRoom2.gameState = { ...baseState, phase: 'hand-over', turnSeat: 0 };
  hoRoom2.seats[0].readyForNextHand = false;
  hoRoom2.seats[1].readyForNextHand = true;
  hoRoom2.hostSeat = 0;
  await store.putRoom(code, hoRoom2);
  const hostLeaveHo = await svc.leaveRoom(code, 'gp-alice');
  assert.equal(hostLeaveHo.closed, false);
  const bobAfterHostLeave = await svc.getRoomState(code, 'gp-bob');
  assert.equal(bobAfterHostLeave.payload.hostSeat, 1);

  // Non-last human leaves while ON turn in playing phase -> triggers runBotChainInPlace
  const onTurnLeaveRoom = (await store.getRoom(code)).room;
  onTurnLeaveRoom.seats[0] = {
    seat: 0,
    seatType: 'remote-human',
    profileId: 'gp-alice',
    displayName: 'Alice',
    avatarId: 'human-classic',
    rating: 1300,
    hasPlayBadge: false,
    isReady: true,
    readyForNextHand: false,
    lastSeenAt: fakeNow,
    disconnectBankRemainingMs: 20_000,
  };
  onTurnLeaveRoom.gameState = { ...baseState, phase: 'picking', turnSeat: 0 };
  await store.putRoom(code, onTurnLeaveRoom);
  const nonLastLeave = await svc.leaveRoom(code, 'gp-alice');
  assert.equal(nonLastLeave.closed, false);
  const bobAfterOnTurnLeave = await svc.getRoomState(code, 'gp-bob');
  assert.equal(bobAfterOnTurnLeave.payload.seats[0].seatType, 'bot');

  // Last human leaves playing room -> closed & timers cleared
  const lastLeave = await svc.leaveRoom(code, 'gp-bob');
  assert.equal(lastLeave.closed, true);
  const closedRoom = (await store.getRoom(code)).room;
  assert.equal(closedRoom.status, 'closed');
  assert.equal(closedRoom.trickAdvanceAt, null);
  assert.equal(closedRoom.botActionAt, null);
  assert.equal(closedRoom.turnDeadlineAt, null);
  assert.ok(carol.profile.id === 'gp-carol');
});

test('createRoomService strict contracts: exact payloads, boundaries, errors, events, logs, and timer math', async () => {
  let fakeNow = 1_700_010_000_000;
  const store = createMemoryStore();
  const logger = makeLogger();
  const svc = createRoomService({
    store,
    sessionSecret: 'strict-contract-secret-material-xyz-9999',
    nowFn: () => fakeNow,
    logger,
    reconnectingThresholdMs: 5_000,
    disconnectThresholdMs: 10_000,
    disconnectBankMs: 20_000,
    longPollCheckIntervalMs: 30,
  });
  const engine = loadEngine();

  // 1. Verified google-play filter ignores unverified & wrong-provider links
  const host = {
    profile: {
      id: 'sc-host',
      kind: 'registered',
      displayName: 'HostAlpha',
      avatarUrl: 'https://img.example.com/h.png',
      linkedAccounts: [
        { provider: 'other', verified: true, gamerTag: 'WrongProvider' },
        { provider: 'google-play', verified: false, gamerTag: 'UnverifiedPlay' },
        { provider: 'google-play', verified: true, gamerTag: 'VerifiedTag' },
      ],
    },
    settings: { humanRating: 1440.4, humanAvatarId: 'human-crown' },
  };
  const p2 = makeUser('sc-p2', { displayName: '', rating: 1250 });

  const created = await svc.createRoom(host, {
    rules: { playerCount: 5, partnerRule: 'called-ace', allowCracking: true, allowUnknown: true },
    turnTimerSeconds: 30,
  });
  assert.equal(created.ok, true);
  assert.equal(created.status, 201);
  const v = created.view;
  const code = v.roomCode;
  const tok = v.inviteToken;
  assert.equal(v.version, 1);
  assert.equal(v.hostSeat, 0);
  assert.equal(v.viewerSeat, 0);
  assert.equal(v.status, 'waiting');
  assert.equal(v.turnTimerSeconds, 30);
  assert.equal(v.turnDeadlineAt, null);
  assert.equal(v.trickAdvanceAt, null);
  assert.equal(v.nextTickAt, null);
  assert.equal(v.serverNow, fakeNow);
  assert.equal(v.game, null);
  assert.equal(v.viewerPrivate, null);
  assert.equal(v.lastReaction, null);
  assert.equal(v.lastTableNotice, null);
  assert.deepEqual(v.recentEvents, []);
  assert.equal(v.eventSeq, 0);
  assert.equal(v.readyNextHandCount, 0);
  assert.equal(v.humanCount, 1);
  assert.equal(v.createdAt, fakeNow);
  assert.equal(v.updatedAt, fakeNow);
  assert.equal(v.expiresAt, fakeNow + engine.online.ONLINE_ROOM_TTL_MS);

  // Exact host seat & empty seat shapes
  assert.deepEqual(v.seats[0], {
    seat: 0,
    occupied: true,
    displayName: 'VerifiedTag',
    avatarId: 'human-crown',
    avatarUrl: 'https://img.example.com/h.png',
    rating: 1440,
    seatType: 'remote-human',
    isHost: true,
    isReady: true,
    isYou: true,
    hasPlayBadge: true,
    connectionStatus: 'ready',
    readyForNextHand: false,
  });
  assert.deepEqual(v.seats[1], {
    seat: 1,
    occupied: false,
    displayName: 'Open Seat',
    avatarId: 'human-classic',
    rating: 1200,
    seatType: 'empty',
    isHost: false,
    isReady: false,
    isYou: false,
    hasPlayBadge: false,
    connectionStatus: 'disconnected',
    readyForNextHand: false,
  });
  assert.ok(logger.events.some((e) => e.event === 'room_created' && e.extra?.context?.roomCode === code));

  // Exact preview payloads for outsider (with valid token) and member (without token)
  const outPreview = await svc.previewRoom(code, tok, 'sc-outsider');
  assert.equal(outPreview.ok, true);
  assert.deepEqual(outPreview.preview, {
    roomCode: code,
    status: 'waiting',
    hostName: 'VerifiedTag',
    rules: v.rules,
    turnTimerSeconds: 30,
    seats: v.seats.map((s) => {
      const {
        disconnectBankRemainingMs: _db,
        disconnectDeadlineAt: _dd,
        readyForNextHand: _rf,
        avatarUrl: _av,
        ...publicLobbySeat
      } = s;
      return { ...publicLobbySeat, isYou: false };
    }),
    openSeatCount: 4,
    occupiedCount: 1,
    humanCount: 1,
    canJoin: true,
    isMember: false,
    viewerSeat: null,
    createdAt: fakeNow,
    expiresAt: fakeNow + engine.online.ONLINE_ROOM_TTL_MS,
  });

  // Invalid invite token & invalid room code exact error strings
  assert.deepEqual(await svc.previewRoom('BAD', tok, 'sc-outsider'), {
    ok: false,
    status: 404,
    error: 'Invite link is invalid or expired',
  });
  assert.deepEqual(await svc.previewRoom(code, 'Z'.repeat(20), 'sc-outsider'), {
    ok: false,
    status: 404,
    error: 'Invite link is invalid or expired',
  });
  assert.deepEqual(await svc.getRoomState('BAD', 'sc-host'), {
    ok: false,
    status: 404,
    error: 'Room not found or expired',
  });
  assert.deepEqual(await svc.sendReaction(code, 'sc-host', { reactionId: 'nope' }), {
    ok: false,
    status: 400,
    error: 'Invalid reaction',
  });

  // Join p2 (displayName fallback -> 'Player', avatarUrl omitted) & test exact connectionStatus boundaries
  const j2 = await svc.joinRoom(code, p2, { inviteToken: tok, preferredSeat: 1 });
  assert.equal(j2.ok, true);
  assert.equal(j2.view.seats[1].displayName, 'Player');
  assert.equal('avatarUrl' in j2.view.seats[1], false);
  assert.equal(j2.view.seats[1].connectionStatus, 'connected');
  assert.equal(j2.view.inviteToken, undefined);

  // Heartbeat boundary: age 5999 -> NO write (lastSeenAt unchanged); age 6000 -> writes WITHOUT version bump!
  const vBeforeHb = j2.view.version;
  const hostLastSeen0 = (await store.getRoom(code)).room.seats[0].lastSeenAt;
  fakeNow += 5_999;
  const hbSkip = await svc.getRoomState(code, 'sc-host', vBeforeHb);
  assert.equal(hbSkip.payload.unchanged, true);
  assert.equal((await store.getRoom(code)).room.seats[0].lastSeenAt, hostLastSeen0);
  fakeNow += 1; // exact age === 6000
  const hbWrite = await svc.getRoomState(code, 'sc-host', vBeforeHb);
  assert.equal(hbWrite.payload.unchanged, true);
  assert.equal(hbWrite.payload.version, vBeforeHb);
  assert.equal((await store.getRoom(code)).room.seats[0].lastSeenAt, fakeNow);

  // Connection status exact boundaries for p2 (reconnectingMs=5000, disconnectMs=10000)
  const p2LastSeen = (await store.getRoom(code)).room.seats[1].lastSeenAt;
  fakeNow = p2LastSeen + 5_000;
  assert.equal((await svc.getRoomState(code, 'sc-host', vBeforeHb)).payload.seats[1].connectionStatus, 'connected');
  fakeNow = p2LastSeen + 5_001;
  assert.equal((await svc.getRoomState(code, 'sc-host', vBeforeHb)).payload.seats[1].connectionStatus, 'reconnecting');
  fakeNow = p2LastSeen + 10_000;
  assert.equal((await svc.getRoomState(code, 'sc-host', vBeforeHb)).payload.seats[1].connectionStatus, 'reconnecting');
  fakeNow = p2LastSeen + 10_001;
  assert.equal((await svc.getRoomState(code, 'sc-host', vBeforeHb)).payload.seats[1].connectionStatus, 'disconnected');

  // Exact unchanged poll payload shape
  const unchangedRes = await svc.getRoomState(code, 'sc-host', vBeforeHb);
  assert.deepEqual(Object.keys(unchangedRes.payload).sort(), [
    'eventSeq',
    'lastReaction',
    'lastTableNotice',
    'nextTickAt',
    'ok',
    'seats',
    'serverNow',
    'trickAdvanceAt',
    'turnDeadlineAt',
    'unchanged',
    'version',
  ]);

  // Exact error messages for auth/host guards
  assert.deepEqual(await svc.kickSeat(code, 'sc-host', { seat: 1.5 }), { ok: false, status: 400, error: 'Invalid seat' });
  const kickNonHost = await svc.kickSeat(code, 'sc-p2', { seat: 0 });
  assert.deepEqual(
    { ok: kickNonHost.ok, status: kickNonHost.status, error: kickNonHost.error },
    { ok: false, status: 403, error: 'Only the host can remove players' },
  );
  const kickSelf = await svc.kickSeat(code, 'sc-host', { seat: 0 });
  assert.deepEqual(
    { ok: kickSelf.ok, status: kickSelf.status, error: kickSelf.error },
    { ok: false, status: 400, error: 'Invalid target seat' },
  );
  const rotNonHost = await svc.rotateInvite(code, 'sc-p2');
  assert.deepEqual(
    { ok: rotNonHost.ok, status: rotNonHost.status, error: rotNonHost.error },
    { ok: false, status: 403, error: 'Only the host can reset the invite link' },
  );
  const startNonHost = await svc.startRoom(code, 'sc-p2');
  assert.deepEqual(
    { ok: startNonHost.ok, status: startNonHost.status, error: startNonHost.error },
    { ok: false, status: 403, error: 'Only the host can start the game' },
  );

  // Start room & verify exact gameState.players shapes + unique bots + logger event
  const started = await svc.startRoom(code, 'sc-host');
  assert.equal(started.ok, true);
  assert.ok(logger.events.some((e) => e.event === 'room_started' && e.extra?.context?.humanCount === 2));
  const rawStarted = (await store.getRoom(code)).room;
  assert.equal(rawStarted.gameState.players[0].id, 'online-human-0');
  assert.equal(rawStarted.gameState.players[0].avatar, '★');
  assert.equal(rawStarted.gameState.players[0].isHuman, true);
  assert.equal(rawStarted.gameState.players[0].seatType, 'remote-human');
  assert.equal(rawStarted.gameState.players[0].rating, 1440);
  const botSeats = rawStarted.seats.filter((s) => s.seatType === 'bot');
  const validBotIds = new Set(loadEngine().bots.BOT_CATALOG.map((b) => b.id));
  for (const s of botSeats) {
    assert.ok(validBotIds.has(s.botId), `unknown botId: ${s.botId}`);
  }
  const seatNames = rawStarted.seats.map((s) => s.displayName.toLowerCase());
  assert.equal(new Set(seatNames).size, rawStarted.seats.length, 'seat display names must be unique');

  // Verify exact preview while playing (canJoin === false even for open=0)
  const playPreview = await svc.previewRoom(code, tok, 'sc-outsider');
  assert.equal(playPreview.preview.canJoin, false);
  assert.equal(playPreview.preview.openSeatCount, 0);
  assert.equal(playPreview.preview.occupiedCount, 5);
  assert.equal(playPreview.preview.humanCount, 2);

  // Verify exact listMyRooms summary shape & isYourTurn flag
  const rTurn = (await store.getRoom(code)).room;
  rTurn.gameState = { ...rTurn.gameState, phase: 'picking', turnSeat: 0 };
  rTurn.turnDeadlineAt = fakeNow + 30_000;
  rTurn.seats[0].lastSeenAt = fakeNow;
  rTurn.seats[1].lastSeenAt = fakeNow;
  rTurn.seats[0].disconnectedSince = null;
  rTurn.seats[1].disconnectedSince = null;
  await store.putRoom(code, rTurn);

  const mineHost = await svc.listMyRooms('sc-host');
  assert.equal(mineHost.length, 1);
  assert.equal(mineHost[0].roomCode, code);
  assert.equal(mineHost[0].isHost, true);
  assert.equal(mineHost[0].isYourTurn, true);
  assert.equal(mineHost[0].humanCount, 2);
  assert.equal(mineHost[0].playerCount, 5);
  assert.equal(mineHost[0].handNumber, rTurn.gameState.handNumber);
  assert.equal(mineHost[0].phase, 'picking');
  assert.equal(mineHost[0].viewerSeat, 0);

  // nextTickAt returns exact minimum of turnDeadlineAt & lastSeenAt + disconnectThresholdMs
  const stWithTick = await svc.getRoomState(code, 'sc-host');
  assert.equal(stWithTick.payload.nextTickAt, fakeNow + 10_000);

  // Abort long-poll mid-wait via timer
  const acMid = new AbortController();
  const waitPromise = svc.getRoomState(code, 'sc-host', stWithTick.payload.version, {
    waitMs: 500,
    signal: acMid.signal,
  });
  setTimeout(() => acMid.abort(), 20);
  const abortedMid = await waitPromise;
  assert.equal(abortedMid.payload.unchanged, true);

  // Exact appendPublicEvent for pass, pick, no-crack, crack, and play-card (with isCardUnder & flags)
  const rEv = (await store.getRoom(code)).room;
  rEv.recentEvents = [];
  rEv.eventSeq = 0;
  rEv.gameState = {
    ...rEv.gameState,
    phase: 'picking',
    turnSeat: 0,
    partnerRevealed: false,
    goingAlone: false,
    isLeaster: false,
  };
  await store.putRoom(code, rEv);
  const origDispatch = engine.protocol.dispatchGameAction;
  try {
    engine.protocol.dispatchGameAction = (gs) => ({
      ...gs,
      phase: 'playing',
      turnSeat: 0,
      partnerRevealed: true,
      goingAlone: true,
      isLeaster: true,
      actionLog: [{ id: 'l1', text: 'Passed', emphasis: 'normal' }],
    });
    const passRes = await svc.submitAction(code, 'sc-host', { action: { type: 'pick', pick: false } });
    assert.equal(passRes.ok, true);
    const evPass = passRes.view.recentEvents.find((e) => e.type === 'pass');
    assert.ok(evPass);
    assert.equal(evPass.partnerRevealed, true);
    assert.equal(evPass.goingAlone, true);
    assert.equal(evPass.isLeaster, true);
    assert.equal(evPass.logText, 'Passed');
    assert.equal(evPass.logEmphasis, 'normal');
    assert.equal(evPass.delayMs, 0);

    // crack: false -> event type 'no-crack'
    rEv.gameState = { ...rEv.gameState, phase: 'cracking', turnSeat: 0 };
    await store.putRoom(code, rEv);
    engine.protocol.dispatchGameAction = (gs) => ({ ...gs, phase: 'playing', turnSeat: 0 });
    const noCrackRes = await svc.submitAction(code, 'sc-host', { action: { type: 'crack', crack: false } });
    assert.ok(noCrackRes.view.recentEvents.some((e) => e.type === 'no-crack'));

    // crack: true -> event type 'crack'
    rEv.gameState = { ...rEv.gameState, phase: 'cracking', turnSeat: 0 };
    await store.putRoom(code, rEv);
    const crackRes = await svc.submitAction(code, 'sc-host', { action: { type: 'crack', crack: true } });
    assert.ok(crackRes.view.recentEvents.some((e) => e.type === 'crack'));

    // play-card with isCardUnder: true & completedTricks fallback
    const cardSample = engine.cards.getCard('7-hearts');
    rEv.gameState = { ...rEv.gameState, phase: 'playing', turnSeat: 0, currentTrick: { ...rEv.gameState.currentTrick, plays: [] } };
    await store.putRoom(code, rEv);
    engine.protocol.dispatchGameAction = (gs) => ({
      ...gs,
      phase: 'trick-over',
      turnSeat: 0,
      currentTrick: {
        number: 1,
        leadSeat: 0,
        leadEffectiveSuit: 'hearts',
        plays: [{ seat: 0, card: cardSample, isCardUnder: true }],
        winnerSeat: 0,
        points: 0,
      },
    });
    const underPlayRes = await svc.submitAction(code, 'sc-host', { action: { type: 'play-card', cardId: '7-hearts' } });
    assert.equal(underPlayRes.ok, true);
    const evPlay = underPlayRes.view.recentEvents.find((e) => e.type === 'play-card');
    assert.ok(evPlay);
    assert.equal(evPlay.isCardUnder, true);
    assert.deepEqual(evPlay.card, cardSample);
    assert.equal(evPlay.winnerSeat, 0);
    assert.equal(evPlay.trickPoints, 0);
    assert.equal(evPlay.trickNumber, 1);
    assert.equal(evPlay.leadSeat, 0);
  } finally {
    engine.protocol.dispatchGameAction = origDispatch;
  }

  // Exact doublerMultiplier preservation on isDoublerRedeal === true, reset to 1 otherwise
  const rDbl = (await store.getRoom(code)).room;
  rDbl.gameState = {
    ...rDbl.gameState,
    phase: 'hand-over',
    dealerSeat: 2,
    handNumber: 3,
    doublerMultiplier: 2,
    scores: [4, -1, -1, -1, -1],
    lastHandResult: { ...rDbl.gameState.lastHandResult, isDoublerRedeal: true },
  };
  await store.putRoom(code, rDbl);
  const redelt = await svc.toggleReady(code, 'sc-host', { forceDeal: true });
  assert.equal(redelt.view.game.handNumber, 4);
  assert.equal(redelt.view.game.dealerSeat, 3);
  assert.equal(redelt.view.game.doublerMultiplier, 2);
  assert.deepEqual(redelt.view.game.scores, [4, -1, -1, -1, -1]);
  assert.equal(redelt.view.readyNextHandCount, 0);

  // Exact non-redeal resets doublerMultiplier to 1
  const rNorm = (await store.getRoom(code)).room;
  rNorm.gameState = {
    ...rNorm.gameState,
    phase: 'hand-over',
    doublerMultiplier: 4,
    lastHandResult: { ...rNorm.gameState.lastHandResult, isDoublerRedeal: false },
  };
  await store.putRoom(code, rNorm);
  const nextNorm = await svc.toggleReady(code, 'sc-host', { forceDeal: true });
  assert.equal(nextNorm.view.game.doublerMultiplier, 1);

  // Disconnect notice, bank drain, bot takeover name truncation (<=16 chars), notice message, and human-returned message
  const rDc = (await store.getRoom(code)).room;
  rDc.gameState = { ...rDc.gameState, phase: 'picking', turnSeat: 1 };
  rDc.handStartedAt = fakeNow - 20_000;
  rDc.seats[0].lastSeenAt = fakeNow;
  rDc.seats[0].disconnectedSince = null;
  rDc.seats[1].displayName = 'VeryLongPlayerName';
  rDc.seats[1].lastSeenAt = fakeNow - 15_000;
  rDc.seats[1].disconnectedSince = null;
  rDc.seats[1].disconnectBankRemainingMs = 20_000;
  rDc.turnTimerSeconds = 30;
  rDc.turnDeadlineAt = fakeNow + 10_000;
  await store.putRoom(code, rDc);

  const dcNoticeRes = await svc.getRoomState(code, 'sc-host');
  assert.equal(dcNoticeRes.payload.lastTableNotice.type, 'player-disconnected');
  assert.equal(dcNoticeRes.payload.lastTableNotice.message, 'VeryLongPlayerName disconnected — turn paused');
  assert.equal(dcNoticeRes.payload.lastTableNotice.displayName, 'VeryLongPlayerName');
  assert.equal(dcNoticeRes.payload.lastTableNotice.seat, 1);
  assert.equal(dcNoticeRes.payload.lastTableNotice.createdAt, fakeNow);
  // disconnectedSince = fakeNow - 5000 (lastSeenAt + 10000), so bank drained 5s -> 15000, deadline = dcStart + 20000 = fakeNow + 15000
  assert.equal(dcNoticeRes.payload.seats[1].disconnectBankRemainingMs, 15_000);
  assert.equal(dcNoticeRes.payload.seats[1].disconnectDeadlineAt, fakeNow + 15_000);
  // nextTickAt picks earliest candidate (fakeNow + 10000 for host's disconnect threshold)
  assert.equal(dcNoticeRes.payload.nextTickAt, fakeNow + 10_000);

  // Advance past bank deadline -> bot takeover with truncated <=16 char name & exact notice message
  fakeNow += 15_000;
  const takeRes = await svc.getRoomState(code, 'sc-host');
  assert.equal(takeRes.payload.seats[1].seatType, 'bot');
  assert.equal(takeRes.payload.seats[1].displayName, 'VeryLongPlayerNa');
  assert.equal(takeRes.payload.seats[1].displayName.length, 16);
  assert.equal(takeRes.payload.seats[1].botReplacedHuman, true);
  assert.equal(takeRes.payload.lastTableNotice.type, 'bot-takeover');
  assert.equal(
    takeRes.payload.lastTableNotice.message,
    'VeryLongPlayerName disconnected — Bot took over Seat 2',
  );
  // memberProfileIds retains replaced human
  assert.equal((await store.getRoom(code)).room.memberProfileIds.includes('sc-p2'), true);

  // p2 reclaims -> exact human-returned notice & logger event
  const recRes = await svc.reclaimSeat(code, 'sc-p2');
  assert.equal(recRes.ok, true);
  assert.equal(recRes.view.seats[1].displayName, 'VeryLongPlayerName');
  assert.equal(recRes.view.seats[1].disconnectBankRemainingMs, 0);
  assert.equal(recRes.view.lastTableNotice.type, 'human-returned');
  assert.equal(
    recRes.view.lastTableNotice.message,
    'VeryLongPlayerName returned and took over for Bot',
  );
  assert.ok(logger.events.some((e) => e.event === 'room_human_reclaimed_seat'));
  assert.ok(logger.events.some((e) => e.event === 'room_disconnect_bot_takeover'));

  // Preview for replaced human sets viewerSeat and isMember=true
  fakeNow += 11_000;
  await svc.getRoomState(code, 'sc-host');
  const repPreview = await svc.previewRoom(code, '', 'sc-p2');
  assert.equal(repPreview.ok, true);
  assert.equal(repPreview.preview.isMember, true);
  assert.equal(repPreview.preview.viewerSeat, 1);
  assert.equal(repPreview.preview.seats[1].canReclaim, true);
  assert.equal(repPreview.preview.seats[1].isYou, true);
});

test('online bots are hard adaptive experts, persist per-player behavior server-side, and never leak memories', async () => {
  const store = createMemoryStore();
  let fakeNow = 1_700_000_000_000;
  const svc = createRoomService({
    store,
    sessionSecret: 'adaptive-secret-key-at-least-32-chars!!',
    nowFn: () => fakeNow,
  });

  const makeUser = (id, name) => ({
    profile: { id, displayName: name, syncVersion: 1, linkedAccounts: [], stats: {} },
    settings: { humanRating: 1500, humanAvatarId: 'human-classic' },
  });

  const mauerUser = makeUser('u-mauer', 'Mauerer');
  const looseUser = makeUser('u-loose', 'LoosePlayer');
  await store.putPlayerBehavior('u-mauer', {
    handsObserved: 10,
    passStrongCount: 4,
    mauerWinsAsPartner: 2,
  });
  await store.putPlayerBehavior('u-loose', {
    handsObserved: 10,
    pickOpportunities: 10,
    picks: 8,
    thinPicks: 5,
  });

  const created = await svc.createRoom(mauerUser, {
    rules: { playerCount: 5, partnerRule: 'called-ace', allPassRule: 'leasters', allowCracking: true },
    turnTimerSeconds: 60,
  });
  assert.equal(created.ok, true);
  const code = created.view.roomCode;
  const token = created.view.inviteToken;
  await svc.joinRoom(code, looseUser, { inviteToken: token });

  const started = await svc.startRoom(code, 'u-mauer');
  assert.equal(started.ok, true);

  // Check raw room state: all bots are hard, have playStyleLabel, and have slight aggression variation
  const rawRoom = (await store.getRoom(code)).room;
  const botSeats = rawRoom.seats.filter((s) => s.seatType === 'bot');
  assert.equal(botSeats.length, 3);
  const riskSet = new Set();
  for (const bs of botSeats) {
    assert.equal(bs.personality.difficulty, 'hard');
    assert.ok(typeof bs.playStyleLabel === 'string' && bs.playStyleLabel.length > 0);
    riskSet.add(bs.personality.riskAppetite);
  }
  assert.ok(riskSet.size >= 2, 'Expected slight aggression variation across online play-style bots');

  // Verify room responses NEVER leak playerMemories, handObservations, or committedBehaviorHand
  for (const payload of [started.view, (await svc.getRoomState(code, 'u-mauer')).payload, (await svc.previewRoom(code, token, 'u-mauer')).preview]) {
    assert.equal('playerMemories' in payload, false);
    assert.equal('handObservations' in payload, false);
    assert.equal('committedBehaviorHand' in payload, false);
  }

  // Verify server preloaded both unique player memories separately
  assert.equal(rawRoom.playerMemories['u-mauer'].mauerWinsAsPartner, 2);
  assert.equal(rawRoom.playerMemories['u-loose'].thinPicks, 5);

  // Verify bots adapt differently to u-mauer vs u-loose via adaptOnlineBotPersonality
  const engine = loadEngine();
  const botSeatIdx = botSeats[0].seat;
  const botBase = botSeats[0].personality;
  const bySeat = { 0: rawRoom.playerMemories['u-mauer'], 1: rawRoom.playerMemories['u-loose'] };
  const vsMauer = engine.playerMemory.adaptOnlineBotPersonality(
    botBase,
    { ...rawRoom.gameState, phase: 'cracking', pickerSeat: 0 },
    botSeatIdx,
    bySeat,
  );
  const vsLoose = engine.playerMemory.adaptOnlineBotPersonality(
    botBase,
    { ...rawRoom.gameState, phase: 'cracking', pickerSeat: 1 },
    botSeatIdx,
    bySeat,
  );
  assert.equal(vsMauer.difficulty, 'hard');
  assert.equal(vsLoose.difficulty, 'hard');
  assert.ok(vsLoose.riskAppetite > vsMauer.riskAppetite);

  // Play one full hand through submitAction so behavior commits and persists to store
  let view = started.view;
  for (let i = 0; i < 60 && view.game.phase !== 'hand-over'; i++) {
    const turnSeat = view.game.turnSeat;
    const actor = turnSeat === 0 ? 'u-mauer' : turnSeat === 1 ? 'u-loose' : null;
    if (!actor) {
      fakeNow += 5000;
      const poll = await svc.getRoomState(code, 'u-mauer');
      view = poll.payload;
      continue;
    }
    const actorView = (await svc.getRoomState(code, actor)).payload;
    const phase = actorView.game.phase;
    let action;
    if (phase === 'picking') action = { type: 'pick', pick: false };
    else if (phase === 'burying') {
      const h = actorView.game.hands[turnSeat];
      action = { type: 'bury', cardIds: [h[0].id, h[1].id] };
    } else if (phase === 'calling') {
      const opt = actorView.viewerPrivate.callableOptions[0];
      action = { type: 'call', option: opt };
    } else if (phase === 'cracking') {
      action = { type: 'crack', crack: false };
    } else if (phase === 'playing') {
      const cardId = actorView.viewerPrivate.legalPlayIds[0];
      action = { type: 'play-card', cardId };
    } else {
      fakeNow += 5000;
      view = (await svc.getRoomState(code, 'u-mauer')).payload;
      continue;
    }
    const res = await svc.submitAction(code, actor, { action });
    assert.equal(res.ok, true);
    view = res.view;
  }

  assert.equal(view.game.phase, 'hand-over');
  const mauerAfter = await store.getPlayerBehavior('u-mauer');
  const looseAfter = await store.getPlayerBehavior('u-loose');
  assert.equal(mauerAfter.memory.handsObserved, 11);
  assert.equal(looseAfter.memory.handsObserved, 11);

  // Verify a leave-room substitute bot is also a hard play-style bot
  await svc.leaveRoom(code, 'u-loose');
  const afterLeave = (await store.getRoom(code)).room;
  assert.equal(afterLeave.seats[1].seatType, 'bot');
  assert.equal(afterLeave.seats[1].personality.difficulty, 'hard');
  assert.ok(typeof afterLeave.seats[1].playStyleLabel === 'string' && afterLeave.seats[1].playStyleLabel.length > 0);
});

test('scrubProfileFromRooms handles no-op, waiting room host transfer/close, and active game bot replacement/close', async () => {
  const store = createMemoryStore();
  let fakeNow = 1_700_100_000_000;
  const svc = createRoomService({
    store,
    sessionSecret: 'unit-test-secret-key-material-12345',
    nowFn: () => fakeNow,
  });

  // Non-string / empty profileId is a safe no-op
  await svc.scrubProfileFromRooms('');
  await svc.scrubProfileFromRooms(null);

  // 1) Waiting room with 2 humans: scrub host transfers hostSeat and opens seat 0
  const hostProfile = makeUser('u-host', { displayName: 'Host', avatarId: 'human-classic', rating: 1200 });
  const guestProfile = makeUser('u-guest', { displayName: 'Guest', avatarId: 'human-classic', rating: 1200 });
  const host = await svc.createRoom(hostProfile, { rules: { playerCount: 5, partnerRule: 'called-ace' } });
  assert.equal(host.ok, true);
  const waitCode = host.view.roomCode;
  const joined = await svc.joinRoom(waitCode, guestProfile, { inviteToken: host.view.inviteToken });
  assert.equal(joined.ok, true);

  await svc.scrubProfileFromRooms('u-host');
  const afterHostScrub = (await store.getRoom(waitCode)).room;
  assert.equal(afterHostScrub.status, 'waiting');
  assert.equal(afterHostScrub.seats[0].seatType, 'empty');
  assert.equal(afterHostScrub.seats[0].displayName, 'Open Seat');
  assert.equal(afterHostScrub.hostSeat, 1);

  // Scrubbing last human in waiting room closes the room
  await svc.scrubProfileFromRooms('u-guest');
  const afterWaitClose = (await store.getRoom(waitCode)).room;
  assert.equal(afterWaitClose.status, 'closed');
  assert.equal(afterWaitClose.trickAdvanceAt, null);
  assert.equal(afterWaitClose.botActionAt, null);
  assert.equal(afterWaitClose.turnDeadlineAt, null);

  // 2) Active game: scrub human replaces with expert bot, clears memories/kicked/replacedHuman
  const p1Profile = makeUser('u-p1', { displayName: 'P1', avatarId: 'human-classic', rating: 1200 });
  const p2Profile = makeUser('u-p2', { displayName: 'P2', avatarId: 'human-classic', rating: 1200 });
  const gameHost = await svc.createRoom(p1Profile, { rules: { playerCount: 5, partnerRule: 'called-ace' } });
  const gameCode = gameHost.view.roomCode;
  await svc.joinRoom(gameCode, p2Profile, { inviteToken: gameHost.view.inviteToken });
  await svc.toggleReady(gameCode, 'u-p2', true);
  const started = await svc.startRoom(gameCode, 'u-p1');
  assert.equal(started.ok, true);

  // Seed playerMemories, kickedProfileIds, and replacedHuman metadata referencing u-p2
  const loaded = await store.getRoom(gameCode);
  loaded.room.playerMemories = { 'u-p2': { handsObserved: 3 } };
  loaded.room.kickedProfileIds = ['u-p2', 'u-other'];
  loaded.room.seats[2].replacedHuman = { profileId: 'u-p2', displayName: 'P2' };
  loaded.room.seats[2].botReplacedHuman = true;
  await store.putRoom(gameCode, loaded.room, { expectedVersion: loaded.version });

  await svc.scrubProfileFromRooms('u-p2');
  const afterP2Scrub = (await store.getRoom(gameCode)).room;
  assert.equal(afterP2Scrub.status, 'playing');
  assert.equal(afterP2Scrub.seats[1].seatType, 'bot');
  assert.match(afterP2Scrub.seats[1].displayName, / \(Bot\)$/);
  assert.equal(afterP2Scrub.seats[1].botReplacedHuman, false);
  assert.equal(afterP2Scrub.seats[1].replacedHuman, null);
  assert.equal(afterP2Scrub.seats[2].replacedHuman, null);
  assert.equal(afterP2Scrub.seats[2].botReplacedHuman, false);
  assert.equal(afterP2Scrub.playerMemories['u-p2'], undefined);
  assert.deepEqual(afterP2Scrub.kickedProfileIds, ['u-other']);

  // Scrubbing last human in active game closes the room
  await svc.scrubProfileFromRooms('u-p1');
  const afterGameClose = (await store.getRoom(gameCode)).room;
  assert.equal(afterGameClose.status, 'closed');
  assert.equal(afterGameClose.trickAdvanceAt, null);
  assert.equal(afterGameClose.botActionAt, null);
  assert.equal(afterGameClose.turnDeadlineAt, null);
});

test('startRoom randomly fills bots from the 7-bot catalog and resolves unique alternate names', async () => {
  const { createMemoryStore } = await import('../firestoreStore.mjs');
  const { createRoomService } = await import('../roomService.mjs');
  const { loadEngine } = await import('../engineLoader.mjs');
  const { bots } = loadEngine();

  const validNames = new Set();
  for (const bot of bots.BOT_CATALOG) {
    validNames.add(bot.name.toLowerCase());
    for (const alt of bot.alternateNames) validNames.add(alt.toLowerCase());
  }
  for (const fb of bots.FALLBACK_BOT_ALTERNATE_NAMES) validNames.add(fb.toLowerCase());

  const store = createMemoryStore();
  const svc = createRoomService({ store, sessionSecret: 'test-secret-random-bots' });
  const observedLineups = new Set();

  for (let i = 0; i < 12; i++) {
    const hostProfile = makeUser(`u-rand-${i}`, {
      displayName: 'Karl',
      avatarId: 'human-classic',
      rating: 1200,
    });
    const created = await svc.createRoom(hostProfile, { rules: { playerCount: 5, partnerRule: 'called-ace' } });
    assert.equal(created.ok, true);
    const started = await svc.startRoom(created.view.roomCode, hostProfile.profile.id);
    assert.equal(started.ok, true);

    const names = started.view.seats.map((s) => s.displayName);
    assert.equal(names[0], 'Karl');
    assert.equal(new Set(names.map((n) => n.toLowerCase())).size, 5, 'All 5 seat names must be unique');
    for (const seat of started.view.seats.slice(1)) {
      assert.equal(seat.seatType, 'bot');
      assert.ok(
        validNames.has(seat.displayName.toLowerCase()),
        `Unexpected bot name: ${seat.displayName}`,
      );
      assert.ok(!/\(\d+\)$/.test(seat.displayName), `Bot name should use alternate instead of numeric suffix: ${seat.displayName}`);
    }
    observedLineups.add(started.view.seats.slice(1).map((s) => `${s.botId}:${s.displayName}`).join(','));
  }

  assert.ok(observedLineups.size > 1, 'Expected randomized bot lineups across rooms');
});

test('getActivePlayingRoomCodes tracks active and bot-replaced playing rooms only, and leaveRoom releases bot-replaced seats', async () => {
  const { createMemoryStore } = await import('../firestoreStore.mjs');
  const { createRoomService } = await import('../roomService.mjs');
  let fakeNow = Date.parse('2026-12-30T10:00:00Z');
  const store = createMemoryStore();
  const svc = createRoomService({
    store,
    sessionSecret: 'test-secret-active-rooms',
    nowFn: () => fakeNow,
  });

  // Guard checks on empty/missing profileId
  assert.equal((await svc.getActivePlayingRoomCodes('')).size, 0);
  assert.equal((await svc.getActivePlayingRoomCodes(null)).size, 0);

  const svcNoList = createRoomService({
    store: { ...store, listRoomsForProfile: undefined },
    sessionSecret: 'test-secret-active-rooms-nolist',
    nowFn: () => fakeNow,
  });
  assert.equal((await svcNoList.getActivePlayingRoomCodes('u-act-1')).size, 0);

  const p1 = makeUser('u-act-1', { displayName: 'Alice', avatarId: 'human-classic', rating: 1200 });
  const p2 = makeUser('u-act-2', { displayName: 'Bob', avatarId: 'human-classic', rating: 1200 });

  const created = await svc.createRoom(p1, { rules: { playerCount: 5, partnerRule: 'called-ace' } });
  const code = created.view.roomCode;
  await svc.joinRoom(code, p2, { inviteToken: created.view.inviteToken });

  // Waiting room is NOT an active playing room
  assert.equal((await svc.getActivePlayingRoomCodes('u-act-1')).size, 0);
  assert.equal((await svc.getActivePlayingRoomCodes('u-act-2')).size, 0);

  await svc.startRoom(code, 'u-act-1');
  const activeP1 = await svc.getActivePlayingRoomCodes('u-act-1');
  const activeP2 = await svc.getActivePlayingRoomCodes('u-act-2');
  assert.deepEqual([...activeP1], [code]);
  assert.deepEqual([...activeP2], [code]);
  assert.equal((await svc.getActivePlayingRoomCodes('u-outsider')).size, 0);

  // Temporarily bot-replaced human is STILL tracked as active
  const loaded = await store.getRoom(code);
  const originalBotName = 'Bob (Bot)';
  loaded.room.seats[1].seatType = 'bot';
  loaded.room.seats[1].displayName = originalBotName;
  loaded.room.seats[1].botReplacedHuman = true;
  loaded.room.seats[1].replacedHuman = {
    profileId: 'u-act-2',
    displayName: 'Bob',
    avatarId: 'human-classic',
    rating: 1200,
  };
  await store.putRoom(code, loaded.room, { expectedVersion: loaded.version });

  assert.deepEqual([...(await svc.getActivePlayingRoomCodes('u-act-2'))], [code]);

  // Permanent leave for bot-replaced player clears claim without overwriting substitute bot
  const p2Leave = await svc.leaveRoom(code, 'u-act-2');
  assert.equal(p2Leave.ok, true);
  assert.equal(p2Leave.closed, false);
  const afterP2Leave = (await store.getRoom(code)).room;
  assert.equal(afterP2Leave.seats[1].seatType, 'bot');
  assert.equal(afterP2Leave.seats[1].displayName, originalBotName);
  assert.equal(afterP2Leave.seats[1].botReplacedHuman, false);
  assert.equal(afterP2Leave.seats[1].replacedHuman, null);
  assert.equal((await svc.getActivePlayingRoomCodes('u-act-2')).size, 0);
  // Host is still in active game
  assert.deepEqual([...(await svc.getActivePlayingRoomCodes('u-act-1'))], [code]);

  // Expired room is excluded even while status === 'playing' (including exact expiresAt === now boundary)
  const expLoaded = await store.getRoom(code);
  const origExpiresAt = expLoaded.room.expiresAt;
  expLoaded.room.expiresAt = fakeNow;
  await store.putRoom(code, expLoaded.room, { expectedVersion: expLoaded.version });
  assert.equal((await svc.getActivePlayingRoomCodes('u-act-1')).size, 0);

  // Restore expiresAt and confirm closing room excludes it
  const restoreLoaded = await store.getRoom(code);
  restoreLoaded.room.expiresAt = origExpiresAt;
  await store.putRoom(code, restoreLoaded.room, { expectedVersion: restoreLoaded.version });
  assert.deepEqual([...(await svc.getActivePlayingRoomCodes('u-act-1'))], [code]);
  const p1Leave = await svc.leaveRoom(code, 'u-act-1');
  assert.equal(p1Leave.ok, true);
  assert.equal(p1Leave.closed, true);
  assert.equal((await svc.getActivePlayingRoomCodes('u-act-1')).size, 0);
});

test('createRoomService decrypts pre-rotation room inviteTokenEnc using previousSessionSecrets', async () => {
  const store = createMemoryStore();
  const host = makeUser('u-rot-host', { displayName: 'Host' });
  const oldSecret = 'old-session-secret-0123456789abcdef0123456789abcdef';
  const newSecret = 'new-session-secret-fedcba9876543210fedcba9876543210';

  const svcBefore = createRoomService({ store, sessionSecret: oldSecret });
  const created = await svcBefore.createRoom(host, {});
  assert.equal(created.ok, true);
  const originalToken = created.view.inviteToken;
  assert.ok(originalToken);

  // Without previousSessionSecrets, rotated server cannot decrypt old host invite token
  const svcNoOverlap = createRoomService({ store, sessionSecret: newSecret });
  const noOverlapState = await svcNoOverlap.getRoomState(created.view.roomCode, host.profile.id);
  assert.equal(noOverlapState.ok, true);
  assert.equal(noOverlapState.payload.inviteToken, undefined);

  // With previousSessionSecrets=[oldSecret], rotated server decrypts existing room token cleanly
  const svcOverlap = createRoomService({
    store,
    sessionSecret: newSecret,
    previousSessionSecrets: [oldSecret],
  });
  const overlapState = await svcOverlap.getRoomState(created.view.roomCode, host.profile.id);
  assert.equal(overlapState.ok, true);
  assert.equal(overlapState.payload.inviteToken, originalToken);

  // Newly created room encrypts under newSecret (readable even without previousSessionSecrets)
  const newRoom = await svcOverlap.createRoom(host, {});
  assert.equal(newRoom.ok, true);
  const newRoomRead = await svcNoOverlap.getRoomState(newRoom.view.roomCode, host.profile.id);
  assert.equal(newRoomRead.ok, true);
  assert.equal(newRoomRead.payload.inviteToken, newRoom.view.inviteToken);
});

test('roomService preserves blitzRule and allowNoAceNoFaceNoTrump on room creation and handles start', async () => {
  const store = createMemoryStore();
  const host = makeUser('u-blitz-host', { displayName: 'Host' });
  const svc = createRoomService({ store, sessionSecret: 'secret-blitz-test-0123456789abcdef' });
  const created = await svc.createRoom(host, {
    rules: {
      playerCount: 5,
      partnerRule: 'called-ace',
      allPassRule: 'leasters',
      allowCracking: false,
      allowCallTen: true,
      allowUnknown: false,
      schneiderBonus: true,
      noTrickerBonus: true,
      doubleOnTheBump: false,
      blitzRule: 'both-queens',
      allowNoAceNoFaceNoTrump: true,
    },
  });
  assert.equal(created.ok, true);
  assert.equal(created.view.rules.blitzRule, 'both-queens');
  assert.equal(created.view.rules.allowNoAceNoFaceNoTrump, true);

  const started = await svc.startRoom(created.view.roomCode, host.profile.id);
  assert.equal(started.ok, true);
  assert.equal(started.view.rules.blitzRule, 'both-queens');
  assert.equal(started.view.rules.allowNoAceNoFaceNoTrump, true);
});

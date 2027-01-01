import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createAuthJsStoreAdapter } from '../authAdapter.mjs';
import { createAuthServer } from '../authServer.mjs';
import { loadEngine } from '../engineLoader.mjs';
import { createFileStore, createFirestoreStore, createMemoryStore } from '../firestoreStore.mjs';
import { sha256Hex } from '../oauthValidation.mjs';

const deriveTestProfileId = (sub) => `google_${sha256Hex(`sheepshead-fold:google:v1:${sub}`).slice(0, 24)}`;

const TEST_GOOGLE_CLIENT_ID = 'test-history.apps.googleusercontent.com';
const TEST_GOOGLE_CLIENT_SECRET = 'test-history-google-secret';

const silentLog = {
  emit: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
  notice: () => {},
  critical: () => {},
};

async function seedUser(store, _sessionSecret, now, googleSub, displayName) {
  const profileId = deriveTestProfileId(googleSub);
  const authAdapter = createAuthJsStoreAdapter(store);
  const sessionToken = crypto.randomBytes(32).toString('base64url');
  await authAdapter.createUser({
    id: profileId,
    name: displayName,
    email: `${profileId}@test.local`,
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
      displayName,
      email: `${profileId}@test.local`,
      createdAt: now,
      lastActiveAt: now,
      linkedAccounts: [
        {
          provider: 'google',
          providerAccountId: googleSub,
          displayName,
          email: `${profileId}@test.local`,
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
        lastPlayedAt: null,
      },
      syncVersion: 1,
    },
    settings: { humanRating: 1200, humanAvatarId: 'human-classic' },
    activeMatch: null,
    updatedAt: now,
  });
  return { authHeader: `Bearer ${sessionToken}`, profileId };
}

async function reqJson(baseUrl, urlPath, { method = 'GET', auth, body } = {}) {
  const headers = { 'X-Requested-With': 'SheepsheadFold' };
  if (auth) headers.Authorization = auth;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const resp = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await resp.json().catch(() => null);
  return { status: resp.status, data };
}

function makeSampleHandRecord(id, completedAt, mode = 'solo-bots') {
  const { ai, cards, handHistory, protocol, rules } = loadEngine();
  const rng = cards.createSeededRng(77);
  const players = ai.createDefaultPlayers(5);
  let state = rules.startNewHand({
    players,
    rules: rules.DEFAULT_HOUSE_RULES,
    dealerSeat: 0,
    handNumber: 1,
    rng,
  });
  let tape = handHistory.createInProgressHandTape(state, state.scores);
  const p = ai.makePersonality('balanced', 'hard');
  let guard = 0;
  while (state.phase !== 'hand-over' && guard++ < 100) {
    if (state.phase === 'trick-over') {
      state = protocol.dispatchGameAction(state, { type: 'advance-trick' });
      continue;
    }
    const seat = state.turnSeat;
    let action;
    if (state.phase === 'picking') action = { type: 'pick', seat, pick: ai.decidePick(state, seat, p) };
    else if (state.phase === 'burying') action = { type: 'bury', seat, cardIds: ai.chooseBury(state, seat, p) };
    else if (state.phase === 'calling') action = { type: 'call', seat, option: ai.chooseCallOption(state, seat, p) };
    else if (state.phase === 'cracking') action = { type: 'crack', seat, crack: ai.decideCrack(state, seat, p) };
    else action = { type: 'play-card', seat, cardId: ai.choosePlayCard(state, seat, p) };
    tape = handHistory.appendActionToHandTape(tape, action);
    state = protocol.dispatchGameAction(state, action);
  }
  return handHistory.buildCompletedHandRecordFromTape({
    id,
    mode,
    matchId: 'match_sample_1',
    tape,
    finalState: state,
    viewerSeat: 0,
    completedAt,
  });
}

test('store adapters: memory and file persist, paginate, delete, and isolate hand history', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheepshead-hist-'));
  try {
    const stores = [createMemoryStore(), createFileStore(tmpDir)];
    for (const store of stores) {
      const r1 = makeSampleHandRecord('solo_store_h1', 1000);
      const r2 = makeSampleHandRecord('solo_store_h2', 2000);
      const r3 = makeSampleHandRecord('solo_store_h3', 3000);
      await store.putHandHistory('u1', r1);
      await store.putHandHistory('u1', r2);
      await store.putHandHistory('u1', r3);
      await store.putHandHistory('u2', makeSampleHandRecord('solo_other_h1', 4000));

      const page1 = await store.listHandHistory('u1', { limit: 2 });
      assert.equal(page1.items.length, 2);
      assert.equal(page1.items[0].id, 'solo_store_h3');
      assert.equal(page1.items[1].id, 'solo_store_h2');
      assert.equal(page1.hasMore, true);
      assert.equal(page1.nextBefore, 2000);

      const page2 = await store.listHandHistory('u1', { limit: 2, before: page1.nextBefore });
      assert.equal(page2.items.length, 1);
      assert.equal(page2.items[0].id, 'solo_store_h1');
      assert.equal(page2.hasMore, false);

      assert.equal(await store.getHandHistory('u2', 'solo_store_h1'), null);
      assert.equal((await store.getHandHistory('u1', 'solo_store_h1')).id, 'solo_store_h1');

      await store.deleteHandHistory('u1', 'solo_store_h2');
      assert.equal(await store.getHandHistory('u1', 'solo_store_h2'), null);

      await store.deleteHandHistoryForProfile('u1');
      assert.equal((await store.listHandHistory('u1')).items.length, 0);
      assert.equal((await store.listHandHistory('u2')).items.length, 1);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('firestore adapter builds single-field subcollection queries and batch deletes', async () => {
  const calls = [];
  const sample = makeSampleHandRecord('online_fs_h1', 5000, 'online-multiplayer');
  const mockFetch = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
    if (url.includes(':runQuery')) {
      if (init.body && init.body.includes('__name__')) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            { document: { name: 'projects/demo/databases/(default)/documents/profiles/u1/handHistory/online_fs_h1' } },
          ],
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => [
          {
            document: {
              fields: {
                summaryJson: { stringValue: JSON.stringify({ id: sample.id, completedAt: 5000 }) },
                completedAt: { integerValue: '5000' },
              },
            },
          },
        ],
      };
    }
    if (init.method === 'GET') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          fields: {
            recordJson: { stringValue: JSON.stringify(sample) },
          },
        }),
      };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };

  const fsStore = createFirestoreStore({
    projectId: 'demo',
    accessToken: 'test-token',
    fetchImpl: mockFetch,
  });

  await fsStore.putHandHistory('u1', sample);
  assert.match(calls[0].url, /\/profiles\/u1\/handHistory\/online_fs_h1$/);

  const list = await fsStore.listHandHistory('u1', { limit: 10, before: 9000 });
  assert.equal(list.items.length, 1);
  assert.equal(calls[1].body.structuredQuery.orderBy[0].field.fieldPath, 'completedAt');
  assert.equal(calls[1].body.structuredQuery.where.fieldFilter.op, 'LESS_THAN');

  const got = await fsStore.getHandHistory('u1', 'online_fs_h1');
  assert.equal(got.id, 'online_fs_h1');

  await fsStore.deleteHandHistory('u1', 'online_fs_h1');
  await fsStore.deleteHandHistoryForProfile('u1');
  assert.match(calls[calls.length - 1].url, /:commit$/);
});

test('REST /api/history enforces auth, validation, IDOR isolation, and profile erasure', async () => {
  const now = Date.parse('2026-12-29T18:00:00Z');
  const sessionSecret = crypto.randomBytes(32).toString('base64url');
  const store = createMemoryStore();
  const server = createAuthServer({
    store,
    googleClientId: TEST_GOOGLE_CLIENT_ID,
    googleClientSecret: TEST_GOOGLE_CLIENT_SECRET,
    sessionSecret,
    secureCookie: false,
    nowFn: () => now,
    logger: silentLog,
    rateLimitMax: 200,
    roomPollRateLimitMax: 500,
    roomActionRateLimitMax: 200,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const userA = await seedUser(store, sessionSecret, now, 'google-sub-history-alice', 'Alice');
    const userB = await seedUser(store, sessionSecret, now, 'google-sub-history-bob', 'Bob');
    const authA = userA.authHeader;
    const authB = userB.authHeader;

    // Unauthenticated rejected
    assert.equal((await reqJson(baseUrl, '/api/history')).status, 401);

    const sample = makeSampleHandRecord('solo_api_h1', now);
    const postRes = await reqJson(baseUrl, '/api/history', {
      method: 'POST',
      auth: authA,
      body: { hand: sample },
    });
    assert.equal(postRes.status, 201);
    assert.equal(postRes.data.id, 'solo_api_h1');

    // Bad payload rejected
    assert.equal(
      (await reqJson(baseUrl, '/api/history', { method: 'POST', auth: authA, body: { hand: { bad: true } } })).status,
      400,
    );

    // Alice can list and read
    const listA = await reqJson(baseUrl, '/api/history', { auth: authA });
    assert.equal(listA.status, 200);
    assert.equal(listA.data.items.length, 1);
    assert.equal((await reqJson(baseUrl, '/api/history/solo_api_h1', { auth: authA })).status, 200);

    // Bob cannot read Alice's hand (IDOR protection)
    assert.equal((await reqJson(baseUrl, '/api/history/solo_api_h1', { auth: authB })).status, 404);

    // Profile delete erases Alice's history
    assert.equal((await reqJson(baseUrl, '/api/profile', { method: 'DELETE', auth: authA })).status, 200);
    assert.equal((await store.listHandHistory(userA.profileId)).items.length, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('online room auto-archives completed hand while blocking live-game review and replay until game ends or player leaves', async () => {
  let now = Date.parse('2026-12-29T19:00:00Z');
  const sessionSecret = crypto.randomBytes(32).toString('base64url');
  const store = createMemoryStore();
  const server = createAuthServer({
    store,
    googleClientId: TEST_GOOGLE_CLIENT_ID,
    googleClientSecret: TEST_GOOGLE_CLIENT_SECRET,
    sessionSecret,
    secureCookie: false,
    nowFn: () => now,
    logger: silentLog,
    rateLimitMax: 200,
    roomPollRateLimitMax: 500,
    roomActionRateLimitMax: 200,
    disconnectThresholdMs: 5_000,
    reconnectingThresholdMs: 2_000,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  async function playTurn(view, auth) {
    const gs = view.game;
    let action;
    if (gs.phase === 'picking') action = { type: 'pick', pick: false };
    else if (gs.phase === 'burying') {
      const h = gs.hands[view.viewerSeat];
      action = { type: 'bury', cardIds: [h[0].id, h[1].id] };
    } else if (gs.phase === 'calling') {
      action = { type: 'call', option: view.viewerPrivate.callableOptions[0] };
    } else if (gs.phase === 'cracking') {
      action = { type: 'crack', crack: false };
    } else {
      action = { type: 'play-card', cardId: view.viewerPrivate.legalPlayIds[0] };
    }
    const res = await reqJson(baseUrl, `/api/rooms/${view.roomCode}/action`, {
      method: 'POST',
      auth,
      body: { action },
    });
    assert.equal(res.status, 200);
    return res.data;
  }

  try {
    const clara = await seedUser(store, sessionSecret, now, 'google-sub-history-clara', 'Clara');
    const dave = await seedUser(store, sessionSecret, now, 'google-sub-history-dave', 'Dave');
    const frank = await seedUser(store, sessionSecret, now, 'google-sub-history-frank', 'Frank');
    const authC = clara.authHeader;
    const authD = dave.authHeader;
    const authF = frank.authHeader;

    // Seed a solo hand for Clara that is older than the online hand to verify filtered pagination with `limit=1`.
    const soloOlder = makeSampleHandRecord('solo_clara_old', now - 10_000, 'solo-bots');
    await reqJson(baseUrl, '/api/history', { method: 'POST', auth: authC, body: { hand: soloOlder } });

    const created = await reqJson(baseUrl, '/api/rooms', {
      method: 'POST',
      auth: authC,
      body: { rules: { playerCount: 5, partnerRule: 'called-ace', allPassRule: 'leasters' }, turnTimerSeconds: 60 },
    });
    assert.equal(created.status, 201);
    const code = created.data.roomCode;
    const inviteToken = created.data.inviteToken;

    const joinedD = await reqJson(baseUrl, `/api/rooms/${code}/join`, {
      method: 'POST',
      auth: authD,
      body: { inviteToken },
    });
    assert.equal(joinedD.status, 200);
    const joinedF = await reqJson(baseUrl, `/api/rooms/${code}/join`, {
      method: 'POST',
      auth: authF,
      body: { inviteToken },
    });
    assert.equal(joinedF.status, 200);

    let viewC = (await reqJson(baseUrl, `/api/rooms/${code}/start`, { method: 'POST', auth: authC, body: {} })).data;
    assert.equal(viewC.status, 'playing');
    let viewD = (await reqJson(baseUrl, `/api/rooms/${code}`, { auth: authD })).data;
    let viewF = (await reqJson(baseUrl, `/api/rooms/${code}`, { auth: authF })).data;

    let guard = 0;
    while (viewC.game.phase !== 'hand-over' && guard++ < 100) {
      assert.equal(viewC.completedHandReview, undefined);
      assert.equal(viewC.completedHandId, undefined);
      assert.equal(viewC.handTape, undefined);
      assert.equal(viewD.completedHandReview, undefined);
      assert.equal(viewD.completedHandId, undefined);
      assert.equal(viewF.completedHandReview, undefined);
      assert.equal(viewF.completedHandId, undefined);

      if (viewC.game.phase === 'trick-over') {
        now += 2_000;
        viewC = (await reqJson(baseUrl, `/api/rooms/${code}`, { auth: authC })).data;
        viewD = (await reqJson(baseUrl, `/api/rooms/${code}`, { auth: authD })).data;
        viewF = (await reqJson(baseUrl, `/api/rooms/${code}`, { auth: authF })).data;
        continue;
      }

      if (viewC.game.turnSeat === viewC.viewerSeat) {
        viewC = await playTurn(viewC, authC);
        viewD = (await reqJson(baseUrl, `/api/rooms/${code}`, { auth: authD })).data;
        viewF = (await reqJson(baseUrl, `/api/rooms/${code}`, { auth: authF })).data;
      } else if (viewD.game.turnSeat === viewD.viewerSeat) {
        viewD = await playTurn(viewD, authD);
        viewC = (await reqJson(baseUrl, `/api/rooms/${code}`, { auth: authC })).data;
        viewF = (await reqJson(baseUrl, `/api/rooms/${code}`, { auth: authF })).data;
      } else if (viewF.game.turnSeat === viewF.viewerSeat) {
        viewF = await playTurn(viewF, authF);
        viewC = (await reqJson(baseUrl, `/api/rooms/${code}`, { auth: authC })).data;
        viewD = (await reqJson(baseUrl, `/api/rooms/${code}`, { auth: authD })).data;
      } else {
        now += 1_000;
        viewC = (await reqJson(baseUrl, `/api/rooms/${code}`, { auth: authC })).data;
        viewD = (await reqJson(baseUrl, `/api/rooms/${code}`, { auth: authD })).data;
        viewF = (await reqJson(baseUrl, `/api/rooms/${code}`, { auth: authF })).data;
      }
    }

    assert.equal(viewC.game.phase, 'hand-over');
    // Live online hand-over MUST NEVER expose review or replay identifiers
    assert.equal(viewC.completedHandId, undefined);
    assert.equal(viewC.completedHandReview, undefined);
    assert.equal(viewC.handTape, undefined);
    assert.equal(viewD.completedHandId, undefined);
    assert.equal(viewD.completedHandReview, undefined);
    assert.equal(viewF.completedHandId, undefined);
    assert.equal(viewF.completedHandReview, undefined);

    // Server still archives all players' completed hands durably
    const claraStored = await store.listHandHistory(clara.profileId);
    const daveStored = await store.listHandHistory(dave.profileId);
    const frankStored = await store.listHandHistory(frank.profileId);
    const claraOnlineHand = claraStored.items.find((h) => h.mode === 'online-multiplayer');
    const daveOnlineHand = daveStored.items.find((h) => h.mode === 'online-multiplayer');
    const frankOnlineHand = frankStored.items.find((h) => h.mode === 'online-multiplayer');
    assert.ok(claraOnlineHand, 'expected Clara online hand to be archived server-side');
    assert.ok(daveOnlineHand, 'expected Dave online hand to be archived server-side');
    assert.ok(frankOnlineHand, 'expected Frank online hand to be archived server-side');
    assert.equal(claraOnlineHand.roomCode, code);
    assert.equal(daveOnlineHand.roomCode, code);
    assert.equal(frankOnlineHand.roomCode, code);

    // While game is in progress, /api/history filters out active online hands (preserving solo hands & pagination)
    const histCLive = await reqJson(baseUrl, '/api/history?limit=1', { auth: authC });
    assert.equal(histCLive.status, 200);
    assert.equal(histCLive.data.items.length, 1);
    assert.equal(histCLive.data.items[0].id, 'solo_clara_old');
    assert.equal(histCLive.data.hasMore, false);
    assert.equal(histCLive.data.nextBefore, null);

    // Direct detail fetch is blocked with 403 while the online game is active
    const detailCLive = await reqJson(baseUrl, `/api/history/${claraOnlineHand.id}`, { auth: authC });
    assert.equal(detailCLive.status, 403);
    assert.match(detailCLive.data.error, /in progress/i);
    // Solo hands remain accessible while an online game is in progress
    const soloDetailLive = await reqJson(baseUrl, '/api/history/solo_clara_old', { auth: authC });
    assert.equal(soloDetailLive.status, 200);
    const detailDLive = await reqJson(baseUrl, `/api/history/${daveOnlineHand.id}`, { auth: authD });
    assert.equal(detailDLive.status, 403);
    const detailFLive = await reqJson(baseUrl, `/api/history/${frankOnlineHand.id}`, { auth: authF });
    assert.equal(detailFLive.status, 403);

    // Test matchId fallback blocking when roomCode is omitted from a hand record
    const matchIdOnly = makeSampleHandRecord('online_matchonly_h1', now + 50, 'online-multiplayer');
    matchIdOnly.matchId = `online_${code}`;
    delete matchIdOnly.roomCode;
    await store.putHandHistory(clara.profileId, matchIdOnly);
    const detailMatchOnlyBlocked = await reqJson(baseUrl, '/api/history/online_matchonly_h1', { auth: authC });
    assert.equal(detailMatchOnlyBlocked.status, 403);

    // Temporarily disconnected & bot-replaced player (Dave) is STILL blocked until permanently leaving
    const loadedBeforeDc = await store.getRoom(code);
    loadedBeforeDc.room.seats[1].lastSeenAt = now - 60_000;
    loadedBeforeDc.room.seats[1].disconnectedSince = now - 60_000;
    loadedBeforeDc.room.seats[1].disconnectBankRemainingMs = 0;
    loadedBeforeDc.room.seats[1].seatType = 'bot';
    loadedBeforeDc.room.seats[1].botReplacedHuman = true;
    loadedBeforeDc.room.seats[1].replacedHuman = {
      profileId: dave.profileId,
      displayName: 'Dave',
      avatarId: 'human-classic',
      rating: 1200,
    };
    await store.putRoom(code, loadedBeforeDc.room, { expectedVersion: loadedBeforeDc.version });

    const histDReplaced = await reqJson(baseUrl, '/api/history', { auth: authD });
    assert.equal(histDReplaced.status, 200);
    assert.equal(histDReplaced.data.items.length, 0);
    assert.equal((await reqJson(baseUrl, `/api/history/${daveOnlineHand.id}`, { auth: authD })).status, 403);

    // Clara permanently leaves (Frank is still active) -> ONLY Clara immediately unlocks review/replay
    const leaveC = await reqJson(baseUrl, `/api/rooms/${code}/leave`, { method: 'POST', auth: authC, body: {} });
    assert.equal(leaveC.status, 200);
    assert.equal(leaveC.data.closed, false);

    const histCAfterLeave = await reqJson(baseUrl, '/api/history?limit=1', { auth: authC });
    assert.equal(histCAfterLeave.status, 200);
    assert.equal(histCAfterLeave.data.items.length, 1);
    assert.equal(histCAfterLeave.data.hasMore, true);
    assert.equal(histCAfterLeave.data.items[0].id, 'online_matchonly_h1');

    const histCAfterLeavePage2 = await reqJson(
      baseUrl,
      `/api/history?limit=5&before=${histCAfterLeave.data.nextBefore}`,
      { auth: authC },
    );
    assert.equal(histCAfterLeavePage2.status, 200);
    assert.ok(histCAfterLeavePage2.data.items.some((h) => h.id === claraOnlineHand.id));

    const detailCAfterLeave = await reqJson(baseUrl, `/api/history/${claraOnlineHand.id}`, { auth: authC });
    assert.equal(detailCAfterLeave.status, 200);
    assert.ok(detailCAfterLeave.data.hand.review.entries.length >= 1);

    // Bot-replaced Dave and active Frank are STILL blocked
    assert.equal((await reqJson(baseUrl, `/api/history/${daveOnlineHand.id}`, { auth: authD })).status, 403);
    assert.equal((await reqJson(baseUrl, `/api/history/${frankOnlineHand.id}`, { auth: authF })).status, 403);

    // Dave (while bot-replaced) permanently leaves -> unlocks Dave's hand; Frank still blocked
    const leaveD = await reqJson(baseUrl, `/api/rooms/${code}/leave`, { method: 'POST', auth: authD, body: {} });
    assert.equal(leaveD.status, 200);
    assert.equal(leaveD.data.closed, false);

    const histDAfterLeave = await reqJson(baseUrl, '/api/history', { auth: authD });
    assert.equal(histDAfterLeave.status, 200);
    assert.equal(histDAfterLeave.data.items.length, 1);
    assert.equal(histDAfterLeave.data.items[0].id, daveOnlineHand.id);
    assert.equal((await reqJson(baseUrl, `/api/history/${daveOnlineHand.id}`, { auth: authD })).status, 200);
    assert.equal((await reqJson(baseUrl, `/api/history/${frankOnlineHand.id}`, { auth: authF })).status, 403);

    // Frank (last active human) permanently leaves -> closes room & unlocks Frank's hand
    const leaveF = await reqJson(baseUrl, `/api/rooms/${code}/leave`, { method: 'POST', auth: authF, body: {} });
    assert.equal(leaveF.status, 200);
    assert.equal(leaveF.data.closed, true);
    assert.equal((await reqJson(baseUrl, `/api/history/${frankOnlineHand.id}`, { auth: authF })).status, 200);

    // Room expiration unlocks review even if room.status is still 'playing'
    const eve = await seedUser(store, sessionSecret, now, 'google-sub-history-eve', 'Eve');
    const created2 = await reqJson(baseUrl, '/api/rooms', {
      method: 'POST',
      auth: eve.authHeader,
      body: { rules: { playerCount: 5, partnerRule: 'called-ace', allPassRule: 'leasters' }, turnTimerSeconds: 60 },
    });
    const code2 = created2.data.roomCode;
    await reqJson(baseUrl, `/api/rooms/${code2}/start`, { method: 'POST', auth: eve.authHeader, body: {} });
    const eveHand = makeSampleHandRecord('online_exp_h1', now, 'online-multiplayer');
    eveHand.roomCode = code2;
    eveHand.matchId = `online_${code2}`;
    await store.putHandHistory(eve.profileId, eveHand);
    assert.equal((await reqJson(baseUrl, '/api/history/online_exp_h1', { auth: eve.authHeader })).status, 403);

    const expLoaded = await store.getRoom(code2);
    expLoaded.room.expiresAt = now;
    await store.putRoom(code2, expLoaded.room, { expectedVersion: expLoaded.version });
    const eveAfterExp = await reqJson(baseUrl, '/api/history/online_exp_h1', { auth: eve.authHeader });
    assert.equal(eveAfterExp.status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

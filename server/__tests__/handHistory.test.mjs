import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createAuthServer } from '../authServer.mjs';
import { loadEngine } from '../engineLoader.mjs';
import { createFileStore, createFirestoreStore, createMemoryStore } from '../firestoreStore.mjs';
import {
  createGoogleBoundSessionRecord,
  deriveGoogleBoundSessionKey,
  deriveProfileIdFromGoogleSub,
  signSessionToken,
} from '../oauthValidation.mjs';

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

function makeSignedSessionHeader(signingKey, sessionId) {
  return `Bearer ${signSessionToken(sessionId, signingKey)}`;
}

async function seedUser(store, sessionSecret, now, googleSub, displayName) {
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
  return { authHeader: makeSignedSessionHeader(signingKey, sessionId), profileId };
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

test('online room auto-archives completed hand with zero mid-hand hidden info leak', async () => {
  const now = Date.parse('2026-12-29T19:00:00Z');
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
    const authA = (await seedUser(store, sessionSecret, now, 'google-sub-history-clara', 'Clara')).authHeader;
    const created = await reqJson(baseUrl, '/api/rooms', {
      method: 'POST',
      auth: authA,
      body: { rules: { playerCount: 5, partnerRule: 'called-ace', allPassRule: 'leasters' }, turnTimerSeconds: 60 },
    });
    assert.equal(created.status, 201);
    const code = created.data.roomCode;

    let view = (await reqJson(baseUrl, `/api/rooms/${code}/start`, { method: 'POST', auth: authA, body: {} })).data;
    assert.equal(view.status, 'playing');

    let guard = 0;
    while (view.game.phase !== 'hand-over' && guard++ < 40) {
      // ZERO leak of post-hand review or tape before hand-over
      assert.equal(view.completedHandReview, undefined);
      assert.equal(view.completedHandId, undefined);
      assert.equal(view.handTape, undefined);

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

      const res = await reqJson(baseUrl, `/api/rooms/${code}/action`, {
        method: 'POST',
        auth: authA,
        body: { action },
      });
      assert.equal(res.status, 200);
      view = res.data;
    }

    assert.equal(view.game.phase, 'hand-over');
    assert.ok(view.completedHandId, 'hand-over must return completedHandId');
    assert.ok(view.completedHandReview, 'hand-over must return completedHandReview');

    const histList = await reqJson(baseUrl, '/api/history', { auth: authA });
    assert.equal(histList.status, 200);
    assert.equal(histList.data.items.length, 1);
    assert.equal(histList.data.items[0].mode, 'online-multiplayer');
    assert.equal(histList.data.items[0].id, view.completedHandId);
    assert.equal(histList.data.items[0].roomCode, code);

    const histDetail = await reqJson(baseUrl, `/api/history/${view.completedHandId}`, { auth: authA });
    assert.equal(histDetail.status, 200);
    assert.equal(histDetail.data.hand.review.entries.length, view.completedHandReview.entries.length);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

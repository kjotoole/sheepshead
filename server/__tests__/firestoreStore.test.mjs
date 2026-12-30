import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  createFileStore,
  createFirestoreStore,
  createMemoryStore,
} from '../firestoreStore.mjs';

function makeMockFirestoreFetch() {
  const docs = new Map(); // resourceName -> { name, fields, updateTime }
  let versionCounter = 1;
  let metadataTokenCalls = 0;
  const seenUrls = [];

  function makeUpdateTime() {
    return `2026-12-23T00:00:${String(versionCounter++).padStart(2, '0')}.000000Z`;
  }

  function extractDocPath(urlStr) {
    const u = new URL(urlStr);
    const marker = '/v1/';
    const idx = u.pathname.indexOf(marker);
    if (idx < 0) return null;
    const decoded = decodeURIComponent(u.pathname.slice(idx + marker.length));
    return decoded;
  }

  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    seenUrls.push(u);

    if (u.startsWith('http://metadata.google.internal/')) {
      metadataTokenCalls += 1;
      return new Response(
        JSON.stringify({ access_token: `tok-${metadataTokenCalls}`, expires_in: 3600 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    const method = (init.method || 'GET').toUpperCase();

    if (u.endsWith(':runQuery') && method === 'POST') {
      const body = JSON.parse(init.body || '{}');
      const col = body?.structuredQuery?.from?.[0]?.collectionId;
      const targetVal = body?.structuredQuery?.where?.fieldFilter?.value?.stringValue;
      const rows = [];
      for (const doc of docs.values()) {
        if (doc.name.includes(`/documents/${col}/`)) {
          if (doc.fields?.profileId?.stringValue === targetVal) {
            rows.push({ document: { name: doc.name } });
          }
        }
      }
      return new Response(JSON.stringify(rows.length ? rows : [{ readTime: makeUpdateTime() }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (u.endsWith(':commit') && method === 'POST') {
      const body = JSON.parse(init.body || '{}');
      const writes = body.writes || [];
      for (const w of writes) {
        if (w.update) {
          if (w.currentDocument?.exists === false && docs.has(w.update.name)) {
            return new Response(
              JSON.stringify({ error: { code: 400, status: 'ALREADY_EXISTS' } }),
              { status: 400, headers: { 'Content-Type': 'application/json' } },
            );
          }
        }
      }
      for (const w of writes) {
        if (w.update) {
          docs.set(w.update.name, {
            name: w.update.name,
            fields: w.update.fields,
            updateTime: makeUpdateTime(),
          });
        } else if (w.delete) {
          docs.delete(w.delete);
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const docPath = extractDocPath(u);
    if (!docPath) {
      return new Response(JSON.stringify({ error: 'unknown url' }), { status: 404 });
    }

    if (method === 'GET') {
      const doc = docs.get(docPath);
      if (!doc) return new Response(JSON.stringify({ error: 'not found' }), { status: 404 });
      return new Response(JSON.stringify(doc), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (method === 'PATCH') {
      const parsedUrl = new URL(u);
      const reqUpdateTime = parsedUrl.searchParams.get('currentDocument.updateTime');
      const reqExists = parsedUrl.searchParams.get('currentDocument.exists');
      const existing = docs.get(docPath);

      if (reqExists === 'false' && existing) {
        return new Response(
          JSON.stringify({ error: { code: 409, status: 'ALREADY_EXISTS' } }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (reqUpdateTime && (!existing || existing.updateTime !== reqUpdateTime)) {
        return new Response(
          JSON.stringify({ error: { code: 400, status: 'FAILED_PRECONDITION' } }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        );
      }

      const body = JSON.parse(init.body || '{}');
      const next = { name: docPath, fields: body.fields, updateTime: makeUpdateTime() };
      docs.set(docPath, next);
      return new Response(JSON.stringify(next), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (method === 'DELETE') {
      if (!docs.has(docPath)) {
        return new Response(JSON.stringify({ error: 'not found' }), { status: 404 });
      }
      docs.delete(docPath);
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    return new Response('{}', { status: 405 });
  };

  return {
    fetchImpl,
    docs,
    seenUrls,
    getMetadataTokenCalls: () => metadataTokenCalls,
  };
}

test('Firestore REST store handles profile CRUD, optimistic concurrency, hashed sessions, and atomic Play ID index', async () => {
  const mock = makeMockFirestoreFetch();
  let now = 1_700_000_000_000;
  const store = createFirestoreStore({
    projectId: 'the-sheepshead-fold',
    fetchImpl: mock.fetchImpl,
    nowFn: () => now,
  });
  assert.equal(store.backend, 'firestore');

  const rec1 = {
    profile: {
      id: 'google_111122223333444455556666',
      kind: 'registered',
      displayName: 'Fritz',
      syncVersion: 1,
      linkedAccounts: [],
      stats: { handsPlayed: 3 },
    },
    settings: { deckStyle: 'jumbo', rules: { playerCount: 5 } },
    activeMatch: { matchId: 'm-1', state: { hands: [['Q-clubs', 'J-spades']] } },
    updatedAt: now,
  };

  const put1 = await store.putUser(rec1.profile.id, rec1);
  assert.equal(put1.ok, true);

  const loaded = await store.getUser(rec1.profile.id);
  assert.deepEqual(loaded.settings, rec1.settings);
  assert.deepEqual(loaded.activeMatch, rec1.activeMatch);
  assert.equal(loaded.profile.displayName, 'Fritz');

  // Metadata token cached across requests
  assert.equal(mock.getMetadataTokenCalls(), 1);

  // Optimistic concurrency: stale version returns conflict
  const rec2 = {
    ...rec1,
    profile: { ...rec1.profile, displayName: 'Fritz v2', syncVersion: 2 },
    updatedAt: now + 1000,
  };
  const put2 = await store.putUser(rec1.profile.id, rec2, { expectedSyncVersion: 1 });
  assert.equal(put2.ok, true);

  const stale = await store.putUser(
    rec1.profile.id,
    { ...rec1, profile: { ...rec1.profile, displayName: 'Stale' } },
    { expectedSyncVersion: 1 },
  );
  assert.equal(stale.ok, false);
  assert.equal(stale.conflict, true);
  assert.equal(stale.current.profile.syncVersion, 2);

  // Session ID is hashed before hitting Firestore (raw token never appears in URLs/keys)
  // and all Google OAuth binding metadata round-trips cleanly.
  const rawSessionId = 'super-secret-raw-session-token-123456';
  const expectedHash = crypto.createHash('sha256').update(rawSessionId).digest('hex');
  const expectedSubHash = crypto.createHash('sha256').update('google-sub-123').digest('hex');
  await store.putSession(rawSessionId, {
    profileId: rec1.profile.id,
    authProvider: 'google',
    googleSubHash: expectedSubHash,
    googleAudience: 'client-123.apps.googleusercontent.com',
    googleVerifiedAt: now,
    bindingMac: 'mac-abc-123',
    createdAt: now,
    expiresAt: now + 60_000,
  });
  assert.ok(!mock.seenUrls.some((u) => u.includes(rawSessionId)));
  assert.ok(mock.seenUrls.some((u) => u.includes(expectedHash)));
  assert.deepEqual(await store.getSession(rawSessionId), {
    profileId: rec1.profile.id,
    authProvider: 'google',
    googleSubHash: expectedSubHash,
    googleAudience: 'client-123.apps.googleusercontent.com',
    googleVerifiedAt: now,
    bindingMac: 'mac-abc-123',
    createdAt: now,
    expiresAt: now + 60_000,
  });

  // Atomic Play ID claim & conflict prevention
  assert.equal((await store.claimPlayId('play_999', rec1.profile.id)).ok, true);
  assert.equal((await store.claimPlayId('play_999', rec1.profile.id)).ok, true); // idempotent for owner
  const steal = await store.claimPlayId('play_999', 'google_other_user_id_00000000');
  assert.equal(steal.ok, false);
  assert.equal(steal.conflict, true);

  // Release only works for owner
  await store.releasePlayId('play_999', 'google_other_user_id_00000000');
  assert.equal((await store.claimPlayId('play_999', 'google_other_user_id_00000000')).ok, false);
  await store.releasePlayId('play_999', rec1.profile.id);
  assert.equal((await store.claimPlayId('play_999', 'google_other_user_id_00000000')).ok, true);

  // Revoke other sessions while preserving the active session
  const secondSessionId = 'second-active-session-token-789012';
  await store.putSession(secondSessionId, {
    profileId: rec1.profile.id,
    createdAt: now,
    expiresAt: now + 60_000,
  });
  const revoked = await store.deleteOtherSessionsForProfile(rec1.profile.id, secondSessionId);
  assert.equal(revoked, 1);
  assert.equal(await store.getSession(rawSessionId), null);
  assert.equal((await store.getSession(secondSessionId)).profileId, rec1.profile.id);

  // Delete all sessions for profile & delete user
  await store.deleteSessionsForProfile(rec1.profile.id);
  assert.equal(await store.getSession(secondSessionId), null);
  await store.deleteUser(rec1.profile.id);
  assert.equal(await store.getUser(rec1.profile.id), null);

  // Metadata token refreshes after TTL expires
  now += 4000 * 1000;
  await store.getUser('nonexistent');
  assert.equal(mock.getMetadataTokenCalls(), 2);

  // Player behavior persistence on Firestore adapter
  const mem = { handsObserved: 4, passStrongCount: 2, mauerWinsAsPartner: 1 };
  await store.putPlayerBehavior(rec1.profile.id, mem);
  const loadedBehavior = await store.getPlayerBehavior(rec1.profile.id);
  assert.equal(loadedBehavior.memory.handsObserved, 4);
  assert.equal(loadedBehavior.memory.mauerWinsAsPartner, 1);
  await store.deletePlayerBehavior(rec1.profile.id);
  assert.equal(await store.getPlayerBehavior(rec1.profile.id), null);
});

test('memory and file stores satisfy the same async contract and isolate hashed sessions', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheepshead-store-test-'));
  try {
    for (const store of [createMemoryStore(), createFileStore(tmpDir)]) {
      const id = 'google_aaaabbbbccccddddeeeeffff';
      await store.putUser(id, {
        profile: { id, displayName: 'Klara', syncVersion: 1, linkedAccounts: [], stats: {} },
        settings: { deckStyle: 'classic' },
        activeMatch: null,
        updatedAt: 100,
      });
      assert.equal((await store.getUser(id)).profile.displayName, 'Klara');
      const conflict = await store.putUser(
        id,
        {
          profile: { id, displayName: 'Old', syncVersion: 2, linkedAccounts: [], stats: {} },
          settings: null,
          activeMatch: null,
          updatedAt: 200,
        },
        { expectedSyncVersion: 99 },
      );
      assert.equal(conflict.ok, false);
      assert.equal(conflict.conflict, true);

      const subHash = crypto.createHash('sha256').update('google-sub-klara').digest('hex');
      const fullSess = {
        profileId: id,
        authProvider: 'google',
        googleSubHash: subHash,
        googleAudience: 'client-123.apps.googleusercontent.com',
        googleVerifiedAt: 1,
        bindingMac: 'mac-klara',
        createdAt: 1,
        expiresAt: 999999,
      };
      await store.putSession('sid-1', fullSess);
      await store.putSession('sid-2', { ...fullSess, createdAt: 2 });
      assert.deepEqual(await store.getSession('sid-1'), fullSess);
      assert.equal(await store.deleteOtherSessionsForProfile(id, 'sid-2'), 1);
      assert.equal(await store.getSession('sid-1'), null);
      assert.equal((await store.getSession('sid-2')).profileId, id);
      await store.deleteSessionsForProfile(id);
      assert.equal(await store.getSession('sid-2'), null);

      assert.equal((await store.claimPlayId('pid-1', id)).ok, true);
      assert.equal((await store.claimPlayId('pid-1', 'other')).conflict, true);
      await store.releasePlayId('pid-1', id);
      assert.equal((await store.claimPlayId('pid-1', 'other')).ok, true);

      // Player behavior persistence contract
      assert.equal(await store.getPlayerBehavior(id), null);
      await store.putPlayerBehavior(id, { handsObserved: 7, picks: 3, thinPicks: 2 });
      const beh = await store.getPlayerBehavior(id);
      assert.equal(beh.memory.handsObserved, 7);
      assert.equal(beh.memory.thinPicks, 2);
      await store.deletePlayerBehavior(id);
      assert.equal(await store.getPlayerBehavior(id), null);

      // Readiness check succeeds on memory and file stores
      const ready = await store.checkReady();
      assert.equal(ready.ok, true);
      assert.equal(ready.backend, store.backend);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Firestore checkReady treats 200 and 404 as healthy and fails on auth/server errors', async () => {
  const mock = makeMockFirestoreFetch();
  const okStore = createFirestoreStore({
    projectId: 'the-sheepshead-fold',
    fetchImpl: mock.fetchImpl,
  });
  assert.deepEqual(await okStore.checkReady(), { ok: true, backend: 'firestore' });
  const probeUrl = mock.seenUrls.find((u) => u.includes('/documents/profiles/'));
  assert.ok(probeUrl, 'Expected readiness check to query profiles collection');
  const probeDocId = decodeURIComponent(probeUrl.split('/documents/profiles/')[1]);
  assert.equal(/^__.*__$/.test(probeDocId), false, 'Readiness probe doc ID must not use reserved __.*__ pattern');

  const deniedStore = createFirestoreStore({
    projectId: 'the-sheepshead-fold',
    fetchImpl: async (url) => {
      if (String(url).startsWith('http://metadata.google.internal/')) {
        return new Response(JSON.stringify({ access_token: 'tok', expires_in: 3600 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: { status: 'PERMISSION_DENIED' } }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });
  const denied = await deniedStore.checkReady();
  assert.equal(denied.ok, false);
  assert.equal(denied.backend, 'firestore');
  assert.match(denied.error, /403/);

  const missingDbStore = createFirestoreStore({
    projectId: 'the-sheepshead-fold',
    fetchImpl: async (url) => {
      if (String(url).startsWith('http://metadata.google.internal/')) {
        return new Response(JSON.stringify({ access_token: 'tok', expires_in: 3600 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({ error: { code: 404, status: 'NOT_FOUND', message: 'The database (default) does not exist for project foo.' } }),
        { status: 404, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });
  const missingDb = await missingDbStore.checkReady();
  assert.equal(missingDb.ok, false);
  assert.match(missingDb.error, /does not exist/i);
});

test('file and Firestore stores cover room CRUD, concurrency conflicts, listRoomsForProfile, and resolveGcpProjectId', async () => {
  const { resolveGcpProjectId } = await import('../firestoreStore.mjs');

  // resolveGcpProjectId: env var, metadata fallback, and error fallback
  const prevProj = process.env.GOOGLE_CLOUD_PROJECT;
  try {
    process.env.GOOGLE_CLOUD_PROJECT = 'env-test-project';
    assert.equal(await resolveGcpProjectId(async () => new Response('nope', { status: 500 })), 'env-test-project');
    delete process.env.GOOGLE_CLOUD_PROJECT;
    const prevGcp = process.env.GCP_PROJECT;
    delete process.env.GCP_PROJECT;
    try {
      assert.equal(
        await resolveGcpProjectId(async () => new Response('meta-proj-id', { status: 200 })),
        'meta-proj-id',
      );
      assert.equal(
        await resolveGcpProjectId(async () => {
          throw new Error('offline');
        }),
        '',
      );
    } finally {
      if (prevGcp !== undefined) process.env.GCP_PROJECT = prevGcp;
    }
  } finally {
    if (prevProj !== undefined) process.env.GOOGLE_CLOUD_PROJECT = prevProj;
    else delete process.env.GOOGLE_CLOUD_PROJECT;
  }

  // File store room CRUD & optimistic concurrency & listRoomsForProfile
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheepshead-room-store-test-'));
  try {
    const fileStore = createFileStore(tmpDir);
    const room1 = {
      roomCode: 'ABCDEFGHJK',
      version: 1,
      status: 'waiting',
      hostSeat: 0,
      expiresAt: Date.now() + 60_000,
      updatedAt: 1000,
      memberProfileIds: ['p-alice', 'p-bob'],
      seats: [
        { seat: 0, seatType: 'remote-human', profileId: 'p-alice', displayName: 'Alice' },
        { seat: 1, seatType: 'remote-human', profileId: 'p-bob', displayName: 'Bob' },
      ],
    };
    const rPut1 = await fileStore.putRoom(room1.roomCode, room1, { createOnly: true });
    assert.equal(rPut1.ok, true);
    assert.equal((await fileStore.putRoom(room1.roomCode, room1, { createOnly: true })).conflict, true);
    assert.equal((await fileStore.getRoom(room1.roomCode)).room.roomCode, room1.roomCode);

    const rPut2 = await fileStore.putRoom(
      room1.roomCode,
      { ...room1, version: 2, updatedAt: 2000 },
      { expectedVersion: 1, updateTime: rPut1.updateTime },
    );
    assert.equal(rPut2.ok, true);
    assert.equal(
      (await fileStore.putRoom(room1.roomCode, { ...room1, version: 3, updatedAt: 3000 }, { expectedVersion: 1 })).conflict,
      true,
    );
    assert.equal(
      (await fileStore.putRoom(room1.roomCode, { ...room1, version: 3, updatedAt: 3000 }, { updateTime: rPut1.updateTime })).conflict,
      true,
    );
    const aliceRooms = await fileStore.listRoomsForProfile('p-alice');
    assert.equal(aliceRooms.length, 1);
    assert.equal(aliceRooms[0].roomCode, room1.roomCode);
    assert.equal((await fileStore.listRoomsForProfile('p-stranger')).length, 0);
    await fileStore.deleteRoom(room1.roomCode);
    assert.equal(await fileStore.getRoom(room1.roomCode), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Firestore store room CRUD, optimistic concurrency, and deleteRoom
  const mock = makeMockFirestoreFetch();
  const fsStore = createFirestoreStore({
    projectId: 'the-sheepshead-fold',
    fetchImpl: mock.fetchImpl,
  });
  const room = {
    roomCode: 'MNPQRSTVWX',
    version: 1,
    status: 'waiting',
    hostSeat: 0,
    expiresAt: Date.now() + 60_000,
    updatedAt: 5000,
    memberProfileIds: ['p-alice'],
    seats: [{ seat: 0, seatType: 'remote-human', profileId: 'p-alice', displayName: 'Alice' }],
  };
  const fp1 = await fsStore.putRoom(room.roomCode, room, { createOnly: true });
  assert.equal(fp1.ok, true);
  assert.equal((await fsStore.putRoom(room.roomCode, room, { createOnly: true })).conflict, true);
  const loadedRoom = await fsStore.getRoom(room.roomCode);
  assert.equal(loadedRoom.room.roomCode, room.roomCode);
  const fp2 = await fsStore.putRoom(room.roomCode, { ...room, version: 2, updatedAt: 6000 }, { updateTime: fp1.updateTime });
  assert.equal(fp2.ok, true);
  const fConflict = await fsStore.putRoom(room.roomCode, { ...room, version: 3, updatedAt: 7000 }, { updateTime: fp1.updateTime });
  assert.equal(fConflict.ok, false);
  assert.equal(fConflict.conflict, true);
  await fsStore.deleteRoom(room.roomCode);
  assert.equal(await fsStore.getRoom(room.roomCode), null);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AUTHJS_FRESH_START_VERSION,
  ensureAuthJsFreshStart,
  SCHEMA_DOC_ID,
  SYSTEM_META_COLLECTION,
} from '../firestoreReset.mjs';

function makeFakeFirestore(initialCollections = [], initialMarker = null) {
  const cols = new Set(initialCollections);
  const deleted = [];
  const metaDocs = new Map();
  if (initialMarker) {
    metaDocs.set(SCHEMA_DOC_ID, initialMarker);
  }
  return {
    deleted,
    metaDocs,
    collection(name) {
      return {
        id: name,
        doc(docId) {
          return {
            async get() {
              const data = name === SYSTEM_META_COLLECTION ? metaDocs.get(docId) : undefined;
              return {
                exists: Boolean(data),
                data: () => data,
              };
            },
            async set(payload) {
              if (name === SYSTEM_META_COLLECTION) {
                metaDocs.set(docId, payload);
              }
            },
          };
        },
      };
    },
    async listCollections() {
      return Array.from(cols).map((id) => ({ id }));
    },
    async recursiveDelete(colRef) {
      deleted.push(colRef.id);
      cols.delete(colRef.id);
    },
  };
}

test('ensureAuthJsFreshStart wipes all non-systemMeta collections once and writes version marker', async () => {
  assert.equal(AUTHJS_FRESH_START_VERSION, 'authjs-v2-fresh-start');
  assert.equal(SYSTEM_META_COLLECTION, 'systemMeta');
  assert.equal(SCHEMA_DOC_ID, 'authjs_schema_version');

  const logs = [];
  const logger = { info: (event, message, meta) => logs.push({ event, message, meta }) };
  const db = makeFakeFirestore(['profiles', 'sessions', 'rooms', 'playIdIndex', 'playerBehaviors', SYSTEM_META_COLLECTION]);

  const first = await ensureAuthJsFreshStart(db, {
    logger,
    nowFn: () => '2026-12-30T12:00:00.000Z',
  });
  assert.equal(first.wiped, true);
  assert.equal(first.alreadyCurrent, false);
  assert.deepEqual(
    first.clearedCollections.sort(),
    ['playerBehaviors', 'playIdIndex', 'profiles', 'rooms', 'sessions'].sort(),
  );
  assert.equal(first.clearedAt, '2026-12-30T12:00:00.000Z');
  assert.equal(db.deleted.includes(SYSTEM_META_COLLECTION), false);
  assert.equal(db.metaDocs.get(SCHEMA_DOC_ID)?.version, AUTHJS_FRESH_START_VERSION);
  assert.equal(db.metaDocs.get(SCHEMA_DOC_ID)?.authEngine, 'authjs');
  assert.equal(logs[0].event, 'db_fresh_start_completed');
  assert.match(logs[0].message, /Cleared 5 Firestore collection/);
  assert.equal(logs[0].meta.context.version, AUTHJS_FRESH_START_VERSION);
  assert.equal(logs[0].meta.context.clearedAt, '2026-12-30T12:00:00.000Z');
  assert.equal(logs[0].meta.context.clearedCollections.length, 5);

  // Second boot skips wipe completely
  const second = await ensureAuthJsFreshStart(db, { logger });
  assert.equal(second.wiped, false);
  assert.equal(second.alreadyCurrent, true);
  assert.deepEqual(second.clearedCollections, []);
  assert.equal(logs[1].event, 'db_fresh_start_skipped');
  assert.match(logs[1].message, /authjs-v2-fresh-start/);
  assert.equal(logs[1].meta.context.version, AUTHJS_FRESH_START_VERSION);

  // Outdated version marker still triggers wipe and skips blank collection ids
  const outdatedDb = makeFakeFirestore(['legacy', '   '], { version: 'authjs-v1-old' });
  const upgraded = await ensureAuthJsFreshStart(outdatedDb);
  assert.equal(upgraded.wiped, true);
  assert.deepEqual(upgraded.clearedCollections, ['legacy']);
  assert.match(upgraded.clearedAt, /^\d{4}-\d{2}-\d{2}T/);
});

test('ensureAuthJsFreshStart supports force=true and fails closed on Firestore errors', async () => {
  const db = makeFakeFirestore(['users', 'sessions'], { version: AUTHJS_FRESH_START_VERSION });
  const forced = await ensureAuthJsFreshStart(db, { force: true });
  assert.equal(forced.wiped, true);
  assert.deepEqual(forced.clearedCollections.sort(), ['sessions', 'users']);

  const brokenDb = {
    collection: () => ({ doc: () => ({ get: async () => { throw new Error('IAM denied'); } }) }),
    listCollections: async () => [],
    recursiveDelete: async () => {},
  };
  await assert.rejects(() => ensureAuthJsFreshStart(brokenDb), /IAM denied/);
  await assert.rejects(() => ensureAuthJsFreshStart(null), /valid Firestore/);
});

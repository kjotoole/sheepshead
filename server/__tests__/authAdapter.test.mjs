import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Timestamp } from 'firebase-admin/firestore';
import {
  createAuthJsFirestoreAdapter,
  createAuthJsStoreAdapter,
  sha256Hex,
} from '../authAdapter.mjs';
import { createFileStore, createMemoryStore } from '../firestoreStore.mjs';

async function runAdapterContractSuite(adapter) {
  const expires = new Date(Date.now() + 3600_000);
  const created = await adapter.createUser({
    name: 'Alice',
    email: 'Alice@Example.com',
    emailVerified: new Date('2026-01-01T00:00:00Z'),
    image: 'https://lh3.googleusercontent.com/photo.jpg',
  });
  assert.ok(created.id);
  assert.equal(created.email, 'alice@example.com');

  const byId = await adapter.getUser(created.id);
  assert.equal(byId?.name, 'Alice');
  const byEmail = await adapter.getUserByEmail('ALICE@example.com');
  assert.equal(byEmail?.id, created.id);
  assert.equal(await adapter.getUser('missing-user-id'), null);
  assert.equal(await adapter.getUserByEmail('nobody@example.com'), null);

  await adapter.linkAccount({
    userId: created.id,
    type: 'oidc',
    provider: 'google',
    providerAccountId: 'google-sub-123',
    scope: 'openid email profile',
  });
  const byAccount = await adapter.getUserByAccount({
    provider: 'google',
    providerAccountId: 'google-sub-123',
  });
  assert.equal(byAccount?.id, created.id);
  assert.equal(
    await adapter.getUserByAccount({ provider: 'apple', providerAccountId: 'nope' }),
    null,
  );

  const accounts = await adapter.listAccountsForUser(created.id);
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0].provider, 'google');
  assert.equal(accounts[0].providerAccountId, 'google-sub-123');

  const updated = await adapter.updateUser({ id: created.id, name: 'Alice Updated' });
  assert.equal(updated.name, 'Alice Updated');

  const s1 = await adapter.createSession({ sessionToken: 'tok-1', userId: created.id, expires });
  const s2 = await adapter.createSession({ sessionToken: 'tok-2', userId: created.id, expires });
  assert.equal(s1.sessionToken, 'tok-1');
  assert.equal(s2.sessionToken, 'tok-2');

  const lookup = await adapter.getSessionAndUser('tok-1');
  assert.equal(lookup?.user.id, created.id);
  assert.equal(lookup?.session.sessionToken, 'tok-1');
  assert.equal(await adapter.getSessionAndUser('missing-tok'), null);

  const nextExpires = new Date(Date.now() + 7200_000);
  const updatedSess = await adapter.updateSession({ sessionToken: 'tok-1', expires: nextExpires });
  assert.equal(updatedSess?.expires.getTime(), nextExpires.getTime());
  assert.equal(await adapter.updateSession({ sessionToken: 'missing-tok', expires: nextExpires }), null);

  const removedOthers = await adapter.deleteOtherSessionsForUser(created.id, 'tok-1');
  assert.equal(removedOthers, 1);
  assert.ok(await adapter.getSessionAndUser('tok-1'));
  assert.equal(await adapter.getSessionAndUser('tok-2'), null);

  await adapter.createVerificationToken({
    identifier: 'alice@example.com',
    token: 'vt-1',
    expires,
  });
  const consumed = await adapter.useVerificationToken({
    identifier: 'alice@example.com',
    token: 'vt-1',
  });
  assert.equal(consumed?.token, 'vt-1');
  assert.equal(
    await adapter.useVerificationToken({ identifier: 'alice@example.com', token: 'vt-1' }),
    null,
  );

  await adapter.unlinkAccount({ provider: 'google', providerAccountId: 'google-sub-123' });
  assert.equal(
    await adapter.getUserByAccount({ provider: 'google', providerAccountId: 'google-sub-123' }),
    null,
  );

  await adapter.linkAccount({
    userId: created.id,
    type: 'oidc',
    provider: 'apple',
    providerAccountId: 'apple-sub-456',
  });
  await adapter.deleteUser(created.id);
  assert.equal(await adapter.getUser(created.id), null);
  assert.equal(await adapter.getSessionAndUser('tok-1'), null);
  assert.deepEqual(await adapter.listAccountsForUser(created.id), []);
}

test('createAuthJsStoreAdapter satisfies Auth.js adapter contract with memory store', async () => {
  const store = createMemoryStore();
  const adapter = createAuthJsStoreAdapter(store);
  await runAdapterContractSuite(adapter);
  const ready = await adapter.checkReady();
  assert.equal(ready.ok, true);
});

test('createAuthJsStoreAdapter satisfies Auth.js adapter contract with file store', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'authjs-file-adapter-'));
  try {
    const store = createFileStore(tmpDir);
    const adapter = createAuthJsStoreAdapter(store);
    await runAdapterContractSuite(adapter);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('createAuthJsFirestoreAdapter wraps official baseAdapter and supports companion ops', async () => {
  const deletedRefs = [];
  const makeSnap = (docs) => ({
    empty: docs.length === 0,
    docs,
  });
  const fakeDb = {
    collection(name) {
      return {
        doc() {
          return {
            async get() {
              return { exists: true, data: () => ({ version: 'authjs-v2-fresh-start' }) };
            },
          };
        },
        where(field, _op, value) {
          assert.equal(field, 'userId');
          assert.equal(value, 'user-1');
          return {
            async get() {
              if (name === 'accounts') {
                return makeSnap([
                  {
                    ref: { id: 'acc-1', col: 'accounts' },
                    data: () => ({
                      provider: 'google',
                      providerAccountId: 'g-1',
                      scope: 'openid email',
                    }),
                  },
                  {
                    ref: { id: 'acc-2', col: 'accounts' },
                    data: () => ({
                      provider: 'apple',
                      providerAccountId: 'a-1',
                    }),
                  },
                ]);
              }
              return makeSnap([
                {
                  ref: { id: 's-1', col: 'sessions' },
                  data: () => ({ sessionToken: 'keep-tok', userId: 'user-1' }),
                },
                {
                  ref: { id: 's-2', col: 'sessions' },
                  data: () => ({ sessionToken: 'drop-tok', userId: 'user-1' }),
                },
              ]);
            },
          };
        },
      };
    },
    batch() {
      const pending = [];
      return {
        delete(ref) {
          pending.push(ref);
        },
        async commit() {
          deletedRefs.push(...pending);
        },
      };
    },
  };

  const baseAdapter = {
    async createUser(u) { return u; },
    async getUser() { return null; },
  };
  const adapter = createAuthJsFirestoreAdapter(fakeDb, { baseAdapter });
  assert.equal(adapter.backend, 'firestore');

  const accounts = await adapter.listAccountsForUser('user-1');
  assert.equal(accounts.length, 2);
  assert.equal(accounts[0].provider, 'google');
  assert.equal(accounts[1].provider, 'apple');

  const removedOthers = await adapter.deleteOtherSessionsForUser('user-1', 'keep-tok');
  assert.equal(removedOthers, 1);
  assert.equal(deletedRefs[0].id, 's-2');

  const removedAllSessions = await adapter.deleteSessionsForUser('user-1');
  assert.equal(removedAllSessions, 2);

  const removedAllAccounts = await adapter.deleteAccountsForUser('user-1');
  assert.equal(removedAllAccounts, 2);

  const ready = await adapter.checkReady();
  assert.equal(ready.ok, true);
  assert.equal(ready.backend, 'firestore');

  assert.deepEqual(await adapter.listAccountsForUser(''), []);
  assert.equal(await adapter.deleteSessionsForUser(''), 0);
  assert.equal(await adapter.deleteOtherSessionsForUser('', 'tok'), 0);
  assert.equal(await adapter.deleteAccountsForUser(''), 0);
});

test('createAuthJsFirestoreAdapter strips OAuth provider tokens and hashes session & verification tokens with TTL expireAt', async () => {
  const collections = new Map();
  const getColMap = (name) => {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name);
  };

  let autoSeq = 0;
  const fakeDb = {
    collection(name) {
      const colMap = getColMap(name);
      const makeDocRef = (id) => ({
        id,
        col: name,
        async get() {
          const exists = colMap.has(id);
          const stored = colMap.get(id);
          return {
            id,
            exists,
            ref: makeDocRef(id),
            data: () => (exists ? { ...stored } : undefined),
          };
        },
        async set(payload, opts) {
          if (opts?.merge && colMap.has(id)) {
            colMap.set(id, { ...colMap.get(id), ...payload });
          } else {
            colMap.set(id, { ...payload });
          }
        },
        async delete() {
          colMap.delete(id);
        },
      });

      return {
        doc(id = `doc-${++autoSeq}`) {
          return makeDocRef(id);
        },
        async add(payload) {
          const id = `auto-${++autoSeq}`;
          colMap.set(id, { ...payload });
          return makeDocRef(id);
        },
        where(field, _op, value) {
          return {
            async get() {
              const docs = [];
              for (const [id, data] of colMap.entries()) {
                if (data?.[field] === value) {
                  docs.push({
                    id,
                    exists: true,
                    ref: makeDocRef(id),
                    data: () => ({ ...data }),
                  });
                }
              }
              return { empty: docs.length === 0, docs };
            },
          };
        },
      };
    },
    batch() {
      const ops = [];
      return {
        delete(ref) {
          ops.push(() => getColMap(ref.col).delete(ref.id));
        },
        async commit() {
          for (const op of ops) op();
        },
      };
    },
  };

  const linkedPayloads = [];
  const users = new Map([
    [
      'user-42',
      {
        id: 'user-42',
        name: 'Greta',
        email: 'greta@example.com',
        emailVerified: new Date('2026-02-01T00:00:00Z'),
        image: null,
      },
    ],
  ]);

  const baseAdapter = {
    async getUser(id) {
      return users.get(id) ?? null;
    },
    async linkAccount(acct) {
      linkedPayloads.push(acct);
      await fakeDb.collection('accounts').add(acct);
      return acct;
    },
  };

  const adapter = createAuthJsFirestoreAdapter(fakeDb, { baseAdapter });

  // 1. Third-party OAuth tokens (access_token, refresh_token, id_token, session_state) are stripped
  const linked = await adapter.linkAccount({
    userId: 'user-42',
    type: 'oidc',
    provider: 'google',
    providerAccountId: 'google-sub-42',
    scope: 'openid email profile',
    token_type: 'Bearer',
    expires_at: 1893456000,
    access_token: 'ya29.SUPER_SECRET_ACCESS_TOKEN',
    refresh_token: '1//SUPER_SECRET_REFRESH_TOKEN',
    id_token: 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.SECRET.SIG',
    session_state: 'secret-session-state',
  });
  assert.equal(linkedPayloads.length, 1);
  assert.equal('access_token' in linkedPayloads[0], false);
  assert.equal('refresh_token' in linkedPayloads[0], false);
  assert.equal('id_token' in linkedPayloads[0], false);
  assert.equal('session_state' in linkedPayloads[0], false);
  assert.equal(linked.provider, 'google');
  assert.equal(linked.scope, 'openid email profile');

  // 2. Sessions are keyed & stored strictly as SHA-256 hashes with Firestore TTL expireAt Timestamp
  const rawToken1 = 'plaintext-session-secret-alpha-0123456789';
  const rawToken2 = 'plaintext-session-secret-beta-9876543210';
  const expires = new Date('2026-06-01T12:00:00Z');
  const createdSess = await adapter.createSession({
    sessionToken: rawToken1,
    userId: 'user-42',
    expires,
  });
  await adapter.createSession({
    sessionToken: rawToken2,
    userId: 'user-42',
    expires,
  });
  assert.equal(createdSess.sessionToken, rawToken1);

  const sessionsMap = getColMap('sessions');
  const hash1 = sha256Hex(rawToken1);
  const hash2 = sha256Hex(rawToken2);
  assert.equal(sessionsMap.has(rawToken1), false);
  assert.equal(sessionsMap.has(hash1), true);
  const storedSess1 = sessionsMap.get(hash1);
  assert.equal('sessionToken' in storedSess1, false);
  assert.equal(storedSess1.sessionTokenHash, hash1);
  assert.ok(storedSess1.expires instanceof Timestamp);
  assert.ok(storedSess1.expireAt instanceof Timestamp);
  assert.equal(storedSess1.expireAt.toDate().getTime(), expires.getTime());

  // Lookup, update, and logout-others work seamlessly with raw caller token
  const fetched = await adapter.getSessionAndUser(rawToken1);
  assert.equal(fetched?.user.id, 'user-42');
  assert.equal(fetched?.session.sessionToken, rawToken1);
  assert.equal(fetched?.session.expires.getTime(), expires.getTime());

  const extended = new Date('2026-07-01T12:00:00Z');
  const updated = await adapter.updateSession({ sessionToken: rawToken1, expires: extended });
  assert.equal(updated?.expires.getTime(), extended.getTime());
  assert.equal(sessionsMap.get(hash1).expireAt.toDate().getTime(), extended.getTime());

  const revoked = await adapter.deleteOtherSessionsForUser('user-42', rawToken1);
  assert.equal(revoked, 1);
  assert.equal(sessionsMap.has(hash1), true);
  assert.equal(sessionsMap.has(hash2), false);

  await adapter.deleteSession(rawToken1);
  assert.equal(await adapter.getSessionAndUser(rawToken1), null);

  // 3. Verification tokens are SHA-256 hashed at rest with expireAt Timestamp and single-use deletion
  const rawVt = 'magic-verification-secret-token-xyz';
  await adapter.createVerificationToken({
    identifier: 'greta@example.com',
    token: rawVt,
    expires,
  });
  const vtMap = getColMap('verificationTokens');
  assert.equal(vtMap.size, 1);
  const [vtStored] = vtMap.values();
  assert.equal('token' in vtStored, false);
  assert.equal(vtStored.tokenHash, sha256Hex(rawVt));
  assert.ok(vtStored.expireAt instanceof Timestamp);

  const used = await adapter.useVerificationToken({
    identifier: 'greta@example.com',
    token: rawVt,
  });
  assert.equal(used?.token, rawVt);
  assert.equal(
    await adapter.useVerificationToken({ identifier: 'greta@example.com', token: rawVt }),
    null,
  );
});

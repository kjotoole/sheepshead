import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  createAuthJsFirestoreAdapter,
  createAuthJsStoreAdapter,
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

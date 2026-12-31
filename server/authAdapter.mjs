import crypto from 'node:crypto';
import { FirestoreAdapter } from '@auth/firebase-adapter';
import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { SCHEMA_DOC_ID, SYSTEM_META_COLLECTION } from './firestoreReset.mjs';

const FIRESTORE_BATCH_LIMIT = 400;

export function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

export function sanitizeAccountForStorage(accountInit) {
  return {
    userId: String(accountInit.userId),
    type: String(accountInit.type || 'oidc'),
    provider: String(accountInit.provider),
    providerAccountId: String(accountInit.providerAccountId),
    ...(accountInit.scope ? { scope: String(accountInit.scope) } : {}),
    ...(accountInit.token_type ? { token_type: String(accountInit.token_type) } : {}),
    ...(accountInit.expires_at !== undefined ? { expires_at: accountInit.expires_at } : {}),
  };
}

function fromFirestoreDate(val) {
  if (!val) return null;
  if (val instanceof Timestamp) return val.toDate();
  if (typeof val.toDate === 'function') return toDateOrNull(val.toDate());
  if (typeof val === 'object') {
    const sec =
      typeof val.seconds === 'number'
        ? val.seconds
        : typeof val._seconds === 'number'
          ? val._seconds
          : null;
    if (sec !== null && Number.isFinite(sec)) {
      const nanos =
        typeof val.nanoseconds === 'number'
          ? val.nanoseconds
          : typeof val._nanoseconds === 'number'
            ? val._nanoseconds
            : 0;
      return toDateOrNull(new Date(sec * 1000 + Math.floor(nanos / 1e6)));
    }
  }
  return toDateOrNull(val);
}

/**
 * Initializes Firebase Admin Firestore using Cloud Run Application Default Credentials
 * (no JSON private keys ever stored) or the local Firestore emulator when configured.
 */
export function initFirebaseAdminFirestore(options = {}) {
  const projectId = (
    options.projectId ||
    process.env.FIRESTORE_PROJECT_ID ||
    process.env.GOOGLE_CLOUD_PROJECT ||
    process.env.GCP_PROJECT ||
    ''
  ).trim();
  const databaseId = (options.databaseId || process.env.FIRESTORE_DATABASE_ID || '(default)').trim();
  const emulatorHost = (options.emulatorHost || process.env.FIRESTORE_EMULATOR_HOST || '').trim();
  const appName = options.appName || '[DEFAULT]';

  const existingApps = getApps();
  let app = existingApps.find((a) => a.name === appName) ?? null;

  if (!app) {
    const appConfig = {
      ...(projectId ? { projectId } : {}),
      ...(emulatorHost ? {} : { credential: options.credential ?? applicationDefault() }),
    };
    app = appName === '[DEFAULT]' ? initializeApp(appConfig) : initializeApp(appConfig, appName);
  }

  return databaseId && databaseId !== '(default)' ? getFirestore(app, databaseId) : getFirestore(app);
}

async function deleteDocsInBatches(firestoreDb, docs) {
  let deleted = 0;
  for (let i = 0; i < docs.length; i += FIRESTORE_BATCH_LIMIT) {
    const chunk = docs.slice(i, i + FIRESTORE_BATCH_LIMIT);
    const batch = firestoreDb.batch();
    for (const docSnap of chunk) {
      batch.delete(docSnap.ref);
      deleted += 1;
    }
    await batch.commit();
  }
  return deleted;
}

/**
 * Wraps the official `@auth/firebase-adapter` `FirestoreAdapter` (managing standard
 * Auth.js collections `users`, `accounts`, `sessions`, `verification_tokens`) and adds
 * server-side companion helpers for multi-device session revocation, linked-provider
 * enumeration, account erasure, and readiness probing.
 */
export function createAuthJsFirestoreAdapter(firestoreDb, options = {}) {
  const baseAdapter =
    options.baseAdapter ??
    FirestoreAdapter(firestoreDb);

  const accountsCol = firestoreDb.collection('accounts');
  const sessionsCol = firestoreDb.collection('sessions');
  const verificationTokensCol = firestoreDb.collection('verificationTokens');
  const metaDocRef = firestoreDb.collection(SYSTEM_META_COLLECTION).doc(SCHEMA_DOC_ID);

  return {
    ...baseAdapter,
    backend: 'firestore',

    async linkAccount(accountInit) {
      const sanitized = sanitizeAccountForStorage(accountInit);
      if (typeof baseAdapter.linkAccount === 'function') {
        return baseAdapter.linkAccount(sanitized);
      }
      await accountsCol.add(sanitized);
      return structuredClone(sanitized);
    },

    async createSession(sessionInit) {
      const rawToken = String(sessionInit.sessionToken);
      const tokenHash = sha256Hex(rawToken);
      const userId = String(sessionInit.userId);
      const expiresDate =
        toDateOrNull(sessionInit.expires) ?? new Date(Date.now() + 30 * 86400_000);
      const expiresTs = Timestamp.fromDate(expiresDate);
      await sessionsCol.doc(tokenHash).set({
        sessionTokenHash: tokenHash,
        userId,
        expires: expiresTs,
        expireAt: expiresTs,
      });
      return {
        sessionToken: rawToken,
        userId,
        expires: expiresDate,
      };
    },

    async getSessionAndUser(sessionToken) {
      if (typeof sessionToken !== 'string' || !sessionToken) return null;
      const tokenHash = sha256Hex(sessionToken);
      const snap = await sessionsCol.doc(tokenHash).get();
      if (!snap?.exists) return null;
      const data = snap.data() || {};
      if (!data.userId) return null;
      const expiresDate = fromFirestoreDate(data.expires) ?? new Date(0);
      const user = await baseAdapter.getUser(String(data.userId));
      if (!user) return null;
      return {
        session: {
          sessionToken,
          userId: String(data.userId),
          expires: expiresDate,
        },
        user,
      };
    },

    async updateSession(partialSession) {
      if (!partialSession?.sessionToken) return null;
      const rawToken = String(partialSession.sessionToken);
      const tokenHash = sha256Hex(rawToken);
      const docRef = sessionsCol.doc(tokenHash);
      const snap = await docRef.get();
      if (!snap?.exists) return null;
      const existing = snap.data() || {};
      const nextUserId =
        partialSession.userId !== undefined
          ? String(partialSession.userId)
          : String(existing.userId);
      const nextExpires =
        partialSession.expires !== undefined
          ? (toDateOrNull(partialSession.expires) ?? new Date(0))
          : (fromFirestoreDate(existing.expires) ?? new Date(0));
      const expiresTs = Timestamp.fromDate(nextExpires);
      await docRef.set(
        {
          sessionTokenHash: tokenHash,
          userId: nextUserId,
          expires: expiresTs,
          expireAt: expiresTs,
        },
        { merge: true },
      );
      return {
        sessionToken: rawToken,
        userId: nextUserId,
        expires: nextExpires,
      };
    },

    async deleteSession(sessionToken) {
      if (typeof sessionToken !== 'string' || !sessionToken) return;
      const tokenHash = sha256Hex(sessionToken);
      await sessionsCol.doc(tokenHash).delete();
    },

    async createVerificationToken(verificationToken) {
      const identifier = String(verificationToken.identifier);
      const rawToken = String(verificationToken.token);
      const tokenHash = sha256Hex(rawToken);
      const docId = sha256Hex(`${identifier}|${rawToken}`);
      const expiresDate = toDateOrNull(verificationToken.expires) ?? new Date(0);
      const expiresTs = Timestamp.fromDate(expiresDate);
      await verificationTokensCol.doc(docId).set({
        identifier,
        tokenHash,
        expires: expiresTs,
        expireAt: expiresTs,
      });
      return {
        identifier,
        token: rawToken,
        expires: expiresDate,
      };
    },

    async useVerificationToken({ identifier, token }) {
      if (typeof identifier !== 'string' || !identifier || typeof token !== 'string' || !token) {
        return null;
      }
      const docId = sha256Hex(`${identifier}|${token}`);
      const docRef = verificationTokensCol.doc(docId);
      const snap = await docRef.get();
      if (!snap?.exists) return null;
      const data = snap.data() || {};
      await docRef.delete();
      return {
        identifier: String(data.identifier || identifier),
        token: String(token),
        expires: fromFirestoreDate(data.expires) ?? new Date(0),
      };
    },

    async listAccountsForUser(userId) {
      if (typeof userId !== 'string' || !userId) return [];
      const snap = await accountsCol.where('userId', '==', userId).get();
      return snap.docs.map((docSnap) => {
        const data = docSnap.data() || {};
        return {
          provider: String(data.provider || ''),
          providerAccountId: String(data.providerAccountId || ''),
          scope: typeof data.scope === 'string' ? data.scope : undefined,
        };
      }).filter((acct) => acct.provider && acct.providerAccountId);
    },

    async deleteSessionsForUser(userId) {
      if (typeof userId !== 'string' || !userId) return 0;
      const snap = await sessionsCol.where('userId', '==', userId).get();
      if (snap.empty) return 0;
      return deleteDocsInBatches(firestoreDb, snap.docs);
    },

    async deleteOtherSessionsForUser(userId, keepSessionToken) {
      if (typeof userId !== 'string' || !userId) return 0;
      const snap = await sessionsCol.where('userId', '==', userId).get();
      if (snap.empty) return 0;
      const keepHash = keepSessionToken ? sha256Hex(keepSessionToken) : '';
      const toDelete = snap.docs.filter((docSnap) => {
        if (!keepHash) return true;
        const data = docSnap.data() || {};
        const docId = docSnap.id || docSnap.ref?.id || '';
        if (typeof data.sessionTokenHash === 'string' && data.sessionTokenHash) {
          return data.sessionTokenHash !== keepHash;
        }
        if (docId === keepHash) return false;
        if (typeof data.sessionToken === 'string' && data.sessionToken) {
          return data.sessionToken !== keepSessionToken && sha256Hex(data.sessionToken) !== keepHash;
        }
        return true;
      });
      if (toDelete.length === 0) return 0;
      return deleteDocsInBatches(firestoreDb, toDelete);
    },

    async deleteAccountsForUser(userId) {
      if (typeof userId !== 'string' || !userId) return 0;
      const snap = await accountsCol.where('userId', '==', userId).get();
      if (snap.empty) return 0;
      return deleteDocsInBatches(firestoreDb, snap.docs);
    },

    async checkReady() {
      try {
        await metaDocRef.get();
        return { ok: true, backend: 'firestore' };
      } catch (err) {
        return {
          ok: false,
          backend: 'firestore',
          error: err?.message || 'Auth.js Firestore adapter readiness check failed',
        };
      }
    },
  };
}

function toDateOrNull(val) {
  if (!val) return null;
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val;
  const parsed = new Date(val);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function cloneAdapterUser(raw) {
  if (!raw) return null;
  return {
    id: String(raw.id),
    name: raw.name ?? null,
    email: raw.email ?? null,
    emailVerified: toDateOrNull(raw.emailVerified),
    image: raw.image ?? null,
  };
}

function cloneAdapterSession(raw) {
  if (!raw) return null;
  return {
    sessionToken: String(raw.sessionToken),
    userId: String(raw.userId),
    expires: toDateOrNull(raw.expires) ?? new Date(0),
  };
}

/**
 * Spec-compliant `@auth/core/adapters` `Adapter` backed by the repo's local
 * `memory` or `file` store (used in unit tests, local dev without GCP, and E2E).
 */
export function createAuthJsStoreAdapter(store) {
  if (!store || typeof store.getAuthUser !== 'function') {
    throw new Error('createAuthJsStoreAdapter requires a store with Auth.js table methods');
  }

  return {
    backend: store.backend || 'memory',

    async createUser(userInit) {
      const id =
        typeof userInit.id === 'string' && userInit.id.trim()
          ? userInit.id.trim()
          : crypto.randomUUID();
      const record = {
        id,
        name: userInit.name ?? null,
        email: typeof userInit.email === 'string' ? userInit.email.toLowerCase() : (userInit.email ?? null),
        emailVerified: userInit.emailVerified ? toDateOrNull(userInit.emailVerified)?.toISOString() ?? null : null,
        image: userInit.image ?? null,
      };
      await store.putAuthUser(record);
      return cloneAdapterUser(record);
    },

    async getUser(id) {
      if (typeof id !== 'string' || !id) return null;
      return cloneAdapterUser(await store.getAuthUser(id));
    },

    async getUserByEmail(email) {
      if (typeof email !== 'string' || !email) return null;
      return cloneAdapterUser(await store.getAuthUserByEmail(email.toLowerCase()));
    },

    async getUserByAccount({ provider, providerAccountId }) {
      const account = await store.getAuthAccount(provider, providerAccountId);
      if (!account) return null;
      return cloneAdapterUser(await store.getAuthUser(account.userId));
    },

    async updateUser(partialUser) {
      if (!partialUser?.id) throw new Error('[updateUser] Missing id');
      const existing = await store.getAuthUser(partialUser.id);
      if (!existing) throw new Error('[updateUser] User not found');
      const updated = {
        ...existing,
        ...(partialUser.name !== undefined ? { name: partialUser.name } : {}),
        ...(partialUser.email !== undefined
          ? { email: typeof partialUser.email === 'string' ? partialUser.email.toLowerCase() : null }
          : {}),
        ...(partialUser.emailVerified !== undefined
          ? { emailVerified: partialUser.emailVerified ? toDateOrNull(partialUser.emailVerified)?.toISOString() ?? null : null }
          : {}),
        ...(partialUser.image !== undefined ? { image: partialUser.image } : {}),
      };
      await store.putAuthUser(updated);
      return cloneAdapterUser(updated);
    },

    async deleteUser(userId) {
      if (typeof userId !== 'string' || !userId) return;
      await store.deleteAuthSessionsForUser(userId);
      await store.deleteAuthAccountsForUser(userId);
      await store.deleteAuthUser(userId);
    },

    async linkAccount(accountInit) {
      const stored = sanitizeAccountForStorage(accountInit);
      await store.putAuthAccount(stored);
      return structuredClone(stored);
    },

    async unlinkAccount({ provider, providerAccountId }) {
      await store.deleteAuthAccount(provider, providerAccountId);
    },

    async createSession(sessionInit) {
      const expiresDate = toDateOrNull(sessionInit.expires) ?? new Date(Date.now() + 30 * 86400_000);
      const stored = {
        sessionToken: String(sessionInit.sessionToken),
        userId: String(sessionInit.userId),
        expires: expiresDate.toISOString(),
      };
      await store.putAuthSession(stored);
      return cloneAdapterSession(stored);
    },

    async getSessionAndUser(sessionToken) {
      if (typeof sessionToken !== 'string' || !sessionToken) return null;
      const sessionRaw = await store.getAuthSession(sessionToken);
      if (!sessionRaw) return null;
      const userRaw = await store.getAuthUser(sessionRaw.userId);
      if (!userRaw) return null;
      return {
        session: cloneAdapterSession(sessionRaw),
        user: cloneAdapterUser(userRaw),
      };
    },

    async updateSession(partialSession) {
      if (!partialSession?.sessionToken) return null;
      const existing = await store.getAuthSession(partialSession.sessionToken);
      if (!existing) return null;
      const updated = {
        ...existing,
        ...(partialSession.userId !== undefined ? { userId: String(partialSession.userId) } : {}),
        ...(partialSession.expires !== undefined
          ? { expires: (toDateOrNull(partialSession.expires) ?? new Date(0)).toISOString() }
          : {}),
      };
      await store.putAuthSession(updated);
      return cloneAdapterSession(updated);
    },

    async deleteSession(sessionToken) {
      if (typeof sessionToken !== 'string' || !sessionToken) return;
      await store.deleteAuthSession(sessionToken);
    },

    async createVerificationToken(verificationToken) {
      const stored = {
        identifier: String(verificationToken.identifier),
        token: String(verificationToken.token),
        expires: (toDateOrNull(verificationToken.expires) ?? new Date(0)).toISOString(),
      };
      await store.putAuthVerificationToken(stored);
      return {
        ...stored,
        expires: toDateOrNull(stored.expires),
      };
    },

    async useVerificationToken({ identifier, token }) {
      const consumed = await store.consumeAuthVerificationToken(identifier, token);
      if (!consumed) return null;
      return {
        identifier: consumed.identifier,
        token: consumed.token,
        expires: toDateOrNull(consumed.expires),
      };
    },

    async listAccountsForUser(userId) {
      const list = await store.listAuthAccountsForUser(userId);
      return list.map((a) => ({
        provider: String(a.provider),
        providerAccountId: String(a.providerAccountId),
        scope: typeof a.scope === 'string' ? a.scope : undefined,
      }));
    },

    async deleteSessionsForUser(userId) {
      return store.deleteAuthSessionsForUser(userId);
    },

    async deleteOtherSessionsForUser(userId, keepSessionToken) {
      return store.deleteAuthOtherSessionsForUser(userId, keepSessionToken);
    },

    async deleteAccountsForUser(userId) {
      return store.deleteAuthAccountsForUser(userId);
    },

    async checkReady() {
      return typeof store.checkReady === 'function'
        ? store.checkReady()
        : { ok: true, backend: store.backend || 'memory' };
    },
  };
}

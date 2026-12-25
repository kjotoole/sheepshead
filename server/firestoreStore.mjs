import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const METADATA_TOKEN_URL =
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';
const METADATA_PROJECT_ID_URL =
  'http://metadata.google.internal/computeMetadata/v1/project/project-id';

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

function encodeStringField(str) {
  return { stringValue: String(str) };
}

function encodeIntField(num) {
  return { integerValue: String(Math.trunc(Number(num) || 0)) };
}

function encodeNullableJsonField(val) {
  if (val === null || val === undefined) return { nullValue: null };
  return { stringValue: JSON.stringify(val) };
}

function decodeStringField(field) {
  return field && typeof field.stringValue === 'string' ? field.stringValue : null;
}

function decodeIntField(field, fallback = 0) {
  if (!field) return fallback;
  if (field.integerValue !== undefined) {
    const n = Number(field.integerValue);
    return Number.isFinite(n) ? n : fallback;
  }
  if (field.doubleValue !== undefined && Number.isFinite(field.doubleValue)) {
    return Math.trunc(field.doubleValue);
  }
  return fallback;
}

function decodeJsonField(field, fallback = null) {
  if (!field || field.nullValue !== undefined) return fallback;
  if (typeof field.stringValue !== 'string') return fallback;
  try {
    return JSON.parse(field.stringValue);
  } catch {
    return fallback;
  }
}

function decodeUserDoc(doc) {
  if (!doc || !doc.fields) return null;
  const f = doc.fields;
  const profile = decodeJsonField(f.profileJson, null);
  if (!profile || typeof profile !== 'object') return null;
  return {
    record: {
      profile,
      settings: decodeJsonField(f.settingsJson, null),
      activeMatch: decodeJsonField(f.activeMatchJson, null),
      updatedAt: decodeIntField(f.updatedAt, profile.lastActiveAt || 0),
    },
    updateTime: typeof doc.updateTime === 'string' ? doc.updateTime : null,
  };
}

function encodeUserFields(record) {
  return {
    profileJson: encodeStringField(JSON.stringify(record.profile)),
    displayName: encodeStringField(record.profile?.displayName || 'Player'),
    syncVersion: encodeIntField(record.profile?.syncVersion ?? 0),
    updatedAt: encodeIntField(record.updatedAt ?? Date.now()),
    hasActiveMatch: { booleanValue: Boolean(record.activeMatch) },
    settingsJson: encodeNullableJsonField(record.settings),
    activeMatchJson: encodeNullableJsonField(record.activeMatch),
  };
}

function decodeRoomDoc(doc) {
  if (!doc || !doc.fields) return null;
  const f = doc.fields;
  const room = decodeJsonField(f.roomJson, null);
  if (!room || typeof room !== 'object') return null;
  return {
    room,
    updateTime: typeof doc.updateTime === 'string' ? doc.updateTime : null,
  };
}

function encodeRoomFields(room) {
  const memberProfileIds = Array.isArray(room.memberProfileIds)
    ? room.memberProfileIds.filter((id) => typeof id === 'string' && id.length > 0)
    : [];
  return {
    roomJson: encodeStringField(JSON.stringify(room)),
    version: encodeIntField(room.version ?? 1),
    status: encodeStringField(room.status || 'waiting'),
    updatedAt: encodeIntField(room.updatedAt ?? Date.now()),
    expiresAt: encodeIntField(room.expiresAt ?? Date.now()),
    memberProfileIds: {
      arrayValue: {
        values: memberProfileIds.map((id) => encodeStringField(id)),
      },
    },
  };
}

/**
 * In-memory async store (for fast unit tests).
 */
export function createMemoryStore() {
  const users = new Map();
  const sessions = new Map();
  const playIdIndex = new Map();
  const rooms = new Map();
  const playerBehaviors = new Map();

  return {
    backend: 'memory',
    async getUser(profileId) {
      const rec = users.get(profileId);
      return rec ? structuredClone(rec) : null;
    },
    async putUser(profileId, record, opts = {}) {
      const existing = users.get(profileId);
      if (
        opts.expectedSyncVersion !== undefined &&
        existing &&
        existing.profile.syncVersion !== opts.expectedSyncVersion
      ) {
        return { ok: false, conflict: true, current: structuredClone(existing) };
      }
      users.set(profileId, structuredClone(record));
      return { ok: true, record: structuredClone(record) };
    },
    async deleteUser(profileId) {
      users.delete(profileId);
    },
    async getSession(sessionId) {
      const rec = sessions.get(sha256Hex(sessionId));
      return rec ? structuredClone(rec) : null;
    },
    async putSession(sessionId, session) {
      sessions.set(sha256Hex(sessionId), structuredClone(session));
    },
    async deleteSession(sessionId) {
      sessions.delete(sha256Hex(sessionId));
    },
    async deleteSessionsForProfile(profileId) {
      for (const [key, sess] of sessions.entries()) {
        if (sess.profileId === profileId) sessions.delete(key);
      }
    },
    async deleteOtherSessionsForProfile(profileId, keepSessionId) {
      const keepKey = keepSessionId ? sha256Hex(keepSessionId) : null;
      let removed = 0;
      for (const [key, sess] of sessions.entries()) {
        if (sess.profileId === profileId && key !== keepKey) {
          sessions.delete(key);
          removed += 1;
        }
      }
      return removed;
    },
    async claimPlayId(playerId, profileId) {
      const key = sha256Hex(playerId);
      const owner = playIdIndex.get(key);
      if (owner && owner !== profileId) {
        return { ok: false, conflict: true };
      }
      playIdIndex.set(key, profileId);
      return { ok: true };
    },
    async releasePlayId(playerId, profileId) {
      const key = sha256Hex(playerId);
      if (playIdIndex.get(key) === profileId) {
        playIdIndex.delete(key);
      }
    },
    async getRoom(roomCode) {
      const rec = rooms.get(roomCode);
      return rec ? { room: structuredClone(rec), updateTime: String(rec.version ?? 1) } : null;
    },
    async putRoom(roomCode, room, opts = {}) {
      const existing = rooms.get(roomCode);
      if (opts.createOnly && existing) {
        return { ok: false, conflict: true, current: structuredClone(existing) };
      }
      if (
        opts.expectedVersion !== undefined &&
        existing &&
        existing.version !== opts.expectedVersion
      ) {
        return { ok: false, conflict: true, current: structuredClone(existing) };
      }
      const next = structuredClone(room);
      rooms.set(roomCode, next);
      return { ok: true, room: structuredClone(next), updateTime: String(next.version ?? 1) };
    },
    async deleteRoom(roomCode) {
      rooms.delete(roomCode);
    },
    async listRoomsForProfile(profileId) {
      const out = [];
      for (const room of rooms.values()) {
        if (
          room &&
          Array.isArray(room.memberProfileIds) &&
          room.memberProfileIds.includes(profileId)
        ) {
          out.push(structuredClone(room));
        }
      }
      out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      return out.slice(0, 20);
    },
    async getPlayerBehavior(profileId) {
      const rec = playerBehaviors.get(profileId);
      return rec ? structuredClone(rec) : null;
    },
    async putPlayerBehavior(profileId, memory) {
      const next = { memory: structuredClone(memory), updatedAt: Date.now() };
      playerBehaviors.set(profileId, next);
      return structuredClone(next);
    },
    async deletePlayerBehavior(profileId) {
      playerBehaviors.delete(profileId);
    },
  };
}

/**
 * Atomic local JSON file store (for local development without GCP credentials).
 */
export function createFileStore(dataDir) {
  const dbPath = path.join(dataDir, 'profiles-db.json');

  function load() {
    try {
      const raw = fs.readFileSync(dbPath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return {
          users: parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
          sessions: parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {},
          playIdIndex:
            parsed.playIdIndex && typeof parsed.playIdIndex === 'object' ? parsed.playIdIndex : {},
          rooms: parsed.rooms && typeof parsed.rooms === 'object' ? parsed.rooms : {},
          playerBehaviors:
            parsed.playerBehaviors && typeof parsed.playerBehaviors === 'object'
              ? parsed.playerBehaviors
              : {},
        };
      }
    } catch {
      // Fresh DB
    }
    return { users: {}, sessions: {}, playIdIndex: {}, rooms: {}, playerBehaviors: {} };
  }

  function save(db) {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const tmpPath = `${dbPath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(db), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, dbPath);
  }

  return {
    backend: 'file',
    async getUser(profileId) {
      const db = load();
      return db.users[profileId] ?? null;
    },
    async putUser(profileId, record, opts = {}) {
      const db = load();
      const existing = db.users[profileId];
      if (
        opts.expectedSyncVersion !== undefined &&
        existing &&
        existing.profile.syncVersion !== opts.expectedSyncVersion
      ) {
        return { ok: false, conflict: true, current: existing };
      }
      db.users[profileId] = record;
      save(db);
      return { ok: true, record };
    },
    async deleteUser(profileId) {
      const db = load();
      if (db.users[profileId]) {
        delete db.users[profileId];
        save(db);
      }
    },
    async getSession(sessionId) {
      const db = load();
      return db.sessions[sha256Hex(sessionId)] ?? db.sessions[sessionId] ?? null;
    },
    async putSession(sessionId, session) {
      const db = load();
      db.sessions[sha256Hex(sessionId)] = session;
      save(db);
    },
    async deleteSession(sessionId) {
      const db = load();
      const hashed = sha256Hex(sessionId);
      if (db.sessions[hashed] || db.sessions[sessionId]) {
        delete db.sessions[hashed];
        delete db.sessions[sessionId];
        save(db);
      }
    },
    async deleteSessionsForProfile(profileId) {
      const db = load();
      let changed = false;
      for (const [k, s] of Object.entries(db.sessions)) {
        if (s && s.profileId === profileId) {
          delete db.sessions[k];
          changed = true;
        }
      }
      if (changed) save(db);
    },
    async deleteOtherSessionsForProfile(profileId, keepSessionId) {
      const db = load();
      const keepKey = keepSessionId ? sha256Hex(keepSessionId) : null;
      let removed = 0;
      for (const [k, s] of Object.entries(db.sessions)) {
        if (s && s.profileId === profileId && k !== keepKey && k !== keepSessionId) {
          delete db.sessions[k];
          removed += 1;
        }
      }
      if (removed > 0) save(db);
      return removed;
    },
    async claimPlayId(playerId, profileId) {
      const db = load();
      const key = sha256Hex(playerId);
      const owner = db.playIdIndex[key] ?? db.playIdIndex[playerId];
      if (owner && owner !== profileId) {
        return { ok: false, conflict: true };
      }
      db.playIdIndex[key] = profileId;
      save(db);
      return { ok: true };
    },
    async releasePlayId(playerId, profileId) {
      const db = load();
      const key = sha256Hex(playerId);
      if (db.playIdIndex[key] === profileId) {
        delete db.playIdIndex[key];
        save(db);
      } else if (db.playIdIndex[playerId] === profileId) {
        delete db.playIdIndex[playerId];
        save(db);
      }
    },
    async getRoom(roomCode) {
      const db = load();
      const room = db.rooms?.[roomCode] ?? null;
      return room ? { room, updateTime: String(room.version ?? 1) } : null;
    },
    async putRoom(roomCode, room, opts = {}) {
      const db = load();
      if (!db.rooms || typeof db.rooms !== 'object') db.rooms = {};
      const existing = db.rooms[roomCode];
      if (opts.createOnly && existing) {
        return { ok: false, conflict: true, current: existing };
      }
      if (
        opts.expectedVersion !== undefined &&
        existing &&
        existing.version !== opts.expectedVersion
      ) {
        return { ok: false, conflict: true, current: existing };
      }
      db.rooms[roomCode] = room;
      save(db);
      return { ok: true, room, updateTime: String(room.version ?? 1) };
    },
    async deleteRoom(roomCode) {
      const db = load();
      if (db.rooms && db.rooms[roomCode]) {
        delete db.rooms[roomCode];
        save(db);
      }
    },
    async listRoomsForProfile(profileId) {
      const db = load();
      const out = [];
      for (const room of Object.values(db.rooms || {})) {
        if (
          room &&
          Array.isArray(room.memberProfileIds) &&
          room.memberProfileIds.includes(profileId)
        ) {
          out.push(room);
        }
      }
      out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      return out.slice(0, 20);
    },
    async getPlayerBehavior(profileId) {
      const db = load();
      return db.playerBehaviors?.[profileId] ?? null;
    },
    async putPlayerBehavior(profileId, memory) {
      const db = load();
      if (!db.playerBehaviors || typeof db.playerBehaviors !== 'object') {
        db.playerBehaviors = {};
      }
      const next = { memory, updatedAt: Date.now() };
      db.playerBehaviors[profileId] = next;
      save(db);
      return next;
    },
    async deletePlayerBehavior(profileId) {
      const db = load();
      if (db.playerBehaviors && db.playerBehaviors[profileId]) {
        delete db.playerBehaviors[profileId];
        save(db);
      }
    },
  };
}

/**
 * Resolves the GCP project ID via env var or the Cloud Run metadata server.
 */
export async function resolveGcpProjectId(fetchImpl = fetch) {
  const fromEnv = (
    process.env.FIRESTORE_PROJECT_ID ||
    process.env.GOOGLE_CLOUD_PROJECT ||
    process.env.GCP_PROJECT ||
    ''
  ).trim();
  if (fromEnv) return fromEnv;
  try {
    const resp = await fetchImpl(METADATA_PROJECT_ID_URL, {
      headers: { 'Metadata-Flavor': 'Google' },
    });
    if (!resp.ok) return '';
    return (await resp.text()).trim();
  } catch {
    return '';
  }
}

/**
 * Zero-dependency Google Cloud Firestore (Native Mode) REST API v1 store.
 * Uses Cloud Run metadata server ADC tokens (no JSON service-account keys ever needed).
 *
 * Collections (server-only via IAM `roles/datastore.user`):
 * - `profiles/{profileId}`: profileJson, displayName, syncVersion, updatedAt, hasActiveMatch, settingsJson, activeMatchJson
 * - `sessions/{sha256(sessionId)}`: profileId, createdAt, expiresAt
 * - `playIdIndex/{sha256(playerId)}`: profileId, linkedAt
 */
export function createFirestoreStore(options = {}) {
  const projectId = (options.projectId || '').trim();
  const databaseId = (options.databaseId || process.env.FIRESTORE_DATABASE_ID || '(default)').trim();
  const emulatorHost = (options.emulatorHost || process.env.FIRESTORE_EMULATOR_HOST || '').trim();
  const fetchImpl = options.fetchImpl || fetch;
  const nowFn = options.nowFn || (() => Date.now());
  const staticToken = (options.accessToken || process.env.FIRESTORE_ACCESS_TOKEN || '').trim();

  if (!projectId) {
    throw new Error('Firestore store requires projectId');
  }

  const baseOrigin = emulatorHost
    ? `http://${emulatorHost.replace(/^https?:\/\//, '')}`
    : 'https://firestore.googleapis.com';
  const dbPath = `projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}`;
  const docsBaseUrl = `${baseOrigin}/v1/${dbPath}/documents`;

  let cachedToken = null;
  let tokenExpiresAt = 0;

  async function getAuthHeaders() {
    if (emulatorHost) {
      return { 'Content-Type': 'application/json' };
    }
    if (typeof options.getAccessToken === 'function') {
      const token = await options.getAccessToken();
      return {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      };
    }
    if (staticToken) {
      return {
        Authorization: `Bearer ${staticToken}`,
        'Content-Type': 'application/json',
      };
    }

    const now = nowFn();
    if (cachedToken && tokenExpiresAt > now) {
      return {
        Authorization: `Bearer ${cachedToken}`,
        'Content-Type': 'application/json',
      };
    }

    const resp = await fetchImpl(METADATA_TOKEN_URL, {
      headers: { 'Metadata-Flavor': 'Google' },
    });
    if (!resp.ok) {
      throw new Error(`Failed to obtain GCP metadata access token (status ${resp.status})`);
    }
    const data = await resp.json();
    if (!data || typeof data.access_token !== 'string' || !data.access_token) {
      throw new Error('Invalid token response from GCP metadata server');
    }
    const ttlSec = typeof data.expires_in === 'number' ? data.expires_in : 300;
    cachedToken = data.access_token;
    tokenExpiresAt = now + Math.max(30, ttlSec - 60) * 1000;
    return {
      Authorization: `Bearer ${cachedToken}`,
      'Content-Type': 'application/json',
    };
  }

  function docUrl(collection, docId) {
    return `${docsBaseUrl}/${encodeURIComponent(collection)}/${encodeURIComponent(docId)}`;
  }

  function docResourceName(collection, docId) {
    return `${dbPath}/documents/${collection}/${docId}`;
  }

  async function getRawDoc(collection, docId) {
    const headers = await getAuthHeaders();
    const resp = await fetchImpl(docUrl(collection, docId), { method: 'GET', headers });
    if (resp.status === 404) return null;
    if (!resp.ok) {
      throw new Error(`Firestore GET ${collection} failed (status ${resp.status})`);
    }
    return resp.json();
  }

  async function patchDoc(collection, docId, fields, preconditionQuery = '') {
    const headers = await getAuthHeaders();
    const url = `${docUrl(collection, docId)}${preconditionQuery}`;
    const resp = await fetchImpl(url, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ fields }),
    });
    return resp;
  }

  async function deleteDoc(collection, docId) {
    const headers = await getAuthHeaders();
    const resp = await fetchImpl(docUrl(collection, docId), { method: 'DELETE', headers });
    if (!resp.ok && resp.status !== 404) {
      throw new Error(`Firestore DELETE ${collection} failed (status ${resp.status})`);
    }
  }

  return {
    backend: 'firestore',
    async getUser(profileId) {
      const doc = await getRawDoc('profiles', profileId);
      return decodeUserDoc(doc)?.record ?? null;
    },
    async putUser(profileId, record, opts = {}) {
      const fields = encodeUserFields(record);

      if (opts.expectedSyncVersion === undefined) {
        const resp = await patchDoc('profiles', profileId, fields);
        if (!resp.ok) {
          throw new Error(`Firestore PATCH profiles failed (status ${resp.status})`);
        }
        return { ok: true, record };
      }

      // Linearizable optimistic concurrency using Firestore `currentDocument.updateTime` precondition
      const existing = decodeUserDoc(await getRawDoc('profiles', profileId));
      if (existing && existing.record.profile.syncVersion !== opts.expectedSyncVersion) {
        return { ok: false, conflict: true, current: existing.record };
      }

      const precond = existing?.updateTime
        ? `?currentDocument.updateTime=${encodeURIComponent(existing.updateTime)}`
        : '?currentDocument.exists=false';
      const resp = await patchDoc('profiles', profileId, fields, precond);

      if (resp.status === 400 || resp.status === 409) {
        const errBody = await resp.json().catch(() => null);
        const grpcStatus = errBody?.error?.status;
        if (
          resp.status === 409 ||
          grpcStatus === 'FAILED_PRECONDITION' ||
          grpcStatus === 'ALREADY_EXISTS' ||
          grpcStatus === 'ABORTED'
        ) {
          // Precondition failed because another Cloud Run instance modified this document concurrently
          const fresh = decodeUserDoc(await getRawDoc('profiles', profileId));
          return { ok: false, conflict: true, current: fresh?.record ?? null };
        }
      }
      if (!resp.ok) {
        throw new Error(`Firestore conditional PATCH profiles failed (status ${resp.status})`);
      }
      return { ok: true, record };
    },
    async deleteUser(profileId) {
      await deleteDoc('profiles', profileId);
    },
    async getSession(sessionId) {
      const doc = await getRawDoc('sessions', sha256Hex(sessionId));
      if (!doc || !doc.fields) return null;
      const profileId = decodeStringField(doc.fields.profileId);
      if (!profileId) return null;
      return {
        profileId,
        createdAt: decodeIntField(doc.fields.createdAt, 0),
        expiresAt: decodeIntField(doc.fields.expiresAt, 0),
      };
    },
    async putSession(sessionId, session) {
      const resp = await patchDoc('sessions', sha256Hex(sessionId), {
        profileId: encodeStringField(session.profileId),
        createdAt: encodeIntField(session.createdAt),
        expiresAt: encodeIntField(session.expiresAt),
      });
      if (!resp.ok) {
        throw new Error(`Firestore PATCH sessions failed (status ${resp.status})`);
      }
    },
    async deleteSession(sessionId) {
      await deleteDoc('sessions', sha256Hex(sessionId));
    },
    async deleteSessionsForProfile(profileId) {
      const headers = await getAuthHeaders();
      const queryUrl = `${docsBaseUrl}:runQuery`;
      const resp = await fetchImpl(queryUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'sessions' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'profileId' },
                op: 'EQUAL',
                value: encodeStringField(profileId),
              },
            },
            select: { fields: [{ fieldPath: '__name__' }] },
          },
        }),
      });
      if (!resp.ok) {
        throw new Error(`Firestore runQuery sessions failed (status ${resp.status})`);
      }
      const rows = await resp.json();
      if (!Array.isArray(rows)) return;
      const writes = rows
        .map((r) => r?.document?.name)
        .filter((name) => typeof name === 'string' && name.includes('/sessions/'))
        .map((name) => ({ delete: name }));
      if (writes.length === 0) return;

      const commitUrl = `${docsBaseUrl}:commit`;
      for (let i = 0; i < writes.length; i += 400) {
        const batch = writes.slice(i, i + 400);
        const commitResp = await fetchImpl(commitUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({ writes: batch }),
        });
        if (!commitResp.ok) {
          throw new Error(`Firestore batch delete sessions failed (status ${commitResp.status})`);
        }
      }
    },
    async deleteOtherSessionsForProfile(profileId, keepSessionId) {
      const keepSuffix = keepSessionId ? `/sessions/${sha256Hex(keepSessionId)}` : null;
      const headers = await getAuthHeaders();
      const queryUrl = `${docsBaseUrl}:runQuery`;
      const resp = await fetchImpl(queryUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'sessions' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'profileId' },
                op: 'EQUAL',
                value: encodeStringField(profileId),
              },
            },
            select: { fields: [{ fieldPath: '__name__' }] },
          },
        }),
      });
      if (!resp.ok) {
        throw new Error(`Firestore runQuery sessions failed (status ${resp.status})`);
      }
      const rows = await resp.json();
      if (!Array.isArray(rows)) return 0;
      const writes = rows
        .map((r) => r?.document?.name)
        .filter(
          (name) =>
            typeof name === 'string' &&
            name.includes('/sessions/') &&
            (!keepSuffix || !name.endsWith(keepSuffix)),
        )
        .map((name) => ({ delete: name }));
      if (writes.length === 0) return 0;

      const commitUrl = `${docsBaseUrl}:commit`;
      for (let i = 0; i < writes.length; i += 400) {
        const batch = writes.slice(i, i + 400);
        const commitResp = await fetchImpl(commitUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({ writes: batch }),
        });
        if (!commitResp.ok) {
          throw new Error(`Firestore batch delete sessions failed (status ${commitResp.status})`);
        }
      }
      return writes.length;
    },
    async claimPlayId(playerId, profileId) {
      const docId = sha256Hex(playerId);
      const headers = await getAuthHeaders();
      const commitUrl = `${docsBaseUrl}:commit`;
      const resp = await fetchImpl(commitUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          writes: [
            {
              update: {
                name: docResourceName('playIdIndex', docId),
                fields: {
                  profileId: encodeStringField(profileId),
                  linkedAt: encodeIntField(nowFn()),
                },
              },
              currentDocument: { exists: false },
            },
          ],
        }),
      });
      if (resp.ok) {
        return { ok: true };
      }
      if (resp.status === 400 || resp.status === 409) {
        const errBody = await resp.json().catch(() => null);
        const grpcStatus = errBody?.error?.status;
        if (
          resp.status === 409 ||
          grpcStatus === 'FAILED_PRECONDITION' ||
          grpcStatus === 'ALREADY_EXISTS' ||
          grpcStatus === 'ABORTED'
        ) {
          const existing = await getRawDoc('playIdIndex', docId);
          const owner = decodeStringField(existing?.fields?.profileId);
          if (owner === profileId) {
            return { ok: true };
          }
          return { ok: false, conflict: true };
        }
      }
      throw new Error(`Firestore claim playId failed (status ${resp.status})`);
    },
    async releasePlayId(playerId, profileId) {
      const docId = sha256Hex(playerId);
      const existing = await getRawDoc('playIdIndex', docId);
      const owner = decodeStringField(existing?.fields?.profileId);
      if (owner === profileId) {
        await deleteDoc('playIdIndex', docId);
      }
    },
    async getRoom(roomCode) {
      const doc = await getRawDoc('rooms', roomCode);
      return decodeRoomDoc(doc);
    },
    async putRoom(roomCode, room, opts = {}) {
      const fields = encodeRoomFields(room);
      let precond = '';
      if (opts.createOnly) {
        precond = '?currentDocument.exists=false';
      } else if (opts.updateTime) {
        precond = `?currentDocument.updateTime=${encodeURIComponent(opts.updateTime)}`;
      } else if (opts.expectedVersion !== undefined) {
        const existing = decodeRoomDoc(await getRawDoc('rooms', roomCode));
        if (existing && existing.room.version !== opts.expectedVersion) {
          return { ok: false, conflict: true, current: existing.room };
        }
        precond = existing?.updateTime
          ? `?currentDocument.updateTime=${encodeURIComponent(existing.updateTime)}`
          : '?currentDocument.exists=false';
      }

      const resp = await patchDoc('rooms', roomCode, fields, precond);
      if (resp.ok) {
        const updatedDoc = await resp.json().catch(() => null);
        return {
          ok: true,
          room,
          updateTime: typeof updatedDoc?.updateTime === 'string' ? updatedDoc.updateTime : null,
        };
      }
      if (resp.status === 400 || resp.status === 409) {
        const errBody = await resp.json().catch(() => null);
        const grpcStatus = errBody?.error?.status;
        if (
          resp.status === 409 ||
          grpcStatus === 'FAILED_PRECONDITION' ||
          grpcStatus === 'ALREADY_EXISTS' ||
          grpcStatus === 'ABORTED'
        ) {
          const fresh = decodeRoomDoc(await getRawDoc('rooms', roomCode));
          return {
            ok: false,
            conflict: true,
            current: fresh?.room ?? null,
            updateTime: fresh?.updateTime ?? null,
          };
        }
      }
      throw new Error(`Firestore PATCH rooms failed (status ${resp.status})`);
    },
    async deleteRoom(roomCode) {
      await deleteDoc('rooms', roomCode);
    },
    async listRoomsForProfile(profileId) {
      const headers = await getAuthHeaders();
      const queryUrl = `${docsBaseUrl}:runQuery`;
      const resp = await fetchImpl(queryUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'rooms' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'memberProfileIds' },
                op: 'ARRAY_CONTAINS',
                value: encodeStringField(profileId),
              },
            },
            limit: 20,
          },
        }),
      });
      if (!resp.ok) {
        throw new Error(`Firestore runQuery rooms failed (status ${resp.status})`);
      }
      const rows = await resp.json();
      if (!Array.isArray(rows)) return [];
      const out = [];
      for (const row of rows) {
        const decoded = decodeRoomDoc(row?.document);
        if (decoded?.room) out.push(decoded.room);
      }
      out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      return out.slice(0, 20);
    },
    async getPlayerBehavior(profileId) {
      const doc = await getRawDoc('playerBehaviors', profileId);
      if (!doc || !doc.fields) return null;
      const memory = decodeJsonField(doc.fields.memoryJson, null);
      if (!memory || typeof memory !== 'object') return null;
      return {
        memory,
        updatedAt: decodeIntField(doc.fields.updatedAt, 0),
      };
    },
    async putPlayerBehavior(profileId, memory) {
      const updatedAt = nowFn();
      const resp = await patchDoc('playerBehaviors', profileId, {
        memoryJson: encodeStringField(JSON.stringify(memory)),
        handsObserved: encodeIntField(memory?.handsObserved ?? 0),
        updatedAt: encodeIntField(updatedAt),
      });
      if (!resp.ok) {
        throw new Error(`Firestore PATCH playerBehaviors failed (status ${resp.status})`);
      }
      return { memory, updatedAt };
    },
    async deletePlayerBehavior(profileId) {
      await deleteDoc('playerBehaviors', profileId);
    },
  };
}

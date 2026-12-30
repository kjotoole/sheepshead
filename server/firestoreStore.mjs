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

const MAX_SERVER_HAND_HISTORY = 200;

function extractSummaryForStore(record) {
  const {
    initialHands: _ih,
    initialBlind: _ib,
    scoresBefore: _sb,
    scoresAfter: _sa,
    actions: _act,
    buriedCardIds: _bc,
    result: _res,
    review: _rev,
    ...summary
  } = record;
  return { ...summary, syncedToServer: true };
}

function pruneHistoryMap(mapObj, maxCount = MAX_SERVER_HAND_HISTORY) {
  const entries = Object.values(mapObj);
  if (entries.length <= maxCount) return;
  entries.sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0));
  const keepIds = new Set(entries.slice(0, maxCount).map((e) => e.id));
  for (const id of Object.keys(mapObj)) {
    if (!keepIds.has(id)) delete mapObj[id];
  }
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

function encodeTimestampField(ms) {
  const safeMs = Number.isFinite(ms) ? ms : Date.now();
  return { timestampValue: new Date(safeMs).toISOString() };
}

function encodeRoomFields(room) {
  const isClosed = room.status === 'closed';
  const memberProfileIds =
    !isClosed && Array.isArray(room.memberProfileIds)
      ? room.memberProfileIds.filter((id) => typeof id === 'string' && id.length > 0)
      : [];
  const expiresAtMs = Number.isFinite(room.expiresAt) ? room.expiresAt : Date.now();
  return {
    roomJson: encodeStringField(JSON.stringify(room)),
    version: encodeIntField(room.version ?? 1),
    status: encodeStringField(room.status || 'waiting'),
    updatedAt: encodeIntField(room.updatedAt ?? Date.now()),
    expiresAt: encodeIntField(expiresAtMs),
    expireAt: encodeTimestampField(expiresAtMs),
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
  const roomRevSeq = new Map();
  const playerBehaviors = new Map();
  const handHistories = new Map();
  const authUsers = new Map();
  const authAccounts = new Map();
  const authSessions = new Map();
  const authVerificationTokens = new Map();

  const authAccountKey = (provider, providerAccountId) => `${provider}\0${providerAccountId}`;
  const authTokenKey = (identifier, token) => `${identifier}\0${token}`;

  return {
    backend: 'memory',
    async checkReady() {
      return { ok: true, backend: 'memory' };
    },
    async getUser(profileId) {
      const rec = users.get(profileId);
      return rec ? structuredClone(rec) : null;
    },
    async putUser(profileId, record, opts = {}) {
      const existing = users.get(profileId);
      if (opts.createOnly && existing) {
        return { ok: false, conflict: true, current: structuredClone(existing) };
      }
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
      if (!rec) return null;
      const rev = roomRevSeq.get(roomCode) ?? 1;
      return { room: structuredClone(rec), updateTime: `${rec.version ?? 1}:${rev}` };
    },
    async putRoom(roomCode, room, opts = {}) {
      const existing = rooms.get(roomCode);
      const currentRev = roomRevSeq.get(roomCode) ?? 1;
      const currentToken = existing ? `${existing.version ?? 1}:${currentRev}` : null;
      if (opts.createOnly && existing) {
        return { ok: false, conflict: true, current: structuredClone(existing), updateTime: currentToken };
      }
      if (
        opts.expectedVersion !== undefined &&
        existing &&
        existing.version !== opts.expectedVersion
      ) {
        return { ok: false, conflict: true, current: structuredClone(existing), updateTime: currentToken };
      }
      if (opts.updateTime && currentToken && opts.updateTime !== currentToken) {
        return { ok: false, conflict: true, current: structuredClone(existing), updateTime: currentToken };
      }
      const next = structuredClone(room);
      const nextRev = currentRev + 1;
      rooms.set(roomCode, next);
      roomRevSeq.set(roomCode, nextRev);
      return { ok: true, room: structuredClone(next), updateTime: `${next.version ?? 1}:${nextRev}` };
    },
    async deleteRoom(roomCode) {
      rooms.delete(roomCode);
      roomRevSeq.delete(roomCode);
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
    async putHandHistory(profileId, record) {
      let bucket = handHistories.get(profileId);
      if (!bucket) {
        bucket = {};
        handHistories.set(profileId, bucket);
      }
      const cleanRecord = { ...structuredClone(record), syncedToServer: true };
      bucket[cleanRecord.id] = cleanRecord;
      pruneHistoryMap(bucket);
      return extractSummaryForStore(cleanRecord);
    },
    async listHandHistory(profileId, opts = {}) {
      const limit = Math.max(1, Math.min(100, Math.floor(Number(opts.limit) || 50)));
      const before =
        typeof opts.before === 'number' && Number.isFinite(opts.before) ? opts.before : null;
      const bucket = handHistories.get(profileId);
      if (!bucket) return { items: [], nextBefore: null, hasMore: false };
      let list = Object.values(bucket);
      if (before !== null) {
        list = list.filter((rec) => (rec.completedAt || 0) < before);
      }
      list.sort(
        (a, b) =>
          (b.completedAt || 0) - (a.completedAt || 0) ||
          (b.handNumber || 0) - (a.handNumber || 0) ||
          String(b.id).localeCompare(String(a.id)),
      );
      const hasMore = list.length > limit;
      const page = list.slice(0, limit).map((rec) => extractSummaryForStore(structuredClone(rec)));
      const nextBefore = hasMore && page.length > 0 ? page[page.length - 1].completedAt : null;
      return { items: page, nextBefore, hasMore };
    },
    async getHandHistory(profileId, handId) {
      const bucket = handHistories.get(profileId);
      const rec = bucket ? bucket[handId] : null;
      return rec ? structuredClone(rec) : null;
    },
    async deleteHandHistory(profileId, handId) {
      const bucket = handHistories.get(profileId);
      if (bucket && bucket[handId]) {
        delete bucket[handId];
        return true;
      }
      return false;
    },
    async deleteHandHistoryForProfile(profileId) {
      handHistories.delete(profileId);
    },
    async getAuthUser(userId) {
      const rec = authUsers.get(userId);
      return rec ? structuredClone(rec) : null;
    },
    async getAuthUserByEmail(email) {
      const target = String(email || '').toLowerCase();
      for (const rec of authUsers.values()) {
        if (rec?.email && String(rec.email).toLowerCase() === target) {
          return structuredClone(rec);
        }
      }
      return null;
    },
    async putAuthUser(user) {
      authUsers.set(user.id, structuredClone(user));
    },
    async deleteAuthUser(userId) {
      authUsers.delete(userId);
    },
    async getAuthAccount(provider, providerAccountId) {
      const rec = authAccounts.get(authAccountKey(provider, providerAccountId));
      return rec ? structuredClone(rec) : null;
    },
    async putAuthAccount(account) {
      authAccounts.set(authAccountKey(account.provider, account.providerAccountId), structuredClone(account));
    },
    async deleteAuthAccount(provider, providerAccountId) {
      authAccounts.delete(authAccountKey(provider, providerAccountId));
    },
    async listAuthAccountsForUser(userId) {
      const out = [];
      for (const rec of authAccounts.values()) {
        if (rec?.userId === userId) out.push(structuredClone(rec));
      }
      return out;
    },
    async deleteAuthAccountsForUser(userId) {
      let removed = 0;
      for (const [k, rec] of authAccounts.entries()) {
        if (rec?.userId === userId) {
          authAccounts.delete(k);
          removed += 1;
        }
      }
      return removed;
    },
    async getAuthSession(sessionToken) {
      const rec = authSessions.get(sha256Hex(sessionToken));
      return rec ? structuredClone(rec) : null;
    },
    async putAuthSession(session) {
      authSessions.set(sha256Hex(session.sessionToken), structuredClone(session));
    },
    async deleteAuthSession(sessionToken) {
      authSessions.delete(sha256Hex(sessionToken));
    },
    async deleteAuthSessionsForUser(userId) {
      let removed = 0;
      for (const [k, rec] of authSessions.entries()) {
        if (rec?.userId === userId) {
          authSessions.delete(k);
          removed += 1;
        }
      }
      return removed;
    },
    async deleteAuthOtherSessionsForUser(userId, keepSessionToken) {
      const keepKey = keepSessionToken ? sha256Hex(keepSessionToken) : null;
      let removed = 0;
      for (const [k, rec] of authSessions.entries()) {
        if (rec?.userId === userId && k !== keepKey) {
          authSessions.delete(k);
          removed += 1;
        }
      }
      return removed;
    },
    async putAuthVerificationToken(vt) {
      authVerificationTokens.set(authTokenKey(vt.identifier, vt.token), structuredClone(vt));
    },
    async consumeAuthVerificationToken(identifier, token) {
      const key = authTokenKey(identifier, token);
      const rec = authVerificationTokens.get(key);
      if (!rec) return null;
      authVerificationTokens.delete(key);
      return structuredClone(rec);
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
          roomRevs: parsed.roomRevs && typeof parsed.roomRevs === 'object' ? parsed.roomRevs : {},
          playerBehaviors:
            parsed.playerBehaviors && typeof parsed.playerBehaviors === 'object'
              ? parsed.playerBehaviors
              : {},
          handHistories:
            parsed.handHistories && typeof parsed.handHistories === 'object'
              ? parsed.handHistories
              : {},
          authUsers: parsed.authUsers && typeof parsed.authUsers === 'object' ? parsed.authUsers : {},
          authAccounts:
            parsed.authAccounts && typeof parsed.authAccounts === 'object' ? parsed.authAccounts : {},
          authSessions:
            parsed.authSessions && typeof parsed.authSessions === 'object' ? parsed.authSessions : {},
          authVerificationTokens:
            parsed.authVerificationTokens && typeof parsed.authVerificationTokens === 'object'
              ? parsed.authVerificationTokens
              : {},
        };
      }
    } catch {
      // Fresh DB
    }
    return {
      users: {},
      sessions: {},
      playIdIndex: {},
      rooms: {},
      roomRevs: {},
      playerBehaviors: {},
      handHistories: {},
      authUsers: {},
      authAccounts: {},
      authSessions: {},
      authVerificationTokens: {},
    };
  }

  function save(db) {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const tmpPath = `${dbPath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(db), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, dbPath);
  }

  return {
    backend: 'file',
    async checkReady() {
      try {
        fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
        fs.accessSync(dataDir, fs.constants.R_OK | fs.constants.W_OK);
        return { ok: true, backend: 'file' };
      } catch (err) {
        return { ok: false, backend: 'file', error: err?.message || 'File store directory unavailable' };
      }
    },
    async getUser(profileId) {
      const db = load();
      return db.users[profileId] ?? null;
    },
    async putUser(profileId, record, opts = {}) {
      const db = load();
      const existing = db.users[profileId];
      if (opts.createOnly && existing) {
        return { ok: false, conflict: true, current: existing };
      }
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
      const pruneBefore = Math.min(
        Date.now(),
        typeof session?.createdAt === 'number' && Number.isFinite(session.createdAt)
          ? session.createdAt
          : Date.now(),
      );
      for (const [k, s] of Object.entries(db.sessions)) {
        if (s && typeof s.expiresAt === 'number' && s.expiresAt <= pruneBefore) {
          delete db.sessions[k];
        }
      }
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
      const rev = db.roomRevs?.[roomCode] ?? 1;
      return room ? { room, updateTime: `${room.version ?? 1}:${rev}` } : null;
    },
    async putRoom(roomCode, room, opts = {}) {
      const db = load();
      if (!db.rooms || typeof db.rooms !== 'object') db.rooms = {};
      if (!db.roomRevs || typeof db.roomRevs !== 'object') db.roomRevs = {};
      const existing = db.rooms[roomCode];
      const currentRev = db.roomRevs[roomCode] ?? 1;
      const currentToken = existing ? `${existing.version ?? 1}:${currentRev}` : null;
      if (opts.createOnly && existing) {
        return { ok: false, conflict: true, current: existing, updateTime: currentToken };
      }
      if (
        opts.expectedVersion !== undefined &&
        existing &&
        existing.version !== opts.expectedVersion
      ) {
        return { ok: false, conflict: true, current: existing, updateTime: currentToken };
      }
      if (opts.updateTime && currentToken && opts.updateTime !== currentToken) {
        return { ok: false, conflict: true, current: existing, updateTime: currentToken };
      }
      const nextRev = currentRev + 1;
      db.rooms[roomCode] = room;
      db.roomRevs[roomCode] = nextRev;
      save(db);
      return { ok: true, room, updateTime: `${room.version ?? 1}:${nextRev}` };
    },
    async deleteRoom(roomCode) {
      const db = load();
      if (db.rooms && db.rooms[roomCode]) {
        delete db.rooms[roomCode];
        if (db.roomRevs) delete db.roomRevs[roomCode];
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
    async putHandHistory(profileId, record) {
      const db = load();
      if (!db.handHistories || typeof db.handHistories !== 'object') {
        db.handHistories = {};
      }
      if (!db.handHistories[profileId] || typeof db.handHistories[profileId] !== 'object') {
        db.handHistories[profileId] = {};
      }
      const cleanRecord = { ...record, syncedToServer: true };
      db.handHistories[profileId][cleanRecord.id] = cleanRecord;
      pruneHistoryMap(db.handHistories[profileId]);
      save(db);
      return extractSummaryForStore(cleanRecord);
    },
    async listHandHistory(profileId, opts = {}) {
      const limit = Math.max(1, Math.min(100, Math.floor(Number(opts.limit) || 50)));
      const before =
        typeof opts.before === 'number' && Number.isFinite(opts.before) ? opts.before : null;
      const db = load();
      const bucket = db.handHistories?.[profileId];
      if (!bucket || typeof bucket !== 'object') {
        return { items: [], nextBefore: null, hasMore: false };
      }
      let list = Object.values(bucket);
      if (before !== null) {
        list = list.filter((rec) => (rec.completedAt || 0) < before);
      }
      list.sort(
        (a, b) =>
          (b.completedAt || 0) - (a.completedAt || 0) ||
          (b.handNumber || 0) - (a.handNumber || 0) ||
          String(b.id).localeCompare(String(a.id)),
      );
      const hasMore = list.length > limit;
      const page = list.slice(0, limit).map((rec) => extractSummaryForStore(rec));
      const nextBefore = hasMore && page.length > 0 ? page[page.length - 1].completedAt : null;
      return { items: page, nextBefore, hasMore };
    },
    async getHandHistory(profileId, handId) {
      const db = load();
      return db.handHistories?.[profileId]?.[handId] ?? null;
    },
    async deleteHandHistory(profileId, handId) {
      const db = load();
      if (db.handHistories?.[profileId]?.[handId]) {
        delete db.handHistories[profileId][handId];
        save(db);
        return true;
      }
      return false;
    },
    async deleteHandHistoryForProfile(profileId) {
      const db = load();
      if (db.handHistories && db.handHistories[profileId]) {
        delete db.handHistories[profileId];
        save(db);
      }
    },
    async getAuthUser(userId) {
      const db = load();
      return db.authUsers?.[userId] ?? null;
    },
    async getAuthUserByEmail(email) {
      const target = String(email || '').toLowerCase();
      const db = load();
      for (const rec of Object.values(db.authUsers || {})) {
        if (rec?.email && String(rec.email).toLowerCase() === target) {
          return rec;
        }
      }
      return null;
    },
    async putAuthUser(user) {
      const db = load();
      if (!db.authUsers || typeof db.authUsers !== 'object') db.authUsers = {};
      db.authUsers[user.id] = user;
      save(db);
    },
    async deleteAuthUser(userId) {
      const db = load();
      if (db.authUsers && db.authUsers[userId]) {
        delete db.authUsers[userId];
        save(db);
      }
    },
    async getAuthAccount(provider, providerAccountId) {
      const db = load();
      const key = `${provider}:${providerAccountId}`;
      return db.authAccounts?.[key] ?? null;
    },
    async putAuthAccount(account) {
      const db = load();
      if (!db.authAccounts || typeof db.authAccounts !== 'object') db.authAccounts = {};
      db.authAccounts[`${account.provider}:${account.providerAccountId}`] = account;
      save(db);
    },
    async deleteAuthAccount(provider, providerAccountId) {
      const db = load();
      const key = `${provider}:${providerAccountId}`;
      if (db.authAccounts && db.authAccounts[key]) {
        delete db.authAccounts[key];
        save(db);
      }
    },
    async listAuthAccountsForUser(userId) {
      const db = load();
      return Object.values(db.authAccounts || {}).filter((rec) => rec?.userId === userId);
    },
    async deleteAuthAccountsForUser(userId) {
      const db = load();
      let removed = 0;
      for (const [k, rec] of Object.entries(db.authAccounts || {})) {
        if (rec?.userId === userId) {
          delete db.authAccounts[k];
          removed += 1;
        }
      }
      if (removed > 0) save(db);
      return removed;
    },
    async getAuthSession(sessionToken) {
      const db = load();
      return db.authSessions?.[sha256Hex(sessionToken)] ?? null;
    },
    async putAuthSession(session) {
      const db = load();
      if (!db.authSessions || typeof db.authSessions !== 'object') db.authSessions = {};
      db.authSessions[sha256Hex(session.sessionToken)] = session;
      save(db);
    },
    async deleteAuthSession(sessionToken) {
      const db = load();
      const key = sha256Hex(sessionToken);
      if (db.authSessions && db.authSessions[key]) {
        delete db.authSessions[key];
        save(db);
      }
    },
    async deleteAuthSessionsForUser(userId) {
      const db = load();
      let removed = 0;
      for (const [k, rec] of Object.entries(db.authSessions || {})) {
        if (rec?.userId === userId) {
          delete db.authSessions[k];
          removed += 1;
        }
      }
      if (removed > 0) save(db);
      return removed;
    },
    async deleteAuthOtherSessionsForUser(userId, keepSessionToken) {
      const keepKey = keepSessionToken ? sha256Hex(keepSessionToken) : null;
      const db = load();
      let removed = 0;
      for (const [k, rec] of Object.entries(db.authSessions || {})) {
        if (rec?.userId === userId && k !== keepKey) {
          delete db.authSessions[k];
          removed += 1;
        }
      }
      if (removed > 0) save(db);
      return removed;
    },
    async putAuthVerificationToken(vt) {
      const db = load();
      if (!db.authVerificationTokens || typeof db.authVerificationTokens !== 'object') {
        db.authVerificationTokens = {};
      }
      db.authVerificationTokens[`${vt.identifier}:${vt.token}`] = vt;
      save(db);
    },
    async consumeAuthVerificationToken(identifier, token) {
      const db = load();
      const key = `${identifier}:${token}`;
      const rec = db.authVerificationTokens?.[key];
      if (!rec) return null;
      delete db.authVerificationTokens[key];
      save(db);
      return rec;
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
      signal: AbortSignal.timeout(2500),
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
  let inFlightTokenPromise = null;

  function fetchWithTimeout(url, init = {}, timeoutMs = 10_000) {
    return fetchImpl(url, {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(timeoutMs),
    });
  }

  async function getAuthHeaders(forceRefresh = false) {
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
    if (!forceRefresh && cachedToken && tokenExpiresAt > now) {
      return {
        Authorization: `Bearer ${cachedToken}`,
        'Content-Type': 'application/json',
      };
    }

    if (!inFlightTokenPromise) {
      inFlightTokenPromise = (async () => {
        const resp = await fetchWithTimeout(
          METADATA_TOKEN_URL,
          { headers: { 'Metadata-Flavor': 'Google' } },
          3000,
        );
        if (!resp.ok) {
          throw new Error(`Failed to obtain GCP metadata access token (status ${resp.status})`);
        }
        const data = await resp.json();
        if (!data || typeof data.access_token !== 'string' || !data.access_token) {
          throw new Error('Invalid token response from GCP metadata server');
        }
        const ttlSec = typeof data.expires_in === 'number' ? data.expires_in : 300;
        cachedToken = data.access_token;
        tokenExpiresAt = nowFn() + Math.max(30, ttlSec - 60) * 1000;
        return cachedToken;
      })().finally(() => {
        inFlightTokenPromise = null;
      });
    }
    const token = await inFlightTokenPromise;
    return {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };
  }

  async function authedFetch(url, init = {}, timeoutMs = 10_000) {
    const headers = await getAuthHeaders(false);
    let resp = await fetchWithTimeout(url, { ...init, headers }, timeoutMs);
    if (resp.status === 401 && !emulatorHost && !staticToken && typeof options.getAccessToken !== 'function') {
      cachedToken = null;
      tokenExpiresAt = 0;
      const freshHeaders = await getAuthHeaders(true);
      resp = await fetchWithTimeout(url, { ...init, headers: freshHeaders }, timeoutMs);
    }
    return resp;
  }

  function docUrl(collection, docId) {
    return `${docsBaseUrl}/${encodeURIComponent(collection)}/${encodeURIComponent(docId)}`;
  }

  function docResourceName(collection, docId) {
    return `${dbPath}/documents/${collection}/${docId}`;
  }

  async function getRawDoc(collection, docId) {
    const resp = await authedFetch(docUrl(collection, docId), { method: 'GET' });
    if (resp.status === 404) return null;
    if (!resp.ok) {
      throw new Error(`Firestore GET ${collection} failed (status ${resp.status})`);
    }
    return resp.json();
  }

  async function patchDoc(collection, docId, fields, preconditionQuery = '') {
    const url = `${docUrl(collection, docId)}${preconditionQuery}`;
    return authedFetch(url, {
      method: 'PATCH',
      body: JSON.stringify({ fields }),
    });
  }

  async function deleteDoc(collection, docId, preconditionQuery = '') {
    const resp = await authedFetch(`${docUrl(collection, docId)}${preconditionQuery}`, {
      method: 'DELETE',
    });
    if (!resp.ok && resp.status !== 404) {
      throw new Error(`Firestore DELETE ${collection} failed (status ${resp.status})`);
    }
  }

  return {
    backend: 'firestore',
    async checkReady() {
      try {
        // Use a non-reserved doc ID (Firestore reserves ^__.*__$). A document-level 404 proves
        // metadata ADC token acquisition, IAM read access, and Firestore reachability.
        const resp = await authedFetch(docUrl('profiles', 'readiness-probe'), { method: 'GET' }, 5_000);
        if (resp.status === 200) {
          return { ok: true, backend: 'firestore' };
        }
        if (resp.status === 404) {
          const text = await resp.text().catch(() => '');
          if (/database .* does not exist/i.test(text)) {
            return { ok: false, backend: 'firestore', error: 'Firestore database does not exist' };
          }
          return { ok: true, backend: 'firestore' };
        }
        return { ok: false, backend: 'firestore', error: `Firestore readiness check failed (status ${resp.status})` };
      } catch (err) {
        return { ok: false, backend: 'firestore', error: err?.message || 'Firestore readiness check error' };
      }
    },
    async getUser(profileId) {
      const doc = await getRawDoc('profiles', profileId);
      return decodeUserDoc(doc)?.record ?? null;
    },
    async putUser(profileId, record, opts = {}) {
      const fields = encodeUserFields(record);

      if (opts.expectedSyncVersion === undefined && !opts.createOnly) {
        const resp = await patchDoc('profiles', profileId, fields);
        if (!resp.ok) {
          throw new Error(`Firestore PATCH profiles failed (status ${resp.status})`);
        }
        return { ok: true, record };
      }

      if (opts.createOnly) {
        const resp = await patchDoc('profiles', profileId, fields, '?currentDocument.exists=false');
        if (resp.status === 400 || resp.status === 409) {
          const errBody = await resp.json().catch(() => null);
          const grpcStatus = errBody?.error?.status;
          if (
            resp.status === 409 ||
            grpcStatus === 'FAILED_PRECONDITION' ||
            grpcStatus === 'ALREADY_EXISTS' ||
            grpcStatus === 'ABORTED'
          ) {
            const fresh = decodeUserDoc(await getRawDoc('profiles', profileId));
            return { ok: false, conflict: true, current: fresh?.record ?? null };
          }
        }
        if (!resp.ok) {
          throw new Error(`Firestore create PATCH profiles failed (status ${resp.status})`);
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
      const authProvider = decodeStringField(doc.fields.authProvider);
      const googleSubHash = decodeStringField(doc.fields.googleSubHash);
      const googleAudience = decodeStringField(doc.fields.googleAudience);
      const bindingMac = decodeStringField(doc.fields.bindingMac);
      const googleVerifiedAt = doc.fields.googleVerifiedAt
        ? decodeIntField(doc.fields.googleVerifiedAt, 0)
        : undefined;
      return {
        profileId,
        ...(authProvider ? { authProvider } : {}),
        ...(googleSubHash ? { googleSubHash } : {}),
        ...(googleAudience ? { googleAudience } : {}),
        ...(googleVerifiedAt !== undefined ? { googleVerifiedAt } : {}),
        ...(bindingMac ? { bindingMac } : {}),
        createdAt: decodeIntField(doc.fields.createdAt, 0),
        expiresAt: decodeIntField(doc.fields.expiresAt, 0),
      };
    },
    async putSession(sessionId, session) {
      const fields = {
        profileId: encodeStringField(session.profileId),
        createdAt: encodeIntField(session.createdAt),
        expiresAt: encodeIntField(session.expiresAt),
        expireAt: encodeTimestampField(session.expiresAt),
      };
      if (session.authProvider) {
        fields.authProvider = encodeStringField(session.authProvider);
      }
      if (session.googleSubHash) {
        fields.googleSubHash = encodeStringField(session.googleSubHash);
      }
      if (session.googleAudience) {
        fields.googleAudience = encodeStringField(session.googleAudience);
      }
      if (typeof session.googleVerifiedAt === 'number' && Number.isFinite(session.googleVerifiedAt)) {
        fields.googleVerifiedAt = encodeIntField(session.googleVerifiedAt);
      }
      if (session.bindingMac) {
        fields.bindingMac = encodeStringField(session.bindingMac);
      }
      const resp = await patchDoc('sessions', sha256Hex(sessionId), fields);
      if (!resp.ok) {
        throw new Error(`Firestore PATCH sessions failed (status ${resp.status})`);
      }
    },
    async deleteSession(sessionId) {
      await deleteDoc('sessions', sha256Hex(sessionId));
    },
    async deleteSessionsForProfile(profileId) {
      const queryUrl = `${docsBaseUrl}:runQuery`;
      const resp = await authedFetch(queryUrl, {
        method: 'POST',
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
        const commitResp = await authedFetch(commitUrl, {
          method: 'POST',
          body: JSON.stringify({ writes: batch }),
        });
        if (!commitResp.ok) {
          throw new Error(`Firestore batch delete sessions failed (status ${commitResp.status})`);
        }
      }
    },
    async deleteOtherSessionsForProfile(profileId, keepSessionId) {
      const keepSuffix = keepSessionId ? `/sessions/${sha256Hex(keepSessionId)}` : null;
      const queryUrl = `${docsBaseUrl}:runQuery`;
      const resp = await authedFetch(queryUrl, {
        method: 'POST',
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
        const commitResp = await authedFetch(commitUrl, {
          method: 'POST',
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
      const commitUrl = `${docsBaseUrl}:commit`;
      const resp = await authedFetch(commitUrl, {
        method: 'POST',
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
        const precond = existing?.updateTime
          ? `?currentDocument.updateTime=${encodeURIComponent(existing.updateTime)}`
          : '';
        try {
          await deleteDoc('playIdIndex', docId, precond);
        } catch (err) {
          // Ignore precondition conflict if another request already updated/deleted the index
          if (!String(err?.message || '').includes('status 400') && !String(err?.message || '').includes('status 409')) {
            throw err;
          }
        }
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
      const queryUrl = `${docsBaseUrl}:runQuery`;
      const resp = await authedFetch(queryUrl, {
        method: 'POST',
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
            limit: 50,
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
    async putHandHistory(profileId, record) {
      const cleanRecord = { ...record, syncedToServer: true };
      const summary = extractSummaryForStore(cleanRecord);
      const url = `${docUrl('profiles', profileId)}/handHistory/${encodeURIComponent(cleanRecord.id)}`;
      const resp = await authedFetch(url, {
        method: 'PATCH',
        body: JSON.stringify({
          fields: {
            summaryJson: encodeStringField(JSON.stringify(summary)),
            recordJson: encodeStringField(JSON.stringify(cleanRecord)),
            completedAt: encodeIntField(cleanRecord.completedAt),
            mode: encodeStringField(cleanRecord.mode),
            matchId: encodeStringField(cleanRecord.matchId),
            updatedAt: encodeIntField(nowFn()),
          },
        }),
      });
      if (!resp.ok) {
        throw new Error(`Firestore PATCH handHistory failed (status ${resp.status})`);
      }
      return summary;
    },
    async listHandHistory(profileId, opts = {}) {
      const limit = Math.max(1, Math.min(100, Math.floor(Number(opts.limit) || 50)));
      const before =
        typeof opts.before === 'number' && Number.isFinite(opts.before) ? opts.before : null;
      const queryUrl = `${docUrl('profiles', profileId)}:runQuery`;
      const structuredQuery = {
        from: [{ collectionId: 'handHistory' }],
        orderBy: [{ field: { fieldPath: 'completedAt' }, direction: 'DESCENDING' }],
        select: { fields: [{ fieldPath: 'summaryJson' }, { fieldPath: 'completedAt' }] },
        limit: limit + 1,
      };
      if (before !== null) {
        structuredQuery.where = {
          fieldFilter: {
            field: { fieldPath: 'completedAt' },
            op: 'LESS_THAN',
            value: encodeIntField(before),
          },
        };
      }
      const resp = await authedFetch(queryUrl, {
        method: 'POST',
        body: JSON.stringify({ structuredQuery }),
      });
      if (!resp.ok) {
        throw new Error(`Firestore runQuery handHistory failed (status ${resp.status})`);
      }
      const rows = await resp.json();
      if (!Array.isArray(rows)) {
        return { items: [], nextBefore: null, hasMore: false };
      }
      const parsed = [];
      for (const row of rows) {
        const fields = row?.document?.fields;
        if (!fields) continue;
        const summary = decodeJsonField(fields.summaryJson, null);
        if (summary && typeof summary === 'object') {
          parsed.push({ ...summary, syncedToServer: true });
        }
      }
      const hasMore = parsed.length > limit;
      const items = parsed.slice(0, limit);
      const nextBefore = hasMore && items.length > 0 ? items[items.length - 1].completedAt : null;
      return { items, nextBefore, hasMore };
    },
    async getHandHistory(profileId, handId) {
      const url = `${docUrl('profiles', profileId)}/handHistory/${encodeURIComponent(handId)}`;
      const resp = await authedFetch(url, { method: 'GET' });
      if (resp.status === 404) return null;
      if (!resp.ok) {
        throw new Error(`Firestore GET handHistory failed (status ${resp.status})`);
      }
      const doc = await resp.json();
      const record = decodeJsonField(doc?.fields?.recordJson, null);
      if (!record || typeof record !== 'object') return null;
      return { ...record, syncedToServer: true };
    },
    async deleteHandHistory(profileId, handId) {
      const url = `${docUrl('profiles', profileId)}/handHistory/${encodeURIComponent(handId)}`;
      const resp = await authedFetch(url, { method: 'DELETE' });
      if (resp.status === 404) return false;
      if (!resp.ok) {
        throw new Error(`Firestore DELETE handHistory failed (status ${resp.status})`);
      }
      return true;
    },
    async deleteHandHistoryForProfile(profileId) {
      const queryUrl = `${docUrl('profiles', profileId)}:runQuery`;
      const resp = await authedFetch(queryUrl, {
        method: 'POST',
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'handHistory' }],
            select: { fields: [{ fieldPath: '__name__' }] },
          },
        }),
      });
      if (!resp.ok) {
        throw new Error(`Firestore runQuery handHistory delete failed (status ${resp.status})`);
      }
      const rows = await resp.json();
      if (!Array.isArray(rows)) return;
      const writes = rows
        .map((r) => r?.document?.name)
        .filter((name) => typeof name === 'string' && name.includes('/handHistory/'))
        .map((name) => ({ delete: name }));
      if (writes.length === 0) return;

      const commitUrl = `${docsBaseUrl}:commit`;
      for (let i = 0; i < writes.length; i += 400) {
        const batch = writes.slice(i, i + 400);
        const commitResp = await authedFetch(commitUrl, {
          method: 'POST',
          body: JSON.stringify({ writes: batch }),
        });
        if (!commitResp.ok) {
          throw new Error(`Firestore batch delete handHistory failed (status ${commitResp.status})`);
        }
      }
    },
  };
}

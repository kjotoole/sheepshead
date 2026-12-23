import { ActiveMatchSnapshot, isValidActiveMatchSnapshot } from './matchSession';
import {
  createEmptyCareerStats,
  PlayerCareerStats,
  sanitizeCareerStats,
  UserProfileRecord,
} from './profiles';
import {
  createEmptyPlayerMemory,
  PlayerStyleMemory,
  sanitizePlayerStyleMemory,
} from './playerMemory';
import {
  FORBIDDEN_KEYS,
  isPlainObject,
  sanitizePlayerName,
  ValidatedSettings,
  validatePersistedSettings,
} from './settingsValidation';

export const SYNC_BASELINE_SCHEMA_VERSION = 1 as const;

const MEMORY_NUMERIC_KEYS = [
  'handsObserved',
  'pickOpportunities',
  'picks',
  'thinPicks',
  'thinPickWins',
  'passStrongCount',
  'mauerWinsAsPartner',
  'mauerWinsAsDefender',
  'mauerLosses',
  'aloneCalls',
  'aloneWins',
  'crackOpportunities',
  'cracks',
  'crackWins',
  'schmearPlays',
  'earlyTrumpLeads',
  'highBuryCount',
  'trumpBuryCount',
] as const;

/**
 * Snapshot of the last state confirmed synced with the server for a given profile.
 * Used as the common ancestor in 3-way conflict reconciliation so concurrent edits
 * across browsers/tabs/offline play merge without losing hands or rating progress.
 */
export interface ProfileSyncBaseline {
  version: typeof SYNC_BASELINE_SCHEMA_VERSION;
  syncVersion: number;
  updatedAt: number;
  dirty: boolean;
  displayName: string;
  stats: PlayerCareerStats;
  humanRating: number;
  completedLessons: string[];
  playerMemory: PlayerStyleMemory;
  activeMatchSavedAt: number | null;
}

export function hasMeaningfulSettingsProgress(
  settings: ValidatedSettings | null | undefined,
): boolean {
  if (!settings) return false;
  if (settings.humanRating !== 1200) return true;
  if (settings.completedLessons.length > 0) return true;
  if (settings.playerMemory.handsObserved > 0) return true;
  return false;
}

export function createSyncBaseline(params: {
  profile: UserProfileRecord;
  settings?: ValidatedSettings | null;
  activeMatch?: ActiveMatchSnapshot | null;
  updatedAt?: number;
  dirty?: boolean;
}): ProfileSyncBaseline {
  const { profile, settings, activeMatch } = params;
  return {
    version: SYNC_BASELINE_SCHEMA_VERSION,
    syncVersion: Math.max(0, Math.floor(profile.syncVersion)),
    updatedAt:
      typeof params.updatedAt === 'number' && Number.isFinite(params.updatedAt)
        ? params.updatedAt
        : Date.now(),
    dirty: params.dirty === true,
    displayName: sanitizePlayerName(profile.displayName, 'Player'),
    stats: sanitizeCareerStats(profile.stats),
    humanRating:
      settings && Number.isFinite(settings.humanRating)
        ? Math.max(400, Math.min(2600, Math.round(settings.humanRating)))
        : 1200,
    completedLessons: settings ? [...settings.completedLessons] : [],
    playerMemory: settings
      ? sanitizePlayerStyleMemory(settings.playerMemory)
      : createEmptyPlayerMemory(),
    activeMatchSavedAt:
      activeMatch && typeof activeMatch.savedAt === 'number' && Number.isFinite(activeMatch.savedAt)
        ? activeMatch.savedAt
        : null,
  };
}

export function validateSyncBaseline(raw: unknown): ProfileSyncBaseline | null {
  if (!isPlainObject(raw)) return null;
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN_KEYS.has(key)) return null;
  }
  if (raw.version !== SYNC_BASELINE_SCHEMA_VERSION) return null;

  const syncVersion =
    typeof raw.syncVersion === 'number' && Number.isFinite(raw.syncVersion) && raw.syncVersion >= 0
      ? Math.floor(raw.syncVersion)
      : 0;
  const updatedAt =
    typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) && raw.updatedAt >= 0
      ? raw.updatedAt
      : 0;
  const humanRating =
    typeof raw.humanRating === 'number' && Number.isFinite(raw.humanRating)
      ? Math.max(400, Math.min(2600, Math.round(raw.humanRating)))
      : 1200;
  const completedLessons = Array.isArray(raw.completedLessons)
    ? Array.from(
        new Set(raw.completedLessons.filter((v): v is string => typeof v === 'string')),
      )
    : [];
  const activeMatchSavedAt =
    typeof raw.activeMatchSavedAt === 'number' &&
    Number.isFinite(raw.activeMatchSavedAt) &&
    raw.activeMatchSavedAt >= 0
      ? raw.activeMatchSavedAt
      : null;

  return {
    version: SYNC_BASELINE_SCHEMA_VERSION,
    syncVersion,
    updatedAt,
    dirty: raw.dirty === true,
    displayName: sanitizePlayerName(raw.displayName, 'Player'),
    stats: sanitizeCareerStats(raw.stats ?? createEmptyCareerStats()),
    humanRating,
    completedLessons,
    playerMemory: sanitizePlayerStyleMemory(raw.playerMemory),
    activeMatchSavedAt,
  };
}

/**
 * 3-way merge for career stats using the last synced baseline as the ancestor.
 * Monotonic counters never lose progress from either side and never subtract hands
 * if a local device happened to hold a stale/reset snapshot.
 */
export function mergeCareerStatsThreeWay(
  base: PlayerCareerStats | null,
  local: PlayerCareerStats,
  server: PlayerCareerStats,
): PlayerCareerStats {
  const safeBase = base ? sanitizeCareerStats(base) : null;
  const safeLocal = sanitizeCareerStats(local);
  const safeServer = sanitizeCareerStats(server);

  if (!safeBase) {
    // No common ancestor (e.g., first sync after upgrade or fresh browser with unsynced local stats)
    if (safeServer.handsPlayed === 0) return safeLocal;
    if (safeLocal.handsPlayed === 0) return safeServer;
    const primary = safeLocal.handsPlayed > safeServer.handsPlayed ? safeLocal : safeServer;
    const secondary = primary === safeLocal ? safeServer : safeLocal;
    return sanitizeCareerStats({
      ...primary,
      bestHandScore: Math.max(primary.bestHandScore, secondary.bestHandScore),
      bestStreak: Math.max(primary.bestStreak, secondary.bestStreak),
      lastPlayedAt:
        Math.max(primary.lastPlayedAt ?? 0, secondary.lastPlayedAt ?? 0) || null,
    });
  }

  const addDelta = (sVal: number, lVal: number, bVal: number): number =>
    sVal + Math.max(0, lVal - bVal);

  const localProgressed = safeLocal.handsPlayed >= safeBase.handsPlayed;
  const handsPlayed = addDelta(
    safeServer.handsPlayed,
    safeLocal.handsPlayed,
    safeBase.handsPlayed,
  );
  const handsWon = Math.min(
    handsPlayed,
    addDelta(safeServer.handsWon, safeLocal.handsWon, safeBase.handsWon),
  );
  const picks = Math.min(
    handsPlayed,
    addDelta(safeServer.picks, safeLocal.picks, safeBase.picks),
  );
  const pickWins = Math.min(
    picks,
    addDelta(safeServer.pickWins, safeLocal.pickWins, safeBase.pickWins),
  );
  const solos = Math.min(
    picks,
    addDelta(safeServer.solos, safeLocal.solos, safeBase.solos),
  );
  const soloWins = Math.min(
    solos,
    addDelta(safeServer.soloWins, safeLocal.soloWins, safeBase.soloWins),
  );
  const leastersWon = Math.min(
    handsWon,
    addDelta(safeServer.leastersWon, safeLocal.leastersWon, safeBase.leastersWon),
  );
  const totalPoints = addDelta(
    safeServer.totalPoints,
    safeLocal.totalPoints,
    safeBase.totalPoints,
  );
  const netDelta = localProgressed ? safeLocal.netScore - safeBase.netScore : 0;
  const netScore = safeServer.netScore + netDelta;
  const bestHandScore =
    safeServer.handsPlayed === 0
      ? safeLocal.bestHandScore
      : safeLocal.handsPlayed === 0
        ? safeServer.bestHandScore
        : Math.max(safeServer.bestHandScore, safeLocal.bestHandScore);
  const localIsNewer = (safeLocal.lastPlayedAt ?? 0) > (safeServer.lastPlayedAt ?? 0);
  const currentStreak = Math.min(
    handsWon,
    localIsNewer && localProgressed ? safeLocal.currentStreak : safeServer.currentStreak,
  );
  const bestStreak = Math.max(safeServer.bestStreak, safeLocal.bestStreak, currentStreak);
  const lastPlayedAt =
    Math.max(safeServer.lastPlayedAt ?? 0, safeLocal.lastPlayedAt ?? 0) || null;

  return sanitizeCareerStats({
    handsPlayed,
    handsWon,
    picks,
    pickWins,
    solos,
    soloWins,
    leastersWon,
    totalPoints,
    netScore,
    bestHandScore,
    currentStreak,
    bestStreak,
    lastPlayedAt,
  });
}

export function mergePlayerMemoryThreeWay(
  base: PlayerStyleMemory | null,
  local: PlayerStyleMemory,
  server: PlayerStyleMemory,
  preferLocalHighlight: boolean,
): PlayerStyleMemory {
  const safeLocal = sanitizePlayerStyleMemory(local);
  const safeServer = sanitizePlayerStyleMemory(server);
  if (!base) {
    return safeLocal.handsObserved > safeServer.handsObserved ? safeLocal : safeServer;
  }
  const safeBase = sanitizePlayerStyleMemory(base);
  const merged: PlayerStyleMemory = { ...safeServer };
  for (const key of MEMORY_NUMERIC_KEYS) {
    const delta = Math.max(0, safeLocal[key] - safeBase[key]);
    merged[key] = Math.min(99999, safeServer[key] + delta);
  }
  merged.lastHandHighlight = preferLocalHighlight
    ? (safeLocal.lastHandHighlight ?? safeServer.lastHandHighlight)
    : (safeServer.lastHandHighlight ?? safeLocal.lastHandHighlight);
  return merged;
}

export function mergeSettingsThreeWay(
  base: ProfileSyncBaseline | null,
  local: ValidatedSettings | null,
  server: ValidatedSettings | null,
  preferLocalHighlight = false,
): ValidatedSettings | null {
  if (!server) return local;
  if (!local) return server;

  let mergedRating: number;
  if (base) {
    const ratingDelta = local.humanRating - base.humanRating;
    mergedRating = Math.max(400, Math.min(2600, Math.round(server.humanRating + ratingDelta)));
  } else if (local.humanRating !== 1200 && server.humanRating === 1200) {
    mergedRating = local.humanRating;
  } else {
    mergedRating = server.humanRating;
  }

  const completedLessons = Array.from(
    new Set([...server.completedLessons, ...local.completedLessons]),
  );

  const playerMemory = mergePlayerMemoryThreeWay(
    base?.playerMemory ?? null,
    local.playerMemory,
    server.playerMemory,
    preferLocalHighlight,
  );

  const players = server.players.map((p, idx) =>
    idx === 0 && p.isHuman ? { ...p, rating: mergedRating } : p,
  );

  return {
    ...server,
    humanRating: mergedRating,
    players,
    completedLessons,
    playerMemory,
  };
}

export function mergeActiveMatchThreeWay(params: {
  baseActiveMatchSavedAt: number | null;
  local: ActiveMatchSnapshot | null;
  server: ActiveMatchSnapshot | null;
}): ActiveMatchSnapshot | null {
  const { baseActiveMatchSavedAt, local, server } = params;
  if (local && server) {
    return local.savedAt >= server.savedAt ? local : server;
  }
  if (!local && server) {
    // Only treat local null as an intentional clear if we previously synced this match (or older)
    if (baseActiveMatchSavedAt !== null && server.savedAt <= baseActiveMatchSavedAt) {
      return null;
    }
    return server;
  }
  if (local && !server) {
    // Only treat server null as an intentional clear if local wasn't saved more recently
    if (baseActiveMatchSavedAt !== null && local.savedAt <= baseActiveMatchSavedAt) {
      return null;
    }
    return local;
  }
  return null;
}

export interface ReconcileResult {
  displayName: string;
  stats: PlayerCareerStats;
  settings: ValidatedSettings | null;
  activeMatch: ActiveMatchSnapshot | null;
}

export function reconcileProfileConflict(params: {
  baseline: ProfileSyncBaseline | null;
  localProfile: UserProfileRecord;
  localSettings: ValidatedSettings | null;
  localActiveMatch: ActiveMatchSnapshot | null;
  serverProfile: UserProfileRecord;
  serverSettings: unknown;
  serverActiveMatch: unknown;
}): ReconcileResult {
  const {
    baseline,
    localProfile,
    localSettings,
    localActiveMatch,
    serverProfile,
    serverSettings,
    serverActiveMatch,
  } = params;

  const validatedServerSettings =
    serverSettings !== null && serverSettings !== undefined
      ? validatePersistedSettings(serverSettings)
      : null;
  const validatedServerMatch =
    serverActiveMatch !== null &&
    serverActiveMatch !== undefined &&
    isValidActiveMatchSnapshot(serverActiveMatch)
      ? serverActiveMatch
      : null;

  const localDisplayChanged =
    baseline !== null && localProfile.displayName !== baseline.displayName;
  const displayName =
    localDisplayChanged || !serverProfile.displayName
      ? localProfile.displayName
      : serverProfile.displayName;

  const stats = mergeCareerStatsThreeWay(
    baseline?.stats ?? null,
    localProfile.stats,
    serverProfile.stats,
  );

  const localIsNewer =
    (localProfile.stats.lastPlayedAt ?? 0) > (serverProfile.stats.lastPlayedAt ?? 0);
  const settings = mergeSettingsThreeWay(
    baseline,
    localSettings,
    validatedServerSettings,
    localIsNewer,
  );

  const activeMatch = mergeActiveMatchThreeWay({
    baseActiveMatchSavedAt: baseline?.activeMatchSavedAt ?? null,
    local: localActiveMatch,
    server: validatedServerMatch,
  });

  return {
    displayName,
    stats,
    settings,
    activeMatch,
  };
}

/**
 * Detects devices that hold unsynced progress (e.g. from before the Guest Import 409 bug fix)
 * while the server still has an empty profile record.
 */
export function shouldPushLocalOverEmptyServer(params: {
  localProfile: UserProfileRecord | null;
  localSettings: ValidatedSettings | null;
  localActiveMatch: ActiveMatchSnapshot | null;
  serverProfile: UserProfileRecord;
  serverSettings: unknown;
  serverActiveMatch: unknown;
}): boolean {
  const {
    localProfile,
    localSettings,
    localActiveMatch,
    serverProfile,
    serverSettings,
    serverActiveMatch,
  } = params;
  const serverEmpty =
    serverProfile.stats.handsPlayed === 0 &&
    (serverSettings === null || serverSettings === undefined) &&
    (serverActiveMatch === null || serverActiveMatch === undefined);
  if (!serverEmpty) return false;
  if (localProfile && localProfile.stats.handsPlayed > 0) return true;
  if (hasMeaningfulSettingsProgress(localSettings)) return true;
  if (localActiveMatch !== null) return true;
  return false;
}

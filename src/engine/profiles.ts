import { FORBIDDEN_KEYS, isPlainObject, sanitizePlayerName } from './settingsValidation';

const PROFILE_STORE_SCHEMA_VERSION = 1 as const;
export const GUEST_PROFILE_ID = 'guest';
const MAX_SAVED_PROFILES = 12;

// NOTE: These keys are actively used as the live AsyncStorage keys for Guest profiles
// (do NOT rename without a data migration, or existing Guest progress will be lost).
export const LEGACY_SETTINGS_STORAGE_KEY = 'sheepshead_club_settings_v1';
export const LEGACY_ACTIVE_MATCH_STORAGE_KEY = 'sheepshead_club_active_match_v1';
const LEGACY_HAND_HISTORY_STORAGE_KEY = 'sheepshead_club_hand_history_v1';
export const PROFILE_STORE_STORAGE_KEY = 'sheepshead_club_profiles_v1';

export type PrimaryAuthProvider = 'google' | 'apple' | 'keycloak';
export type AuthProviderId = PrimaryAuthProvider | 'google-play';

const ALLOWED_AVATAR_HOST_SUFFIXES = [
  '.googleusercontent.com',
  '.ggpht.com',
] as const;

const ALLOWED_AVATAR_EXACT_HOSTS = new Set<string>([
  'lh3.googleusercontent.com',
  'lh4.googleusercontent.com',
  'lh5.googleusercontent.com',
  'lh6.googleusercontent.com',
  'googleusercontent.com',
  'ggpht.com',
]);

const ALLOWED_INTERNAL_ROUTES = new Set<string>([
  '/',
  '/profile',
  '/settings',
  '/play',
  '/multiplayer',
  '/training',
  '/history',
  '/join',
  '/room',
]);

const SAFE_ROOM_CODE_RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{10}$/;
const SAFE_INVITE_TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;

// Strip ASCII C0/C1 control characters and Unicode bidi override / zero-width spoofing marks
const UNSAFE_TEXT_CHARS =
  /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
const UNSAFE_TEXT_CHARS_TEST =
  /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/;

const SAFE_PROFILE_ID_RE = /^(guest|google_[a-f0-9]{16,32}|local_[a-zA-Z0-9_-]{8,40}|[A-Za-z0-9][A-Za-z0-9_-]{7,63})$/;
const SAFE_PROVIDER_ACCOUNT_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const SAFE_EMAIL_RE = /^[^\s@<>()[\]\\,;:"]{1,64}@[^\s@<>()[\]\\,;:"]{1,190}\.[^\s@<>()[\]\\,;:"]{2,24}$/;
const SAFE_SCOPE_RE = /^[A-Za-z0-9:_./-]{1,128}$/;

export interface LinkedAccount {
  provider: AuthProviderId;
  providerAccountId: string;
  displayName: string;
  gamerTag?: string;
  email?: string;
  avatarUrl?: string;
  linkedAt: number;
  verified: boolean;
  scopes?: string[];
}

export interface PlayerCareerStats {
  handsPlayed: number;
  handsWon: number;
  picks: number;
  pickWins: number;
  solos: number;
  soloWins: number;
  leastersWon: number;
  totalPoints: number;
  netScore: number;
  bestHandScore: number;
  currentStreak: number;
  bestStreak: number;
  lastPlayedAt: number | null;
}

export interface UserProfileRecord {
  id: string;
  kind: 'guest' | 'registered';
  displayName: string;
  email?: string;
  avatarUrl?: string;
  createdAt: number;
  lastActiveAt: number;
  linkedAccounts: LinkedAccount[];
  stats: PlayerCareerStats;
  syncVersion: number;
}

export interface ProfileStoreSnapshot {
  version: typeof PROFILE_STORE_SCHEMA_VERSION;
  activeProfileId: string;
  profiles: UserProfileRecord[];
}

export interface CareerHandMeta {
  isPicker?: boolean;
  isSolo?: boolean;
  isLeaster?: boolean;
  trickPoints?: number;
  playedAt?: number;
}

export interface ProfileStorageKeys {
  settingsKey: string;
  activeMatchKey: string;
  syncMetaKey: string;
  handHistoryKey: string;
}

// ---------------------------------------------------------------------------
// Base64URL & PKCE helpers (pure JS/WebCrypto — works in Node, Hermes, Web)
// ---------------------------------------------------------------------------

const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_ALPHABET[(triple >> 18) & 0x3f];
    out += BASE64_ALPHABET[(triple >> 12) & 0x3f];
    if (i + 1 < bytes.length) out += BASE64_ALPHABET[(triple >> 6) & 0x3f];
    if (i + 2 < bytes.length) out += BASE64_ALPHABET[triple & 0x3f];
  }
  return out.replace(/\+/g, '-').replace(/\//g, '_');
}

export function utf8ToBytes(str: string): Uint8Array {
  return new TextEncoder().encode(str);
}

export async function sha256Bytes(
  input: string | Uint8Array,
  sha256Impl?: (bytes: Uint8Array) => Promise<Uint8Array>,
): Promise<Uint8Array> {
  const bytes = typeof input === 'string' ? utf8ToBytes(input) : input;
  if (sha256Impl) {
    return sha256Impl(bytes);
  }
  const gCrypto = (
    globalThis as {
      crypto?: {
        subtle?: {
          digest: (algo: string, data: ArrayBuffer | Uint8Array) => Promise<ArrayBuffer>;
        };
      };
    }
  ).crypto;

  if (gCrypto?.subtle && typeof gCrypto.subtle.digest === 'function') {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await gCrypto.subtle.digest('SHA-256', copy.buffer);
    return new Uint8Array(digest);
  }
  throw new Error('WebCrypto SHA-256 unavailable; provide a platform sha256 digest implementation.');
}

/**
 * Generates cryptographically strong random bytes. Fails closed if no CSPRNG is available.
 * Never falls back to Math.random() for security-sensitive OAuth values.
 */
export function getSecureRandomBytes(
  length: number,
  provider?: (size: number) => Uint8Array,
): Uint8Array {
  if (provider) {
    const bytes = provider(length);
    if (bytes.length === length) return bytes;
  }
  const gCrypto = (
    globalThis as {
      crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array };
    }
  ).crypto;
  if (gCrypto && typeof gCrypto.getRandomValues === 'function') {
    const buf = new Uint8Array(length);
    gCrypto.getRandomValues(buf);
    return buf;
  }
  throw new Error('Secure random generator unavailable; refusing insecure OAuth flow.');
}

export async function computeCodeChallengeS256(
  codeVerifier: string,
  sha256Impl?: (bytes: Uint8Array) => Promise<Uint8Array>,
): Promise<string> {
  const digest = await sha256Bytes(codeVerifier, sha256Impl);
  return bytesToBase64Url(digest);
}

export async function generateOAuthRequestParams(opts?: {
  getRandomBytes?: (size: number) => Uint8Array;
  sha256?: (bytes: Uint8Array) => Promise<Uint8Array>;
  now?: number;
}): Promise<{
  state: string;
  nonce: string;
  codeVerifier: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
  createdAt: number;
}> {
  const rng = opts?.getRandomBytes;
  const state = bytesToBase64Url(getSecureRandomBytes(32, rng));
  const nonce = bytesToBase64Url(getSecureRandomBytes(32, rng));
  // 64 random bytes -> 86-char base64url verifier (within RFC 7636 43..128 bounds)
  const codeVerifier = bytesToBase64Url(getSecureRandomBytes(64, rng));
  const codeChallenge = await computeCodeChallengeS256(codeVerifier, opts?.sha256);
  return {
    state,
    nonce,
    codeVerifier,
    codeChallenge,
    codeChallengeMethod: 'S256',
    createdAt: opts?.now ?? Date.now(),
  };
}

// ---------------------------------------------------------------------------
// Sanitizers & Open-Redirect Guard
// ---------------------------------------------------------------------------

function sanitizeProviderAccountId(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!SAFE_PROVIDER_ACCOUNT_ID_RE.test(trimmed)) return undefined;
  return trimmed;
}

export function sanitizeEmail(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.replace(UNSAFE_TEXT_CHARS, '').trim().toLowerCase();
  if (!cleaned || cleaned.length > 254) return undefined;
  if (!SAFE_EMAIL_RE.test(cleaned)) return undefined;
  return cleaned;
}

export function maskEmailForDisplay(email: string | undefined): string | null {
  if (!email) return null;
  const atIdx = email.indexOf('@');
  if (atIdx <= 0) return null;
  const local = email.slice(0, atIdx);
  const domain = email.slice(atIdx + 1);
  if (local.length <= 2) {
    return `${local[0]}***@${domain}`;
  }
  return `${local[0]}***${local[local.length - 1]}@${domain}`;
}

export function sanitizeGoogleAvatarUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return undefined;
  if (UNSAFE_TEXT_CHARS_TEST.test(trimmed)) return undefined;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }

  if (parsed.protocol !== 'https:') return undefined;
  if (parsed.username || parsed.password) return undefined;

  const host = parsed.hostname.toLowerCase();
  const allowed =
    ALLOWED_AVATAR_EXACT_HOSTS.has(host) ||
    ALLOWED_AVATAR_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
  if (!allowed) return undefined;

  parsed.hash = '';
  return parsed.toString();
}

function sanitizeScopes(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const clean = Array.from(
    new Set(
      raw
        .filter((s): s is string => typeof s === 'string')
        .map((s) => s.trim())
        .filter((s) => SAFE_SCOPE_RE.test(s)),
    ),
  ).slice(0, 12);
  return clean.length > 0 ? clean : undefined;
}

export function sanitizeProfileIdForKey(id: string): string {
  if (id === GUEST_PROFILE_ID) return GUEST_PROFILE_ID;
  if (SAFE_PROFILE_ID_RE.test(id)) return id;
  return GUEST_PROFILE_ID;
}

/**
 * Namespaces AsyncStorage keys per user profile so switching accounts never leaks or
 * overwrites another user's settings, rating, player memory, or saved game state.
 * Guest preserves legacy keys for 100% backward compatibility.
 */
export function getProfileStorageKeys(profileId: string): ProfileStorageKeys {
  const safeId = sanitizeProfileIdForKey(profileId);
  if (safeId === GUEST_PROFILE_ID) {
    return {
      settingsKey: LEGACY_SETTINGS_STORAGE_KEY,
      activeMatchKey: LEGACY_ACTIVE_MATCH_STORAGE_KEY,
      syncMetaKey: 'sheepshead_club_guest_sync_meta_v1',
      handHistoryKey: LEGACY_HAND_HISTORY_STORAGE_KEY,
    };
  }
  return {
    settingsKey: `sheepshead_club_profile_${safeId}_settings_v1`,
    activeMatchKey: `sheepshead_club_profile_${safeId}_active_match_v1`,
    syncMetaKey: `sheepshead_club_profile_${safeId}_sync_meta_v1`,
    handHistoryKey: `sheepshead_club_profile_${safeId}_hand_history_v1`,
  };
}

/**
 * Prevents open-redirect vulnerabilities after OAuth callbacks.
 * Only permits known internal app routes (rejects protocol-relative //evil, external URLs, etc.).
 */
export function getSafeReturnRoute(raw: unknown, fallback: string = '/profile'): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed || !trimmed.startsWith('/')) return fallback;
  if (trimmed.startsWith('//') || trimmed.includes('\\') || UNSAFE_TEXT_CHARS_TEST.test(trimmed)) {
    return fallback;
  }
  const qIdx = trimmed.indexOf('?');
  const hIdx = trimmed.indexOf('#');
  const pathname = trimmed.split(/[?#]/)[0];
  if (!ALLOWED_INTERNAL_ROUTES.has(pathname)) return fallback;

  // Preserve strictly validated room invite params across Auth.js redirects
  if (pathname === '/join' || pathname === '/room') {
    if (qIdx < 0) return fallback;
    const rawQuery = hIdx >= 0 ? trimmed.slice(qIdx + 1, hIdx) : trimmed.slice(qIdx + 1);
    const params = new URLSearchParams(rawQuery);
    const code = (params.get('code') ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!SAFE_ROOM_CODE_RE.test(code)) return fallback;
    if (pathname === '/join') {
      const token = (params.get('t') ?? '').trim();
      if (token) {
        if (!SAFE_INVITE_TOKEN_RE.test(token)) return fallback;
        return `/join?code=${code}&t=${token}`;
      }
      return `/join?code=${code}`;
    }
    return `/room?code=${code}`;
  }

  return pathname;
}

// ---------------------------------------------------------------------------
// Career Stats & Profile Domain Models
// ---------------------------------------------------------------------------

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(val)));
}

export function createEmptyCareerStats(): PlayerCareerStats {
  return {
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
  };
}

export function sanitizeCareerStats(raw: unknown): PlayerCareerStats {
  if (!isPlainObject(raw)) return createEmptyCareerStats();
  const handsPlayed = clampInt(raw.handsPlayed, 0, 1_000_000, 0);
  const handsWon = clampInt(raw.handsWon, 0, handsPlayed, 0);
  const picks = clampInt(raw.picks, 0, handsPlayed, 0);
  const pickWins = clampInt(raw.pickWins, 0, picks, 0);
  const solos = clampInt(raw.solos, 0, picks, 0);
  const soloWins = clampInt(raw.soloWins, 0, solos, 0);
  const leastersWon = clampInt(raw.leastersWon, 0, handsWon, 0);
  const totalPoints = clampInt(raw.totalPoints, 0, 120_000_000, 0);
  const netScore = clampInt(raw.netScore, -10_000_000, 10_000_000, 0);
  const bestHandScore = clampInt(raw.bestHandScore, -10_000, 10_000, 0);
  const currentStreak = clampInt(raw.currentStreak, 0, handsWon, 0);
  const bestStreak = clampInt(raw.bestStreak, currentStreak, Math.max(handsWon, currentStreak), 0);
  const lastPlayedAt =
    typeof raw.lastPlayedAt === 'number' && Number.isFinite(raw.lastPlayedAt) && raw.lastPlayedAt >= 0
      ? raw.lastPlayedAt
      : null;

  return {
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
  };
}

export function recordCareerHandResult(
  stats: PlayerCareerStats,
  seatDelta: number,
  meta?: CareerHandMeta,
): PlayerCareerStats {
  if (!Number.isFinite(seatDelta)) return stats;
  const won = seatDelta > 0;
  const isPicker = meta?.isPicker === true;
  const isSolo = isPicker && meta?.isSolo === true;
  const isLeaster = meta?.isLeaster === true;
  const trickPoints =
    typeof meta?.trickPoints === 'number' && Number.isFinite(meta.trickPoints)
      ? Math.max(0, Math.min(120, Math.round(meta.trickPoints)))
      : 0;

  const handsPlayed = Math.min(1_000_000, stats.handsPlayed + 1);
  const handsWon = Math.min(handsPlayed, stats.handsWon + (won ? 1 : 0));
  const picks = Math.min(handsPlayed, stats.picks + (isPicker ? 1 : 0));
  const pickWins = Math.min(picks, stats.pickWins + (isPicker && won ? 1 : 0));
  const solos = Math.min(picks, stats.solos + (isSolo ? 1 : 0));
  const soloWins = Math.min(solos, stats.soloWins + (isSolo && won ? 1 : 0));
  const leastersWon = Math.min(handsWon, stats.leastersWon + (isLeaster && won ? 1 : 0));
  const currentStreak = won ? stats.currentStreak + 1 : 0;
  const bestStreak = Math.max(stats.bestStreak, currentStreak);
  const roundedDelta = Math.round(seatDelta);
  const netScore = Math.max(-10_000_000, Math.min(10_000_000, stats.netScore + roundedDelta));
  const bestHandScore =
    stats.handsPlayed === 0 ? roundedDelta : Math.max(stats.bestHandScore, roundedDelta);

  return {
    handsPlayed,
    handsWon,
    picks,
    pickWins,
    solos,
    soloWins,
    leastersWon,
    totalPoints: Math.min(120_000_000, stats.totalPoints + trickPoints),
    netScore,
    bestHandScore,
    currentStreak,
    bestStreak,
    lastPlayedAt: meta?.playedAt ?? Date.now(),
  };
}

export function createGuestProfile(now: number = Date.now()): UserProfileRecord {
  return {
    id: GUEST_PROFILE_ID,
    kind: 'guest',
    displayName: 'Guest Player',
    createdAt: now,
    lastActiveAt: now,
    linkedAccounts: [],
    stats: createEmptyCareerStats(),
    syncVersion: 0,
  };
}

export function unlinkProviderFromProfile(
  profile: UserProfileRecord,
  provider: AuthProviderId,
  now: number = Date.now(),
): UserProfileRecord {
  if (provider === 'google' || provider === 'apple' || provider === 'keycloak') {
    throw new Error('Primary sign-in provider cannot be unlinked; delete or sign out instead.');
  }
  const nextLinks = profile.linkedAccounts.filter((a) => a.provider !== provider);
  if (nextLinks.length === profile.linkedAccounts.length) return profile;
  return {
    ...profile,
    lastActiveAt: now,
    linkedAccounts: nextLinks,
    syncVersion: profile.syncVersion + 1,
  };
}

export function getLinkedAccount(
  profile: UserProfileRecord | null | undefined,
  provider: AuthProviderId,
): LinkedAccount | null {
  if (!profile) return null;
  return profile.linkedAccounts.find((a) => a.provider === provider) ?? null;
}

export function getPrimaryAuthProvider(
  profile: UserProfileRecord | null | undefined,
): PrimaryAuthProvider | null {
  if (!profile) return null;
  for (const provider of ['google', 'apple', 'keycloak'] as const) {
    if (profile.linkedAccounts.some((a) => a.provider === provider && a.verified)) {
      return provider;
    }
  }
  return null;
}

export function hasVerifiedAuthAccount(profile: UserProfileRecord | null | undefined): boolean {
  return getPrimaryAuthProvider(profile) !== null;
}

export function getAuthProviderLabel(provider: PrimaryAuthProvider): string {
  switch (provider) {
    case 'apple':
      return 'Apple';
    case 'keycloak':
      return 'Keycloak';
    case 'google':
    default:
      return 'Google';
  }
}

export function mapAuthJsErrorCodeToMessage(code: string | undefined): string {
  switch (code) {
    case 'OAuthAccountNotLinked':
      return 'An account with this email already exists using another sign-in method. Sign in with the original provider you used.';
    case 'AccessDenied':
      return 'Sign-in was declined or your email address is not verified with the provider.';
    case 'OAuthCallbackError':
    case 'OAuthSignin':
      return 'Could not finish signing in with your provider. Please try again.';
    case 'Configuration':
      return 'Sign-in is not configured on this server right now. You can continue playing as a Guest.';
    case 'Verification':
      return 'Your sign-in link expired. Please start again.';
    default:
      return 'Could not complete sign-in right now. Please try again or continue as a Guest.';
  }
}

function mergeCareerStats(
  primary: PlayerCareerStats,
  guest: PlayerCareerStats,
): PlayerCareerStats {
  const handsPlayed = Math.min(1_000_000, primary.handsPlayed + guest.handsPlayed);
  const handsWon = Math.min(handsPlayed, primary.handsWon + guest.handsWon);
  const picks = Math.min(handsPlayed, primary.picks + guest.picks);
  const pickWins = Math.min(picks, primary.pickWins + guest.pickWins);
  const solos = Math.min(picks, primary.solos + guest.solos);
  const soloWins = Math.min(solos, primary.soloWins + guest.soloWins);
  const leastersWon = Math.min(handsWon, primary.leastersWon + guest.leastersWon);
  return {
    handsPlayed,
    handsWon,
    picks,
    pickWins,
    solos,
    soloWins,
    leastersWon,
    totalPoints: Math.min(120_000_000, primary.totalPoints + guest.totalPoints),
    netScore: Math.max(-10_000_000, Math.min(10_000_000, primary.netScore + guest.netScore)),
    bestHandScore:
      primary.handsPlayed === 0
        ? guest.bestHandScore
        : guest.handsPlayed === 0
          ? primary.bestHandScore
          : Math.max(primary.bestHandScore, guest.bestHandScore),
    currentStreak: primary.currentStreak,
    bestStreak: Math.max(primary.bestStreak, guest.bestStreak),
    lastPlayedAt: Math.max(primary.lastPlayedAt ?? 0, guest.lastPlayedAt ?? 0) || null,
  };
}

/**
 * Merges Guest career stats into a registered profile.
 * Intentionally preserves `registered.syncVersion` because `syncVersion` is strictly
 * server-owned and incremented only when the backend commits a revision.
 */
export function mergeGuestProfileIntoRegistered(
  registered: UserProfileRecord,
  guest: UserProfileRecord,
  now: number = Date.now(),
): UserProfileRecord {
  if (registered.kind !== 'registered') return registered;
  return {
    ...registered,
    lastActiveAt: now,
    stats: mergeCareerStats(registered.stats, guest.stats),
  };
}

export function hasMeaningfulGuestProgress(input: {
  guestStats: PlayerCareerStats;
  humanRating?: number;
  completedLessonsCount?: number;
  handsObserved?: number;
  hasActiveMatch?: boolean;
}): boolean {
  if (input.guestStats.handsPlayed > 0) return true;
  if (input.hasActiveMatch) return true;
  if ((input.completedLessonsCount ?? 0) > 0) return true;
  if ((input.handsObserved ?? 0) > 0) return true;
  if (typeof input.humanRating === 'number' && input.humanRating !== 1200) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Strict Runtime Validation for Persisted Profile Store
// ---------------------------------------------------------------------------

function validateLinkedAccount(raw: unknown): LinkedAccount | null {
  if (!isPlainObject(raw)) return null;
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN_KEYS.has(key)) return null;
  }
  const provider = raw.provider;
  if (
    provider !== 'google' &&
    provider !== 'apple' &&
    provider !== 'keycloak' &&
    provider !== 'google-play'
  ) {
    return null;
  }

  const providerAccountId = sanitizeProviderAccountId(raw.providerAccountId);
  if (!providerAccountId) return null;

  const displayName = sanitizePlayerName(raw.displayName, 'Player');
  const gamerTag =
    raw.gamerTag !== undefined ? sanitizePlayerName(raw.gamerTag, displayName) : undefined;
  const email = raw.email !== undefined ? sanitizeEmail(raw.email) : undefined;
  const avatarUrl = raw.avatarUrl !== undefined ? sanitizeGoogleAvatarUrl(raw.avatarUrl) : undefined;
  const linkedAt =
    typeof raw.linkedAt === 'number' && Number.isFinite(raw.linkedAt) && raw.linkedAt >= 0
      ? raw.linkedAt
      : 0;
  const verified = raw.verified === true;
  const scopes = sanitizeScopes(raw.scopes);

  return {
    provider,
    providerAccountId,
    displayName,
    ...(gamerTag ? { gamerTag } : {}),
    ...(email ? { email } : {}),
    ...(avatarUrl ? { avatarUrl } : {}),
    linkedAt,
    verified,
    ...(scopes ? { scopes } : {}),
  };
}

export function validateUserProfile(raw: unknown): UserProfileRecord | null {
  if (!isPlainObject(raw)) return null;
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN_KEYS.has(key)) return null;
  }
  if (typeof raw.id !== 'string' || !SAFE_PROFILE_ID_RE.test(raw.id)) return null;

  const kind: 'guest' | 'registered' =
    raw.id === GUEST_PROFILE_ID
      ? 'guest'
      : raw.kind === 'registered'
        ? 'registered'
        : 'guest';
  if (raw.id !== GUEST_PROFILE_ID && kind !== 'registered') return null;

  const displayName = sanitizePlayerName(
    raw.displayName,
    kind === 'guest' ? 'Guest Player' : 'Player',
  );
  const email = kind === 'registered' && raw.email !== undefined ? sanitizeEmail(raw.email) : undefined;
  const avatarUrl =
    kind === 'registered' && raw.avatarUrl !== undefined
      ? sanitizeGoogleAvatarUrl(raw.avatarUrl)
      : undefined;
  const createdAt =
    typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) && raw.createdAt >= 0
      ? raw.createdAt
      : Date.now();
  const lastActiveAt =
    typeof raw.lastActiveAt === 'number' && Number.isFinite(raw.lastActiveAt) && raw.lastActiveAt >= 0
      ? raw.lastActiveAt
      : createdAt;

  const seenProviders = new Set<AuthProviderId>();
  const linkedAccounts: LinkedAccount[] = [];
  if (kind === 'registered' && Array.isArray(raw.linkedAccounts)) {
    for (const entry of raw.linkedAccounts) {
      const validated = validateLinkedAccount(entry);
      if (validated && !seenProviders.has(validated.provider)) {
        seenProviders.add(validated.provider);
        linkedAccounts.push(validated);
      }
    }
  }

  return {
    id: raw.id,
    kind,
    displayName,
    ...(email ? { email } : {}),
    ...(avatarUrl ? { avatarUrl } : {}),
    createdAt,
    lastActiveAt,
    linkedAccounts,
    stats: sanitizeCareerStats(raw.stats),
    syncVersion: clampInt(raw.syncVersion, 0, 1_000_000_000, 0),
  };
}

export function createInitialProfileStore(now: number = Date.now()): ProfileStoreSnapshot {
  return {
    version: PROFILE_STORE_SCHEMA_VERSION,
    activeProfileId: GUEST_PROFILE_ID,
    profiles: [createGuestProfile(now)],
  };
}

export function validateProfileStore(raw: unknown): ProfileStoreSnapshot | null {
  if (!isPlainObject(raw)) return null;
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN_KEYS.has(key)) return null;
  }
  if (raw.version !== PROFILE_STORE_SCHEMA_VERSION) return null;
  if (!Array.isArray(raw.profiles)) return null;

  const byId = new Map<string, UserProfileRecord>();
  for (const entry of raw.profiles) {
    if (byId.size >= MAX_SAVED_PROFILES) break;
    const validated = validateUserProfile(entry);
    if (validated && !byId.has(validated.id)) {
      byId.set(validated.id, validated);
    }
  }

  if (!byId.has(GUEST_PROFILE_ID)) {
    byId.set(GUEST_PROFILE_ID, createGuestProfile());
  }

  const profiles = Array.from(byId.values());
  const requestedActive = typeof raw.activeProfileId === 'string' ? raw.activeProfileId : GUEST_PROFILE_ID;
  const activeProfileId = byId.has(requestedActive) ? requestedActive : GUEST_PROFILE_ID;

  return {
    version: PROFILE_STORE_SCHEMA_VERSION,
    activeProfileId,
    profiles,
  };
}

export function upsertProfileInStore(
  store: ProfileStoreSnapshot,
  profile: UserProfileRecord,
): ProfileStoreSnapshot {
  const exists = store.profiles.some((p) => p.id === profile.id);
  let nextProfiles: UserProfileRecord[];
  if (exists) {
    nextProfiles = store.profiles.map((p) => (p.id === profile.id ? profile : p));
  } else {
    nextProfiles = [...store.profiles, profile];
    if (nextProfiles.length > MAX_SAVED_PROFILES) {
      // Keep guest + most recently active profiles
      const guest = nextProfiles.find((p) => p.id === GUEST_PROFILE_ID) ?? createGuestProfile();
      const registered = nextProfiles
        .filter((p) => p.id !== GUEST_PROFILE_ID)
        .sort((a, b) => b.lastActiveAt - a.lastActiveAt)
        .slice(0, MAX_SAVED_PROFILES - 1);
      nextProfiles = [guest, ...registered];
    }
  }
  return {
    ...store,
    profiles: nextProfiles,
  };
}

export function removeProfileFromStore(
  store: ProfileStoreSnapshot,
  profileId: string,
): ProfileStoreSnapshot {
  if (profileId === GUEST_PROFILE_ID) return store;
  const nextProfiles = store.profiles.filter((p) => p.id !== profileId);
  const nextActive = store.activeProfileId === profileId ? GUEST_PROFILE_ID : store.activeProfileId;
  return {
    ...store,
    activeProfileId: nextActive,
    profiles: nextProfiles.length > 0 ? nextProfiles : [createGuestProfile()],
  };
}

const TECHNICAL_AUTH_ERROR_RE =
  /oauth|pkce|csrf|jwks|rs256|rsa|base64|json|nonce|audience|issuer|subject|kid|id token|token|authorization code|callback|backend|server credentials|client_id|client_secret|expo_public|payload|malformed|unsupported api|origin not allowed|http\s*\d{3}/i;

/**
 * Strips technical security/protocol jargon from auth error messages before
 * displaying them to players in the UI.
 */
export function sanitizeAuthErrorForUi(rawError: unknown, fallback: string): string {
  if (typeof rawError !== 'string') return fallback;
  const trimmed = rawError.trim();
  if (!trimmed) return fallback;
  if (/Google email is not verified/i.test(trimmed)) {
    return 'Please verify your Google email address before signing in.';
  }
  if (TECHNICAL_AUTH_ERROR_RE.test(trimmed)) {
    return fallback;
  }
  return trimmed;
}

import { FORBIDDEN_KEYS, isPlainObject, sanitizePlayerName } from './settingsValidation';

export const PROFILE_STORE_SCHEMA_VERSION = 1 as const;
export const GUEST_PROFILE_ID = 'guest';
export const MAX_SAVED_PROFILES = 12;
export const OAUTH_PENDING_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const ID_TOKEN_CLOCK_SKEW_SECONDS = 60;

export const LEGACY_SETTINGS_STORAGE_KEY = 'sheepshead_club_settings_v1';
export const LEGACY_ACTIVE_MATCH_STORAGE_KEY = 'sheepshead_club_active_match_v1';
export const LEGACY_HAND_HISTORY_STORAGE_KEY = 'sheepshead_club_hand_history_v1';
export const PROFILE_STORE_STORAGE_KEY = 'sheepshead_club_profiles_v1';

export type PrimaryAuthProvider = 'google' | 'apple' | 'keycloak';
export type AuthProviderId = PrimaryAuthProvider | 'google-play';
export type OAuthIntent = 'sign-in' | 'link-google-play';
export type AuthStatus = 'guest' | 'authenticating' | 'authenticated' | 'error';

export const GOOGLE_OAUTH_ENDPOINTS = {
  authorization: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  jwks: 'https://www.googleapis.com/oauth2/v3/certs',
  playGamesPlayerMe: 'https://games.googleapis.com/games/v1/players/me',
} as const;

export const GOOGLE_OAUTH_SCOPES = {
  identity: ['openid', 'email', 'profile'] as const,
  playGames: ['openid', 'profile', 'https://www.googleapis.com/auth/games_lite'] as const,
} as const;

export const ALLOWED_GOOGLE_ISSUERS = new Set<string>([
  'https://accounts.google.com',
  'accounts.google.com',
]);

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

export interface OAuthPendingRequest {
  state: string;
  nonce: string;
  codeVerifier: string;
  provider: AuthProviderId;
  intent: OAuthIntent;
  redirectUri: string;
  returnTo: string;
  createdAt: number;
}

export interface ValidatedGoogleIdTokenClaims {
  sub: string;
  iss: string;
  aud: string;
  exp: number;
  iat?: number;
  nonce?: string;
  email?: string;
  emailVerified?: boolean;
  name?: string;
  picture?: string;
}

export interface GoogleIdentityInput {
  sub: string;
  name?: string;
  email?: string;
  emailVerified?: boolean;
  avatarUrl?: string;
  verified?: boolean;
  scopes?: string[];
}

export interface GooglePlayIdentityInput {
  playerId: string;
  displayName: string;
  gamerTag?: string;
  avatarUrl?: string;
  verified?: boolean;
  scopes?: string[];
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
// Base64URL & UTF-8 helpers (pure JS — works in Node, Hermes, Web)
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

export function base64UrlToBytes(input: string): Uint8Array | null {
  if (typeof input !== 'string' || !/^[A-Za-z0-9_-]*$/.test(input)) {
    return null;
  }
  const rem = input.length % 4;
  if (rem === 1) return null;
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + (rem === 0 ? '' : '='.repeat(4 - rem));
  const outLen = Math.floor((input.length * 3) / 4);
  const out = new Uint8Array(outLen);
  let outIdx = 0;

  for (let i = 0; i < padded.length; i += 4) {
    const c0 = BASE64_ALPHABET.indexOf(padded[i]);
    const c1 = BASE64_ALPHABET.indexOf(padded[i + 1]);
    const c2 = padded[i + 2] === '=' ? -1 : BASE64_ALPHABET.indexOf(padded[i + 2]);
    const c3 = padded[i + 3] === '=' ? -1 : BASE64_ALPHABET.indexOf(padded[i + 3]);
    if (c0 < 0 || c1 < 0 || (padded[i + 2] !== '=' && c2 < 0) || (padded[i + 3] !== '=' && c3 < 0)) {
      return null;
    }
    const triple = (c0 << 18) | (c1 << 12) | ((c2 < 0 ? 0 : c2) << 6) | (c3 < 0 ? 0 : c3);
    if (outIdx < outLen) out[outIdx++] = (triple >> 16) & 0xff;
    if (c2 >= 0 && outIdx < outLen) out[outIdx++] = (triple >> 8) & 0xff;
    if (c3 >= 0 && outIdx < outLen) out[outIdx++] = triple & 0xff;
  }
  return out;
}

export function utf8ToBytes(str: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str);
  }
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(++i);
      code = 0x10000 + (((code & 0x3ff) << 10) | (next & 0x3ff));
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return new Uint8Array(bytes);
}

export function bytesToUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b0 = bytes[i];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0 && i + 1 < bytes.length) {
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (bytes[++i] & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0 && i + 2 < bytes.length) {
      out += String.fromCharCode(
        ((b0 & 0x0f) << 12) | ((bytes[++i] & 0x3f) << 6) | (bytes[++i] & 0x3f),
      );
    } else if ((b0 & 0xf8) === 0xf0 && i + 3 < bytes.length) {
      const cp =
        ((b0 & 0x07) << 18) |
        ((bytes[++i] & 0x3f) << 12) |
        ((bytes[++i] & 0x3f) << 6) |
        (bytes[++i] & 0x3f);
      const adj = cp - 0x10000;
      out += String.fromCharCode(0xd800 + (adj >> 10), 0xdc00 + (adj & 0x3ff));
    }
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

// ---------------------------------------------------------------------------
// FIPS 180-4 SHA-256 pure TS implementation (fallback when crypto.subtle absent)
// ---------------------------------------------------------------------------

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

export function sha256Pure(input: Uint8Array): Uint8Array {
  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const bitLen = input.length * 8;
  const paddedLen = Math.ceil((input.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(input);
  padded[input.length] = 0x80;
  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

export async function sha256Bytes(input: string | Uint8Array): Promise<Uint8Array> {
  const bytes = typeof input === 'string' ? utf8ToBytes(input) : input;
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
  return sha256Pure(bytes);
}

// ---------------------------------------------------------------------------
// OAuth 2.0 + PKCE Security Primitives
// ---------------------------------------------------------------------------

export function verifyConstantTimeEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const aBytes = utf8ToBytes(a);
  const bBytes = utf8ToBytes(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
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

export async function computeCodeChallengeS256(codeVerifier: string): Promise<string> {
  const digest = await sha256Bytes(codeVerifier);
  return bytesToBase64Url(digest);
}

export function computeCodeChallengeS256Sync(codeVerifier: string): string {
  return bytesToBase64Url(sha256Pure(utf8ToBytes(codeVerifier)));
}

export async function generateOAuthRequestParams(opts?: {
  getRandomBytes?: (size: number) => Uint8Array;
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
  const codeChallenge = await computeCodeChallengeS256(codeVerifier);
  return {
    state,
    nonce,
    codeVerifier,
    codeChallenge,
    codeChallengeMethod: 'S256',
    createdAt: opts?.now ?? Date.now(),
  };
}

export function isOAuthPendingRequestFresh(
  req: OAuthPendingRequest | null | undefined,
  nowMs: number = Date.now(),
): req is OAuthPendingRequest {
  if (!req) return false;
  if (
    typeof req.state !== 'string' ||
    req.state.length < 16 ||
    typeof req.nonce !== 'string' ||
    req.nonce.length < 16 ||
    typeof req.codeVerifier !== 'string' ||
    req.codeVerifier.length < 43 ||
    req.codeVerifier.length > 128
  ) {
    return false;
  }
  if (req.provider !== 'google' && req.provider !== 'google-play') return false;
  if (req.intent !== 'sign-in' && req.intent !== 'link-google-play') return false;
  if (typeof req.createdAt !== 'number' || !Number.isFinite(req.createdAt)) return false;
  if (req.createdAt > nowMs + 60_000) return false;
  return nowMs - req.createdAt <= OAUTH_PENDING_TTL_MS;
}

export function buildGoogleAuthorizationUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  codeChallenge: string;
  intent: OAuthIntent;
  loginHint?: string;
}): string {
  const scopes =
    params.intent === 'link-google-play'
      ? GOOGLE_OAUTH_SCOPES.playGames
      : GOOGLE_OAUTH_SCOPES.identity;

  const qs = new URLSearchParams({
    client_id: params.clientId.trim(),
    redirect_uri: params.redirectUri,
    response_type: 'code',
    scope: scopes.join(' '),
    state: params.state,
    nonce: params.nonce,
    code_challenge: params.codeChallenge,
    code_challenge_method: 'S256',
    include_granted_scopes: 'true',
    prompt: 'select_account',
    access_type: 'online',
  });

  if (params.loginHint) {
    const cleanEmail = sanitizeEmail(params.loginHint);
    if (cleanEmail) qs.set('login_hint', cleanEmail);
  }

  return `${GOOGLE_OAUTH_ENDPOINTS.authorization}?${qs.toString()}`;
}

/**
 * Safely parses and validates Google ID Token JWT claims on the client.
 * NOTE: Cryptographic RS256 signature verification against Google JWKS MUST be performed
 * on the backend server (see server/authServer.mjs). Client decoding is for UX validation only.
 */
export function decodeAndValidateIdTokenClaims(
  jwt: string,
  opts?: {
    expectedClientId?: string;
    expectedNonce?: string;
    nowSeconds?: number;
  },
): { ok: true; claims: ValidatedGoogleIdTokenClaims } | { ok: false; reason: string } {
  if (typeof jwt !== 'string') return { ok: false, reason: 'Token must be a string' };
  const parts = jwt.split('.');
  if (parts.length !== 3 || parts.some((p) => p.length === 0)) {
    return { ok: false, reason: 'Malformed JWT structure' };
  }

  const headerBytes = base64UrlToBytes(parts[0]);
  const payloadBytes = base64UrlToBytes(parts[1]);
  if (!headerBytes || !payloadBytes) {
    return { ok: false, reason: 'Invalid base64url encoding in JWT' };
  }

  let header: unknown;
  let payload: unknown;
  try {
    header = JSON.parse(bytesToUtf8(headerBytes));
    payload = JSON.parse(bytesToUtf8(payloadBytes));
  } catch {
    return { ok: false, reason: 'Invalid JSON in JWT' };
  }

  if (!isPlainObject(header) || header.alg !== 'RS256') {
    return { ok: false, reason: 'Unsupported JWT algorithm' };
  }
  if (!isPlainObject(payload)) {
    return { ok: false, reason: 'Invalid JWT payload' };
  }

  const iss = typeof payload.iss === 'string' ? payload.iss : '';
  if (!ALLOWED_GOOGLE_ISSUERS.has(iss)) {
    return { ok: false, reason: 'Invalid token issuer' };
  }

  const aud = typeof payload.aud === 'string' ? payload.aud : '';
  if (!aud) return { ok: false, reason: 'Missing audience claim' };
  if (opts?.expectedClientId && !verifyConstantTimeEqual(aud, opts.expectedClientId)) {
    return { ok: false, reason: 'Audience mismatch' };
  }

  const sub = sanitizeProviderAccountId(payload.sub);
  if (!sub) return { ok: false, reason: 'Invalid subject identifier' };

  const exp = typeof payload.exp === 'number' && Number.isFinite(payload.exp) ? payload.exp : 0;
  const nowSec = opts?.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (exp <= nowSec - ID_TOKEN_CLOCK_SKEW_SECONDS) {
    return { ok: false, reason: 'Token expired' };
  }

  const iat =
    typeof payload.iat === 'number' && Number.isFinite(payload.iat) ? payload.iat : undefined;
  if (iat !== undefined && iat > nowSec + ID_TOKEN_CLOCK_SKEW_SECONDS) {
    return { ok: false, reason: 'Token issued in the future' };
  }

  const nonce = typeof payload.nonce === 'string' ? payload.nonce : undefined;
  if (opts?.expectedNonce) {
    if (!nonce || !verifyConstantTimeEqual(nonce, opts.expectedNonce)) {
      return { ok: false, reason: 'Nonce mismatch' };
    }
  }

  const email = payload.email !== undefined ? sanitizeEmail(payload.email) : undefined;
  const emailVerified = payload.email_verified === true;
  if (email && payload.email_verified !== true) {
    return { ok: false, reason: 'Email address is not verified' };
  }

  const name =
    typeof payload.name === 'string' ? sanitizePlayerName(payload.name, 'Player') : undefined;
  const picture =
    payload.picture !== undefined ? sanitizeGoogleAvatarUrl(payload.picture) : undefined;

  return {
    ok: true,
    claims: {
      sub,
      iss,
      aud,
      exp,
      iat,
      nonce,
      email,
      emailVerified,
      name,
      picture,
    },
  };
}

// ---------------------------------------------------------------------------
// Sanitizers & Open-Redirect Guard
// ---------------------------------------------------------------------------

export function sanitizeProviderAccountId(raw: unknown): string | undefined {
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

export function sanitizeScopes(raw: unknown): string[] | undefined {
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
 * Computes deterministic, safe opaque profile ID from a Google subject ID.
 * Raw `sub` values are never used directly as storage keys.
 */
export function deriveProfileIdFromGoogleSubSync(sub: string): string {
  const clean = sanitizeProviderAccountId(sub);
  if (!clean) {
    throw new Error('Invalid Google subject identifier');
  }
  const digest = sha256Pure(utf8ToBytes(`sheepshead-fold:google:v1:${clean}`));
  return `google_${bytesToHex(digest).slice(0, 24)}`;
}

export async function deriveProfileIdFromGoogleSub(sub: string): Promise<string> {
  const clean = sanitizeProviderAccountId(sub);
  if (!clean) {
    throw new Error('Invalid Google subject identifier');
  }
  const digest = await sha256Bytes(`sheepshead-fold:google:v1:${clean}`);
  return `google_${bytesToHex(digest).slice(0, 24)}`;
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

  // Preserve strictly validated room invite params across Google OAuth redirects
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

/** Explicit invariant: guests can always play bots without creating an account. */
export function canStartGuestPlay(): true {
  return true;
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

export function createProfileFromGoogleIdentity(
  identity: GoogleIdentityInput,
  now: number = Date.now(),
): UserProfileRecord {
  const cleanSub = sanitizeProviderAccountId(identity.sub);
  if (!cleanSub) {
    throw new Error('Invalid Google account identifier');
  }
  const id = deriveProfileIdFromGoogleSubSync(cleanSub);
  const displayName = sanitizePlayerName(identity.name, 'Player');
  const email = sanitizeEmail(identity.email);
  const avatarUrl = sanitizeGoogleAvatarUrl(identity.avatarUrl);
  const scopes = sanitizeScopes(identity.scopes);

  const googleAccount: LinkedAccount = {
    provider: 'google',
    providerAccountId: cleanSub,
    displayName,
    ...(email ? { email } : {}),
    ...(avatarUrl ? { avatarUrl } : {}),
    linkedAt: now,
    verified: identity.verified !== false,
    ...(scopes ? { scopes } : {}),
  };

  return {
    id,
    kind: 'registered',
    displayName,
    ...(email ? { email } : {}),
    ...(avatarUrl ? { avatarUrl } : {}),
    createdAt: now,
    lastActiveAt: now,
    linkedAccounts: [googleAccount],
    stats: createEmptyCareerStats(),
    syncVersion: 1,
  };
}

export function linkGooglePlayAccount(
  profile: UserProfileRecord,
  playIdentity: GooglePlayIdentityInput,
  now: number = Date.now(),
): UserProfileRecord {
  if (profile.kind !== 'registered') {
    throw new Error('Sign in with Google before linking Google Play.');
  }
  const cleanPlayerId = sanitizeProviderAccountId(playIdentity.playerId);
  if (!cleanPlayerId) {
    throw new Error('Invalid Google Play player identifier');
  }
  const displayName = sanitizePlayerName(playIdentity.displayName, profile.displayName);
  const gamerTag = playIdentity.gamerTag
    ? sanitizePlayerName(playIdentity.gamerTag, displayName)
    : displayName;
  const avatarUrl = sanitizeGoogleAvatarUrl(playIdentity.avatarUrl);
  const scopes = sanitizeScopes(playIdentity.scopes);

  const linkedPlay: LinkedAccount = {
    provider: 'google-play',
    providerAccountId: cleanPlayerId,
    displayName,
    gamerTag,
    ...(avatarUrl ? { avatarUrl } : {}),
    linkedAt: now,
    verified: playIdentity.verified !== false,
    ...(scopes ? { scopes } : {}),
  };

  const withoutExisting = profile.linkedAccounts.filter((a) => a.provider !== 'google-play');
  return {
    ...profile,
    lastActiveAt: now,
    linkedAccounts: [...withoutExisting, linkedPlay],
    syncVersion: profile.syncVersion + 1,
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

export function mergeCareerStats(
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

export function validateLinkedAccount(raw: unknown): LinkedAccount | null {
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

// ---------------------------------------------------------------------------
// Native OAuth HTTPS Callback Relay Helpers
// ---------------------------------------------------------------------------

export const NATIVE_OAUTH_STATE_PREFIX = 'native.';

const NATIVE_OAUTH_STATE_RE = /^native\.[A-Za-z0-9_-]{16,128}$/;
const NATIVE_OAUTH_CODE_RE = /^[A-Za-z0-9_./~+-]{1,2048}$/;
const NATIVE_OAUTH_ERROR_RE = /^[A-Za-z0-9_.-]{1,128}$/;

export function isNativeOAuthState(state: string | undefined): state is string {
  return typeof state === 'string' && NATIVE_OAUTH_STATE_RE.test(state);
}

/**
 * Builds the validated `sheepshead://auth/callback?...` relay URI for native OAuth flows
 * returning via the verified HTTPS callback endpoint.
 */
export function buildNativeOAuthCallbackUrl(params: {
  code?: string;
  state?: string;
  error?: string;
}): string | null {
  if (!isNativeOAuthState(params.state)) {
    return null;
  }
  const hasCode = params.code !== undefined && params.code !== '';
  const hasError = params.error !== undefined && params.error !== '';
  if (!hasCode && !hasError) {
    return null;
  }
  if (hasCode && !NATIVE_OAUTH_CODE_RE.test(params.code!)) {
    return null;
  }
  if (hasError && !NATIVE_OAUTH_ERROR_RE.test(params.error!)) {
    return null;
  }
  const qs = new URLSearchParams();
  if (hasCode) {
    qs.set('code', params.code!);
  } else {
    qs.set('error', params.error!);
  }
  qs.set('state', params.state);
  return `sheepshead://auth/callback?${qs.toString()}`;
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

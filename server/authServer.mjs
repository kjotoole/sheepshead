import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { loadEngine } from './engineLoader.mjs';
import { createFileStore, createMemoryStore } from './firestoreStore.mjs';
import {
  createStructuredLogger,
  extractCloudTrace,
  sanitizePathForLog,
  validateClientLogBatch,
} from './logger.mjs';
import {
  ALLOWED_GOOGLE_ISSUERS,
  createGoogleBoundSessionRecord,
  deriveGoogleBoundSessionKey,
  deriveProfileIdFromGoogleSub,
  PROFILE_ID_HEADER_NAME,
  SAFE_ACCOUNT_ID_RE,
  sha256Hex,
  signSessionToken as signBoundSessionToken,
  timingSafeEqualStr,
  validateGoogleBoundSession,
  validateProvisionedGoogleProfile,
  verifyProfileScopeMatch,
  verifySessionToken as verifyBoundSessionToken,
} from './oauthValidation.mjs';
import { createRoomService } from './roomService.mjs';
import {
  buildBaseSecurityHeaders,
  buildClearSessionCookies,
  buildCorsHeaders,
  buildSessionCookie,
  CLEAR_SITE_DATA_HEADER_VALUE,
  HOST_SESSION_COOKIE_NAME,
  isFetchMetadataAllowed,
  resolveSessionCookieToken,
  SESSION_COOKIE_NAME,
} from './webSecurity.mjs';

export { HOST_SESSION_COOKIE_NAME, SESSION_COOKIE_NAME };

export const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
export const GOOGLE_JWKS_ENDPOINT = 'https://www.googleapis.com/oauth2/v3/certs';
export const GOOGLE_PLAY_PLAYER_ME_ENDPOINT = 'https://games.googleapis.com/games/v1/players/me';
export const ALLOWED_ISSUERS = ALLOWED_GOOGLE_ISSUERS;
export const CSRF_HEADER_NAME = 'x-requested-with';
export const CSRF_HEADER_VALUE = 'SheepsheadFold';
export { PROFILE_ID_HEADER_NAME };

const SAFE_KID_RE = /^[A-Za-z0-9._-]{1,128}$/;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ALLOWED_AVATAR_HOSTS = new Set([
  'lh3.googleusercontent.com',
  'lh4.googleusercontent.com',
  'lh5.googleusercontent.com',
  'lh6.googleusercontent.com',
  'googleusercontent.com',
  'ggpht.com',
]);
const SAFE_EMAIL_RE = /^[^\s@<>()[\]\\,;:"]{1,64}@[^\s@<>()[\]\\,;:"]{1,190}\.[^\s@<>()[\]\\,;:"]{2,24}$/;
const UNSAFE_TEXT_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

let packageJsonVersion = null;
try {
  const pkgRaw = fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8');
  const pkg = JSON.parse(pkgRaw);
  if (typeof pkg?.version === 'string' && pkg.version.trim()) {
    packageJsonVersion = pkg.version.trim();
  }
} catch {
  packageJsonVersion = null;
}

function hasForbiddenKeysDeep(value, depth = 0) {
  if (depth > 16) return true;
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenKeysDeep(item, depth + 1));
  }
  if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      if (FORBIDDEN_KEYS.has(key)) return true;
      if (hasForbiddenKeysDeep(value[key], depth + 1)) return true;
    }
  }
  return false;
}

function sanitizeDisplayName(raw, fallback = 'Player') {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(UNSAFE_TEXT_RE, '').replace(/\s+/g, ' ').trim();
  return cleaned ? cleaned.slice(0, 16) : fallback;
}

function sanitizeEmail(raw) {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.replace(UNSAFE_TEXT_RE, '').trim().toLowerCase();
  if (!cleaned || cleaned.length > 254 || !SAFE_EMAIL_RE.test(cleaned)) return undefined;
  return cleaned;
}

function sanitizeGoogleAvatarUrl(raw) {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512 || UNSAFE_TEXT_RE.test(trimmed)) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return undefined;
    const host = parsed.hostname.toLowerCase();
    const ok =
      ALLOWED_AVATAR_HOSTS.has(host) ||
      host.endsWith('.googleusercontent.com') ||
      host.endsWith('.ggpht.com');
    if (!ok) return undefined;
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function deriveProfileId(googleSub) {
  return deriveProfileIdFromGoogleSub(googleSub);
}

function base64UrlDecode(str) {
  if (typeof str !== 'string' || !/^[A-Za-z0-9_-]+$/.test(str)) return null;
  const rem = str.length % 4;
  if (rem === 1) return null;
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + (rem === 0 ? '' : '='.repeat(4 - rem));
  return Buffer.from(padded, 'base64');
}

function parseCookies(cookieHeader) {
  const out = new Map();
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (name && !FORBIDDEN_KEYS.has(name)) {
      out.set(name, val);
    }
  }
  return out;
}

function sanitizeCareerStats(raw) {
  const empty = {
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
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return empty;
  const clamp = (v, min, max) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, Math.floor(v))) : 0;
  const handsPlayed = clamp(raw.handsPlayed, 0, 1_000_000);
  const handsWon = clamp(raw.handsWon, 0, handsPlayed);
  const picks = clamp(raw.picks, 0, handsPlayed);
  const pickWins = clamp(raw.pickWins, 0, picks);
  const solos = clamp(raw.solos, 0, picks);
  const soloWins = clamp(raw.soloWins, 0, solos);
  const leastersWon = clamp(raw.leastersWon, 0, handsWon);
  const currentStreak = clamp(raw.currentStreak, 0, handsWon);
  const bestStreak = clamp(raw.bestStreak, currentStreak, Math.max(handsWon, currentStreak));
  return {
    handsPlayed,
    handsWon,
    picks,
    pickWins,
    solos,
    soloWins,
    leastersWon,
    totalPoints: clamp(raw.totalPoints, 0, 120_000_000),
    netScore: clamp(raw.netScore, -10_000_000, 10_000_000),
    bestHandScore: clamp(raw.bestHandScore, -10_000, 10_000),
    currentStreak,
    bestStreak,
    lastPlayedAt:
      typeof raw.lastPlayedAt === 'number' && Number.isFinite(raw.lastPlayedAt) && raw.lastPlayedAt >= 0
        ? raw.lastPlayedAt
        : null,
  };
}

/**
 * Verifies a Google ID Token's RS256 signature against Google's JWKS keys and checks standard OIDC claims.
 */
export async function verifyGoogleIdToken(idToken, opts) {
  const {
    expectedClientIds,
    expectedNonce,
    fetchImpl = fetch,
    jwksCache,
    nowSeconds = Math.floor(Date.now() / 1000),
    clockSkewSeconds = 60,
  } = opts;

  if (typeof idToken !== 'string') {
    return { ok: false, error: 'Missing ID token' };
  }
  const parts = idToken.split('.');
  if (parts.length !== 3 || parts.some((p) => !p)) {
    return { ok: false, error: 'Malformed ID token' };
  }

  const headerBuf = base64UrlDecode(parts[0]);
  const payloadBuf = base64UrlDecode(parts[1]);
  const sigBuf = base64UrlDecode(parts[2]);
  if (!headerBuf || !payloadBuf || !sigBuf) {
    return { ok: false, error: 'Invalid base64url in ID token' };
  }

  let header;
  let payload;
  try {
    header = JSON.parse(headerBuf.toString('utf8'));
    payload = JSON.parse(payloadBuf.toString('utf8'));
  } catch {
    return { ok: false, error: 'Invalid JSON in ID token' };
  }

  if (
    !header ||
    header.crit !== undefined ||
    header.alg !== 'RS256' ||
    typeof header.kid !== 'string' ||
    !SAFE_KID_RE.test(header.kid)
  ) {
    return { ok: false, error: 'Unsupported ID token signing algorithm or missing kid' };
  }

  // Fetch / cache Google JWKS
  const nowMs = nowSeconds * 1000;
  let keys = jwksCache?.keys;
  if (!keys || (jwksCache.expiresAt ?? 0) <= nowMs || !keys.some((k) => k.kid === header.kid)) {
    const resp = await fetchImpl(GOOGLE_JWKS_ENDPOINT, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!resp.ok) {
      return { ok: false, error: 'Failed to load Google public keys' };
    }
    const body = await resp.json();
    if (!body || !Array.isArray(body.keys)) {
      return { ok: false, error: 'Invalid JWKS response' };
    }
    const cc = resp.headers?.get?.('cache-control') || '';
    const maxAgeMatch = /max-age=(\d+)/i.exec(cc);
    const maxAgeSec = maxAgeMatch ? Math.min(86400, Math.max(60, Number(maxAgeMatch[1]))) : 3600;
    keys = body.keys;
    if (jwksCache) {
      jwksCache.keys = keys;
      jwksCache.expiresAt = nowMs + maxAgeSec * 1000;
    }
  }

  const jwk = keys.find(
    (k) =>
      k &&
      k.kid === header.kid &&
      k.kty === 'RSA' &&
      (!k.use || k.use === 'sig') &&
      (!k.alg || k.alg === 'RS256'),
  );
  if (!jwk) {
    return { ok: false, error: 'Signing key not found in Google JWKS' };
  }

  let publicKey;
  try {
    publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  } catch {
    return { ok: false, error: 'Invalid RSA public key in JWKS' };
  }

  const signedContent = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');
  const validSig = crypto.verify('RSA-SHA256', signedContent, publicKey, sigBuf);
  if (!validSig) {
    return { ok: false, error: 'ID token signature verification failed' };
  }

  if (!payload || typeof payload !== 'object') {
    return { ok: false, error: 'Invalid ID token payload' };
  }
  if (!ALLOWED_ISSUERS.has(payload.iss)) {
    return { ok: false, error: 'Invalid token issuer' };
  }
  const audList = Array.isArray(expectedClientIds)
    ? expectedClientIds.filter((cid) => typeof cid === 'string' && cid.trim().length > 0)
    : [];
  if (audList.length === 0) {
    return { ok: false, error: 'No allowlisted Google client IDs configured' };
  }
  const audMatches =
    typeof payload.aud === 'string' && audList.some((cid) => timingSafeEqualStr(payload.aud, cid));
  if (!audMatches) {
    return { ok: false, error: 'Token audience mismatch' };
  }
  if (payload.azp !== undefined) {
    const azpMatches =
      typeof payload.azp === 'string' && audList.some((cid) => timingSafeEqualStr(payload.azp, cid));
    if (!azpMatches) {
      return { ok: false, error: 'Token authorized party mismatch' };
    }
  }
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowSeconds - clockSkewSeconds) {
    return { ok: false, error: 'ID token expired' };
  }
  if (payload.iat !== undefined) {
    if (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat) || payload.iat > nowSeconds + clockSkewSeconds) {
      return { ok: false, error: 'ID token issued in the future' };
    }
  }
  if (payload.nbf !== undefined) {
    if (typeof payload.nbf !== 'number' || !Number.isFinite(payload.nbf) || payload.nbf > nowSeconds + clockSkewSeconds) {
      return { ok: false, error: 'ID token is not yet valid' };
    }
  }
  if (expectedNonce) {
    if (typeof payload.nonce !== 'string' || !timingSafeEqualStr(payload.nonce, expectedNonce)) {
      return { ok: false, error: 'ID token nonce mismatch' };
    }
  }
  if (typeof payload.sub !== 'string' || !SAFE_ACCOUNT_ID_RE.test(payload.sub)) {
    return { ok: false, error: 'Invalid subject identifier' };
  }
  const email = sanitizeEmail(payload.email);
  if (email && payload.email_verified !== true) {
    return { ok: false, error: 'Google email is not verified' };
  }

  return {
    ok: true,
    claims: {
      sub: payload.sub,
      aud: payload.aud,
      exp: payload.exp,
      email,
      emailVerified: payload.email_verified === true,
      name: sanitizeDisplayName(payload.name, 'Player'),
      avatarUrl: sanitizeGoogleAvatarUrl(payload.picture),
    },
  };
}

/**
 * Creates the hardened Auth & Profile Sync HTTP server.
 */
export function createAuthServer(config = {}) {
  const googleClientId = (config.googleClientId || process.env.GOOGLE_CLIENT_ID || '').trim();
  const googleClientSecret = (config.googleClientSecret || process.env.GOOGLE_CLIENT_SECRET || '').trim();
  const extraClientIds = (config.extraGoogleClientIds || [])
    .concat(
      (process.env.GOOGLE_ALLOWED_CLIENT_IDS || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    )
    .filter(Boolean);
  const allowedClientIds = [googleClientId, ...extraClientIds].filter(Boolean);

  const allowedOrigins = new Set(
    (
      config.allowedOrigins ||
      (process.env.ALLOWED_ORIGINS || 'http://localhost:8081,http://localhost:19006')
        .split(',')
        .map((s) => s.trim())
    ).filter(Boolean),
  );
  const allowedRedirectUris = new Set(
    (
      config.allowedRedirectUris ||
      (process.env.ALLOWED_REDIRECT_URIS || 'http://localhost:8081/auth/callback,sheepshead://auth/callback')
        .split(',')
        .map((s) => s.trim())
    ).filter(Boolean),
  );

  const rawSessionSecret = (
    config.sessionSecret ||
    process.env.SESSION_SECRET ||
    ''
  ).trim();
  const hasExplicitSessionSecret = Boolean(rawSessionSecret);
  const sessionSecret = rawSessionSecret || crypto.randomBytes(32).toString('base64url');
  const authReady = Boolean(googleClientId && googleClientSecret && (hasExplicitSessionSecret || process.env.NODE_ENV !== 'production'));
  const sessionSigningKey = authReady
    ? deriveGoogleBoundSessionKey({
        sessionSecret,
        googleClientId,
        googleClientSecret,
      })
    : null;
  const allowDegradedAuth =
    config.allowDegradedAuth !== undefined
      ? Boolean(config.allowDegradedAuth)
      : process.env.ALLOW_DEGRADED_AUTH === '1';
  const requireAuthConfigForReadiness =
    config.requireAuthConfigForReadiness !== undefined
      ? Boolean(config.requireAuthConfigForReadiness)
      : process.env.NODE_ENV === 'production' && !allowDegradedAuth;
  const readinessCacheMs = Math.max(0, Number(config.readinessCacheMs ?? 5_000));
  let readinessCache = null;
  let readinessInFlight = null;

  async function evaluateReadiness() {
    const now = nowFn();
    if (readinessCache && readinessCacheMs > 0 && readinessCache.expiresAt > now) {
      return readinessCache.value;
    }
    if (readinessInFlight) {
      return readinessInFlight;
    }
    readinessInFlight = (async () => {
      const engineOk = Boolean(apiVersion && settingsValidation && roomService);
      let storageOk = true;
      let storageError = null;
      if (typeof store.checkReady === 'function') {
        try {
          const storageRes = await store.checkReady();
          storageOk = Boolean(storageRes?.ok);
          if (!storageOk && storageRes?.error) {
            storageError = String(storageRes.error);
          }
        } catch (err) {
          storageOk = false;
          storageError = err?.message || 'Storage readiness exception';
        }
      }
      const authConfigStatus = authReady
        ? 'ok'
        : requireAuthConfigForReadiness
          ? 'error'
          : 'unconfigured';
      const ok = engineOk && storageOk && authConfigStatus !== 'error';
      if (!ok) {
        log.warn('readiness_check_failed', 'Service readiness check returned not_ready', {
          context: {
            engineOk,
            storageOk,
            oauthConfigState: authConfigStatus,
            storageBackend: store.backend || 'custom',
            ...(storageError ? { storageError } : {}),
          },
        });
      }
      const result = {
        ok,
        status: ok ? 'ready' : 'not_ready',
        service: 'sheepshead-auth-api',
        storageBackend: store.backend || 'custom',
        checks: {
          engine: engineOk ? 'ok' : 'error',
          storage: storageOk ? 'ok' : 'error',
          authConfig: authConfigStatus,
        },
        apiVersion: apiVersion.CURRENT_API_VERSION,
        serverVersion,
        serverBuild,
      };
      if (readinessCacheMs > 0) {
        readinessCache = { value: result, expiresAt: nowFn() + readinessCacheMs };
      }
      return result;
    })();
    try {
      return await readinessInFlight;
    } finally {
      readinessInFlight = null;
    }
  }

  const sessionTtlMs = config.sessionTtlMs ?? 30 * 24 * 60 * 60 * 1000; // 30 days
  const secureCookie =
    config.secureCookie !== undefined
      ? Boolean(config.secureCookie)
      : process.env.NODE_ENV === 'production';
  const fetchImpl = config.fetchImpl || fetch;
  const nowFn = config.nowFn || (() => Date.now());
  const rateLimitMax = config.rateLimitMax ?? 30;
  const rateLimitWindowMs = config.rateLimitWindowMs ?? 60_000;
  const logRateLimitMax = config.logRateLimitMax ?? 20;
  const store = config.store || (config.dataDir ? createFileStore(config.dataDir) : createMemoryStore());
  const log = config.logger || createStructuredLogger({ component: 'auth-api' });
  const { apiVersion, handHistoryMeta, settingsValidation } = loadEngine();
  const rawMinApi = Number(config.minSupportedApiVersion ?? process.env.MIN_SUPPORTED_API_VERSION ?? apiVersion.DEFAULT_MIN_SUPPORTED_API_VERSION);
  const minSupportedApiVersion =
    Number.isInteger(rawMinApi) && rawMinApi >= 1 ? rawMinApi : apiVersion.DEFAULT_MIN_SUPPORTED_API_VERSION;
  const minSupportedAppVersion = String(
    config.minSupportedAppVersion ?? process.env.MIN_SUPPORTED_APP_VERSION ?? apiVersion.DEFAULT_MIN_SUPPORTED_APP_VERSION,
  ).trim() || apiVersion.DEFAULT_MIN_SUPPORTED_APP_VERSION;
  const latestAppVersion = String(
    config.latestAppVersion ?? process.env.LATEST_APP_VERSION ?? minSupportedAppVersion,
  ).trim() || minSupportedAppVersion;
  const serverVersion = String(
    config.serverVersion ?? process.env.SERVER_VERSION ?? packageJsonVersion ?? apiVersion.DEFAULT_MIN_SUPPORTED_APP_VERSION,
  ).trim() || apiVersion.DEFAULT_MIN_SUPPORTED_APP_VERSION;
  const serverBuild = apiVersion.sanitizeBuildId(
    config.serverBuild ?? process.env.SERVER_BUILD ?? process.env.K_REVISION ?? null,
  );
  const roomService = createRoomService({
    store,
    sessionSecret,
    nowFn,
    logger: log,
    reconnectingThresholdMs: config.reconnectingThresholdMs,
    disconnectThresholdMs: config.disconnectThresholdMs,
    disconnectBankMs: config.disconnectBankMs,
    longPollCheckIntervalMs: config.longPollCheckIntervalMs,
  });
  const jwksCache = { keys: null, expiresAt: 0 };
  const rateBuckets = new Map();
  const profileRateBuckets = new Map();
  const logRateBuckets = new Map();
  const roomPollRateBuckets = new Map();
  const roomActionRateBuckets = new Map();
  const allRateBuckets = [
    rateBuckets,
    profileRateBuckets,
    logRateBuckets,
    roomPollRateBuckets,
    roomActionRateBuckets,
  ];
  const profileRateLimitMax = config.profileRateLimitMax ?? Math.max(rateLimitMax, 120);
  const roomPollRateLimitMax = config.roomPollRateLimitMax ?? 240;
  const roomActionRateLimitMax = config.roomActionRateLimitMax ?? 90;
  const maxRateBuckets = Math.max(100, Number(config.maxRateBuckets ?? 10_000));
  const rawTrustHops = config.trustedProxyHops ?? Number(process.env.TRUST_PROXY_HOPS ?? 0);
  const trustedProxyHops = Number.isInteger(rawTrustHops) && rawTrustHops > 0 ? rawTrustHops : 0;

  const ratePruneTimer = setInterval(() => {
    const now = nowFn();
    for (const map of allRateBuckets) {
      for (const [k, v] of map.entries()) {
        if (v.resetAt <= now) map.delete(k);
      }
    }
  }, Math.max(10_000, rateLimitWindowMs));
  ratePruneTimer.unref?.();

  function signSessionToken(sessionId) {
    return signBoundSessionToken(sessionId, sessionSigningKey);
  }

  function verifySessionToken(token) {
    return verifyBoundSessionToken(token, sessionSigningKey);
  }

  function assertProfileScopeMatch(req, res, auth, body, corsHeaders, traceMeta, safePath) {
    const candidates = [
      req.headers[PROFILE_ID_HEADER_NAME],
      body?.expectedProfileId,
      body?.profileId,
    ];
    for (const candidate of candidates) {
      const check = verifyProfileScopeMatch(candidate, auth.userRecord.profile.id);
      if (!check.ok) {
        log.warn('profile_scope_mismatch', 'Rejected cross-profile access attempt', {
          ...traceMeta,
          route: safePath,
        });
        sendJson(
          res,
          403,
          { error: 'Requested profile does not match the authenticated Google account' },
          corsHeaders,
        );
        return false;
      }
    }
    return true;
  }

  function createSessionCookie(token, maxAgeSec, cookieName) {
    return buildSessionCookie(token, maxAgeSec, secureCookie, cookieName);
  }

  function createClearSessionCookies() {
    return buildClearSessionCookies(secureCookie);
  }

  function sendJson(res, status, payload, extraHeaders = {}) {
    const body = JSON.stringify(payload);
    res.writeHead(
      status,
      buildBaseSecurityHeaders({
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
        'X-Sheepshead-Api-Version': String(apiVersion.CURRENT_API_VERSION),
        'X-Sheepshead-Min-Api-Version': String(minSupportedApiVersion),
        'X-Sheepshead-Min-App-Version': minSupportedAppVersion,
        ...extraHeaders,
      }),
    );
    res.end(body);
  }

  function getCorsHeaders(req) {
    return buildCorsHeaders(req.headers.origin, allowedOrigins, CSRF_HEADER_NAME);
  }

  function resolveClientIp(req) {
    if (trustedProxyHops > 0 && req.headers['x-forwarded-for']) {
      const parts = String(req.headers['x-forwarded-for'])
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length > 0) {
        return parts[Math.max(0, parts.length - trustedProxyHops)];
      }
    }
    return req.socket?.remoteAddress || 'unknown';
  }

  function checkBucket(buckets, req, maxCount, keySuffix = '') {
    const ip = resolveClientIp(req);
    const key = keySuffix ? `${ip}|${keySuffix}` : ip;
    const now = nowFn();
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      if (!bucket && buckets.size >= maxRateBuckets) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) buckets.delete(oldestKey);
      }
      bucket = { count: 0, resetAt: now + rateLimitWindowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    return bucket.count <= maxCount;
  }

  function checkRateLimit(req) {
    return checkBucket(rateBuckets, req, rateLimitMax);
  }

  function checkProfileRateLimit(req, profileId = '') {
    return checkBucket(profileRateBuckets, req, profileRateLimitMax, profileId);
  }

  function checkLogRateLimit(req) {
    return checkBucket(logRateBuckets, req, logRateLimitMax);
  }

  function checkRoomPollRateLimit(req) {
    return checkBucket(roomPollRateBuckets, req, roomPollRateLimitMax);
  }

  function checkRoomActionRateLimit(req) {
    return checkBucket(roomActionRateBuckets, req, roomActionRateLimitMax);
  }

  function isCsrfSafeMutation(req) {
    const origin = req.headers.origin;
    if (origin && !allowedOrigins.has(origin)) {
      return false;
    }
    const authHeader = req.headers.authorization;
    // Bearer token requests (native app using expo-secure-store) are immune to cookie CSRF
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      return true;
    }
    const csrfHeader = req.headers[CSRF_HEADER_NAME];
    return typeof csrfHeader === 'string' && timingSafeEqualStr(csrfHeader, CSRF_HEADER_VALUE);
  }

  function readJsonBody(req, maxBytes) {
    return new Promise((resolve, reject) => {
      let total = 0;
      let settled = false;
      const chunks = [];
      const finishResolve = (val) => {
        if (settled) return;
        settled = true;
        resolve(val);
      };
      const finishReject = (err) => {
        if (settled) return;
        settled = true;
        reject(err);
      };
      req.on('data', (chunk) => {
        if (settled) return;
        total += chunk.length;
        if (total > maxBytes) {
          req.pause();
          finishReject(Object.assign(new Error('Payload too large'), { status: 413 }));
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (settled) return;
        if (total === 0) {
          finishResolve({});
          return;
        }
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || hasForbiddenKeysDeep(parsed)) {
            finishReject(Object.assign(new Error('Invalid JSON payload'), { status: 400 }));
            return;
          }
          finishResolve(parsed);
        } catch {
          finishReject(Object.assign(new Error('Malformed JSON'), { status: 400 }));
        }
      });
      req.on('close', () => {
        if (!settled && !req.complete) {
          finishReject(Object.assign(new Error('Request aborted'), { status: 400 }));
        }
      });
      req.on('error', () => finishReject(Object.assign(new Error('Request read error'), { status: 400 })));
    });
  }

  async function authenticateRequest(req) {
    if (!authReady || !sessionSigningKey || allowedClientIds.length === 0) {
      return null;
    }

    const authHeader = req.headers.authorization;
    const hasBearerHeader = typeof authHeader === 'string' && authHeader.startsWith('Bearer ');
    let rawToken = null;
    if (hasBearerHeader) {
      rawToken = authHeader.slice(7).trim();
    } else {
      const cookies = parseCookies(req.headers.cookie);
      rawToken = resolveSessionCookieToken(cookies);
    }
    if (!rawToken) return null;

    // Direct Google OIDC RS256 ID Token authentication (Authorization: Bearer <jwt>)
    if (hasBearerHeader && rawToken.split('.').length === 3) {
      const verified = await verifyGoogleIdToken(rawToken, {
        expectedClientIds: allowedClientIds,
        fetchImpl,
        jwksCache,
        nowSeconds: Math.floor(nowFn() / 1000),
      });
      if (!verified.ok) {
        log.warn('auth_id_token_rejected', verified.error);
        return null;
      }
      const profileId = deriveProfileId(verified.claims.sub);
      if (!profileId) return null;
      const userRecord = await store.getUser(profileId);
      const profileCheck = validateProvisionedGoogleProfile(userRecord, {
        expectedProfileId: profileId,
        expectedGoogleSubHash: sha256Hex(verified.claims.sub),
      });
      if (!profileCheck.ok) {
        log.warn('auth_profile_validation_failed', profileCheck.reason);
        return null;
      }
      return {
        authMethod: 'google-id-token',
        sessionId: null,
        session: null,
        userRecord,
        googleSub: verified.claims.sub,
        googleAudience: verified.claims.aud,
      };
    }

    // Google-OAuth-credential-bound server session authentication
    const sessionId = verifySessionToken(rawToken);
    if (!sessionId) return null;

    const sess = await store.getSession(sessionId);
    if (!sess) return null;
    const userRecord =
      typeof sess.profileId === 'string' && sess.profileId
        ? await store.getUser(sess.profileId)
        : null;
    const check = validateGoogleBoundSession(sess, userRecord, {
      signingKey: sessionSigningKey,
      sessionId,
      allowedClientIds,
      now: nowFn(),
    });
    if (!check.ok) {
      if (check.expired) {
        await store.deleteSession(sessionId).catch(() => {});
      }
      log.warn('auth_session_rejected', check.reason);
      return null;
    }
    return {
      authMethod: 'session',
      sessionId,
      session: sess,
      userRecord,
      googleSub: check.googleSub,
      googleAudience: check.googleAudience,
    };
  }

  async function exchangeCodeWithGoogle({ code, codeVerifier, redirectUri }) {
    if (!authReady) {
      return { ok: false, status: 503, error: 'Google OAuth server credentials are not configured' };
    }
    const body = new URLSearchParams({
      code,
      client_id: googleClientId,
      client_secret: googleClientSecret,
      grant_type: 'authorization_code',
      ...(redirectUri ? { redirect_uri: redirectUri } : {}),
      ...(codeVerifier ? { code_verifier: codeVerifier } : {}),
    });

    const resp = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(10_000),
    });
    if (!resp.ok) {
      return { ok: false, status: 401, error: 'Google authorization code exchange failed' };
    }
    const tokens = await resp.json();
    if (!tokens || typeof tokens !== 'object') {
      return { ok: false, status: 502, error: 'Invalid Google token response' };
    }
    return { ok: true, tokens };
  }

  const gcpProjectId = (
    config.projectId ||
    process.env.FIRESTORE_PROJECT_ID ||
    process.env.GOOGLE_CLOUD_PROJECT ||
    process.env.GCP_PROJECT ||
    ''
  ).trim();

  const server = http.createServer(async (req, res) => {
    const startMs = nowFn();
    const traceMeta = extractCloudTrace(req, gcpProjectId);
    const corsHeaders = getCorsHeaders(req);
    const method = (req.method || 'GET').toUpperCase();
    let safePath = '/';
    res.setHeader('X-Request-Id', traceMeta.requestId);

    try {
      let urlObj;
      try {
        urlObj = new URL(req.url || '/', 'http://localhost');
      } catch {
        sendJson(res, 400, { error: 'Malformed request URL' }, corsHeaders);
        return;
      }
      const apiPathInfo = apiVersion.canonicalizeApiPath(urlObj.pathname);
      const pathname = apiPathInfo.canonicalPath;
      safePath = sanitizePathForLog(pathname);

    res.on('finish', () => {
      if ((safePath === '/health' || safePath === '/api/health' || safePath === '/api/ready') && res.statusCode < 400) {
        return;
      }
      if (safePath === '/api/logs' && res.statusCode === 204) {
        return;
      }
      const latencyMs = Math.max(0, nowFn() - startMs);
      const sev =
        res.statusCode >= 500
          ? 'ERROR'
          : res.statusCode >= 400 && safePath !== '/api/auth/session'
            ? 'WARNING'
            : 'INFO';
      log.emit(sev, 'http_request', `${method} ${safePath} ${res.statusCode} (${latencyMs}ms)`, {
        ...traceMeta,
        httpRequest: {
          requestMethod: method,
          requestUrl: safePath,
          status: res.statusCode,
          latency: `${(latencyMs / 1000).toFixed(3)}s`,
        },
        context: { latencyMs },
      });
    });

    if (method === 'OPTIONS') {
      if (req.headers.origin && !allowedOrigins.has(req.headers.origin)) {
        log.warn('cors_rejected', `Rejected OPTIONS from disallowed origin`, { ...traceMeta, route: safePath });
        sendJson(res, 403, { error: 'Origin not allowed' });
        return;
      }
      res.writeHead(204, buildBaseSecurityHeaders(corsHeaders));
      res.end();
      return;
    }

    if (!isFetchMetadataAllowed(req.headers, pathname, method, allowedOrigins)) {
      log.warn('fetch_metadata_rejected', `Fetch Metadata check failed for ${method} ${safePath}`, {
        ...traceMeta,
        route: safePath,
        context: {
          site: req.headers['sec-fetch-site'] || null,
          mode: req.headers['sec-fetch-mode'] || null,
          dest: req.headers['sec-fetch-dest'] || null,
        },
      });
      sendJson(res, 403, { error: 'Cross-site request blocked' }, corsHeaders);
      return;
    }

    if (apiPathInfo.unsupportedVersion) {
      if (apiPathInfo.requestedApiVersion < minSupportedApiVersion) {
        sendJson(
          res,
          426,
          {
            error: 'A newer version of The Sheepshead Fold is required for online features.',
            code: 'UPGRADE_REQUIRED',
            apiVersion: apiVersion.CURRENT_API_VERSION,
            minSupportedApiVersion,
            minSupportedAppVersion,
            latestAppVersion,
            storeUrl: apiVersion.PLAY_STORE_URL,
          },
          corsHeaders,
        );
        return;
      }
      sendJson(
        res,
        404,
        {
          error: 'Unsupported API version',
          supportedApiVersions: [...apiVersion.SUPPORTED_API_VERSIONS],
        },
        corsHeaders,
      );
      return;
    }

    if ((pathname === '/health' || pathname === '/api/health') && method === 'GET') {
      sendJson(
        res,
        200,
        {
          ok: true,
          service: 'sheepshead-auth-api',
          apiVersion: apiVersion.CURRENT_API_VERSION,
          serverVersion,
        },
        corsHeaders,
      );
      return;
    }

    if (pathname === '/api/ready' && method === 'GET') {
      const readiness = await evaluateReadiness();
      sendJson(res, readiness.ok ? 200 : 503, readiness, corsHeaders);
      return;
    }

    if (pathname === '/api/version' && method === 'GET') {
      sendJson(
        res,
        200,
        {
          ok: true,
          apiVersion: apiVersion.CURRENT_API_VERSION,
          supportedApiVersions: [...apiVersion.SUPPORTED_API_VERSIONS],
          minSupportedApiVersion,
          minSupportedAppVersion,
          latestAppVersion,
          serverVersion,
          serverBuild,
          storeUrls: {
            android: apiVersion.PLAY_STORE_URL,
          },
        },
        corsHeaders,
      );
      return;
    }

    if (pathname === '/api/auth/config' && method === 'GET') {
      sendJson(
        res,
        200,
        {
          ok: true,
          oauthConfigured: authReady,
          storageBackend: store.backend || 'custom',
          apiVersion: apiVersion.CURRENT_API_VERSION,
          supportedApiVersions: [...apiVersion.SUPPORTED_API_VERSIONS],
          minSupportedApiVersion,
          minSupportedAppVersion,
          latestAppVersion,
          serverVersion,
        },
        corsHeaders,
      );
      return;
    }

    // Native OAuth HTTPS-to-custom-scheme callback relay (Google OAuth 2.0 requires HTTPS redirect_uri on Web clients)
    if (pathname === '/api/auth/native-callback' && method === 'GET') {
      const state = urlObj.searchParams.get('state') || '';
      const hasCode = urlObj.searchParams.has('code') && urlObj.searchParams.get('code') !== '';
      const code = hasCode ? urlObj.searchParams.get('code') : '';
      const hasError = urlObj.searchParams.has('error') && urlObj.searchParams.get('error') !== '';
      const oauthError = hasError ? urlObj.searchParams.get('error') : '';

      const validState = /^native\.[A-Za-z0-9_-]{16,128}$/.test(state);
      const validCode = !hasCode || /^[A-Za-z0-9_./~+-]{1,2048}$/.test(code);
      const validError = !hasError || /^[A-Za-z0-9_.-]{1,128}$/.test(oauthError);

      if (!validState || !validCode || !validError || (!hasCode && !hasError)) {
        sendJson(res, 400, { error: 'Invalid native OAuth callback parameters' }, corsHeaders);
        return;
      }

      const qs = new URLSearchParams();
      if (hasCode) {
        qs.set('code', code);
      } else {
        qs.set('error', oauthError);
      }
      qs.set('state', state);

      res.writeHead(
        302,
        buildBaseSecurityHeaders({
          Location: `sheepshead://auth/callback?${qs.toString()}`,
          'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
          'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
        }),
      );
      res.end();
      return;
    }

    const isVersionExempt =
      pathname === '/health' ||
      pathname === '/api/health' ||
      pathname === '/api/ready' ||
      pathname === '/api/version' ||
      pathname === '/api/auth/config' ||
      pathname === '/api/auth/native-callback';
    if (!isVersionExempt) {
      const apiHeaderRaw = req.headers[apiVersion.API_VERSION_HEADER];
      const parsedHeaderApi =
        typeof apiHeaderRaw === 'string' && /^\d+$/.test(apiHeaderRaw.trim())
          ? Number(apiHeaderRaw.trim())
          : apiPathInfo.requestedApiVersion;
      const appHeaderRaw = req.headers[apiVersion.APP_VERSION_HEADER];
      const clientAppVersion = typeof appHeaderRaw === 'string' ? appHeaderRaw.trim() : null;
      const compat = apiVersion.evaluateClientCompatibility({
        clientApiVersion: parsedHeaderApi,
        clientAppVersion,
        minSupportedApiVersion,
        minSupportedAppVersion,
        latestAppVersion,
      });
      if (!compat.compatible) {
        sendJson(
          res,
          426,
          {
            error: 'A newer version of The Sheepshead Fold is required for online features.',
            code: 'UPGRADE_REQUIRED',
            apiVersion: apiVersion.CURRENT_API_VERSION,
            minSupportedApiVersion,
            minSupportedAppVersion,
            latestAppVersion,
            storeUrl: apiVersion.PLAY_STORE_URL,
          },
          corsHeaders,
        );
        return;
      }
    }

    if (method !== 'GET' && !isCsrfSafeMutation(req)) {
      log.warn('csrf_rejected', `CSRF check failed for ${method} ${safePath}`, {
        ...traceMeta,
        route: safePath,
      });
      sendJson(res, 403, { error: 'CSRF check failed' }, corsHeaders);
      return;
    }

    // 0. POST /api/logs (structured client diagnostics -> Cloud Logging)
      if (pathname === '/api/logs' && method === 'POST') {
        if (!checkLogRateLimit(req)) {
          sendJson(res, 429, { error: 'Too many log requests' }, corsHeaders);
          return;
        }
        const body = await readJsonBody(req, 8 * 1024);
        const entries = validateClientLogBatch(body);
        if (!entries) {
          sendJson(res, 400, { error: 'Invalid log payload' }, corsHeaders);
          return;
        }
        for (const entry of entries) {
          log.emit(entry.severity, entry.event, entry.message, {
            ...traceMeta,
            component: 'client',
            timestamp: entry.timestamp,
            route: entry.route,
            platform: entry.platform,
            errorName: entry.errorName,
            stack: entry.stack,
            context: entry.context,
          });
        }
        res.writeHead(
          204,
          buildBaseSecurityHeaders({
            'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
            'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
            ...corsHeaders,
          }),
        );
        res.end();
        return;
      }

      // 1. POST /api/auth/google/exchange
      if (pathname === '/api/auth/google/exchange' && method === 'POST') {
        if (!checkRateLimit(req)) {
          log.warn('rate_limit_exceeded', 'Rate limit hit on Google OAuth exchange', { ...traceMeta });
          sendJson(res, 429, { error: 'Too many authentication attempts' }, corsHeaders);
          return;
        }
        const body = await readJsonBody(req, 8 * 1024);
        const code = typeof body.code === 'string' ? body.code.trim() : '';
        const codeVerifier = typeof body.codeVerifier === 'string' ? body.codeVerifier.trim() : '';
        const redirectUri = typeof body.redirectUri === 'string' ? body.redirectUri.trim() : '';
        const nonce = typeof body.nonce === 'string' ? body.nonce.trim() : '';
        const isBrowserFetch =
          Boolean(req.headers['sec-fetch-site']) ||
          String(req.headers['x-sheepshead-platform'] || '').trim().toLowerCase() === 'web';
        const clientType = body.clientType === 'native' && !isBrowserFetch ? 'native' : 'web';

        if (!code || code.length > 2048) {
          sendJson(res, 400, { error: 'Invalid authorization code' }, corsHeaders);
          return;
        }
        if (codeVerifier.length < 43 || codeVerifier.length > 128) {
          sendJson(res, 400, { error: 'Invalid PKCE codeVerifier' }, corsHeaders);
          return;
        }
        if (!allowedRedirectUris.has(redirectUri)) {
          sendJson(res, 400, { error: 'Redirect URI is not allowlisted' }, corsHeaders);
          return;
        }
        if (!nonce || nonce.length < 16 || nonce.length > 128) {
          sendJson(res, 400, { error: 'Invalid OAuth nonce' }, corsHeaders);
          return;
        }

        const exchange = await exchangeCodeWithGoogle({ code, codeVerifier, redirectUri });
        if (!exchange.ok) {
          log.warn('oauth_exchange_failed', exchange.error, {
            ...traceMeta,
            context: { status: exchange.status, clientType },
          });
          sendJson(res, exchange.status, { error: exchange.error }, corsHeaders);
          return;
        }

        const verified = await verifyGoogleIdToken(exchange.tokens.id_token, {
          expectedClientIds: allowedClientIds,
          expectedNonce: nonce,
          fetchImpl,
          jwksCache,
          nowSeconds: Math.floor(nowFn() / 1000),
        });
        if (!verified.ok) {
          log.warn('id_token_verify_failed', verified.error, { ...traceMeta });
          sendJson(res, 401, { error: verified.error }, corsHeaders);
          return;
        }

        const { claims } = verified;
        const now = nowFn();
        const profileId = deriveProfileId(claims.sub);
        const scopesList =
          typeof exchange.tokens.scope === 'string'
            ? exchange.tokens.scope.split(/\s+/).filter(Boolean).slice(0, 12)
            : ['openid', 'email', 'profile'];

        // Merge Google metadata using optimistic concurrency so signing in on a second browser
        // never clobbers a concurrent PUT /api/profile from an active session.
        let savedRecord = null;
        let existing = await store.getUser(profileId);
        for (let attempt = 0; attempt < 3; attempt++) {
          const googleAccount = {
            provider: 'google',
            providerAccountId: claims.sub,
            displayName: claims.name,
            ...(claims.email ? { email: claims.email } : {}),
            ...(claims.avatarUrl ? { avatarUrl: claims.avatarUrl } : {}),
            linkedAt:
              existing?.profile.linkedAccounts.find((a) => a.provider === 'google')?.linkedAt ?? now,
            verified: true,
            scopes: scopesList,
          };

          const profile = existing
            ? {
                ...existing.profile,
                displayName: existing.profile.displayName || claims.name,
                ...(claims.email ? { email: claims.email } : {}),
                ...(claims.avatarUrl ? { avatarUrl: claims.avatarUrl } : {}),
                lastActiveAt: now,
                linkedAccounts: [
                  googleAccount,
                  ...existing.profile.linkedAccounts.filter((a) => a.provider !== 'google'),
                ],
              }
            : {
                id: profileId,
                kind: 'registered',
                displayName: claims.name,
                ...(claims.email ? { email: claims.email } : {}),
                ...(claims.avatarUrl ? { avatarUrl: claims.avatarUrl } : {}),
                createdAt: now,
                lastActiveAt: now,
                linkedAccounts: [googleAccount],
                stats: sanitizeCareerStats(null),
                syncVersion: 1,
              };

          const candidate = {
            profile,
            settings: existing?.settings ?? null,
            activeMatch: existing?.activeMatch ?? null,
            updatedAt: existing?.updatedAt ?? now,
          };

          const putRes = await store.putUser(
            profileId,
            candidate,
            existing ? { expectedSyncVersion: existing.profile.syncVersion } : { createOnly: true },
          );
          if (!putRes || putRes.ok !== false) {
            savedRecord = putRes?.record ?? candidate;
            break;
          }
          existing = putRes.current ?? (await store.getUser(profileId));
        }
        if (!savedRecord) {
          savedRecord = existing ?? (await store.getUser(profileId));
        }
        if (!savedRecord || !savedRecord.profile) {
          sendJson(res, 503, { error: 'Account update conflict; please try signing in again.' }, corsHeaders);
          return;
        }
        const profile = savedRecord.profile;

        // Revoke any prior session presented on cookie or bearer header to prevent lingering sessions.
        const priorCookies = parseCookies(req.headers.cookie);
        const priorCookieToken = resolveSessionCookieToken(priorCookies);
        const priorAuthHeader = req.headers.authorization;
        const priorBearerToken =
          typeof priorAuthHeader === 'string' && priorAuthHeader.startsWith('Bearer ')
            ? priorAuthHeader.slice(7).trim()
            : null;
        const priorSessionId =
          verifySessionToken(priorCookieToken) ||
          (priorBearerToken && priorBearerToken.split('.').length === 2
            ? verifySessionToken(priorBearerToken)
            : null);
        if (priorSessionId) {
          await store.deleteSession(priorSessionId).catch(() => {});
        }

        const sessionId = crypto.randomBytes(32).toString('base64url');
        const expiresAt = now + sessionTtlMs;
        const sessionRecord = createGoogleBoundSessionRecord({
          signingKey: sessionSigningKey,
          sessionId,
          profileId,
          googleSub: claims.sub,
          googleAudience: claims.aud,
          createdAt: now,
          expiresAt,
          googleVerifiedAt: now,
        });
        await store.putSession(sessionId, sessionRecord);

        const signedToken = signSessionToken(sessionId);
        if (!signedToken) {
          sendJson(res, 503, { error: 'Google OAuth server credentials are not configured' }, corsHeaders);
          return;
        }
        const responseHeaders =
          clientType === 'native'
            ? corsHeaders
            : { ...corsHeaders, 'Set-Cookie': createSessionCookie(signedToken, sessionTtlMs / 1000) };
        const payload = {
          authenticated: true,
          profile,
          settings: savedRecord.settings,
          activeMatch: savedRecord.activeMatch,
          syncVersion: profile.syncVersion,
          sessionExpiresAt: expiresAt,
          ...(clientType === 'native' ? { sessionToken: signedToken } : {}),
        };
        sendJson(res, 200, payload, responseHeaders);
        return;
      }

      // 2. GET /api/auth/session
      if (pathname === '/api/auth/session' && method === 'GET') {
        if (!checkProfileRateLimit(req)) {
          sendJson(res, 429, { error: 'Too many requests' }, corsHeaders);
          return;
        }
        const auth = await authenticateRequest(req);
        if (!auth) {
          sendJson(res, 200, { authenticated: false }, corsHeaders);
          return;
        }
        const includeState = urlObj.searchParams.get('includeState') === '1';
        log.info('auth_session_active', 'Session verified', {
          ...traceMeta,
          context: {
            includeState,
            syncVersion: auth.userRecord.profile.syncVersion,
            handsPlayed: auth.userRecord.profile.stats?.handsPlayed ?? 0,
            hasSettings: Boolean(auth.userRecord.settings),
            hasActiveMatch: Boolean(auth.userRecord.activeMatch),
          },
        });
        sendJson(
          res,
          200,
          {
            authenticated: true,
            profile: auth.userRecord.profile,
            syncVersion: auth.userRecord.profile.syncVersion,
            sessionExpiresAt: auth.session?.expiresAt ?? null,
            ...(includeState
              ? {
                  settings: auth.userRecord.settings,
                  activeMatch: auth.userRecord.activeMatch,
                  updatedAt: auth.userRecord.updatedAt,
                }
              : {}),
          },
          corsHeaders,
        );
        return;
      }

      // 3. POST /api/auth/logout
      if (pathname === '/api/auth/logout' && method === 'POST') {
        if (!checkProfileRateLimit(req)) {
          sendJson(res, 429, { error: 'Too many requests' }, corsHeaders);
          return;
        }
        const auth = await authenticateRequest(req);
        if (auth?.sessionId) {
          await store.deleteSession(auth.sessionId);
        }
        sendJson(
          res,
          200,
          { ok: true },
          {
            ...corsHeaders,
            'Set-Cookie': createClearSessionCookies(),
            'Clear-Site-Data': CLEAR_SITE_DATA_HEADER_VALUE,
          },
        );
        return;
      }

      // 3b. POST /api/auth/logout-others (revoke all other active sessions for this profile)
      if (pathname === '/api/auth/logout-others' && method === 'POST') {
        if (!checkRateLimit(req)) {
          sendJson(res, 429, { error: 'Too many requests' }, corsHeaders);
          return;
        }
        const auth = await authenticateRequest(req);
        if (!auth) {
          sendJson(res, 401, { error: 'Authentication required' }, corsHeaders);
          return;
        }
        if (!assertProfileScopeMatch(req, res, auth, null, corsHeaders, traceMeta, safePath)) {
          return;
        }
        const revokedCount = auth.sessionId
          ? typeof store.deleteOtherSessionsForProfile === 'function'
            ? await store.deleteOtherSessionsForProfile(auth.userRecord.profile.id, auth.sessionId)
            : 0
          : typeof store.deleteOtherSessionsForProfile === 'function'
            ? await store.deleteOtherSessionsForProfile(auth.userRecord.profile.id, null)
            : typeof store.deleteSessionsForProfile === 'function'
              ? (await store.deleteSessionsForProfile(auth.userRecord.profile.id), 0)
              : 0;
        sendJson(res, 200, { ok: true, revokedCount }, corsHeaders);
        return;
      }

      // 4. GET /api/profile
      if (pathname === '/api/profile' && method === 'GET') {
        if (!checkProfileRateLimit(req)) {
          sendJson(res, 429, { error: 'Too many requests' }, corsHeaders);
          return;
        }
        const auth = await authenticateRequest(req);
        if (!auth) {
          sendJson(res, 401, { error: 'Authentication required' }, corsHeaders);
          return;
        }
        if (!assertProfileScopeMatch(req, res, auth, null, corsHeaders, traceMeta, safePath)) {
          return;
        }
        sendJson(
          res,
          200,
          {
            profile: auth.userRecord.profile,
            settings: auth.userRecord.settings,
            activeMatch: auth.userRecord.activeMatch,
            updatedAt: auth.userRecord.updatedAt,
            syncVersion: auth.userRecord.profile.syncVersion,
          },
          corsHeaders,
        );
        return;
      }

      // 5. PUT /api/profile (optimistic concurrency control via expectedSyncVersion)
      if (pathname === '/api/profile' && method === 'PUT') {
        if (!checkProfileRateLimit(req)) {
          sendJson(res, 429, { error: 'Too many requests' }, corsHeaders);
          return;
        }
        const auth = await authenticateRequest(req);
        if (!auth) {
          log.warn('profile_sync_unauthorized', 'PUT /api/profile rejected without valid session', {
            ...traceMeta,
            route: safePath,
            context: {
              hasCookieHeader: Boolean(req.headers.cookie),
              hasAuthHeader: Boolean(req.headers.authorization),
            },
          });
          sendJson(res, 401, { error: 'Authentication required' }, corsHeaders);
          return;
        }
        if (!checkProfileRateLimit(req, auth.userRecord.profile.id)) {
          sendJson(res, 429, { error: 'Too many profile updates' }, corsHeaders);
          return;
        }
        const body = await readJsonBody(req, 256 * 1024);
        if (!assertProfileScopeMatch(req, res, auth, body, corsHeaders, traceMeta, safePath)) {
          return;
        }
        const current = auth.userRecord.profile;

        if (
          typeof body.expectedSyncVersion === 'number' &&
          body.expectedSyncVersion !== current.syncVersion
        ) {
          sendJson(
            res,
            409,
            {
              error: 'Profile sync conflict',
              serverSyncVersion: current.syncVersion,
              profile: current,
              settings: auth.userRecord.settings,
              activeMatch: auth.userRecord.activeMatch,
              updatedAt: auth.userRecord.updatedAt,
            },
            corsHeaders,
          );
          return;
        }

        const now = nowFn();
        let nextStats = current.stats;
        let statsRegressionBlocked = false;
        if (body.stats !== undefined) {
          const incomingStats = sanitizeCareerStats(body.stats);
          if (incomingStats.handsPlayed < current.stats.handsPlayed) {
            // Prevent a stale browser tab or out-of-order PUT from wiping recorded hands back to 0
            statsRegressionBlocked = true;
            log.warn(
              'stats_regression_blocked',
              'Blocked stale PUT /api/profile that would decrease career handsPlayed',
              {
                ...traceMeta,
                route: safePath,
                context: {
                  incomingHands: incomingStats.handsPlayed,
                  serverHands: current.stats.handsPlayed,
                  serverSyncVersion: current.syncVersion,
                },
              },
            );
          } else {
            nextStats = incomingStats;
          }
        }
        const nextProfile = {
          ...current,
          displayName:
            body.displayName !== undefined
              ? sanitizeDisplayName(body.displayName, current.displayName)
              : current.displayName,
          stats: nextStats,
          lastActiveAt: now,
          syncVersion: current.syncVersion + 1,
        };

        if (
          body.settings !== undefined &&
          body.settings !== null &&
          (typeof body.settings !== 'object' || Array.isArray(body.settings))
        ) {
          sendJson(res, 400, { error: 'Invalid settings payload' }, corsHeaders);
          return;
        }
        if (
          body.activeMatch !== undefined &&
          body.activeMatch !== null &&
          (typeof body.activeMatch !== 'object' || Array.isArray(body.activeMatch))
        ) {
          sendJson(res, 400, { error: 'Invalid activeMatch payload' }, corsHeaders);
          return;
        }

        const nextSettings =
          body.settings === undefined
            ? auth.userRecord.settings
            : body.settings === null
              ? null
              : settingsValidation.validatePersistedSettings(body.settings);
        const nextActiveMatch =
          body.activeMatch === undefined ? auth.userRecord.activeMatch : body.activeMatch;

        const putRes = await store.putUser(
          current.id,
          {
            profile: nextProfile,
            settings: nextSettings,
            activeMatch: nextActiveMatch,
            updatedAt: now,
          },
          typeof body.expectedSyncVersion === 'number'
            ? { expectedSyncVersion: body.expectedSyncVersion }
            : undefined,
        );

        if (putRes && putRes.ok === false && putRes.conflict) {
          const serverRec = putRes.current ?? auth.userRecord;
          sendJson(
            res,
            409,
            {
              error: 'Profile sync conflict',
              serverSyncVersion: serverRec.profile.syncVersion,
              profile: serverRec.profile,
              settings: serverRec.settings,
              activeMatch: serverRec.activeMatch,
              updatedAt: serverRec.updatedAt,
            },
            corsHeaders,
          );
          return;
        }

        log.info('profile_synced', 'Profile saved to store', {
          ...traceMeta,
          route: safePath,
          context: {
            syncVersion: nextProfile.syncVersion,
            handsPlayed: nextProfile.stats.handsPlayed,
            humanRating:
              nextSettings && typeof nextSettings.humanRating === 'number'
                ? nextSettings.humanRating
                : null,
            hasSettings: Boolean(nextSettings),
            hasActiveMatch: Boolean(nextActiveMatch),
            statsRegressionBlocked,
          },
        });

        sendJson(
          res,
          200,
          {
            profile: nextProfile,
            syncVersion: nextProfile.syncVersion,
            updatedAt: now,
          },
          corsHeaders,
        );
        return;
      }

      // 6. POST /api/profile/link/google-play
      if (pathname === '/api/profile/link/google-play' && method === 'POST') {
        if (!checkRateLimit(req)) {
          sendJson(res, 429, { error: 'Too many requests' }, corsHeaders);
          return;
        }
        const auth = await authenticateRequest(req);
        if (!auth) {
          sendJson(res, 401, { error: 'Authentication required' }, corsHeaders);
          return;
        }
        const body = await readJsonBody(req, 8 * 1024);
        if (!assertProfileScopeMatch(req, res, auth, body, corsHeaders, traceMeta, safePath)) {
          return;
        }
        const code = typeof body.code === 'string' ? body.code.trim() : '';
        const codeVerifier = typeof body.codeVerifier === 'string' ? body.codeVerifier.trim() : '';
        const redirectUri =
          typeof body.redirectUri === 'string' ? body.redirectUri.trim() : '';
        const nonce = typeof body.nonce === 'string' ? body.nonce.trim() : '';

        if (!code || code.length > 2048) {
          sendJson(res, 400, { error: 'Invalid Google Play authorization code' }, corsHeaders);
          return;
        }
        if (redirectUri && !allowedRedirectUris.has(redirectUri)) {
          sendJson(res, 400, { error: 'Redirect URI is not allowlisted' }, corsHeaders);
          return;
        }

        const exchange = await exchangeCodeWithGoogle({
          code,
          codeVerifier: codeVerifier || undefined,
          redirectUri: redirectUri || '',
        });
        if (!exchange.ok) {
          sendJson(res, exchange.status, { error: exchange.error }, corsHeaders);
          return;
        }

        // Require and cryptographically verify the OIDC ID token and confirm it belongs to the same Google account
        if (typeof exchange.tokens.id_token !== 'string' || !exchange.tokens.id_token) {
          sendJson(res, 401, { error: 'Google ID token is required to link Google Play' }, corsHeaders);
          return;
        }
        const verifiedLink = await verifyGoogleIdToken(exchange.tokens.id_token, {
          expectedClientIds: allowedClientIds,
          expectedNonce: nonce || undefined,
          fetchImpl,
          jwksCache,
          nowSeconds: Math.floor(nowFn() / 1000),
        });
        if (!verifiedLink.ok) {
          sendJson(res, 401, { error: verifiedLink.error }, corsHeaders);
          return;
        }
        if (!timingSafeEqualStr(verifiedLink.claims.sub, auth.googleSub)) {
          sendJson(
            res,
            403,
            { error: 'Google Play account must match your signed-in Google account' },
            corsHeaders,
          );
          return;
        }

        const scopeStr = typeof exchange.tokens.scope === 'string' ? exchange.tokens.scope : '';
        const scopes = scopeStr.split(/\s+/).filter(Boolean);
        const scopeSet = new Set(scopes);
        const hasPlayScope =
          scopeSet.has('https://www.googleapis.com/auth/games_lite') ||
          scopeSet.has('https://www.googleapis.com/auth/games');
        if (!hasPlayScope) {
          sendJson(res, 403, { error: 'Google Play Games scope (games_lite) was not granted' }, corsHeaders);
          return;
        }

        const playerResp = await fetchImpl(GOOGLE_PLAY_PLAYER_ME_ENDPOINT, {
          method: 'GET',
          headers: { Authorization: `Bearer ${exchange.tokens.access_token}` },
          signal: AbortSignal.timeout(10_000),
        });
        if (!playerResp.ok) {
          sendJson(res, 502, { error: 'Failed to retrieve Google Play player profile' }, corsHeaders);
          return;
        }
        const playerData = await playerResp.json();
        const playerId =
          playerData && typeof playerData.playerId === 'string' && SAFE_ACCOUNT_ID_RE.test(playerData.playerId)
            ? playerData.playerId
            : null;
        if (!playerId) {
          sendJson(res, 502, { error: 'Invalid Google Play player identifier' }, corsHeaders);
          return;
        }

        const claimRes = await store.claimPlayId(playerId, auth.userRecord.profile.id);
        if (!claimRes.ok && claimRes.conflict) {
          sendJson(
            res,
            409,
            { error: 'This Google Play account is already linked to another profile' },
            corsHeaders,
          );
          return;
        }

        const now = nowFn();
        const displayName = sanitizeDisplayName(
          playerData.displayName,
          auth.userRecord.profile.displayName,
        );
        const avatarUrl = sanitizeGoogleAvatarUrl(playerData.avatarImageUrl);

        const playLink = {
          provider: 'google-play',
          providerAccountId: playerId,
          displayName,
          gamerTag: displayName,
          ...(avatarUrl ? { avatarUrl } : {}),
          linkedAt: now,
          verified: true,
          scopes: scopes.slice(0, 12),
        };

        let savedProfile = null;
        let oldPlayToRelease = null;
        let currentRecord = auth.userRecord;
        for (let attempt = 0; attempt < 3; attempt++) {
          const oldPlay = currentRecord.profile.linkedAccounts.find(
            (a) => a.provider === 'google-play',
          );
          oldPlayToRelease =
            oldPlay && oldPlay.providerAccountId !== playerId ? oldPlay.providerAccountId : null;
          const nextProfile = {
            ...currentRecord.profile,
            lastActiveAt: now,
            linkedAccounts: [
              ...currentRecord.profile.linkedAccounts.filter((a) => a.provider !== 'google-play'),
              playLink,
            ],
            syncVersion: currentRecord.profile.syncVersion + 1,
          };
          const putRes = await store.putUser(
            nextProfile.id,
            {
              ...currentRecord,
              profile: nextProfile,
              updatedAt: now,
            },
            { expectedSyncVersion: currentRecord.profile.syncVersion },
          );
          if (!putRes || putRes.ok !== false) {
            savedProfile = putRes?.record?.profile ?? nextProfile;
            break;
          }
          currentRecord = putRes.current ?? (await store.getUser(currentRecord.profile.id));
          if (!currentRecord) break;
        }

        if (!savedProfile) {
          // Roll back newly claimed Play ID if profile update failed
          const prevPlay = auth.userRecord.profile.linkedAccounts.find(
            (a) => a.provider === 'google-play',
          );
          if (!prevPlay || prevPlay.providerAccountId !== playerId) {
            await store.releasePlayId(playerId, auth.userRecord.profile.id).catch(() => {});
          }
          sendJson(res, 409, { error: 'Profile updated concurrently; please try linking again.' }, corsHeaders);
          return;
        }

        // Only release the previous Play ID after the profile save succeeds
        if (oldPlayToRelease) {
          await store.releasePlayId(oldPlayToRelease, savedProfile.id).catch(() => {});
        }

        sendJson(
          res,
          200,
          { profile: savedProfile, syncVersion: savedProfile.syncVersion },
          corsHeaders,
        );
        return;
      }

      // 7. DELETE /api/profile/link/google-play
      if (pathname === '/api/profile/link/google-play' && method === 'DELETE') {
        if (!checkRateLimit(req)) {
          sendJson(res, 429, { error: 'Too many requests' }, corsHeaders);
          return;
        }
        const auth = await authenticateRequest(req);
        if (!auth) {
          sendJson(res, 401, { error: 'Authentication required' }, corsHeaders);
          return;
        }
        if (!assertProfileScopeMatch(req, res, auth, null, corsHeaders, traceMeta, safePath)) {
          return;
        }
        const now = nowFn();
        let savedProfile = null;
        let releasedPlayId = null;
        let currentRecord = auth.userRecord;
        for (let attempt = 0; attempt < 3; attempt++) {
          const current = currentRecord.profile;
          const oldPlay = current.linkedAccounts.find((a) => a.provider === 'google-play');
          releasedPlayId = oldPlay?.providerAccountId ?? null;
          const nextProfile = {
            ...current,
            lastActiveAt: now,
            linkedAccounts: current.linkedAccounts.filter((a) => a.provider !== 'google-play'),
            syncVersion: current.syncVersion + 1,
          };
          const putRes = await store.putUser(
            current.id,
            {
              ...currentRecord,
              profile: nextProfile,
              updatedAt: now,
            },
            { expectedSyncVersion: current.syncVersion },
          );
          if (!putRes || putRes.ok !== false) {
            savedProfile = putRes?.record?.profile ?? nextProfile;
            break;
          }
          currentRecord = putRes.current ?? (await store.getUser(current.id));
          if (!currentRecord) break;
        }
        if (!savedProfile) {
          sendJson(res, 409, { error: 'Profile updated concurrently; please try again.' }, corsHeaders);
          return;
        }
        if (releasedPlayId) {
          await store.releasePlayId(releasedPlayId, savedProfile.id).catch(() => {});
        }
        sendJson(
          res,
          200,
          { profile: savedProfile, syncVersion: savedProfile.syncVersion },
          corsHeaders,
        );
        return;
      }

      // 8. DELETE /api/profile (right-to-erasure)
      if (pathname === '/api/profile' && method === 'DELETE') {
        if (!checkRateLimit(req)) {
          sendJson(res, 429, { error: 'Too many requests' }, corsHeaders);
          return;
        }
        const auth = await authenticateRequest(req);
        if (!auth) {
          sendJson(res, 401, { error: 'Authentication required' }, corsHeaders);
          return;
        }
        if (!assertProfileScopeMatch(req, res, auth, null, corsHeaders, traceMeta, safePath)) {
          return;
        }
        const profileId = auth.userRecord.profile.id;
        for (const link of auth.userRecord.profile.linkedAccounts) {
          if (link.provider === 'google-play') {
            await store.releasePlayId(link.providerAccountId, profileId);
          }
        }
        if (typeof roomService.scrubProfileFromRooms === 'function') {
          await roomService.scrubProfileFromRooms(profileId).catch(() => {});
        }
        await store.deleteSessionsForProfile(profileId);
        if (typeof store.deletePlayerBehavior === 'function') {
          await store.deletePlayerBehavior(profileId);
        }
        if (typeof store.deleteHandHistoryForProfile === 'function') {
          await store.deleteHandHistoryForProfile(profileId);
        }
        await store.deleteUser(profileId);
        sendJson(
          res,
          200,
          { deleted: true },
          {
            ...corsHeaders,
            'Set-Cookie': createClearSessionCookies(),
            'Clear-Site-Data': CLEAR_SITE_DATA_HEADER_VALUE,
          },
        );
        return;
      }

      // 8b. Game History Endpoints (/api/history/*)
      if (pathname === '/api/history' && method === 'GET') {
        if (!checkRoomPollRateLimit(req)) {
          sendJson(res, 429, { error: 'Too many requests' }, corsHeaders);
          return;
        }
        const auth = await authenticateRequest(req);
        if (!auth) {
          sendJson(res, 401, { error: 'Authentication required' }, corsHeaders);
          return;
        }
        if (!assertProfileScopeMatch(req, res, auth, null, corsHeaders, traceMeta, safePath)) {
          return;
        }
        const rawLimit = urlObj.searchParams.get('limit');
        const limit = rawLimit && /^\d+$/.test(rawLimit)
          ? Math.max(1, Math.min(handHistoryMeta.MAX_HISTORY_LIST_LIMIT, Number(rawLimit)))
          : 50;
        const rawBefore = urlObj.searchParams.get('before');
        const before = rawBefore && /^\d+$/.test(rawBefore) ? Number(rawBefore) : undefined;
        const page = await store.listHandHistory(auth.userRecord.profile.id, { limit, before });
        sendJson(res, 200, page, corsHeaders);
        return;
      }

      if (pathname === '/api/history' && method === 'POST') {
        if (!checkRateLimit(req)) {
          sendJson(res, 429, { error: 'Too many requests' }, corsHeaders);
          return;
        }
        const auth = await authenticateRequest(req);
        if (!auth) {
          sendJson(res, 401, { error: 'Authentication required' }, corsHeaders);
          return;
        }
        const body = await readJsonBody(req, 64 * 1024);
        if (!assertProfileScopeMatch(req, res, auth, body, corsHeaders, traceMeta, safePath)) {
          return;
        }
        const validated = handHistoryMeta.validateCompletedHandRecord(body?.hand);
        if (!validated) {
          sendJson(res, 400, { error: 'Invalid hand history record' }, corsHeaders);
          return;
        }
        delete validated.syncedToServer;
        const summary = await store.putHandHistory(auth.userRecord.profile.id, validated);
        sendJson(res, 201, { ok: true, id: validated.id, summary }, corsHeaders);
        return;
      }

      const historyMatch = /^\/api\/history\/([A-Za-z0-9_-]+)$/.exec(pathname);
      if (historyMatch) {
        const handId = historyMatch[1];
        if (!checkRateLimit(req)) {
          sendJson(res, 429, { error: 'Too many requests' }, corsHeaders);
          return;
        }
        const auth = await authenticateRequest(req);
        if (!auth) {
          sendJson(res, 401, { error: 'Authentication required' }, corsHeaders);
          return;
        }
        if (!assertProfileScopeMatch(req, res, auth, null, corsHeaders, traceMeta, safePath)) {
          return;
        }
        if (!handHistoryMeta.isValidHandHistoryId(handId)) {
          sendJson(res, 400, { error: 'Invalid hand ID' }, corsHeaders);
          return;
        }
        if (method === 'GET') {
          const hand = await store.getHandHistory(auth.userRecord.profile.id, handId);
          if (!hand) {
            sendJson(res, 404, { error: 'Hand not found' }, corsHeaders);
            return;
          }
          sendJson(res, 200, { hand }, corsHeaders);
          return;
        }
        if (method === 'DELETE') {
          await store.deleteHandHistory(auth.userRecord.profile.id, handId);
          sendJson(res, 200, { ok: true, deleted: true }, corsHeaders);
          return;
        }
      }

      // 9. Online Multiplayer Room Endpoints (/api/rooms/*)
      if (pathname === '/api/rooms' && method === 'POST') {
        if (!checkRoomActionRateLimit(req)) {
          sendJson(res, 429, { error: 'Too many room requests' }, corsHeaders);
          return;
        }
        const auth = await authenticateRequest(req);
        if (!auth) {
          sendJson(res, 401, { error: 'Sign in with Google to create an online table' }, corsHeaders);
          return;
        }
        const body = await readJsonBody(req, 8 * 1024);
        if (!assertProfileScopeMatch(req, res, auth, body, corsHeaders, traceMeta, safePath)) {
          return;
        }
        const created = await roomService.createRoom(auth.userRecord, body);
        if (!created.ok) {
          sendJson(res, created.status, { error: created.error }, corsHeaders);
          return;
        }
        sendJson(res, created.status, created.view, corsHeaders);
        return;
      }

      if (pathname === '/api/rooms/mine' && method === 'GET') {
        if (!checkRoomPollRateLimit(req)) {
          sendJson(res, 429, { error: 'Too many requests' }, corsHeaders);
          return;
        }
        const auth = await authenticateRequest(req);
        if (!auth) {
          sendJson(res, 401, { error: 'Authentication required' }, corsHeaders);
          return;
        }
        if (!assertProfileScopeMatch(req, res, auth, null, corsHeaders, traceMeta, safePath)) {
          return;
        }
        const rooms = await roomService.listMyRooms(auth.userRecord.profile.id);
        sendJson(res, 200, { rooms }, corsHeaders);
        return;
      }

      const roomMatch = /^\/api\/rooms\/([A-Za-z0-9-]+)(?:\/([a-z-]+))?$/.exec(pathname);
      if (roomMatch) {
        const roomCode = roomMatch[1];
        const sub = roomMatch[2] || '';

        if (!sub && method === 'GET') {
          if (!checkRoomPollRateLimit(req)) {
            sendJson(res, 429, { error: 'Too many requests' }, corsHeaders);
            return;
          }
          const auth = await authenticateRequest(req);
          if (!auth) {
            sendJson(res, 401, { error: 'Authentication required' }, corsHeaders);
            return;
          }
          if (!assertProfileScopeMatch(req, res, auth, null, corsHeaders, traceMeta, safePath)) {
            return;
          }
          const sinceParam = urlObj.searchParams.get('sinceVersion');
          const sinceVersion =
            sinceParam !== null && /^\d+$/.test(sinceParam) ? Number(sinceParam) : undefined;
          const waitParam = urlObj.searchParams.get('waitMs');
          const waitMs =
            waitParam !== null && /^\d+$/.test(waitParam) ? Number(waitParam) : 0;
          const abortController = new AbortController();
          const onClose = () => {
            if (!res.writableEnded) abortController.abort();
          };
          req.on('close', onClose);
          try {
            const result = await roomService.getRoomState(
              roomCode,
              auth.userRecord.profile.id,
              sinceVersion,
              { waitMs, signal: abortController.signal },
            );
            if (abortController.signal.aborted || res.writableEnded || res.destroyed) return;
            if (!result.ok) {
              sendJson(res, result.status, { error: result.error }, corsHeaders);
              return;
            }
            sendJson(res, result.status, result.payload, corsHeaders);
          } finally {
            req.off('close', onClose);
          }
          return;
        }

        if (sub === 'preview' && method === 'GET') {
          if (!checkRateLimit(req)) {
            sendJson(res, 429, { error: 'Too many requests' }, corsHeaders);
            return;
          }
          const auth = await authenticateRequest(req);
          if (!auth) {
            sendJson(res, 401, { error: 'Sign in with Google to view this table' }, corsHeaders);
            return;
          }
          if (!assertProfileScopeMatch(req, res, auth, null, corsHeaders, traceMeta, safePath)) {
            return;
          }
          const token = urlObj.searchParams.get('t') || '';
          const result = await roomService.previewRoom(
            roomCode,
            token,
            auth.userRecord.profile.id,
          );
          if (!result.ok) {
            sendJson(res, result.status, { error: result.error }, corsHeaders);
            return;
          }
          sendJson(res, 200, result.preview, corsHeaders);
          return;
        }

        if (method === 'POST') {
          if (!checkRoomActionRateLimit(req)) {
            sendJson(res, 429, { error: 'Too many room requests' }, corsHeaders);
            return;
          }
          const auth = await authenticateRequest(req);
          if (!auth) {
            sendJson(res, 401, { error: 'Sign in with Google to join or play online' }, corsHeaders);
            return;
          }
          const body = await readJsonBody(req, 8 * 1024);
          if (!assertProfileScopeMatch(req, res, auth, body, corsHeaders, traceMeta, safePath)) {
            return;
          }
          const profileId = auth.userRecord.profile.id;

          let result;
          if (sub === 'join') {
            result = await roomService.joinRoom(roomCode, auth.userRecord, body);
          } else if (sub === 'start') {
            result = await roomService.startRoom(roomCode, profileId);
          } else if (sub === 'action') {
            result = await roomService.submitAction(roomCode, profileId, body);
          } else if (sub === 'ready') {
            result = await roomService.toggleReady(roomCode, profileId, body);
          } else if (sub === 'react') {
            result = await roomService.sendReaction(roomCode, profileId, body);
          } else if (sub === 'rotate-invite') {
            result = await roomService.rotateInvite(roomCode, profileId);
          } else if (sub === 'kick') {
            result = await roomService.kickSeat(roomCode, profileId, body);
          } else if (sub === 'reclaim') {
            result = await roomService.reclaimSeat(roomCode, profileId);
          } else if (sub === 'leave') {
            result = await roomService.leaveRoom(roomCode, profileId);
          } else {
            sendJson(res, 404, { error: 'Not found' }, corsHeaders);
            return;
          }

          if (!result.ok) {
            sendJson(
              res,
              result.status,
              {
                error: result.error,
                ...(result.view ? { room: result.view } : {}),
              },
              corsHeaders,
            );
            return;
          }
          sendJson(res, result.status, result.view ?? { ok: true, closed: result.closed }, corsHeaders);
          return;
        }
      }

      sendJson(res, 404, { error: 'Not found' }, corsHeaders);
    } catch (err) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      const message = status < 500 ? err.message : 'Internal server error';
      log.emit(status >= 500 ? 'ERROR' : 'WARNING', 'request_error', message, {
        ...traceMeta,
        route: safePath,
        errorName: err?.name,
        stack: status >= 500 ? err?.stack : undefined,
        context: { status, method },
      });
      if (!res.headersSent && !res.writableEnded) {
        const extra = status === 413 ? { ...corsHeaders, Connection: 'close' } : corsHeaders;
        sendJson(res, status, { error: message }, extra);
      }
      if (status === 413) {
        res.once('finish', () => req.destroy());
      }
    }
  });

  server.on('close', () => {
    clearInterval(ratePruneTimer);
  });

  return server;
}

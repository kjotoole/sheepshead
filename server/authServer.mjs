import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { Auth } from '@auth/core';
import { ExpressAuth } from '@auth/express';
import { stringifyCookie } from 'cookie';
import express from 'express';
import { LRUCache } from 'lru-cache';
import { createAuthJsStoreAdapter } from './authAdapter.mjs';
import {
  ALLOWED_AUTH_PROVIDERS,
  buildAuthJsConfig,
  resolveAuthProvidersConfig,
  resolveSafeAuthRedirect,
  sanitizeAuthAvatarUrl,
  sanitizeAuthDisplayName,
  sanitizeAuthEmail,
} from './authConfig.mjs';
import { loadEngine } from './engineLoader.mjs';
import { createFileStore, createMemoryStore } from './firestoreStore.mjs';
import {
  createStructuredLogger,
  extractCloudTrace,
  sanitizePathForLog,
  validateClientLogBatch,
} from './logger.mjs';
import {
  PROFILE_ID_HEADER_NAME,
  timingSafeEqualStr,
  verifyProfileScopeMatch,
} from './oauthValidation.mjs';
import { createRoomService } from './roomService.mjs';
import {
  buildBaseSecurityHeaders,
  buildClearNativeHandoffCookies,
  buildClearSessionCookies,
  buildCorsHeaders,
  buildNativeHandoffCookie,
  CLEAR_SITE_DATA_HEADER_VALUE,
  isFetchMetadataAllowed,
  parseCookieHeader,
  resolveAuthJsSessionToken,
  resolveNativeHandoffCookieToken,
} from './webSecurity.mjs';

export const CSRF_HEADER_NAME = 'x-requested-with';
export const CSRF_HEADER_VALUE = 'SheepsheadFold';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const NATIVE_TICKET_TTL_MS = 60_000;
const MAX_NATIVE_TICKETS = 2_000;
const NATIVE_HANDOFF_TTL_MS = 5 * 60_000;
const MAX_NATIVE_HANDOFFS = 2_000;
const SAFE_TICKET_RE = /^[A-Za-z0-9_-]{32,128}$/;
const SAFE_HANDOFF_TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;
const SAFE_PKCE_CHALLENGE_RE = /^[A-Za-z0-9_-]{43,128}$/;
const SAFE_PKCE_VERIFIER_RE = /^[A-Za-z0-9_-]{43,128}$/;
const SAFE_POPUP_NONCE_RE = /^[A-Za-z0-9_-]{8,128}$/;
const SAFE_HOST_HEADER_RE =
  /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*|\[[0-9A-Fa-f:]+\])(?::(\d{1,5}))?$/;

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

function isOnlineHandInActiveRoom(hand, activeRoomCodes) {
  if (!hand || !activeRoomCodes || activeRoomCodes.size === 0 || hand.mode !== 'online-multiplayer') {
    return false;
  }
  const rawCode =
    typeof hand.roomCode === 'string' && hand.roomCode.trim()
      ? hand.roomCode
      : typeof hand.matchId === 'string' && hand.matchId.startsWith('online_')
        ? hand.matchId.slice('online_'.length)
        : '';
  return Boolean(rawCode) && activeRoomCodes.has(rawCode.trim().toUpperCase());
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

function mergeCookieHeader(existingCookie, setCookieHeaders) {
  const map = parseCookieHeader(existingCookie, { decode: (v) => v });
  for (const sc of setCookieHeaders) {
    const firstPart = String(sc).split(';')[0];
    const eqIdx = firstPart.indexOf('=');
    if (eqIdx > 0) {
      const name = firstPart.slice(0, eqIdx).trim();
      if (name && !FORBIDDEN_KEYS.has(name)) {
        map.set(name, firstPart.slice(eqIdx + 1).trim());
      }
    }
  }
  return stringifyCookie(Object.fromEntries(map), { encode: (v) => v });
}

function isLoopbackHostname(hostname) {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]';
}

function parseAndNormalizeRequestOrigin(req, trustedProxyHops) {
  if (trustedProxyHops === 0) {
    delete req.headers['x-forwarded-host'];
    delete req.headers['x-forwarded-proto'];
    delete req.headers['x-forwarded-port'];
  }

  let rawProto = req.protocol || 'http';
  if (trustedProxyHops > 0 && req.headers['x-forwarded-proto']) {
    const protoParts = String(req.headers['x-forwarded-proto'])
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (protoParts.length > 0) {
      rawProto = protoParts[Math.max(0, protoParts.length - trustedProxyHops)];
    }
  }
  const proto = String(rawProto).trim().toLowerCase();
  if (proto !== 'http' && proto !== 'https') {
    return null;
  }

  let rawHost = req.headers.host || '127.0.0.1';
  if (trustedProxyHops > 0 && req.headers['x-forwarded-host']) {
    const hostParts = String(req.headers['x-forwarded-host'])
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (hostParts.length > 0) {
      rawHost = hostParts[Math.max(0, hostParts.length - trustedProxyHops)];
    }
  }
  if (Array.isArray(rawHost)) return null;
  const hostTrimmed = String(rawHost).trim();
  const hostMatch = SAFE_HOST_HEADER_RE.exec(hostTrimmed);
  if (!hostMatch) return null;
  if (hostMatch[1] !== undefined) {
    const portNum = Number(hostMatch[1]);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return null;
    }
  }

  let parsed;
  try {
    parsed = new URL(`${proto}://${hostTrimmed}`);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password || parsed.pathname !== '/') {
    return null;
  }

  req.headers.host = parsed.host;
  if (trustedProxyHops > 0) {
    req.headers['x-forwarded-host'] = parsed.host;
    req.headers['x-forwarded-proto'] = proto;
  }

  return {
    origin: parsed.origin,
    host: parsed.host,
    hostname: parsed.hostname,
    proto,
  };
}

/**
 * Creates the Express + Auth.js (`@auth/express`) Auth, Profile Sync, Logging &
 * Authoritative Multiplayer Room HTTP server.
 */
export function createAuthServer(config = {}) {
  const hasExplicitAllowedOrigins = Array.isArray(config.allowedOrigins)
    ? config.allowedOrigins.length > 0
    : Boolean((process.env.ALLOWED_ORIGINS || '').trim());
  const allowedOrigins = new Set(
    (
      config.allowedOrigins ||
      (process.env.ALLOWED_ORIGINS || 'http://localhost:8081,http://localhost:19006')
        .split(',')
        .map((s) => s.trim())
    ).filter(Boolean),
  );

  const rawAuthSecret = (
    config.authSecret ||
    config.sessionSecret ||
    process.env.AUTH_SECRET ||
    process.env.SESSION_SECRET ||
    ''
  ).trim();
  const hasExplicitAuthSecret = Boolean(rawAuthSecret);
  const authSecret = rawAuthSecret || crypto.randomBytes(32).toString('base64url');
  const rawPrevAuthSecret = (
    config.previousAuthSecret ||
    config.previousSessionSecret ||
    process.env.AUTH_SECRET_PREVIOUS ||
    process.env.SESSION_SECRET_PREVIOUS ||
    ''
  ).trim();
  const previousAuthSecret =
    rawPrevAuthSecret && rawPrevAuthSecret !== authSecret ? rawPrevAuthSecret : '';
  const providersConfig = resolveAuthProvidersConfig(config);
  const authReady = Boolean(
    providersConfig.hasAnyProvider &&
      (hasExplicitAuthSecret || process.env.NODE_ENV !== 'production'),
  );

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

  const secureCookie =
    config.secureCookie !== undefined
      ? Boolean(config.secureCookie)
      : process.env.NODE_ENV === 'production';
  const nowFn = config.nowFn || (() => Date.now());
  const rateLimitMax = config.rateLimitMax ?? 30;
  const rateLimitWindowMs = config.rateLimitWindowMs ?? 60_000;
  const logRateLimitMax = config.logRateLimitMax ?? 20;
  const store = config.store || (config.dataDir ? createFileStore(config.dataDir) : createMemoryStore());
  const authAdapter = config.authAdapter || createAuthJsStoreAdapter(store);
  const log = config.logger || createStructuredLogger({ component: 'auth-api' });
  const { apiVersion, handHistoryMeta, matchSession, settingsValidation } = loadEngine();

  const rawMinApi = Number(
    config.minSupportedApiVersion ??
      process.env.MIN_SUPPORTED_API_VERSION ??
      apiVersion.DEFAULT_MIN_SUPPORTED_API_VERSION,
  );
  const minSupportedApiVersion =
    Number.isInteger(rawMinApi) && rawMinApi >= 1
      ? rawMinApi
      : apiVersion.DEFAULT_MIN_SUPPORTED_API_VERSION;
  const minSupportedAppVersion =
    String(
      config.minSupportedAppVersion ??
        process.env.MIN_SUPPORTED_APP_VERSION ??
        apiVersion.DEFAULT_MIN_SUPPORTED_APP_VERSION,
    ).trim() || apiVersion.DEFAULT_MIN_SUPPORTED_APP_VERSION;
  const latestAppVersion =
    String(
      config.latestAppVersion ??
        process.env.LATEST_APP_VERSION ??
        packageJsonVersion ??
        minSupportedAppVersion,
    ).trim() || minSupportedAppVersion;
  const serverVersion =
    String(
      config.serverVersion ??
        process.env.SERVER_VERSION ??
        packageJsonVersion ??
        apiVersion.DEFAULT_MIN_SUPPORTED_APP_VERSION,
    ).trim() || apiVersion.DEFAULT_MIN_SUPPORTED_APP_VERSION;
  const serverBuild = apiVersion.sanitizeBuildId(
    config.serverBuild ?? process.env.SERVER_BUILD ?? process.env.K_REVISION ?? null,
  );

  const roomService = createRoomService({
    store,
    sessionSecret: authSecret,
    previousSessionSecrets: previousAuthSecret ? [previousAuthSecret] : [],
    nowFn,
    logger: log,
    reconnectingThresholdMs: config.reconnectingThresholdMs,
    disconnectThresholdMs: config.disconnectThresholdMs,
    disconnectBankMs: config.disconnectBankMs,
    longPollCheckIntervalMs: config.longPollCheckIntervalMs,
  });

  const profileRateLimitMax = config.profileRateLimitMax ?? Math.max(rateLimitMax, 120);
  const roomPollRateLimitMax = config.roomPollRateLimitMax ?? 240;
  const roomActionRateLimitMax = config.roomActionRateLimitMax ?? 90;
  const maxConcurrentLongPollsPerUser = Math.max(
    1,
    Number(config.maxConcurrentLongPollsPerUser ?? 3),
  );
  const maxRateBuckets = Math.max(100, Number(config.maxRateBuckets ?? 10_000));
  const rawTrustHops = config.trustedProxyHops ?? Number(process.env.TRUST_PROXY_HOPS ?? 0);
  const trustedProxyHops = Number.isInteger(rawTrustHops) && rawTrustHops > 0 ? rawTrustHops : 0;

  const lruPerf = { now: nowFn };
  const makeRateCache = () =>
    new LRUCache({ max: maxRateBuckets, ttl: rateLimitWindowMs, perf: lruPerf });
  const rateBuckets = makeRateCache();
  const profileRateBuckets = makeRateCache();
  const logRateBuckets = makeRateCache();
  const roomPollRateBuckets = makeRateCache();
  const roomActionRateBuckets = makeRateCache();
  const nativeTickets = new LRUCache({
    max: MAX_NATIVE_TICKETS,
    ttl: NATIVE_TICKET_TTL_MS,
    perf: lruPerf,
  });
  const nativeHandoffs = new LRUCache({
    max: MAX_NATIVE_HANDOFFS,
    ttl: NATIVE_HANDOFF_TTL_MS,
    perf: lruPerf,
  });
  const sessionCache = new LRUCache({
    max: 2_000,
    ttl: 2_000,
    perf: lruPerf,
  });
  const activeLongPollsByUser = new Map();

  function invalidateCachedSession(token) {
    if (token) sessionCache.delete(token);
  }

  function invalidateCachedSessionsForUser(userId) {
    if (!userId) return;
    for (const [tok, entry] of sessionCache.entries()) {
      if (entry?.user?.id === userId) {
        sessionCache.delete(tok);
      }
    }
  }

  async function syncProfileForAuthUser({ user, account, profile: oidcProfile } = {}) {
    if (!user?.id) return null;
    const userId = String(user.id);
    const now = nowFn();
    const providerList =
      typeof authAdapter.listAccountsForUser === 'function'
        ? await authAdapter.listAccountsForUser(userId).catch(() => [])
        : [];
    if (
      account?.provider &&
      account?.providerAccountId &&
      !providerList.some(
        (a) => a.provider === account.provider && a.providerAccountId === account.providerAccountId,
      )
    ) {
      providerList.push({
        provider: String(account.provider),
        providerAccountId: String(account.providerAccountId),
        scope: typeof account.scope === 'string' ? account.scope : undefined,
      });
    }

    const email = sanitizeAuthEmail(user.email ?? oidcProfile?.email);
    const displayName = sanitizeAuthDisplayName(
      user.name ?? oidcProfile?.name ?? (email ? email.split('@')[0] : 'Player'),
      'Player',
    );
    const avatarUrl = sanitizeAuthAvatarUrl(user.image ?? oidcProfile?.picture);

    let savedRecord = null;
    let existing = await store.getUser(userId);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const existingLinks = Array.isArray(existing?.profile?.linkedAccounts)
        ? existing.profile.linkedAccounts
        : [];
      const mergedLinks = [];
      for (const acct of providerList) {
        if (!ALLOWED_AUTH_PROVIDERS.has(acct.provider)) continue;
        const prev = existingLinks.find(
          (l) => l.provider === acct.provider && l.providerAccountId === acct.providerAccountId,
        );
        const scopes =
          typeof acct.scope === 'string'
            ? acct.scope.split(/\s+/).filter(Boolean).slice(0, 12)
            : prev?.scopes;
        mergedLinks.push({
          provider: acct.provider,
          providerAccountId: acct.providerAccountId,
          displayName: prev?.displayName || displayName,
          ...(email ? { email } : prev?.email ? { email: prev.email } : {}),
          ...(avatarUrl ? { avatarUrl } : prev?.avatarUrl ? { avatarUrl: prev.avatarUrl } : {}),
          linkedAt: prev?.linkedAt ?? now,
          verified: true,
          ...(scopes ? { scopes } : {}),
        });
      }
      // Preserve optional linked Google Play badge entries
      for (const prev of existingLinks) {
        if (prev.provider === 'google-play') {
          mergedLinks.push(prev);
        }
      }

      const nextProfile = existing
        ? {
            ...existing.profile,
            displayName: existing.profile.displayName || displayName,
            ...(email ? { email } : {}),
            ...(avatarUrl ? { avatarUrl } : {}),
            lastActiveAt: now,
            linkedAccounts: mergedLinks.length > 0 ? mergedLinks : existingLinks,
          }
        : {
            id: userId,
            kind: 'registered',
            displayName,
            ...(email ? { email } : {}),
            ...(avatarUrl ? { avatarUrl } : {}),
            createdAt: now,
            lastActiveAt: now,
            linkedAccounts: mergedLinks,
            stats: sanitizeCareerStats(null),
            syncVersion: 1,
          };

      const candidate = {
        profile: nextProfile,
        settings: existing?.settings ?? null,
        activeMatch: existing?.activeMatch ?? null,
        updatedAt: existing?.updatedAt ?? now,
      };
      const putRes = await store.putUser(
        userId,
        candidate,
        existing ? { expectedSyncVersion: existing.profile.syncVersion } : { createOnly: true },
      );
      if (!putRes || putRes.ok !== false) {
        savedRecord = putRes?.record ?? candidate;
        break;
      }
      existing = putRes.current ?? (await store.getUser(userId));
    }
    return savedRecord ?? existing ?? (await store.getUser(userId));
  }

  const authConfig = buildAuthJsConfig({
    adapter: authAdapter,
    providersConfig,
    secret: previousAuthSecret ? [authSecret, previousAuthSecret] : authSecret,
    secureCookie,
    logger: log,
    onProfileSync: syncProfileForAuthUser,
  });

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
      if (storageOk && typeof authAdapter.checkReady === 'function' && authAdapter.backend === 'firestore') {
        try {
          const authStoreRes = await authAdapter.checkReady();
          storageOk = Boolean(authStoreRes?.ok);
          if (!storageOk && authStoreRes?.error) {
            storageError = String(authStoreRes.error);
          }
        } catch (err) {
          storageOk = false;
          storageError = err?.message || 'Auth.js adapter readiness exception';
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
            authConfigStatus,
            storageBackend: store.backend || 'custom',
            ...(storageError ? { storageError } : {}),
          },
        });
      }
      const result = {
        ok,
        status: ok ? 'ready' : 'not_ready',
        service: 'sheepshead-auth-api',
        authEngine: 'authjs',
        storageBackend: store.backend || 'custom',
        providers: providersConfig.availability,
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
      bucket = { count: 0, resetAt: now + rateLimitWindowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    return bucket.count <= maxCount;
  }

  const checkRateLimit = (req) => checkBucket(rateBuckets, req, rateLimitMax);
  const checkProfileRateLimit = (req, profileId = '') =>
    checkBucket(profileRateBuckets, req, profileRateLimitMax, profileId);
  const checkLogRateLimit = (req) => checkBucket(logRateBuckets, req, logRateLimitMax);
  const checkRoomPollRateLimit = (req) => checkBucket(roomPollRateBuckets, req, roomPollRateLimitMax);
  const checkRoomActionRateLimit = (req) =>
    checkBucket(roomActionRateBuckets, req, roomActionRateLimitMax);

  function isCsrfSafeMutation(req) {
    const origin = req.headers.origin;
    if (origin && !allowedOrigins.has(origin)) {
      return false;
    }
    const authHeader = req.headers.authorization;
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
      req.on('error', () =>
        finishReject(Object.assign(new Error('Request read error'), { status: 400 })),
      );
    });
  }

  function assertProfileScopeMatch(req, res, auth, body, corsHeaders, traceMeta, safePath) {
    const authProfileId = auth.profileId ?? auth.userRecord?.profile?.id;
    const candidates = [
      req.headers[PROFILE_ID_HEADER_NAME],
      body?.expectedProfileId,
      body?.profileId,
    ];
    for (const candidate of candidates) {
      const check = verifyProfileScopeMatch(candidate, authProfileId);
      if (!check.ok) {
        log.warn('profile_scope_mismatch', 'Rejected cross-profile access attempt', {
          ...traceMeta,
          route: safePath,
        });
        sendJson(
          res,
          403,
          { error: 'Requested profile does not match the authenticated account' },
          corsHeaders,
        );
        return false;
      }
    }
    return true;
  }

  async function resolveUserRecord(authUser) {
    const userId = String(authUser.id);
    let userRecord = await store.getUser(userId);
    if (!userRecord) {
      userRecord = await syncProfileForAuthUser({ user: authUser });
    }
    if (!userRecord || !userRecord.profile) return null;
    return userRecord;
  }

  const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
  const SESSION_UPDATE_AGE_MS = 24 * 60 * 60 * 1000;

  async function authenticateRequest(req, opts = {}) {
    const includeProfile = opts.includeProfile !== false;
    const now = nowFn();
    const authHeader = req.headers.authorization;
    const hasBearerHeader = typeof authHeader === 'string' && authHeader.startsWith('Bearer ');
    let authMethod = 'session';
    let token = null;

    if (hasBearerHeader) {
      const rawToken = authHeader.slice(7).trim();
      if (!rawToken) return null;
      authMethod = 'bearer';
      token = rawToken;
    } else {
      const cookies = parseCookieHeader(req.headers.cookie);
      const cookieToken = resolveAuthJsSessionToken(cookies);
      if (!cookieToken) return null;
      token = cookieToken;
    }

    let result = sessionCache.get(token);
    if (!result) {
      result = await authAdapter.getSessionAndUser(token);
      if (!result?.session || !result?.user?.id) {
        return null;
      }
      const expiresMs =
        result.session.expires instanceof Date
          ? result.session.expires.getTime()
          : new Date(result.session.expires).getTime();
      if (!Number.isFinite(expiresMs) || expiresMs <= now) {
        await authAdapter.deleteSession(token).catch(() => {});
        return null;
      }
      // Preserve Auth.js rolling database session updateAge behavior
      if (
        expiresMs - now < SESSION_MAX_AGE_MS - SESSION_UPDATE_AGE_MS &&
        typeof authAdapter.updateSession === 'function'
      ) {
        const nextExpires = new Date(now + SESSION_MAX_AGE_MS);
        authAdapter.updateSession({ sessionToken: token, expires: nextExpires }).catch(() => {});
        result = { ...result, session: { ...result.session, expires: nextExpires } };
      }
      sessionCache.set(token, {
        sessionExpiresAt:
          result.session.expires instanceof Date
            ? result.session.expires.getTime()
            : new Date(result.session.expires).getTime(),
        user: result.user,
      });
      result = sessionCache.get(token);
    }

    if (!result || !Number.isFinite(result.sessionExpiresAt) || result.sessionExpiresAt <= now) {
      sessionCache.delete(token);
      await authAdapter.deleteSession(token).catch(() => {});
      return null;
    }

    const profileId = String(result.user.id);
    if (!includeProfile) {
      return {
        authMethod,
        sessionToken: token,
        sessionExpiresAt: result.sessionExpiresAt,
        profileId,
        user: result.user,
        userRecord: null,
      };
    }

    const userRecord = await resolveUserRecord(result.user);
    if (!userRecord) return null;
    return {
      authMethod,
      sessionToken: token,
      sessionExpiresAt: result.sessionExpiresAt,
      profileId: userRecord.profile.id,
      user: result.user,
      userRecord,
    };
  }

  function isAuthJsPassthroughRoute(pathname) {
    return (
      pathname === '/api/auth/providers' ||
      pathname === '/api/auth/csrf' ||
      pathname === '/api/auth/session' ||
      pathname === '/api/auth/error' ||
      pathname === '/api/auth/signin' ||
      pathname.startsWith('/api/auth/signin/') ||
      pathname.startsWith('/api/auth/callback/') ||
      pathname === '/api/auth/signout'
    );
  }

  function isOAuthRedirectFlowPath(pathname) {
    return (
      pathname === '/api/auth/signin' ||
      pathname.startsWith('/api/auth/signin/') ||
      pathname.startsWith('/api/auth/callback/') ||
      pathname === '/api/auth/web-start' ||
      pathname === '/api/auth/native-start' ||
      pathname === '/api/auth/native-complete'
    );
  }

  function isTrustedAuthOrigin(originInfo) {
    if (allowedOrigins.has(originInfo.origin)) return true;
    return (
      !hasExplicitAllowedOrigins &&
      trustedProxyHops === 0 &&
      !secureCookie &&
      process.env.NODE_ENV !== 'production' &&
      isLoopbackHostname(originInfo.hostname)
    );
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustedProxyHops > 0 ? trustedProxyHops : false);

  const gcpProjectId = (
    config.projectId ||
    process.env.FIRESTORE_PROJECT_ID ||
    process.env.GOOGLE_CLOUD_PROJECT ||
    process.env.GCP_PROJECT ||
    ''
  ).trim();

  // Global request context, API versioning, CORS, Fetch Metadata, and structured logging
  app.use((req, res, next) => {
    const startMs = nowFn();
    const traceMeta = extractCloudTrace(req, gcpProjectId);
    const corsHeaders = getCorsHeaders(req);
    const method = (req.method || 'GET').toUpperCase();
    res.setHeader('X-Request-Id', traceMeta.requestId);

    let urlObj;
    try {
      urlObj = new URL(req.url || '/', 'http://localhost');
    } catch {
      sendJson(res, 400, { error: 'Malformed request URL' }, corsHeaders);
      return;
    }

    const apiPathInfo = apiVersion.canonicalizeApiPath(urlObj.pathname);
    const pathname = apiPathInfo.canonicalPath;
    const safePath = sanitizePathForLog(pathname);

    const originInfo = parseAndNormalizeRequestOrigin(req, trustedProxyHops);
    if (!originInfo) {
      log.warn('host_rejected', 'Rejected malformed Host or forwarded origin header', {
        ...traceMeta,
        route: safePath,
      });
      sendJson(res, 400, { error: 'Invalid request host' }, corsHeaders);
      return;
    }

    if (isOAuthRedirectFlowPath(pathname) && !isTrustedAuthOrigin(originInfo)) {
      log.warn('host_rejected', 'Rejected untrusted Host on OAuth endpoint', {
        ...traceMeta,
        route: safePath,
        context: { host: originInfo.host },
      });
      sendJson(res, 400, { error: 'Untrusted request host' }, corsHeaders);
      return;
    }

    // Rewrite /api/v1/* -> /api/* transparently for Express & @auth/express route handlers
    if (pathname !== urlObj.pathname) {
      const rewritten = `${pathname}${urlObj.search}`;
      req.url = rewritten;
      req.originalUrl = rewritten;
    }

    req.sheepsheadCtx = {
      traceMeta,
      corsHeaders,
      pathname,
      safePath,
      urlObj,
      apiPathInfo,
      origin: originInfo.origin,
    };

    res.on('finish', () => {
      if (
        (safePath === '/health' || safePath === '/api/health' || safePath === '/api/ready') &&
        res.statusCode < 400
      ) {
        return;
      }
      if (safePath === '/api/logs' && res.statusCode === 204) {
        return;
      }
      const latencyMs = Math.max(0, nowFn() - startMs);
      const sev =
        res.statusCode >= 500
          ? 'ERROR'
          : res.statusCode >= 400 && safePath !== '/api/auth/session' && safePath !== '/api/auth/me'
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
        log.warn('cors_rejected', 'Rejected OPTIONS from disallowed origin', {
          ...traceMeta,
          route: safePath,
        });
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

    const isVersionExempt =
      pathname === '/health' ||
      pathname === '/api/health' ||
      pathname === '/api/ready' ||
      pathname === '/api/version' ||
      pathname === '/api/auth/config' ||
      pathname === '/api/auth/web-start' ||
      pathname === '/api/auth/native-start' ||
      pathname === '/api/auth/native-complete' ||
      pathname === '/api/auth/native-callback' ||
      isAuthJsPassthroughRoute(pathname);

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

    if (method !== 'GET' && !isAuthJsPassthroughRoute(pathname) && !isCsrfSafeMutation(req)) {
      log.warn('csrf_rejected', `CSRF check failed for ${method} ${safePath}`, {
        ...traceMeta,
        route: safePath,
      });
      sendJson(res, 403, { error: 'CSRF check failed' }, corsHeaders);
      return;
    }

    next();
  });

  // Public health, readiness, version, and Auth.js config endpoints
  app.get(['/health', '/api/health'], (req, res) => {
    sendJson(
      res,
      200,
      {
        ok: true,
        service: 'sheepshead-auth-api',
        authEngine: 'authjs',
        apiVersion: apiVersion.CURRENT_API_VERSION,
        serverVersion,
      },
      req.sheepsheadCtx.corsHeaders,
    );
  });

  app.get('/api/ready', async (req, res) => {
    const readiness = await evaluateReadiness();
    sendJson(res, readiness.ok ? 200 : 503, readiness, req.sheepsheadCtx.corsHeaders);
  });

  app.get('/api/version', (req, res) => {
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
      req.sheepsheadCtx.corsHeaders,
    );
  });

  app.get('/api/auth/config', (req, res) => {
    sendJson(
      res,
      200,
      {
        ok: true,
        authEngine: 'authjs',
        oauthConfigured: authReady,
        providers: providersConfig.availability,
        storageBackend: store.backend || 'custom',
        apiVersion: apiVersion.CURRENT_API_VERSION,
        supportedApiVersions: [...apiVersion.SUPPORTED_API_VERSIONS],
        minSupportedApiVersion,
        minSupportedAppVersion,
        latestAppVersion,
        serverVersion,
      },
      req.sheepsheadCtx.corsHeaders,
    );
  });

  // Enriched app session endpoint (Auth.js session cookie OR native Bearer token)
  app.get('/api/auth/me', async (req, res, next) => {
    try {
      const { corsHeaders, urlObj, traceMeta } = req.sheepsheadCtx;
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
      log.info('auth_session_active', 'Auth.js session verified', {
        ...traceMeta,
        context: {
          includeState,
          syncVersion: auth.userRecord.profile.syncVersion,
          handsPlayed: auth.userRecord.profile.stats?.handsPlayed ?? 0,
        },
      });
      sendJson(
        res,
        200,
        {
          authenticated: true,
          profile: auth.userRecord.profile,
          syncVersion: auth.userRecord.profile.syncVersion,
          sessionExpiresAt: auth.sessionExpiresAt,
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
    } catch (err) {
      next(err);
    }
  });

  // Web popup Auth.js OAuth starter: single same-origin navigation so window.open never starts on about:blank
  app.get('/api/auth/web-start', async (req, res, next) => {
    try {
      const { corsHeaders, urlObj, origin } = req.sheepsheadCtx;
      if (!checkRateLimit(req)) {
        sendJson(res, 429, { error: 'Too many authentication attempts' }, corsHeaders);
        return;
      }

      const nonce = String(urlObj.searchParams.get('nonce') || '').trim();
      if (!SAFE_POPUP_NONCE_RE.test(nonce)) {
        sendJson(res, 400, { error: 'Valid popup nonce is required' }, corsHeaders);
        return;
      }

      const rawReturnTo = urlObj.searchParams.get('returnTo') || '/profile';
      const safeAbsReturn = resolveSafeAuthRedirect(rawReturnTo, origin);
      let relReturnTo = '/profile';
      if (safeAbsReturn.startsWith(origin)) {
        const candidateRel = safeAbsReturn.slice(origin.length);
        const candidatePath = candidateRel.split('?')[0];
        if (candidatePath !== '/auth/callback' && candidatePath !== '/api/auth/native-complete') {
          relReturnTo = candidateRel || '/profile';
        }
      }

      const popupHeaders = (location) =>
        buildBaseSecurityHeaders({
          Location: location,
          'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
          'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
          'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
        });

      const redirectPopupError = (errorCode) => {
        const errUrl = `${origin}/auth/callback?popup=1&nonce=${encodeURIComponent(nonce)}&returnTo=${encodeURIComponent(relReturnTo)}&error=${encodeURIComponent(errorCode)}`;
        res.writeHead(302, popupHeaders(errUrl));
        res.end();
      };

      const provider = String(urlObj.searchParams.get('provider') || '').trim().toLowerCase();
      if (!ALLOWED_AUTH_PROVIDERS.has(provider) || !providersConfig.availability[provider]) {
        redirectPopupError('Configuration');
        return;
      }

      const callbackUrl = `${origin}/auth/callback?popup=1&nonce=${encodeURIComponent(nonce)}&returnTo=${encodeURIComponent(relReturnTo)}`;

      const csrfResp = await Auth(
        new Request(`${origin}/api/auth/csrf`, {
          method: 'GET',
          headers: {
            host: new URL(origin).host,
            'x-forwarded-proto': new URL(origin).protocol.replace(':', ''),
            ...(req.headers.cookie ? { cookie: req.headers.cookie } : {}),
          },
        }),
        authConfig,
      );
      if (!csrfResp.ok) {
        redirectPopupError('OAuthSignin');
        return;
      }
      const csrfJson = await csrfResp.json().catch(() => null);
      if (!csrfJson?.csrfToken) {
        redirectPopupError('OAuthSignin');
        return;
      }
      const csrfCookies = csrfResp.headers.getSetCookie?.() ?? [];
      const mergedCookie = mergeCookieHeader(req.headers.cookie, csrfCookies);

      const signInResp = await Auth(
        new Request(`${origin}/api/auth/signin/${provider}`, {
          method: 'POST',
          headers: {
            host: new URL(origin).host,
            'x-forwarded-proto': new URL(origin).protocol.replace(':', ''),
            'content-type': 'application/x-www-form-urlencoded',
            'x-auth-return-redirect': '1',
            cookie: mergedCookie,
          },
          body: new URLSearchParams({
            csrfToken: csrfJson.csrfToken,
            callbackUrl,
          }).toString(),
        }),
        authConfig,
      );
      const signInCookies = signInResp.headers.getSetCookie?.() ?? [];
      const signInBody = await signInResp.json().catch(() => null);
      const targetUrl = typeof signInBody?.url === 'string' ? signInBody.url : '';
      if (!signInResp.ok || !targetUrl || targetUrl.startsWith(`${origin}/auth/callback`)) {
        redirectPopupError('OAuthSignin');
        return;
      }

      const cookieByName = new Map();
      for (const sc of [...csrfCookies, ...signInCookies]) {
        const name = String(sc).split('=')[0].trim();
        if (name) cookieByName.set(name, sc);
      }
      const allCookies = Array.from(cookieByName.values());
      if (allCookies.length > 0) {
        res.setHeader('Set-Cookie', allCookies);
      }
      res.writeHead(302, popupHeaders(targetUrl));
      res.end();
    } catch (err) {
      next(err);
    }
  });

  // Native mobile Auth.js OAuth bridge: /api/auth/native-start -> provider -> /api/auth/native-complete -> /api/auth/native-exchange
  app.get('/api/auth/native-start', async (req, res, next) => {
    try {
      const { corsHeaders, urlObj, origin } = req.sheepsheadCtx;
      if (!checkRateLimit(req)) {
        sendJson(res, 429, { error: 'Too many authentication attempts' }, corsHeaders);
        return;
      }
      const provider = String(urlObj.searchParams.get('provider') || '').trim().toLowerCase();
      if (!ALLOWED_AUTH_PROVIDERS.has(provider) || !providersConfig.availability[provider]) {
        sendJson(res, 400, { error: 'Requested sign-in provider is not available' }, corsHeaders);
        return;
      }
      const codeChallenge = String(urlObj.searchParams.get('code_challenge') || '').trim();
      const codeChallengeMethod = String(
        urlObj.searchParams.get('code_challenge_method') || 'S256',
      ).trim();
      if (codeChallengeMethod !== 'S256' || !SAFE_PKCE_CHALLENGE_RE.test(codeChallenge)) {
        sendJson(
          res,
          400,
          { error: 'Valid S256 PKCE code_challenge is required' },
          corsHeaders,
        );
        return;
      }

      const rawReturnTo = urlObj.searchParams.get('returnTo') || '/profile';
      const safeAbsReturn = resolveSafeAuthRedirect(rawReturnTo, origin);
      const relReturnTo = safeAbsReturn.startsWith(origin)
        ? safeAbsReturn.slice(origin.length)
        : '/profile';

      const handoffId = crypto.randomBytes(32).toString('base64url');
      const handoffNonce = crypto.randomBytes(32).toString('base64url');
      const callbackUrl = `${origin}/api/auth/native-complete?handoff=${encodeURIComponent(handoffNonce)}&returnTo=${encodeURIComponent(relReturnTo)}&provider=${encodeURIComponent(provider)}`;

      const csrfResp = await Auth(
        new Request(`${origin}/api/auth/csrf`, {
          method: 'GET',
          headers: {
            host: new URL(origin).host,
            'x-forwarded-proto': new URL(origin).protocol.replace(':', ''),
            ...(req.headers.cookie ? { cookie: req.headers.cookie } : {}),
          },
        }),
        authConfig,
      );
      if (!csrfResp.ok) {
        sendJson(res, 502, { error: 'Failed to initialize authentication flow' }, corsHeaders);
        return;
      }
      const csrfJson = await csrfResp.json();
      const csrfCookies = csrfResp.headers.getSetCookie?.() ?? [];
      const mergedCookie = mergeCookieHeader(req.headers.cookie, csrfCookies);

      const signInResp = await Auth(
        new Request(`${origin}/api/auth/signin/${provider}`, {
          method: 'POST',
          headers: {
            host: new URL(origin).host,
            'x-forwarded-proto': new URL(origin).protocol.replace(':', ''),
            'content-type': 'application/x-www-form-urlencoded',
            'x-auth-return-redirect': '1',
            cookie: mergedCookie,
          },
          body: new URLSearchParams({
            csrfToken: csrfJson.csrfToken,
            callbackUrl,
          }).toString(),
        }),
        authConfig,
      );
      const signInCookies = signInResp.headers.getSetCookie?.() ?? [];
      const signInBody = await signInResp.json().catch(() => null);
      const targetUrl = typeof signInBody?.url === 'string' ? signInBody.url : '';
      if (!signInResp.ok || !targetUrl) {
        sendJson(res, 502, { error: 'Could not start provider sign-in' }, corsHeaders);
        return;
      }

      const now = nowFn();
      nativeHandoffs.set(handoffId, {
        handoffNonce,
        codeChallenge,
        provider,
        returnTo: relReturnTo,
        expiresAt: now + NATIVE_HANDOFF_TTL_MS,
      });

      const handoffCookie = buildNativeHandoffCookie(
        handoffId,
        Math.floor(NATIVE_HANDOFF_TTL_MS / 1000),
        secureCookie,
      );
      const allCookies = [...csrfCookies, ...signInCookies, handoffCookie];
      res.setHeader('Set-Cookie', allCookies);
      res.writeHead(
        302,
        buildBaseSecurityHeaders({
          Location: targetUrl,
          'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
          'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
        }),
      );
      res.end();
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/auth/native-complete', async (req, res, next) => {
    try {
      const { corsHeaders, urlObj, origin } = req.sheepsheadCtx;
      if (!checkRateLimit(req)) {
        sendJson(res, 429, { error: 'Too many authentication attempts' }, corsHeaders);
        return;
      }

      const cookies = parseCookieHeader(req.headers.cookie);
      const handoffId = resolveNativeHandoffCookieToken(cookies);
      const handoffParam = String(urlObj.searchParams.get('handoff') || '').trim();
      const handoffRecord =
        handoffId && SAFE_HANDOFF_TOKEN_RE.test(handoffId)
          ? nativeHandoffs.get(handoffId)
          : null;
      if (handoffId) {
        nativeHandoffs.delete(handoffId);
      }
      const clearHandoffCookies = buildClearNativeHandoffCookies(secureCookie);
      const now = nowFn();

      if (
        !handoffRecord ||
        handoffRecord.expiresAt <= now ||
        !SAFE_HANDOFF_TOKEN_RE.test(handoffParam) ||
        !timingSafeEqualStr(handoffParam, handoffRecord.handoffNonce)
      ) {
        res.setHeader('Set-Cookie', clearHandoffCookies);
        sendJson(
          res,
          403,
          { error: 'Missing or invalid native sign-in handoff session' },
          corsHeaders,
        );
        return;
      }

      const rawReturnTo = urlObj.searchParams.get('returnTo') || handoffRecord.returnTo || '/profile';
      const safeAbsReturn = resolveSafeAuthRedirect(rawReturnTo, origin);
      const relReturnTo = safeAbsReturn.startsWith(origin)
        ? safeAbsReturn.slice(origin.length)
        : '/profile';

      const auth = await authenticateRequest(req);
      if (!auth?.sessionToken) {
        res.setHeader('Set-Cookie', clearHandoffCookies);
        const qs = new URLSearchParams({ error: 'AccessDenied', returnTo: relReturnTo });
        res.writeHead(
          302,
          buildBaseSecurityHeaders({ Location: `sheepshead://auth/callback?${qs.toString()}` }),
        );
        res.end();
        return;
      }

      const ticket = crypto.randomBytes(32).toString('base64url');
      nativeTickets.set(ticket, {
        userId: auth.userRecord.profile.id,
        handoffSessionToken: auth.sessionToken,
        codeChallenge: handoffRecord.codeChallenge,
        returnTo: relReturnTo,
        expiresAt: now + NATIVE_TICKET_TTL_MS,
      });

      res.setHeader('Set-Cookie', [
        ...clearHandoffCookies,
        ...buildClearSessionCookies(secureCookie),
      ]);
      const qs = new URLSearchParams({ ticket, returnTo: relReturnTo });
      res.writeHead(
        302,
        buildBaseSecurityHeaders({
          Location: `sheepshead://auth/callback?${qs.toString()}`,
          'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
          'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
        }),
      );
      res.end();
    } catch (err) {
      next(err);
    }
  });

  // Backward-compatible native OAuth relay for shipped pre-Auth.js mobile clients
  app.get('/api/auth/native-callback', (req, res) => {
    const { corsHeaders, urlObj } = req.sheepsheadCtx;
    const state = (urlObj.searchParams.get('state') || '').trim();
    const code = (urlObj.searchParams.get('code') || '').trim();
    const error = (urlObj.searchParams.get('error') || '').trim();
    if (!/^native\.[A-Za-z0-9._-]{8,128}$/.test(state)) {
      sendJson(res, 400, { error: 'Invalid native OAuth state' }, corsHeaders);
      return;
    }
    const qs = new URLSearchParams();
    if (code && /^[A-Za-z0-9._~+/-]{1,512}$/.test(code)) {
      qs.set('code', code);
    } else if (error && /^[A-Za-z0-9._-]{1,64}$/.test(error)) {
      qs.set('error', error);
    } else {
      sendJson(res, 400, { error: 'Missing or invalid native OAuth code/error' }, corsHeaders);
      return;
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
  });

  app.post('/api/auth/native-exchange', async (req, res, next) => {
    try {
      const { corsHeaders } = req.sheepsheadCtx;
      if (!checkRateLimit(req)) {
        sendJson(res, 429, { error: 'Too many authentication attempts' }, corsHeaders);
        return;
      }
      const body = await readJsonBody(req, 4 * 1024);
      const ticket = typeof body.ticket === 'string' ? body.ticket.trim() : '';
      if (!SAFE_TICKET_RE.test(ticket)) {
        sendJson(res, 400, { error: 'Invalid sign-in ticket' }, corsHeaders);
        return;
      }
      const codeVerifier =
        typeof body.codeVerifier === 'string'
          ? body.codeVerifier.trim()
          : typeof body.code_verifier === 'string'
            ? body.code_verifier.trim()
            : '';

      const record = nativeTickets.get(ticket);
      nativeTickets.delete(ticket);
      if (!record || record.expiresAt <= nowFn()) {
        sendJson(res, 401, { error: 'Sign-in ticket expired or already used' }, corsHeaders);
        return;
      }

      if (!SAFE_PKCE_VERIFIER_RE.test(codeVerifier)) {
        await authAdapter.deleteSession(record.handoffSessionToken).catch(() => {});
        sendJson(res, 401, { error: 'Invalid PKCE code verifier' }, corsHeaders);
        return;
      }
      const computedChallenge = crypto
        .createHash('sha256')
        .update(codeVerifier, 'utf8')
        .digest('base64url');
      if (!timingSafeEqualStr(computedChallenge, record.codeChallenge)) {
        await authAdapter.deleteSession(record.handoffSessionToken).catch(() => {});
        sendJson(res, 401, { error: 'Invalid PKCE code verifier' }, corsHeaders);
        return;
      }

      const sessionData = await authAdapter.getSessionAndUser(record.handoffSessionToken);
      if (!sessionData?.session || !sessionData?.user?.id) {
        sendJson(res, 401, { error: 'Session is no longer active' }, corsHeaders);
        return;
      }
      const userRecord = await resolveUserRecord(sessionData.user);
      if (!userRecord) {
        await authAdapter.deleteSession(record.handoffSessionToken).catch(() => {});
        sendJson(res, 401, { error: 'Profile could not be loaded' }, corsHeaders);
        return;
      }
      const expiresDate =
        sessionData.session.expires instanceof Date
          ? sessionData.session.expires
          : new Date(sessionData.session.expires);
      const nativeSessionToken = crypto.randomBytes(32).toString('base64url');
      await authAdapter.createSession({
        sessionToken: nativeSessionToken,
        userId: String(sessionData.user.id),
        expires: expiresDate,
      });
      invalidateCachedSession(record.handoffSessionToken);
      await authAdapter.deleteSession(record.handoffSessionToken).catch(() => {});

      sendJson(
        res,
        200,
        {
          authenticated: true,
          sessionToken: nativeSessionToken,
          returnTo: record.returnTo,
          profile: userRecord.profile,
          settings: userRecord.settings,
          activeMatch: userRecord.activeMatch,
          syncVersion: userRecord.profile.syncVersion,
          sessionExpiresAt: expiresDate.getTime(),
        },
        corsHeaders,
      );
    } catch (err) {
      next(err);
    }
  });

  // App-managed logout (revokes Auth.js DB session + clears Auth.js & legacy cookies + Clear-Site-Data)
  app.post('/api/auth/logout', async (req, res, next) => {
    try {
      const { corsHeaders } = req.sheepsheadCtx;
      if (!checkProfileRateLimit(req)) {
        sendJson(res, 429, { error: 'Too many requests' }, corsHeaders);
        return;
      }
      const auth = await authenticateRequest(req, { includeProfile: false });
      if (auth?.sessionToken) {
        invalidateCachedSession(auth.sessionToken);
        await authAdapter.deleteSession(auth.sessionToken).catch(() => {});
      } else {
        const cookieToken = resolveAuthJsSessionToken(parseCookieHeader(req.headers.cookie));
        if (cookieToken) {
          invalidateCachedSession(cookieToken);
          await authAdapter.deleteSession(cookieToken).catch(() => {});
        }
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
    } catch (err) {
      next(err);
    }
  });

  // Revoke all other Auth.js database sessions for the signed-in user
  app.post('/api/auth/logout-others', async (req, res, next) => {
    try {
      const { corsHeaders, traceMeta, safePath } = req.sheepsheadCtx;
      if (!checkRateLimit(req)) {
        sendJson(res, 429, { error: 'Too many requests' }, corsHeaders);
        return;
      }
      const auth = await authenticateRequest(req, { includeProfile: false });
      if (!auth) {
        sendJson(res, 401, { error: 'Authentication required' }, corsHeaders);
        return;
      }
      if (!assertProfileScopeMatch(req, res, auth, null, corsHeaders, traceMeta, safePath)) {
        return;
      }
      invalidateCachedSessionsForUser(auth.profileId);
      const revokedCount =
        typeof authAdapter.deleteOtherSessionsForUser === 'function'
          ? await authAdapter.deleteOtherSessionsForUser(
              auth.profileId,
              auth.sessionToken,
            )
          : 0;
      sendJson(res, 200, { ok: true, revokedCount }, corsHeaders);
    } catch (err) {
      next(err);
    }
  });

  // Mount official Auth.js Express handler (handles /providers, /csrf, /session, /signin/*, /callback/*, /signout, /error)
  // NOTE: Do NOT mount global express.json() before ExpressAuth (ExpressAuth parses JSON/urlencoded internally).
  const authJsHandler = ExpressAuth(authConfig);
  app.use('/api/auth/*', (req, res, next) => {
    const { corsHeaders, pathname } = req.sheepsheadCtx;
    const isAuthMutationFlow =
      pathname === '/api/auth/signin' ||
      pathname.startsWith('/api/auth/signin/') ||
      pathname.startsWith('/api/auth/callback/') ||
      pathname === '/api/auth/signout';
    if (isAuthMutationFlow) {
      if (!checkRateLimit(req)) {
        sendJson(res, 429, { error: 'Too many authentication attempts' }, corsHeaders);
        return;
      }
    } else if (!checkProfileRateLimit(req)) {
      sendJson(res, 429, { error: 'Too many requests' }, corsHeaders);
      return;
    }
    const coopValue =
      isOAuthRedirectFlowPath(pathname) || pathname === '/api/auth/error'
        ? 'same-origin-allow-popups'
        : 'same-origin';
    for (const [k, v] of Object.entries(
      buildBaseSecurityHeaders({
        ...corsHeaders,
        'Cross-Origin-Opener-Policy': coopValue,
      }),
    )) {
      if (k.toLowerCase() === 'cache-control') continue;
      res.setHeader(k, v);
    }
    res.setHeader('X-Sheepshead-Api-Version', String(apiVersion.CURRENT_API_VERSION));
    res.setHeader('X-Sheepshead-Min-Api-Version', String(minSupportedApiVersion));
    res.setHeader('X-Sheepshead-Min-App-Version', minSupportedAppVersion);
    const origWriteHead = res.writeHead.bind(res);
    res.writeHead = (statusCode, statusMessageOrHeaders, maybeHeaders) => {
      if (!res.getHeader('cache-control')) {
        res.setHeader('Cache-Control', 'no-store');
      }
      if (typeof statusMessageOrHeaders === 'string') {
        return origWriteHead(statusCode, statusMessageOrHeaders, maybeHeaders);
      }
      return origWriteHead(statusCode, statusMessageOrHeaders);
    };
    if (pathname === '/api/auth/signout') {
      const cookieToken = resolveAuthJsSessionToken(parseCookieHeader(req.headers.cookie));
      invalidateCachedSession(cookieToken);
    }
    return authJsHandler(req, res, next);
  });

  // Structured client diagnostic logs -> Cloud Logging
  app.post('/api/logs', async (req, res, next) => {
    try {
      const { corsHeaders, traceMeta } = req.sheepsheadCtx;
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
    } catch (err) {
      next(err);
    }
  });

  // Profile Endpoints
  app.get('/api/profile', async (req, res, next) => {
    try {
      const { corsHeaders, traceMeta, safePath } = req.sheepsheadCtx;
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
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/profile', async (req, res, next) => {
    try {
      const { corsHeaders, traceMeta, safePath } = req.sheepsheadCtx;
      if (!checkProfileRateLimit(req)) {
        sendJson(res, 429, { error: 'Too many requests' }, corsHeaders);
        return;
      }
      const auth = await authenticateRequest(req);
      if (!auth) {
        sendJson(res, 401, { error: 'Authentication required' }, corsHeaders);
        return;
      }
      if (!checkProfileRateLimit(req, auth.userRecord.profile.id)) {
        sendJson(res, 429, { error: 'Too many profile updates' }, corsHeaders);
        return;
      }
      const body = await readJsonBody(req, 96 * 1024);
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
            ? sanitizeAuthDisplayName(body.displayName, current.displayName)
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
      let nextActiveMatch = auth.userRecord.activeMatch;
      if (body.activeMatch !== undefined) {
        if (body.activeMatch === null) {
          nextActiveMatch = null;
        } else {
          const sanitizedMatch = matchSession.sanitizeActiveMatchSnapshot(body.activeMatch);
          if (!sanitizedMatch) {
            sendJson(res, 400, { error: 'Invalid activeMatch payload' }, corsHeaders);
            return;
          }
          nextActiveMatch = sanitizedMatch;
        }
      }

      const nextSettings =
        body.settings === undefined
          ? auth.userRecord.settings
          : body.settings === null
            ? null
            : settingsValidation.validatePersistedSettings(body.settings);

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
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/profile/link/google-play', async (req, res, next) => {
    try {
      const { corsHeaders, traceMeta, safePath } = req.sheepsheadCtx;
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
      const current = auth.userRecord.profile;
      const oldPlay = current.linkedAccounts.find((a) => a.provider === 'google-play');
      const nextProfile = {
        ...current,
        lastActiveAt: now,
        linkedAccounts: current.linkedAccounts.filter((a) => a.provider !== 'google-play'),
        syncVersion: current.syncVersion + 1,
      };
      await store.putUser(
        current.id,
        { ...auth.userRecord, profile: nextProfile, updatedAt: now },
        { expectedSyncVersion: current.syncVersion },
      );
      if (oldPlay) {
        await store.releasePlayId(oldPlay.providerAccountId, current.id).catch(() => {});
      }
      sendJson(res, 200, { profile: nextProfile, syncVersion: nextProfile.syncVersion }, corsHeaders);
    } catch (err) {
      next(err);
    }
  });

  // Right-to-erasure across both game domain collections and Auth.js adapter tables
  app.delete('/api/profile', async (req, res, next) => {
    try {
      const { corsHeaders, traceMeta, safePath } = req.sheepsheadCtx;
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
      for (const link of auth.userRecord.profile.linkedAccounts || []) {
        if (link.provider === 'google-play') {
          await store.releasePlayId(link.providerAccountId, profileId).catch(() => {});
        }
      }
      if (typeof roomService.scrubProfileFromRooms === 'function') {
        await roomService.scrubProfileFromRooms(profileId).catch(() => {});
      }
      if (typeof store.deletePlayerBehavior === 'function') {
        await store.deletePlayerBehavior(profileId);
      }
      if (typeof store.deleteHandHistoryForProfile === 'function') {
        await store.deleteHandHistoryForProfile(profileId);
      }
      await store.deleteUser(profileId);
      invalidateCachedSessionsForUser(profileId);
      if (typeof authAdapter.deleteUser === 'function') {
        await authAdapter.deleteUser(profileId).catch(() => {});
      } else {
        await authAdapter.deleteSessionsForUser?.(profileId).catch(() => {});
        await authAdapter.deleteAccountsForUser?.(profileId).catch(() => {});
      }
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
    } catch (err) {
      next(err);
    }
  });

  // Hand History Endpoints
  app.get('/api/history', async (req, res, next) => {
    try {
      const { corsHeaders, urlObj, traceMeta, safePath } = req.sheepsheadCtx;
      if (!checkRoomPollRateLimit(req)) {
        sendJson(res, 429, { error: 'Too many requests' }, corsHeaders);
        return;
      }
      const auth = await authenticateRequest(req, { includeProfile: false });
      if (!auth) {
        sendJson(res, 401, { error: 'Authentication required' }, corsHeaders);
        return;
      }
      if (!assertProfileScopeMatch(req, res, auth, null, corsHeaders, traceMeta, safePath)) {
        return;
      }
      const rawLimit = urlObj.searchParams.get('limit');
      const limit =
        rawLimit && /^\d+$/.test(rawLimit)
          ? Math.max(1, Math.min(handHistoryMeta.MAX_HISTORY_LIST_LIMIT, Number(rawLimit)))
          : 50;
      const rawBefore = urlObj.searchParams.get('before');
      const before = rawBefore && /^\d+$/.test(rawBefore) ? Number(rawBefore) : undefined;
      const profileId = auth.profileId;
      const activeRoomCodes =
        typeof roomService.getActivePlayingRoomCodes === 'function'
          ? await roomService.getActivePlayingRoomCodes(profileId)
          : new Set();
      if (activeRoomCodes.size === 0) {
        const page = await store.listHandHistory(profileId, { limit, before });
        sendJson(res, 200, page, corsHeaders);
        return;
      }
      const batchLimit = Math.min(handHistoryMeta.MAX_HISTORY_LIST_LIMIT, Math.max(limit + 20, 50));
      const collected = [];
      let cursor = before;
      let storeHasMore = false;
      let lastRawCursor = null;
      for (let i = 0; i < 6; i++) {
        const batch = await store.listHandHistory(profileId, { limit: batchLimit, before: cursor });
        const batchItems = Array.isArray(batch?.items) ? batch.items : [];
        for (const item of batchItems) {
          if (!isOnlineHandInActiveRoom(item, activeRoomCodes)) {
            collected.push(item);
          }
        }
        storeHasMore = Boolean(batch?.hasMore);
        lastRawCursor = typeof batch?.nextBefore === 'number' ? batch.nextBefore : null;
        if (collected.length > limit || !storeHasMore || lastRawCursor === null || lastRawCursor === cursor) {
          break;
        }
        cursor = lastRawCursor;
      }
      if (collected.length > limit) {
        const items = collected.slice(0, limit);
        sendJson(
          res,
          200,
          { items, hasMore: true, nextBefore: items[items.length - 1].completedAt },
          corsHeaders,
        );
        return;
      }
      sendJson(
        res,
        200,
        { items: collected, hasMore: storeHasMore, nextBefore: storeHasMore ? lastRawCursor : null },
        corsHeaders,
      );
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/history', async (req, res, next) => {
    try {
      const { corsHeaders, traceMeta, safePath } = req.sheepsheadCtx;
      if (!checkRateLimit(req)) {
        sendJson(res, 429, { error: 'Too many requests' }, corsHeaders);
        return;
      }
      const auth = await authenticateRequest(req, { includeProfile: false });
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
      const summary = await store.putHandHistory(auth.profileId, validated);
      sendJson(res, 201, { ok: true, id: validated.id, summary }, corsHeaders);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/history/:handId', async (req, res, next) => {
    try {
      const { corsHeaders, traceMeta, safePath } = req.sheepsheadCtx;
      const handId = req.params.handId;
      if (!checkRateLimit(req)) {
        sendJson(res, 429, { error: 'Too many requests' }, corsHeaders);
        return;
      }
      const auth = await authenticateRequest(req, { includeProfile: false });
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
      const hand = await store.getHandHistory(auth.profileId, handId);
      if (!hand) {
        sendJson(res, 404, { error: 'Hand not found' }, corsHeaders);
        return;
      }
      if (hand.mode === 'online-multiplayer') {
        const activeRoomCodes =
          typeof roomService.getActivePlayingRoomCodes === 'function'
            ? await roomService.getActivePlayingRoomCodes(auth.profileId)
            : new Set();
        if (isOnlineHandInActiveRoom(hand, activeRoomCodes)) {
          sendJson(
            res,
            403,
            { error: 'Hand review is unavailable while this online game is still in progress.' },
            corsHeaders,
          );
          return;
        }
      }
      sendJson(res, 200, { hand }, corsHeaders);
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/history/:handId', async (req, res, next) => {
    try {
      const { corsHeaders, traceMeta, safePath } = req.sheepsheadCtx;
      const handId = req.params.handId;
      if (!checkRateLimit(req)) {
        sendJson(res, 429, { error: 'Too many requests' }, corsHeaders);
        return;
      }
      const auth = await authenticateRequest(req, { includeProfile: false });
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
      await store.deleteHandHistory(auth.profileId, handId);
      sendJson(res, 200, { ok: true, deleted: true }, corsHeaders);
    } catch (err) {
      next(err);
    }
  });

  // Online Multiplayer Room Endpoints
  app.post('/api/rooms', async (req, res, next) => {
    try {
      const { corsHeaders, traceMeta, safePath } = req.sheepsheadCtx;
      if (!checkRoomActionRateLimit(req)) {
        sendJson(res, 429, { error: 'Too many room requests' }, corsHeaders);
        return;
      }
      const auth = await authenticateRequest(req);
      if (!auth) {
        sendJson(res, 401, { error: 'Sign in to create an online table' }, corsHeaders);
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
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/rooms/mine', async (req, res, next) => {
    try {
      const { corsHeaders, traceMeta, safePath } = req.sheepsheadCtx;
      if (!checkRoomPollRateLimit(req)) {
        sendJson(res, 429, { error: 'Too many requests' }, corsHeaders);
        return;
      }
      const auth = await authenticateRequest(req, { includeProfile: false });
      if (!auth) {
        sendJson(res, 401, { error: 'Authentication required' }, corsHeaders);
        return;
      }
      if (!assertProfileScopeMatch(req, res, auth, null, corsHeaders, traceMeta, safePath)) {
        return;
      }
      const rooms = await roomService.listMyRooms(auth.profileId);
      sendJson(res, 200, { rooms }, corsHeaders);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/rooms/:code/preview', async (req, res, next) => {
    try {
      const { corsHeaders, urlObj, traceMeta, safePath } = req.sheepsheadCtx;
      if (!checkRateLimit(req)) {
        sendJson(res, 429, { error: 'Too many requests' }, corsHeaders);
        return;
      }
      const auth = await authenticateRequest(req, { includeProfile: false });
      if (!auth) {
        sendJson(res, 401, { error: 'Sign in to view this table' }, corsHeaders);
        return;
      }
      if (!assertProfileScopeMatch(req, res, auth, null, corsHeaders, traceMeta, safePath)) {
        return;
      }
      const token = urlObj.searchParams.get('t') || '';
      const result = await roomService.previewRoom(
        req.params.code,
        token,
        auth.profileId,
      );
      if (!result.ok) {
        sendJson(res, result.status, { error: result.error }, corsHeaders);
        return;
      }
      sendJson(res, 200, result.preview, corsHeaders);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/rooms/:code', async (req, res, next) => {
    try {
      const { corsHeaders, urlObj, traceMeta, safePath } = req.sheepsheadCtx;
      if (!checkRoomPollRateLimit(req)) {
        sendJson(res, 429, { error: 'Too many requests' }, corsHeaders);
        return;
      }
      const auth = await authenticateRequest(req, { includeProfile: false });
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
      const waitMs = waitParam !== null && /^\d+$/.test(waitParam) ? Number(waitParam) : 0;
      const isLongPoll = waitMs > 0 && typeof sinceVersion === 'number';
      const profileId = auth.profileId;
      let userPolls = null;
      if (isLongPoll) {
        userPolls = activeLongPollsByUser.get(profileId);
        if (userPolls && userPolls.size >= maxConcurrentLongPollsPerUser) {
          sendJson(res, 429, { error: 'Too many concurrent room polls' }, corsHeaders);
          return;
        }
        if (!userPolls) {
          userPolls = new Set();
          activeLongPollsByUser.set(profileId, userPolls);
        }
      }
      const abortController = new AbortController();
      if (userPolls) {
        userPolls.add(abortController);
      }
      const onClose = () => {
        if (!res.writableEnded) abortController.abort();
      };
      req.on('close', onClose);
      try {
        const result = await roomService.getRoomState(
          req.params.code,
          profileId,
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
        if (userPolls) {
          userPolls.delete(abortController);
          if (userPolls.size === 0) {
            activeLongPollsByUser.delete(profileId);
          }
        }
      }
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/rooms/:code/:sub', async (req, res, next) => {
    try {
      const { corsHeaders, traceMeta, safePath } = req.sheepsheadCtx;
      if (!checkRoomActionRateLimit(req)) {
        sendJson(res, 429, { error: 'Too many room requests' }, corsHeaders);
        return;
      }
      const sub = req.params.sub;
      const auth = await authenticateRequest(req, { includeProfile: sub === 'join' });
      if (!auth) {
        sendJson(res, 401, { error: 'Sign in to join or play online' }, corsHeaders);
        return;
      }
      const body = await readJsonBody(req, 8 * 1024);
      if (!assertProfileScopeMatch(req, res, auth, body, corsHeaders, traceMeta, safePath)) {
        return;
      }
      const profileId = auth.profileId;
      const roomCode = req.params.code;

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
    } catch (err) {
      next(err);
    }
  });

  // 404 JSON fallback
  app.use((req, res) => {
    sendJson(res, 404, { error: 'Not found' }, req.sheepsheadCtx?.corsHeaders || {});
  });

  // Central error handler
  app.use((err, req, res, _next) => {
    const status = typeof err?.status === 'number' ? err.status : 500;
    const message = status < 500 ? err.message : 'Internal server error';
    const ctx = req.sheepsheadCtx || {};
    log.emit(status >= 500 ? 'ERROR' : 'WARNING', 'request_error', message, {
      ...(ctx.traceMeta || {}),
      route: ctx.safePath || '/',
      errorName: err?.name,
      stack: status >= 500 ? err?.stack : undefined,
      context: { status, method: req.method },
    });
    if (!res.headersSent && !res.writableEnded) {
      const corsHeaders = ctx.corsHeaders || {};
      const extra = status === 413 ? { ...corsHeaders, Connection: 'close' } : corsHeaders;
      sendJson(res, status, { error: message }, extra);
    }
    if (status === 413) {
      res.once('finish', () => req.destroy());
    }
  });

  const server = http.createServer(app);
  return server;
}

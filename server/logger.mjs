import crypto from 'node:crypto';

const VALID_SEVERITIES = new Set(['DEBUG', 'INFO', 'NOTICE', 'WARNING', 'ERROR', 'CRITICAL']);
const STDERR_SEVERITIES = new Set(['WARNING', 'ERROR', 'CRITICAL']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const SENSITIVE_KEY_RE =
  /(pass(word)?|secret|token|cookie|set-cookie|authorization|auth|bearer|codeverifier|code_verifier|codechallenge|code_challenge|(^|_)code($|_)|(^|_)nonce($|_)|(^|_)state($|_)|email|session|credential|apikey|api_key|sub($|_)|invite|jointoken|join_token|(^|_)hand(s)?($|_)|cards?|blind|buried|undercard|cardid|partnerseat)/i;
const EMAIL_INLINE_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const BEARER_INLINE_RE = /Bearer\s+[A-Za-z0-9._~+/-]+=*/gi;
const QUERY_SECRET_RE =
  /((?:[?&\s]|^)(?:code|state|nonce|id_token|access_token|refresh_token|token|session|code_verifier|t|invite)=)[^&#\s]*/gi;
const JWT_INLINE_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const SAFE_EVENT_RE = /^[a-z0-9_.:-]{1,64}$/i;
const TRACE_HEADER_RE = /^([a-f0-9]{32})(?:\/([0-9]+))?(?:;o=[01])?$/i;

export const MAX_CLIENT_LOG_BATCH_SIZE = 5;

export function sanitizeLogText(raw, maxLength = 500, { allowNewlines = false } = {}) {
  if (typeof raw !== 'string') return '';
  let cleaned = raw.replace(CONTROL_CHARS_RE, '');
  cleaned = allowNewlines ? cleaned.replace(/\r\n?/g, '\n') : cleaned.replace(/[\r\n]+/g, ' ');
  cleaned = cleaned
    .replace(QUERY_SECRET_RE, '$1[REDACTED]')
    .replace(BEARER_INLINE_RE, 'Bearer [REDACTED]')
    .replace(JWT_INLINE_RE, '[REDACTED_JWT]')
    .replace(EMAIL_INLINE_RE, '[REDACTED_EMAIL]')
    .trim();
  if (cleaned.length > maxLength) {
    return `${cleaned.slice(0, maxLength - 1)}…`;
  }
  return cleaned;
}

export function sanitizePathForLog(raw) {
  if (typeof raw !== 'string') return '/';
  const withoutQuery = raw.split(/[?#]/)[0] || '/';
  return sanitizeLogText(withoutQuery, 200) || '/';
}

export function sanitizeContext(raw, maxKeys = 16, maxValueLen = 200) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const entries = new Map();
  for (const key of Object.keys(raw)) {
    if (entries.size >= maxKeys) break;
    if (FORBIDDEN_KEYS.has(key)) continue;
    const cleanKey = key.replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 48);
    if (!cleanKey || FORBIDDEN_KEYS.has(cleanKey)) continue;
    if (SENSITIVE_KEY_RE.test(cleanKey)) {
      entries.set(cleanKey, '[REDACTED]');
      continue;
    }
    const val = raw[key];
    if (val === null || val === undefined) {
      entries.set(cleanKey, null);
    } else if (typeof val === 'boolean') {
      entries.set(cleanKey, val);
    } else if (typeof val === 'number') {
      entries.set(cleanKey, Number.isFinite(val) ? val : String(val));
    } else if (typeof val === 'string') {
      entries.set(cleanKey, sanitizeLogText(val, maxValueLen));
    } else if (val instanceof Error) {
      entries.set(cleanKey, sanitizeLogText(`${val.name}: ${val.message}`, maxValueLen));
    } else {
      entries.set(cleanKey, sanitizeLogText(String(val), maxValueLen));
    }
  }
  return entries.size > 0 ? Object.fromEntries(entries) : undefined;
}

export function extractCloudTrace(req, projectId) {
  const header = req?.headers?.['x-cloud-trace-context'];
  if (typeof header === 'string') {
    const match = TRACE_HEADER_RE.exec(header.trim());
    if (match) {
      const traceId = match[1];
      const spanId = match[2];
      return {
        requestId: traceId.slice(0, 16),
        ...(projectId
          ? { trace: `projects/${projectId}/traces/${traceId}` }
          : { trace: traceId }),
        ...(spanId ? { spanId } : {}),
      };
    }
  }
  return { requestId: crypto.randomBytes(8).toString('hex') };
}

const VALID_CLIENT_SEVERITIES = new Set(['DEBUG', 'INFO', 'WARNING', 'ERROR']);
export const RESERVED_SERVER_EVENTS = new Set([
  'http_request',
  'server_started',
  'server_shutdown',
  'missing_session_secret',
  'missing_auth_secret',
  'degraded_auth_mode',
  'uncaught_exception',
  'unhandled_rejection',
  'request_error',
  'csrf_rejected',
  'cors_rejected',
  'fetch_metadata_rejected',
  'host_rejected',
  'profile_scope_mismatch',
  'readiness_check_failed',
  'auth_session_active',
  'oauth_exchange_failed',
  'id_token_verify_failed',
  'profile_synced',
  'profile_sync_unauthorized',
  'stats_regression_blocked',
  'db_fresh_start_completed',
  'db_fresh_start_failed',
  'firestore_project_unresolved',
]);

const RESERVED_SERVER_EVENT_PREFIXES = [
  'authjs_',
  'db_fresh_start_',
  'room_',
  'firestore_',
  'server_',
];

export function isReservedServerEvent(event) {
  if (typeof event !== 'string' || !event) return false;
  const normalized = event.trim().toLowerCase();
  return (
    RESERVED_SERVER_EVENTS.has(event) ||
    RESERVED_SERVER_EVENTS.has(normalized) ||
    RESERVED_SERVER_EVENT_PREFIXES.some((prefix) => normalized.startsWith(prefix))
  );
}

export function validateClientLogEntry(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN_KEYS.has(key)) return null;
  }
  const severity =
    typeof raw.severity === 'string' && VALID_CLIENT_SEVERITIES.has(raw.severity)
      ? raw.severity
      : null;
  if (!severity) return null;
  const event = typeof raw.event === 'string' ? raw.event.trim() : '';
  if (!SAFE_EVENT_RE.test(event) || isReservedServerEvent(event)) return null;
  const message = sanitizeLogText(raw.message, 500);
  if (!message) return null;

  // Always stamp authoritative server time on top-level timestamp; keep valid client time in context.
  const nowMs = Date.now();
  const timestamp = new Date(nowMs).toISOString();
  const parsedClientTs = typeof raw.timestamp === 'string' ? Date.parse(raw.timestamp) : NaN;
  const boundedClientTs =
    Number.isFinite(parsedClientTs) && Math.abs(parsedClientTs - nowMs) <= 24 * 60 * 60 * 1000
      ? new Date(parsedClientTs).toISOString()
      : undefined;

  const route = typeof raw.route === 'string' ? sanitizePathForLog(raw.route) : undefined;
  const platform =
    typeof raw.platform === 'string' ? sanitizeLogText(raw.platform, 32) || undefined : undefined;
  const errorName =
    typeof raw.errorName === 'string' ? sanitizeLogText(raw.errorName, 64) || undefined : undefined;
  const stack =
    typeof raw.stack === 'string'
      ? sanitizeLogText(raw.stack, 2000, { allowNewlines: true }) || undefined
      : undefined;
  const sanitizedCtx = sanitizeContext(raw.context);
  const context = boundedClientTs
    ? { ...(sanitizedCtx || {}), clientTimestamp: boundedClientTs }
    : sanitizedCtx;

  return {
    severity,
    event,
    message,
    timestamp,
    ...(route ? { route } : {}),
    ...(platform ? { platform } : {}),
    ...(errorName ? { errorName } : {}),
    ...(stack ? { stack } : {}),
    ...(context ? { context } : {}),
  };
}

export function validateClientLogBatch(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Array.isArray(raw.entries)) {
    return null;
  }
  if (raw.entries.length === 0 || raw.entries.length > MAX_CLIENT_LOG_BATCH_SIZE) return null;
  const out = [];
  for (const item of raw.entries) {
    const entry = validateClientLogEntry(item);
    if (!entry) return null;
    out.push(entry);
  }
  return out;
}

/**
 * Creates a zero-dependency structured JSON logger formatted for Google Cloud Logging.
 * Cloud Run parses single-line JSON on stdout/stderr automatically using `severity`,
 * `message`, `timestamp`, `httpRequest`, `logging.googleapis.com/labels`, and `trace`.
 */
export function createStructuredLogger(options = {}) {
  const service = options.service || 'sheepshead-auth-api';
  const env = options.env || process.env.NODE_ENV || 'development';
  const component = options.component || 'server';
  const sink =
    options.sink ||
    ((line, severity) => {
      const target = STDERR_SEVERITIES.has(severity) ? process.stderr : process.stdout;
      target.write(`${line}\n`);
    });

  function emit(severity, event, message, meta = {}) {
    const sev = VALID_SEVERITIES.has(severity) ? severity : 'INFO';
    const record = {
      severity: sev,
      timestamp: meta.timestamp || new Date().toISOString(),
      event: SAFE_EVENT_RE.test(String(event || '')) ? String(event) : 'log',
      message: sanitizeLogText(message, 500),
      'logging.googleapis.com/labels': {
        service,
        env,
        component: meta.component || component,
      },
    };

    if (meta.requestId) record.requestId = sanitizeLogText(String(meta.requestId), 64);
    if (meta.trace) record['logging.googleapis.com/trace'] = sanitizeLogText(String(meta.trace), 160);
    if (meta.spanId) record['logging.googleapis.com/spanId'] = sanitizeLogText(String(meta.spanId), 64);
    if (meta.httpRequest && typeof meta.httpRequest === 'object') {
      record.httpRequest = meta.httpRequest;
    }
    if (meta.errorName) record.errorName = sanitizeLogText(String(meta.errorName), 64);
    if (meta.stack) record.stack = sanitizeLogText(String(meta.stack), 2000, { allowNewlines: true });
    if (meta.route) record.route = sanitizePathForLog(meta.route);
    if (meta.platform) record.platform = sanitizeLogText(String(meta.platform), 32);

    const cleanContext = sanitizeContext(meta.context);
    if (cleanContext) record.context = cleanContext;

    sink(JSON.stringify(record), sev, record);
    return record;
  }

  return {
    debug: (event, message, meta) => emit('DEBUG', event, message, meta),
    info: (event, message, meta) => emit('INFO', event, message, meta),
    notice: (event, message, meta) => emit('NOTICE', event, message, meta),
    warn: (event, message, meta) => emit('WARNING', event, message, meta),
    error: (event, message, meta) => emit('ERROR', event, message, meta),
    critical: (event, message, meta) => emit('CRITICAL', event, message, meta),
    emit,
  };
}

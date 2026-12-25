import { FORBIDDEN_KEYS, isPlainObject } from './settingsValidation';

export type LogSeverity = 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL';

export const LOG_SEVERITIES: readonly LogSeverity[] = [
  'DEBUG',
  'INFO',
  'WARNING',
  'ERROR',
  'CRITICAL',
] as const;

const VALID_SEVERITY_SET = new Set<string>(LOG_SEVERITIES);

export const MAX_LOG_MESSAGE_LENGTH = 500;
export const MAX_LOG_STACK_LENGTH = 2000;
export const MAX_LOG_EVENT_LENGTH = 64;
export const MAX_LOG_ROUTE_LENGTH = 160;
export const MAX_LOG_PLATFORM_LENGTH = 32;
export const MAX_LOG_CONTEXT_KEYS = 16;
export const MAX_LOG_CONTEXT_VALUE_LENGTH = 200;
export const MAX_CLIENT_LOG_BATCH_SIZE = 5;

const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const SAFE_EVENT_RE = /^[a-z0-9_.:-]{1,64}$/i;

const SENSITIVE_KEY_RE =
  /(pass(word)?|secret|token|cookie|set-cookie|authorization|auth|bearer|codeverifier|code_verifier|codechallenge|code_challenge|(^|_)code($|_)|(^|_)nonce($|_)|(^|_)state($|_)|email|session|credential|apikey|api_key|sub($|_))/i;

const EMAIL_INLINE_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const BEARER_INLINE_RE = /Bearer\s+[A-Za-z0-9._~+/-]+=*/gi;
const QUERY_SECRET_RE =
  /((?:[?&\s]|^)(?:code|state|nonce|id_token|access_token|refresh_token|token|session|code_verifier)=|[?&]t=)[^&#\s]*/gi;
const JWT_INLINE_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;

export type LogPrimitive = string | number | boolean | null;
export type LogContext = Record<string, LogPrimitive>;

export interface ClientLogEntry {
  severity: LogSeverity;
  event: string;
  message: string;
  timestamp: string;
  route?: string;
  platform?: string;
  errorName?: string;
  stack?: string;
  context?: LogContext;
}

/**
 * Strips control chars (including CRLF log-injection newlines for single-line fields)
 * and redacts inline secrets, OAuth query params, bearer tokens, JWTs, and emails.
 */
export function sanitizeLogString(
  raw: unknown,
  maxLength: number,
  options?: { allowNewlines?: boolean },
): string {
  if (typeof raw !== 'string') return '';
  let cleaned = raw.replace(CONTROL_CHARS_RE, '');
  if (!options?.allowNewlines) {
    cleaned = cleaned.replace(/[\r\n]+/g, ' ');
  } else {
    cleaned = cleaned.replace(/\r\n?/g, '\n');
  }
  cleaned = cleaned
    .replace(QUERY_SECRET_RE, '$1[REDACTED]')
    .replace(BEARER_INLINE_RE, 'Bearer [REDACTED]')
    .replace(JWT_INLINE_RE, '[REDACTED_JWT]')
    .replace(EMAIL_INLINE_RE, '[REDACTED_EMAIL]')
    .trim();
  if (cleaned.length > maxLength) {
    return cleaned.slice(0, maxLength - 1) + '…';
  }
  return cleaned;
}

/**
 * Removes query strings and hash fragments from URLs/routes before logging so OAuth
 * authorization codes, CSRF state, and user-entered parameters never leak to logs.
 */
export function sanitizeRouteForLog(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const withoutHashOrQuery = trimmed.split(/[?#]/)[0] || '/';
  const cleaned = sanitizeLogString(withoutHashOrQuery, MAX_LOG_ROUTE_LENGTH);
  return cleaned || undefined;
}

/**
 * Sanitizes a flat key/value context dictionary, dropping forbidden keys and
 * redacting sensitive keys (tokens, cookies, secrets, emails, OAuth params).
 */
export function sanitizeLogContext(raw: unknown): LogContext | undefined {
  if (!isPlainObject(raw)) return undefined;
  const out: LogContext = {};
  let count = 0;
  for (const key of Object.keys(raw)) {
    if (count >= MAX_LOG_CONTEXT_KEYS) break;
    if (FORBIDDEN_KEYS.has(key)) continue;
    const cleanKey = key.replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 48);
    if (!cleanKey) continue;

    if (SENSITIVE_KEY_RE.test(cleanKey)) {
      out[cleanKey] = '[REDACTED]';
      count++;
      continue;
    }

    const val = raw[key];
    if (val === null || val === undefined) {
      out[cleanKey] = null;
      count++;
    } else if (typeof val === 'boolean') {
      out[cleanKey] = val;
      count++;
    } else if (typeof val === 'number') {
      out[cleanKey] = Number.isFinite(val) ? val : String(val);
      count++;
    } else if (typeof val === 'string') {
      out[cleanKey] = sanitizeLogString(val, MAX_LOG_CONTEXT_VALUE_LENGTH);
      count++;
    } else if (val instanceof Error) {
      out[cleanKey] = sanitizeLogString(`${val.name}: ${val.message}`, MAX_LOG_CONTEXT_VALUE_LENGTH);
      count++;
    } else {
      out[cleanKey] = sanitizeLogString(String(val), MAX_LOG_CONTEXT_VALUE_LENGTH);
      count++;
    }
  }
  return count > 0 ? out : undefined;
}

/**
 * Extracts a safe, bounded error summary for structured logs.
 */
export function formatErrorForLog(err: unknown): {
  errorName: string;
  errorMessage: string;
  stack?: string;
} {
  if (err instanceof Error) {
    return {
      errorName: sanitizeLogString(err.name || 'Error', 64) || 'Error',
      errorMessage: sanitizeLogString(err.message || err.name || 'Unknown error', MAX_LOG_MESSAGE_LENGTH),
      ...(err.stack
        ? { stack: sanitizeLogString(err.stack, MAX_LOG_STACK_LENGTH, { allowNewlines: true }) }
        : {}),
    };
  }
  if (typeof err === 'string') {
    return {
      errorName: 'Error',
      errorMessage: sanitizeLogString(err, MAX_LOG_MESSAGE_LENGTH),
    };
  }
  if (isPlainObject(err)) {
    const name = typeof err.name === 'string' ? err.name : 'Error';
    const message = typeof err.message === 'string' ? err.message : 'Non-Error object thrown';
    const stack = typeof err.stack === 'string' ? err.stack : undefined;
    return {
      errorName: sanitizeLogString(name, 64) || 'Error',
      errorMessage: sanitizeLogString(message, MAX_LOG_MESSAGE_LENGTH),
      ...(stack
        ? { stack: sanitizeLogString(stack, MAX_LOG_STACK_LENGTH, { allowNewlines: true }) }
        : {}),
    };
  }
  return {
    errorName: 'UnknownError',
    errorMessage: sanitizeLogString(String(err), MAX_LOG_MESSAGE_LENGTH) || 'Unknown error',
  };
}

/**
 * Detects stale-bundle dynamic import / chunk loading failures that happen when an
 * open SPA tab navigates to a lazy-loaded route after a new deployment replaced
 * the content-hashed JS chunk files.
 */
export function isChunkLoadError(err: unknown): boolean {
  if (!err) return false;
  const name =
    err instanceof Error
      ? err.name
      : isPlainObject(err) && typeof err.name === 'string'
        ? err.name
        : '';
  const message =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : isPlainObject(err) && typeof err.message === 'string'
          ? err.message
          : '';

  if (name === 'ChunkLoadError') return true;
  if (!message) return false;

  return (
    /Loading (?:CSS )?chunk [\w-]+ failed/i.test(message) ||
    /Failed to fetch dynamically imported module/i.test(message) ||
    /error loading dynamically imported module/i.test(message) ||
    /Importing a module script failed/i.test(message) ||
    /Unable to preload CSS/i.test(message) ||
    /Unexpected token '<'/.test(message) && /chunk|module/i.test(message) ||
    /Failed to load module script/i.test(message) ||
    /_expo\/static\/js\//i.test(message)
  );
}

/**
 * Validates and sanitizes a single client log entry (safe on both client and server).
 */
export function validateClientLogEntry(raw: unknown): ClientLogEntry | null {
  if (!isPlainObject(raw)) return null;
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN_KEYS.has(key)) return null;
  }

  const severity =
    typeof raw.severity === 'string' && VALID_SEVERITY_SET.has(raw.severity)
      ? (raw.severity as LogSeverity)
      : null;
  if (!severity) return null;

  const eventRaw = typeof raw.event === 'string' ? raw.event.trim() : '';
  if (!SAFE_EVENT_RE.test(eventRaw)) return null;

  const message = sanitizeLogString(raw.message, MAX_LOG_MESSAGE_LENGTH);
  if (!message) return null;

  const tsRaw = typeof raw.timestamp === 'string' ? raw.timestamp : '';
  const parsedTs = tsRaw ? Date.parse(tsRaw) : NaN;
  const timestamp = Number.isFinite(parsedTs)
    ? new Date(parsedTs).toISOString()
    : new Date().toISOString();

  const route = sanitizeRouteForLog(raw.route);
  const platform =
    typeof raw.platform === 'string'
      ? sanitizeLogString(raw.platform, MAX_LOG_PLATFORM_LENGTH) || undefined
      : undefined;
  const errorName =
    typeof raw.errorName === 'string'
      ? sanitizeLogString(raw.errorName, 64) || undefined
      : undefined;
  const stack =
    typeof raw.stack === 'string'
      ? sanitizeLogString(raw.stack, MAX_LOG_STACK_LENGTH, { allowNewlines: true }) || undefined
      : undefined;
  const context = sanitizeLogContext(raw.context);

  return {
    severity,
    event: eventRaw,
    message,
    timestamp,
    ...(route ? { route } : {}),
    ...(platform ? { platform } : {}),
    ...(errorName ? { errorName } : {}),
    ...(stack ? { stack } : {}),
    ...(context ? { context } : {}),
  };
}

/**
 * Validates a batch of client log entries posted to POST /api/logs.
 */
export function validateClientLogBatch(raw: unknown): ClientLogEntry[] | null {
  if (!isPlainObject(raw) || !Array.isArray(raw.entries)) return null;
  if (raw.entries.length === 0 || raw.entries.length > MAX_CLIENT_LOG_BATCH_SIZE) return null;
  const valid: ClientLogEntry[] = [];
  for (const item of raw.entries) {
    const entry = validateClientLogEntry(item);
    if (!entry) return null;
    valid.push(entry);
  }
  return valid;
}

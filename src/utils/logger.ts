import { Platform } from 'react-native';
import {
  ClientLogEntry,
  formatErrorForLog,
  isChunkLoadError,
  LogContext,
  LogSeverity,
  MAX_CLIENT_LOG_BATCH_SIZE,
  sanitizeLogContext,
  sanitizeLogString,
  sanitizeRouteForLog,
  validateClientLogEntry,
} from '../engine/logging';
import { getAuthRuntimeConfig } from './authConfig';
import { buildVersionedApiUrl, getClientVersionHeaders } from './clientVersion';

const CSRF_HEADER_NAME = 'X-Requested-With';
const CSRF_HEADER_VALUE = 'SheepsheadFold';
const MAX_RING_BUFFER = 50;
const DEDUP_WINDOW_MS = 15_000;
const MAX_REPORTS_PER_MIN = 8;
const REPORT_WINDOW_MS = 60_000;
const CHUNK_RELOAD_STORAGE_KEY = 'sheepshead_chunk_reload_at';
const CHUNK_RELOAD_COOLDOWN_MS = 30_000;

const recentLogs: ClientLogEntry[] = [];
const dedupTimestamps = new Map<string, number>();
let reportTimestamps: number[] = [];
let globalHandlersInstalled = false;

function getCurrentRoute(): string | undefined {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location) {
    return sanitizeRouteForLog(window.location.pathname);
  }
  return undefined;
}

function shouldReportToServer(severity: LogSeverity, explicitReport?: boolean): boolean {
  if (explicitReport === false) return false;
  if (explicitReport === true) return true;
  return severity === 'WARNING' || severity === 'ERROR' || severity === 'CRITICAL';
}

function canSendReportNow(dedupKey: string): boolean {
  const now = Date.now();
  const prev = dedupTimestamps.get(dedupKey);
  if (prev !== undefined && now - prev < DEDUP_WINDOW_MS) {
    return false;
  }
  reportTimestamps = reportTimestamps.filter((t) => now - t < REPORT_WINDOW_MS);
  if (reportTimestamps.length >= MAX_REPORTS_PER_MIN) {
    return false;
  }
  dedupTimestamps.set(dedupKey, now);
  if (dedupTimestamps.size > 80) {
    for (const [k, t] of dedupTimestamps.entries()) {
      if (now - t >= DEDUP_WINDOW_MS) dedupTimestamps.delete(k);
    }
  }
  reportTimestamps.push(now);
  return true;
}

function writeLocalConsole(entry: ClientLogEntry): void {
  const prefix = `[Sheepshead:${entry.severity}:${entry.event}]`;
  const detail = entry.context ? ` ${JSON.stringify(entry.context)}` : '';
  const line = `${prefix} ${entry.message}${entry.route ? ` (route=${entry.route})` : ''}${detail}`;
  try {
    if (entry.severity === 'ERROR' || entry.severity === 'CRITICAL') {
      console.error(line, entry.stack ?? '');
    } else if (entry.severity === 'WARNING') {
      console.warn(line);
    } else if (entry.severity === 'INFO') {
      if (__DEV__) console.info(line);
    } else if (__DEV__) {
      console.debug(line);
    }
  } catch {
    // Ignore console failures in constrained environments
  }
}

function sendEntriesToBackend(entries: ClientLogEntry[]): void {
  if (entries.length === 0) return;
  const config = getAuthRuntimeConfig();
  if (!config.isBackendConfigured) return;

  const endpoint = buildVersionedApiUrl(config.authApiUrl, '/logs');
  const batch = entries.slice(0, MAX_CLIENT_LOG_BATCH_SIZE);

  try {
    fetch(endpoint, {
      method: 'POST',
      keepalive: true,
      credentials: Platform.OS === 'web' ? 'same-origin' : 'omit',
      referrerPolicy: 'no-referrer',
      headers: {
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
        ...getClientVersionHeaders(),
      },
      body: JSON.stringify({ entries: batch }),
    }).catch(() => {
      // Never throw or recurse on telemetry failures
    });
  } catch {
    // Ignore network / runtime failures
  }
}

export interface LogOptions {
  route?: string;
  context?: LogContext;
  error?: unknown;
  report?: boolean;
}

function logEvent(
  severity: LogSeverity,
  event: string,
  message: string,
  options?: LogOptions,
): void {
  try {
    const errInfo = options?.error !== undefined ? formatErrorForLog(options.error) : null;
    const rawEntry: ClientLogEntry = {
      severity,
      event,
      message: sanitizeLogString(message, 500) || errInfo?.errorMessage || event,
      timestamp: new Date().toISOString(),
      route: sanitizeRouteForLog(options?.route) ?? getCurrentRoute(),
      platform: Platform.OS,
      ...(errInfo ? { errorName: errInfo.errorName, stack: errInfo.stack } : {}),
      ...(options?.context ? { context: sanitizeLogContext(options.context) } : {}),
    };

    const validated = validateClientLogEntry(rawEntry);
    if (!validated) return;

    recentLogs.push(validated);
    if (recentLogs.length > MAX_RING_BUFFER) {
      recentLogs.shift();
    }

    writeLocalConsole(validated);

    if (shouldReportToServer(validated.severity, options?.report)) {
      const dedupKey = `${validated.severity}:${validated.event}:${validated.message}`;
      if (canSendReportNow(dedupKey)) {
        sendEntriesToBackend([validated]);
      }
    }
  } catch {
    // Logging must never crash the app
  }
}

export const logger = {
  debug: (event: string, message: string, options?: LogOptions) =>
    logEvent('DEBUG', event, message, options),
  info: (event: string, message: string, options?: LogOptions) =>
    logEvent('INFO', event, message, options),
  warn: (event: string, message: string, options?: LogOptions) =>
    logEvent('WARNING', event, message, options),
  error: (event: string, message: string, options?: LogOptions) =>
    logEvent('ERROR', event, message, options),
  critical: (event: string, message: string, options?: LogOptions) =>
    logEvent('CRITICAL', event, message, options),
};

export function getRecentClientLogs(): readonly ClientLogEntry[] {
  return [...recentLogs];
}

/**
 * Triggers a single guarded page reload on web when a lazy-loaded route chunk
 * returns 404 after a new deployment replaces content-hashed bundle filenames.
 * Returns true if a reload was initiated.
 */
export function attemptStaleBundleReload(reason: string): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.location?.reload) {
    return false;
  }
  try {
    const raw = window.sessionStorage?.getItem(CHUNK_RELOAD_STORAGE_KEY);
    const lastAttempt = raw ? Number(raw) : 0;
    const now = Date.now();
    if (Number.isFinite(lastAttempt) && lastAttempt > 0 && now - lastAttempt < CHUNK_RELOAD_COOLDOWN_MS) {
      return false;
    }
    window.sessionStorage?.setItem(CHUNK_RELOAD_STORAGE_KEY, String(now));
  } catch {
    // If sessionStorage is blocked, do not auto-reload to avoid an infinite loop
    return false;
  }

  logger.warn('stale_bundle_reload', `Reloading app to fetch updated bundle (${reason})`, {
    context: { reason },
    report: true,
  });

  // Short delay lets the keepalive POST /api/logs request dispatch before reload
  setTimeout(() => {
    try {
      window.location.reload();
    } catch {
      // Ignore reload failures
    }
  }, 150);
  return true;
}

/**
 * Installs global unhandled error and promise rejection listeners once at app startup.
 * Safe no-op if called multiple times.
 */
export function installGlobalErrorHandlers(): void {
  if (globalHandlersInstalled) return;
  globalHandlersInstalled = true;

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.addEventListener('error', (event: ErrorEvent) => {
      const err = event.error ?? event.message;
      const chunkErr = isChunkLoadError(err);
      logger.error(
        chunkErr ? 'chunk_load_error' : 'window_error',
        event.message || 'Unhandled browser error',
        {
          error: err,
          context: {
            isChunkLoadError: chunkErr,
            source: sanitizeRouteForLog(event.filename) ?? null,
            line: typeof event.lineno === 'number' ? event.lineno : null,
            col: typeof event.colno === 'number' ? event.colno : null,
          },
        },
      );
      if (chunkErr) {
        attemptStaleBundleReload('window_error');
      }
    });

    window.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const chunkErr = isChunkLoadError(reason);
      const { errorMessage } = formatErrorForLog(reason);
      logger.error(
        chunkErr ? 'chunk_load_error' : 'unhandled_rejection',
        errorMessage || 'Unhandled promise rejection',
        {
          error: reason,
          context: { isChunkLoadError: chunkErr },
        },
      );
      if (chunkErr) {
        attemptStaleBundleReload('unhandled_rejection');
      }
    });
    return;
  }

  // Native React Native global JS error handler (preserving existing handler)
  const errorUtils = (
    globalThis as {
      ErrorUtils?: {
        getGlobalHandler?: () => (error: unknown, isFatal?: boolean) => void;
        setGlobalHandler?: (handler: (error: unknown, isFatal?: boolean) => void) => void;
      };
    }
  ).ErrorUtils;

  if (errorUtils?.getGlobalHandler && errorUtils?.setGlobalHandler) {
    const previous = errorUtils.getGlobalHandler();
    errorUtils.setGlobalHandler((error: unknown, isFatal?: boolean) => {
      const { errorMessage } = formatErrorForLog(error);
      logger[isFatal ? 'critical' : 'error'](
        'rn_global_error',
        errorMessage || 'Unhandled React Native error',
        {
          error,
          context: { isFatal: Boolean(isFatal) },
        },
      );
      previous?.(error, isFatal);
    });
  }
}

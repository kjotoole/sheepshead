import { Platform } from 'react-native';
import {
  CompletedHandRecord,
  HandHistorySummary,
  isValidHandHistoryId,
} from '../engine/handHistoryMeta';
import { sanitizeOnlineErrorForUi } from '../engine/online';
import { getAuthRuntimeConfig } from './authConfig';
import {
  buildVersionedApiUrl,
  getClientVersionHeaders,
  notifyUpgradeRequired,
} from './clientVersion';
import { CSRF_HEADER_NAME, CSRF_HEADER_VALUE, PROFILE_ID_HEADER_NAME } from './oauthClient';
import { loadNativeSessionToken } from './secureStorage';

export interface HistoryApiResult<T> {
  ok: true;
  data: T;
  status: number;
}

export interface HistoryApiError {
  ok: false;
  error: string;
  status: number;
}

export type HistoryApiResponse<T> = HistoryApiResult<T> | HistoryApiError;

export interface HandHistoryPageResponse {
  items: HandHistorySummary[];
  nextBefore: number | null;
  hasMore: boolean;
}

function getApiBaseUrl(): string {
  const cfg = getAuthRuntimeConfig();
  if (cfg.authApiUrl) return cfg.authApiUrl;
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return '';
}

async function buildHeaders(
  includeJson = true,
  expectedProfileId?: string,
): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
    ...getClientVersionHeaders(),
  };
  if (includeJson) {
    headers['Content-Type'] = 'application/json';
  }
  if (expectedProfileId) {
    headers[PROFILE_ID_HEADER_NAME] = expectedProfileId;
  }
  if (Platform.OS !== 'web') {
    const token = await loadNativeSessionToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }
  return headers;
}

function getCredentials(): RequestCredentials {
  return Platform.OS === 'web' ? 'include' : 'omit';
}

async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'DELETE';
    body?: unknown;
    timeoutMs?: number;
    expectedProfileId?: string;
  } = {},
): Promise<HistoryApiResponse<T>> {
  const base = getApiBaseUrl();
  if (!base) {
    return { ok: false, status: 0, error: 'History sync is unavailable right now.' };
  }
  const method = options.method ?? 'GET';
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), options.timeoutMs ?? 12_000) : null;
  try {
    const headers = await buildHeaders(options.body !== undefined, options.expectedProfileId);
    const subPath = path.startsWith('/api/') ? path.slice(4) : path;
    const url = buildVersionedApiUrl(base, subPath);
    const resp = await fetch(url, {
      method,
      headers,
      credentials: getCredentials(),
      ...(controller ? { signal: controller.signal } : {}),
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });
    const json = await resp.json().catch(() => null);
    if (resp.status === 426) {
      notifyUpgradeRequired(json);
    }
    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        error: sanitizeOnlineErrorForUi(json?.error, 'Could not sync game history.'),
      };
    }
    return { ok: true, status: resp.status, data: json as T };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'Unable to reach the server. Showing saved local history.',
    };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

export function fetchServerHandHistory(opts?: {
  limit?: number;
  before?: number;
  expectedProfileId?: string;
}): Promise<HistoryApiResponse<HandHistoryPageResponse>> {
  const params: string[] = [];
  if (opts?.limit !== undefined && Number.isFinite(opts.limit)) {
    params.push(`limit=${Math.max(1, Math.min(100, Math.floor(opts.limit)))}`);
  }
  if (opts?.before !== undefined && Number.isFinite(opts.before)) {
    params.push(`before=${Math.floor(opts.before)}`);
  }
  const query = params.length > 0 ? `?${params.join('&')}` : '';
  return apiRequest<HandHistoryPageResponse>(`/api/history${query}`, {
    expectedProfileId: opts?.expectedProfileId,
  });
}

export function fetchServerHandDetail(
  handId: string,
  expectedProfileId?: string,
): Promise<HistoryApiResponse<{ hand: CompletedHandRecord }>> {
  if (!isValidHandHistoryId(handId)) {
    return Promise.resolve({ ok: false, status: 400, error: 'Invalid hand ID.' });
  }
  return apiRequest<{ hand: CompletedHandRecord }>(`/api/history/${encodeURIComponent(handId)}`, {
    expectedProfileId,
  });
}

export function uploadServerHandHistory(
  hand: CompletedHandRecord,
  expectedProfileId?: string,
): Promise<HistoryApiResponse<{ ok: true; id: string; summary: HandHistorySummary }>> {
  return apiRequest<{ ok: true; id: string; summary: HandHistorySummary }>('/api/history', {
    method: 'POST',
    body: { hand },
    expectedProfileId,
  });
}

export function deleteServerHandHistory(
  handId: string,
  expectedProfileId?: string,
): Promise<HistoryApiResponse<{ ok: true; deleted: boolean }>> {
  if (!isValidHandHistoryId(handId)) {
    return Promise.resolve({ ok: false, status: 400, error: 'Invalid hand ID.' });
  }
  return apiRequest<{ ok: true; deleted: boolean }>(`/api/history/${encodeURIComponent(handId)}`, {
    method: 'DELETE',
    expectedProfileId,
  });
}

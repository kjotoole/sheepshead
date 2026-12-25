import { Platform } from 'react-native';
import {
  ClientOnlineAction,
  normalizeRoomCode,
  OnlineLobbyPreview,
  OnlineMyRoomSummary,
  OnlineReactionId,
  OnlineRoomPollUnchanged,
  OnlineRoomView,
  TurnTimerSeconds,
} from '../engine/online';
import { HouseRules } from '../engine/types';
import { getAuthRuntimeConfig } from './authConfig';
import {
  buildVersionedApiUrl,
  getClientVersionHeaders,
  notifyUpgradeRequired,
} from './clientVersion';
import { CSRF_HEADER_NAME, CSRF_HEADER_VALUE } from './oauthClient';
import { loadNativeSessionToken } from './secureStorage';

export interface OnlineApiResult<T> {
  ok: true;
  data: T;
  status: number;
}

export interface OnlineApiError {
  ok: false;
  error: string;
  status: number;
  room?: OnlineRoomView;
}

export type OnlineApiResponse<T> = OnlineApiResult<T> | OnlineApiError;

function getApiBaseUrl(): string {
  const cfg = getAuthRuntimeConfig();
  if (cfg.authApiUrl) return cfg.authApiUrl;
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return '';
}

export function getAppShareOrigin(): string {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  const cfg = getAuthRuntimeConfig();
  if (cfg.authApiUrl) return cfg.authApiUrl;
  return 'https://your-service.example.run.app';
}

async function buildHeaders(includeJson = true): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
    ...getClientVersionHeaders(),
  };
  if (includeJson) {
    headers['Content-Type'] = 'application/json';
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
  options: { method?: 'GET' | 'POST'; body?: unknown; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<OnlineApiResponse<T>> {
  const base = getApiBaseUrl();
  if (!base) {
    return {
      ok: false,
      status: 0,
      error: 'Online server URL is not configured.',
    };
  }
  const method = options.method ?? 'GET';
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const externalSignal = options.signal;
  const onExternalAbort = () => controller?.abort();
  if (externalSignal && controller) {
    if (externalSignal.aborted) {
      return { ok: false, status: 0, error: 'Request aborted' };
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timeoutMs = options.timeoutMs ?? 12_000;
  const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const headers = await buildHeaders(options.body !== undefined);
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
        error:
          json && typeof json.error === 'string'
            ? json.error
            : `Request failed (${resp.status})`,
        ...(json && json.room ? { room: json.room as OnlineRoomView } : {}),
      };
    }
    return { ok: true, status: resp.status, data: json as T };
  } catch {
    if (externalSignal?.aborted) {
      return {
        ok: false,
        status: 0,
        error: 'Request cancelled.',
      };
    }
    return {
      ok: false,
      status: 0,
      error: 'Unable to reach the game server. Check your connection.',
    };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
  }
}

export function createOnlineRoom(params: {
  rules: HouseRules;
  turnTimerSeconds: TurnTimerSeconds;
}): Promise<OnlineApiResponse<OnlineRoomView>> {
  return apiRequest<OnlineRoomView>('/api/rooms', {
    method: 'POST',
    body: params,
  });
}

export function fetchMyOnlineRooms(): Promise<OnlineApiResponse<{ rooms: OnlineMyRoomSummary[] }>> {
  return apiRequest<{ rooms: OnlineMyRoomSummary[] }>('/api/rooms/mine');
}

export function previewOnlineRoom(
  roomCode: string,
  inviteToken?: string,
): Promise<OnlineApiResponse<OnlineLobbyPreview>> {
  const code = encodeURIComponent(normalizeRoomCode(roomCode));
  const query = inviteToken ? `?t=${encodeURIComponent(inviteToken.trim())}` : '';
  return apiRequest<OnlineLobbyPreview>(`/api/rooms/${code}/preview${query}`);
}

export function joinOnlineRoom(
  roomCode: string,
  inviteToken?: string,
  preferredSeat?: number,
): Promise<OnlineApiResponse<OnlineRoomView>> {
  const code = encodeURIComponent(normalizeRoomCode(roomCode));
  return apiRequest<OnlineRoomView>(`/api/rooms/${code}/join`, {
    method: 'POST',
    body: {
      ...(inviteToken ? { inviteToken: inviteToken.trim() } : {}),
      ...(preferredSeat !== undefined ? { preferredSeat } : {}),
    },
  });
}

export function fetchOnlineRoomState(
  roomCode: string,
  sinceVersion?: number,
  opts?: { waitMs?: number; signal?: AbortSignal },
): Promise<OnlineApiResponse<OnlineRoomView | OnlineRoomPollUnchanged>> {
  const code = encodeURIComponent(normalizeRoomCode(roomCode));
  const params: string[] = [];
  if (sinceVersion !== undefined) params.push(`sinceVersion=${sinceVersion}`);
  if (opts?.waitMs !== undefined && opts.waitMs > 0) params.push(`waitMs=${Math.floor(opts.waitMs)}`);
  const query = params.length > 0 ? `?${params.join('&')}` : '';
  const waitMs = opts?.waitMs ?? 0;
  return apiRequest<OnlineRoomView | OnlineRoomPollUnchanged>(`/api/rooms/${code}${query}`, {
    timeoutMs: Math.max(12_000, waitMs + 10_000),
    signal: opts?.signal,
  });
}

export function startOnlineRoom(roomCode: string): Promise<OnlineApiResponse<OnlineRoomView>> {
  const code = encodeURIComponent(normalizeRoomCode(roomCode));
  return apiRequest<OnlineRoomView>(`/api/rooms/${code}/start`, {
    method: 'POST',
    body: {},
  });
}

export function submitOnlineAction(
  roomCode: string,
  action: ClientOnlineAction,
  expectedVersion?: number,
  clientActionId?: string,
): Promise<OnlineApiResponse<OnlineRoomView>> {
  const code = encodeURIComponent(normalizeRoomCode(roomCode));
  return apiRequest<OnlineRoomView>(`/api/rooms/${code}/action`, {
    method: 'POST',
    body: {
      action,
      ...(expectedVersion !== undefined ? { expectedVersion } : {}),
      ...(clientActionId ? { clientActionId } : {}),
    },
  });
}

export function reclaimOnlineSeat(roomCode: string): Promise<OnlineApiResponse<OnlineRoomView>> {
  const code = encodeURIComponent(normalizeRoomCode(roomCode));
  return apiRequest<OnlineRoomView>(`/api/rooms/${code}/reclaim`, {
    method: 'POST',
    body: {},
  });
}

export function toggleOnlineReady(
  roomCode: string,
  opts?: { ready?: boolean; forceDeal?: boolean },
): Promise<OnlineApiResponse<OnlineRoomView>> {
  const code = encodeURIComponent(normalizeRoomCode(roomCode));
  return apiRequest<OnlineRoomView>(`/api/rooms/${code}/ready`, {
    method: 'POST',
    body: opts ?? {},
  });
}

export function sendOnlineReaction(
  roomCode: string,
  reactionId: OnlineReactionId,
): Promise<OnlineApiResponse<OnlineRoomView>> {
  const code = encodeURIComponent(normalizeRoomCode(roomCode));
  return apiRequest<OnlineRoomView>(`/api/rooms/${code}/react`, {
    method: 'POST',
    body: { reactionId },
  });
}

export function rotateOnlineInvite(roomCode: string): Promise<OnlineApiResponse<OnlineRoomView>> {
  const code = encodeURIComponent(normalizeRoomCode(roomCode));
  return apiRequest<OnlineRoomView>(`/api/rooms/${code}/rotate-invite`, {
    method: 'POST',
    body: {},
  });
}

export function kickOnlineSeat(
  roomCode: string,
  seat: number,
): Promise<OnlineApiResponse<OnlineRoomView>> {
  const code = encodeURIComponent(normalizeRoomCode(roomCode));
  return apiRequest<OnlineRoomView>(`/api/rooms/${code}/kick`, {
    method: 'POST',
    body: { seat },
  });
}

export function leaveOnlineRoom(
  roomCode: string,
): Promise<OnlineApiResponse<{ ok: true; closed: boolean }>> {
  const code = encodeURIComponent(normalizeRoomCode(roomCode));
  return apiRequest<{ ok: true; closed: boolean }>(`/api/rooms/${code}/leave`, {
    method: 'POST',
    body: {},
  });
}

import Constants from 'expo-constants';
import { Platform } from 'react-native';
import {
  API_PREFIX,
  CURRENT_API_VERSION,
  PLAY_STORE_URL,
  resolveClientBuildId,
  sanitizeStoreUrl,
} from '../engine/apiVersion';

export interface UpgradeRequiredEvent {
  minSupportedApiVersion?: number;
  minSupportedAppVersion?: string;
  latestAppVersion?: string;
  storeUrl?: string;
  message?: string;
}

type UpgradeListener = (event: UpgradeRequiredEvent) => void;
const upgradeListeners = new Set<UpgradeListener>();

export function getInstalledAppVersion(): string {
  const raw = Constants.expoConfig?.version;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : '1.0.0';
}

export function getClientBuildId(): string | null {
  const extra = Constants.expoConfig?.extra as Record<string, unknown> | undefined;
  const nativeBuildVersion =
    Platform.OS === 'android'
      ? Constants.expoConfig?.android?.versionCode
      : Platform.OS === 'ios'
        ? Constants.expoConfig?.ios?.buildNumber
        : null;
  return resolveClientBuildId({
    envBuild: process.env.EXPO_PUBLIC_APP_BUILD,
    extraBuild: extra?.appBuild,
    nativeBuildVersion,
  });
}

export function getClientVersionHeaders(): Record<string, string> {
  return {
    'X-Sheepshead-Api-Version': String(CURRENT_API_VERSION),
    'X-Sheepshead-App-Version': getInstalledAppVersion(),
    'X-Sheepshead-Platform': Platform.OS,
  };
}

/**
 * Builds a canonical versioned API URL (`/api/v1/<subPath>`).
 */
export function buildVersionedApiUrl(baseUrl: string, apiSubPath: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const cleanSub = apiSubPath.startsWith('/') ? apiSubPath : `/${apiSubPath}`;
  return `${cleanBase}${API_PREFIX}${cleanSub}`;
}

export function subscribeUpgradeRequired(listener: UpgradeListener): () => void {
  upgradeListeners.add(listener);
  return () => {
    upgradeListeners.delete(listener);
  };
}

export function notifyUpgradeRequired(payload?: Record<string, unknown> | null): void {
  const event: UpgradeRequiredEvent = {
    minSupportedApiVersion:
      typeof payload?.minSupportedApiVersion === 'number'
        ? payload.minSupportedApiVersion
        : undefined,
    minSupportedAppVersion:
      typeof payload?.minSupportedAppVersion === 'string'
        ? payload.minSupportedAppVersion
        : undefined,
    latestAppVersion:
      typeof payload?.latestAppVersion === 'string'
        ? payload.latestAppVersion
        : undefined,
    storeUrl: sanitizeStoreUrl(payload?.storeUrl, PLAY_STORE_URL),
    message:
      typeof payload?.error === 'string' && payload.error.trim()
        ? payload.error.trim()
        : 'A newer version of The Sheepshead Fold is required for online features.',
  };
  for (const listener of upgradeListeners) {
    try {
      listener(event);
    } catch {
      // Never break API error handling because of UI listeners
    }
  }
}

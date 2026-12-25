import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Platform } from 'react-native';
import {
  CURRENT_API_VERSION,
  evaluateClientCompatibility,
  PLAY_STORE_URL,
  sanitizeBuildId,
} from '../engine/apiVersion';
import { getAuthRuntimeConfig } from '../utils/authConfig';
import {
  buildVersionedApiUrl,
  getClientBuildId,
  getClientVersionHeaders,
  getInstalledAppVersion,
  subscribeUpgradeRequired,
} from '../utils/clientVersion';

export type ServerVersionStatus = 'checking' | 'online' | 'offline' | 'unconfigured';

export interface AppCompatibilityState {
  updateRequired: boolean;
  updateRecommended: boolean;
  minSupportedAppVersion: string | null;
  latestAppVersion: string | null;
  storeUrl: string;
  requiredDismissedForOffline: boolean;
  recommendedDismissed: boolean;
  clientVersion: string;
  clientBuild: string | null;
  clientApiVersion: number;
  serverVersion: string | null;
  serverBuild: string | null;
  serverApiVersion: number | null;
  serverStatus: ServerVersionStatus;
  isCheckingVersion: boolean;
  lastCheckedAt: number | null;
  dismissRequiredForOffline: () => void;
  dismissRecommended: () => void;
  recheckVersion: () => Promise<void>;
}

const defaultClientVersion = getInstalledAppVersion();
const defaultClientBuild = getClientBuildId();

const defaultState: AppCompatibilityState = {
  updateRequired: false,
  updateRecommended: false,
  minSupportedAppVersion: null,
  latestAppVersion: null,
  storeUrl: PLAY_STORE_URL,
  requiredDismissedForOffline: false,
  recommendedDismissed: false,
  clientVersion: defaultClientVersion,
  clientBuild: defaultClientBuild,
  clientApiVersion: CURRENT_API_VERSION,
  serverVersion: null,
  serverBuild: null,
  serverApiVersion: null,
  serverStatus: 'checking',
  isCheckingVersion: false,
  lastCheckedAt: null,
  dismissRequiredForOffline: () => {},
  dismissRecommended: () => {},
  recheckVersion: async () => {},
};

const AppCompatibilityContext = createContext<AppCompatibilityState>(defaultState);

export function AppCompatibilityProvider({ children }: { children: React.ReactNode }) {
  const clientVersion = getInstalledAppVersion();
  const clientBuild = getClientBuildId();

  const [updateRequired, setUpdateRequired] = useState(false);
  const [updateRecommended, setUpdateRecommended] = useState(false);
  const [minSupportedAppVersion, setMinSupportedAppVersion] = useState<string | null>(null);
  const [latestAppVersion, setLatestAppVersion] = useState<string | null>(null);
  const [storeUrl, setStoreUrl] = useState(PLAY_STORE_URL);
  const [requiredDismissedForOffline, setRequiredDismissedForOffline] = useState(false);
  const [recommendedDismissed, setRecommendedDismissed] = useState(false);
  const [serverVersion, setServerVersion] = useState<string | null>(null);
  const [serverBuild, setServerBuild] = useState<string | null>(null);
  const [serverApiVersion, setServerApiVersion] = useState<number | null>(null);
  const [serverStatus, setServerStatus] = useState<ServerVersionStatus>('checking');
  const [isCheckingVersion, setIsCheckingVersion] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);

  const recheckVersion = useCallback(async () => {
    const config = getAuthRuntimeConfig();
    const endpointUrl = config.isBackendConfigured
      ? buildVersionedApiUrl(config.authApiUrl, '/version')
      : Platform.OS === 'web'
        ? buildVersionedApiUrl('', '/version')
        : null;

    if (!endpointUrl) {
      setServerStatus('unconfigured');
      return;
    }

    setIsCheckingVersion(true);
    setServerStatus((prev) => (prev === 'online' ? prev : 'checking'));

    try {
      const resp = await fetch(endpointUrl, {
        method: 'GET',
        headers: getClientVersionHeaders(),
      });
      if (!resp.ok) {
        setServerStatus('offline');
        return;
      }
      const data = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
      if (!data) {
        setServerStatus('offline');
        return;
      }

      const minApi =
        typeof data.minSupportedApiVersion === 'number' ? data.minSupportedApiVersion : 1;
      const minApp =
        typeof data.minSupportedAppVersion === 'string' ? data.minSupportedAppVersion : '1.0.0';
      const latestApp =
        typeof data.latestAppVersion === 'string' ? data.latestAppVersion : null;
      const resolvedServerVersion =
        typeof data.serverVersion === 'string' && data.serverVersion.trim()
          ? data.serverVersion.trim()
          : (latestApp ?? minApp);
      const resolvedServerBuild = sanitizeBuildId(data.serverBuild);
      const resolvedServerApiVersion =
        typeof data.apiVersion === 'number' && Number.isInteger(data.apiVersion)
          ? data.apiVersion
          : null;
      const urls = data.storeUrls as Record<string, unknown> | undefined;
      const androidStoreUrl =
        typeof urls?.android === 'string' && urls.android.trim()
          ? urls.android.trim()
          : PLAY_STORE_URL;

      const compat = evaluateClientCompatibility({
        clientApiVersion: CURRENT_API_VERSION,
        clientAppVersion: getInstalledAppVersion(),
        minSupportedApiVersion: minApi,
        minSupportedAppVersion: minApp,
        latestAppVersion: latestApp,
      });

      setMinSupportedAppVersion(minApp);
      setLatestAppVersion(latestApp);
      setServerVersion(resolvedServerVersion);
      setServerBuild(resolvedServerBuild);
      setServerApiVersion(resolvedServerApiVersion);
      setServerStatus('online');
      setLastCheckedAt(Date.now());
      setStoreUrl(androidStoreUrl);
      if (compat.updateRequired) {
        setUpdateRequired(true);
        setUpdateRecommended(false);
      } else {
        setUpdateRequired(false);
        setUpdateRecommended(compat.updateRecommended);
      }
    } catch {
      // Fail open when offline so Solo vs. Bots and Pass & Play are never blocked
      setServerStatus('offline');
    } finally {
      setIsCheckingVersion(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      recheckVersion().catch(() => {});
    }, 0);
    return () => clearTimeout(timer);
  }, [recheckVersion]);

  useEffect(() => {
    return subscribeUpgradeRequired((event) => {
      if (event.minSupportedAppVersion) setMinSupportedAppVersion(event.minSupportedAppVersion);
      if (event.latestAppVersion) setLatestAppVersion(event.latestAppVersion);
      if (event.storeUrl) setStoreUrl(event.storeUrl);
      setUpdateRequired(true);
      setUpdateRecommended(false);
      setRequiredDismissedForOffline(false);
    });
  }, []);

  const dismissRequiredForOffline = useCallback(() => {
    setRequiredDismissedForOffline(true);
  }, []);

  const dismissRecommended = useCallback(() => {
    setRecommendedDismissed(true);
  }, []);

  return (
    <AppCompatibilityContext.Provider
      value={{
        updateRequired,
        updateRecommended,
        minSupportedAppVersion,
        latestAppVersion,
        storeUrl,
        requiredDismissedForOffline,
        recommendedDismissed,
        clientVersion,
        clientBuild,
        clientApiVersion: CURRENT_API_VERSION,
        serverVersion,
        serverBuild,
        serverApiVersion,
        serverStatus,
        isCheckingVersion,
        lastCheckedAt,
        dismissRequiredForOffline,
        dismissRecommended,
        recheckVersion,
      }}
    >
      {children}
    </AppCompatibilityContext.Provider>
  );
}

export function useAppCompatibility(): AppCompatibilityState {
  return useContext(AppCompatibilityContext);
}

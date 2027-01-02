import AsyncStorage from '@react-native-async-storage/async-storage';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState, Platform } from 'react-native';
import {
  ActiveMatchSnapshot,
  isValidActiveMatchSnapshot,
} from '../engine/matchSession';
import {
  CareerHandMeta,
  createInitialProfileStore,
  getProfileStorageKeys,
  GUEST_PROFILE_ID,
  hasMeaningfulGuestProgress,
  hasVerifiedAuthAccount,
  mergeGuestProfileIntoRegistered,
  PlayerCareerStats,
  PrimaryAuthProvider,
  PROFILE_STORE_STORAGE_KEY,
  ProfileStorageKeys,
  ProfileStoreSnapshot,
  recordCareerHandResult,
  removeProfileFromStore,
  unlinkProviderFromProfile,
  upsertProfileInStore,
  UserProfileRecord,
  validateProfileStore,
} from '../engine/profiles';
import {
  createSyncBaseline,
  ProfileSyncBaseline,
  reconcileProfileConflict,
  shouldPushLocalOverEmptyServer,
  validateSyncBaseline,
} from '../engine/profileSync';
import {
  sanitizePlayerNameInput,
  ValidatedSettings,
  validatePersistedSettings,
} from '../engine/settingsValidation';
import { AuthRuntimeConfig, getAuthRuntimeConfig } from '../utils/authConfig';
import {
  type OpenAuthSheetOptions,
  shouldShowAuthSheetGuestOption,
} from '../utils/authSheet';
import { logger } from '../utils/logger';
import {
  AuthProvidersAvailability,
  deleteAccountOnBackend,
  exchangeNativeAuthTicket,
  fetchBackendAuthConfig,
  fetchBackendProfileWithStatus,
  fetchBackendSession,
  logoutFromBackend,
  logoutOtherSessionsOnBackend,
  OAuthCallbackResult,
  pushBackendProfile,
  startAuthJsSignIn,
  unlinkGooglePlayOnBackend,
} from '../utils/oauthClient';
import {
  OAUTH_POPUP_CHANNEL_NAME,
  OAUTH_POPUP_STORAGE_KEY,
  parseWebAuthPopupResult,
} from '../utils/webAuthPopup';

export type CloudSyncStatus =
  | 'local-only'
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'offline'
  | 'session-expired'
  | 'error';

export interface PendingGuestImport {
  targetProfileId: string;
  targetProfileName: string;
  targetHandsPlayed: number;
  guestHandsPlayed: number;
  guestLessonsCount: number;
  guestHasActiveMatch: boolean;
}

interface SyncOverrides {
  displayName?: string;
  stats?: PlayerCareerStats;
  settings?: ValidatedSettings | null;
  activeMatch?: ActiveMatchSnapshot | null;
  forceBaseline?: ProfileSyncBaseline | null;
}

interface SyncBroadcastMessage {
  type: 'profile-synced';
  profileId: string;
  syncVersion: number;
  updatedAt: number;
  tabId: string;
}

const SYNC_CHANNEL_NAME = 'sheepshead-fold-sync-v1';
const PULL_THROTTLE_MS = 5000;
const MAX_CONFLICT_RETRIES = 2;

interface AuthContextValue {
  hydrated: boolean;
  store: ProfileStoreSnapshot;
  activeProfile: UserProfileRecord;
  profiles: UserProfileRecord[];
  isGuest: boolean;
  isAuthenticated: boolean;
  sessionExpired: boolean;
  storageKeys: ProfileStorageKeys;
  authConfig: AuthRuntimeConfig;
  availableProviders: AuthProvidersAvailability;
  authSheetVisible: boolean;
  authSheetReturnTo: string;
  authSheetAllowGuest: boolean;
  openAuthSheet: (returnTo?: string, options?: OpenAuthSheetOptions) => void;
  closeAuthSheet: () => void;
  authBusy: boolean;
  authError: string | null;
  syncStatus: CloudSyncStatus;
  lastSyncedAt: number | null;
  hasUnsyncedChanges: boolean;
  canImportGuest: boolean;
  pendingGuestImport: PendingGuestImport | null;
  clearAuthError: () => void;
  signInWithProvider: (
    provider: PrimaryAuthProvider,
    returnTo?: string,
  ) => Promise<{ ok: boolean; error?: string; redirected?: boolean }>;
  completeOAuthCallback: (params: {
    code?: string;
    state?: string;
    error?: string;
    ticket?: string;
    returnTo?: string;
  }) => Promise<OAuthCallbackResult>;
  unlinkGooglePlay: () => Promise<{ ok: boolean; error?: string }>;
  signOut: () => Promise<void>;
  signOutOtherDevices: () => Promise<{ ok: boolean; revokedCount?: number; error?: string }>;
  switchToProfile: (profileId: string) => void;
  updateProfileDisplayName: (name: string) => void;
  recordProfileHandResult: (seatDelta: number, meta?: CareerHandMeta) => void;
  requestGuestImport: () => Promise<void>;
  resolveGuestImport: (importGuestData: boolean) => Promise<void>;
  syncNow: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  deleteActiveAccount: () => Promise<{ ok: boolean; error?: string }>;
  scheduleCloudSync: (opts?: { immediate?: boolean; debounceMs?: number }) => void;
  registerSettingsSync: (fns: {
    getSnapshot: () => unknown;
    applySnapshot: (raw: unknown) => void;
  }) => () => void;
  registerMatchSync: (fns: {
    getSnapshot: () => ActiveMatchSnapshot | null;
    applySnapshot: (raw: ActiveMatchSnapshot | null) => void;
  }) => () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

async function readLocalProfileState(profileId: string): Promise<{
  settings: ValidatedSettings | null;
  activeMatch: ActiveMatchSnapshot | null;
  baseline: ProfileSyncBaseline | null;
}> {
  const keys = getProfileStorageKeys(profileId);
  const [rawSettings, rawMatch, rawMeta] = await Promise.all([
    AsyncStorage.getItem(keys.settingsKey).catch(() => null),
    AsyncStorage.getItem(keys.activeMatchKey).catch(() => null),
    AsyncStorage.getItem(keys.syncMetaKey).catch(() => null),
  ]);

  let settings: ValidatedSettings | null = null;
  if (rawSettings) {
    try {
      settings = validatePersistedSettings(JSON.parse(rawSettings));
    } catch {
      settings = null;
    }
  }

  let activeMatch: ActiveMatchSnapshot | null = null;
  if (rawMatch) {
    try {
      const parsed: unknown = JSON.parse(rawMatch);
      if (isValidActiveMatchSnapshot(parsed)) {
        activeMatch = parsed;
      }
    } catch {
      activeMatch = null;
    }
  }

  let baseline: ProfileSyncBaseline | null = null;
  if (rawMeta) {
    try {
      baseline = validateSyncBaseline(JSON.parse(rawMeta));
    } catch {
      baseline = null;
    }
  }

  return { settings, activeMatch, baseline };
}

async function readGuestProgressSummary(store: ProfileStoreSnapshot): Promise<{
  guestHandsPlayed: number;
  guestLessonsCount: number;
  guestHasActiveMatch: boolean;
} | null> {
  const guestProfile = store.profiles.find((p) => p.id === GUEST_PROFILE_ID);
  if (!guestProfile) return null;
  const guestKeys = getProfileStorageKeys(GUEST_PROFILE_ID);
  try {
    const [rawGuestSettings, rawGuestMatch] = await Promise.all([
      AsyncStorage.getItem(guestKeys.settingsKey),
      AsyncStorage.getItem(guestKeys.activeMatchKey),
    ]);
    const parsedSettings = rawGuestSettings
      ? validatePersistedSettings(JSON.parse(rawGuestSettings))
      : null;
    const parsedMatch = rawGuestMatch ? isValidActiveMatchSnapshot(JSON.parse(rawGuestMatch)) : false;

    if (
      hasMeaningfulGuestProgress({
        guestStats: guestProfile.stats,
        humanRating: parsedSettings?.humanRating,
        completedLessonsCount: parsedSettings?.completedLessons.length,
        handsObserved: parsedSettings?.playerMemory.handsObserved,
        hasActiveMatch: parsedMatch,
      })
    ) {
      return {
        guestHandsPlayed: guestProfile.stats.handsPlayed,
        guestLessonsCount: parsedSettings?.completedLessons.length ?? 0,
        guestHasActiveMatch: parsedMatch,
      };
    }
  } catch {
    // Ignore storage parsing errors
  }
  return null;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [store, setStore] = useState<ProfileStoreSnapshot>(() => createInitialProfileStore());
  const storeRef = useRef<ProfileStoreSnapshot>(store);
  const [hydrated, setHydrated] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [availableProviders, setAvailableProviders] = useState<AuthProvidersAvailability>({
    google: false,
    apple: false,
    keycloak: false,
  });
  const [authSheetVisible, setAuthSheetVisible] = useState(false);
  const [authSheetReturnTo, setAuthSheetReturnTo] = useState('/profile');
  const [authSheetAllowGuest, setAuthSheetAllowGuest] = useState(true);
  const authConfig = useMemo(() => getAuthRuntimeConfig(), []);
  const [syncStatus, setSyncStatus] = useState<CloudSyncStatus>(() =>
    authConfig.isBackendConfigured ? 'idle' : 'local-only',
  );
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [hasUnsyncedChanges, setHasUnsyncedChanges] = useState(false);
  const [canImportGuest, setCanImportGuest] = useState(false);
  const [pendingGuestImport, setPendingGuestImport] = useState<PendingGuestImport | null>(null);

  const settingsSyncRef = useRef<{
    getSnapshot: () => unknown;
    applySnapshot: (raw: unknown) => void;
  } | null>(null);
  const matchSyncRef = useRef<{
    getSnapshot: () => ActiveMatchSnapshot | null;
    applySnapshot: (raw: ActiveMatchSnapshot | null) => void;
  } | null>(null);

  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncInFlightRef = useRef(false);
  const syncQueuedRef = useRef(false);
  const queuedOverridesRef = useRef<SyncOverrides | undefined>(undefined);
  const backendSessionActiveRef = useRef(false);
  const baselineByProfileRef = useRef<Map<string, ProfileSyncBaseline>>(new Map());
  const lastPullAtRef = useRef(0);
  const completedOAuthDuringBootRef = useRef(false);
  const syncChannelRef = useRef<BroadcastChannel | null>(null);
  const tabIdRef = useRef('');
  const performSyncRef = useRef<((overrides?: SyncOverrides) => Promise<void>) | null>(null);
  // Monotonic mutation counters prevent an in-flight PUT response from ever overwriting
  // newer local stats/displayName or clearing dirty state after a hand finishes mid-request.
  const localProfileRevRef = useRef(0);
  const localMutationRevRef = useRef(0);

  const persistStore = useCallback(
    (updater: (prev: ProfileStoreSnapshot) => ProfileStoreSnapshot) => {
      const next = updater(storeRef.current);
      storeRef.current = next;
      setStore(next);
      AsyncStorage.setItem(PROFILE_STORE_STORAGE_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    },
    [],
  );

  const saveBaseline = useCallback(async (profileId: string, baseline: ProfileSyncBaseline) => {
    baselineByProfileRef.current.set(profileId, baseline);
    if (storeRef.current.activeProfileId === profileId) {
      setHasUnsyncedChanges(baseline.dirty);
    }
    const keys = getProfileStorageKeys(profileId);
    await AsyncStorage.setItem(keys.syncMetaKey, JSON.stringify(baseline)).catch(() => {});
  }, []);

  const markLocalDirty = useCallback(
    (profileId: string) => {
      if (!authConfig.isBackendConfigured || profileId === GUEST_PROFILE_ID) return;
      localMutationRevRef.current += 1;
      const existing = baselineByProfileRef.current.get(profileId);
      const profile = storeRef.current.profiles.find((p) => p.id === profileId);
      if (!profile) return;
      const nextBaseline: ProfileSyncBaseline = existing
        ? { ...existing, dirty: true }
        : createSyncBaseline({
            profile,
            settings: validatePersistedSettings(settingsSyncRef.current?.getSnapshot()),
            activeMatch: matchSyncRef.current?.getSnapshot() ?? null,
            dirty: true,
          });
      baselineByProfileRef.current.set(profileId, nextBaseline);
      setHasUnsyncedChanges(true);
      const keys = getProfileStorageKeys(profileId);
      AsyncStorage.setItem(keys.syncMetaKey, JSON.stringify(nextBaseline)).catch(() => {});
    },
    [authConfig.isBackendConfigured],
  );

  const broadcastSync = useCallback((profileId: string, syncVersion: number, updatedAt: number) => {
    try {
      const ch = syncChannelRef.current;
      if (ch) {
        const msg: SyncBroadcastMessage = {
          type: 'profile-synced',
          profileId,
          syncVersion,
          updatedAt,
          tabId: tabIdRef.current,
        };
        ch.postMessage(msg);
      }
    } catch {
      // Ignore BroadcastChannel errors
    }
  }, []);

  const refreshGuestImportAvailability = useCallback(async (storeSnap?: ProfileStoreSnapshot) => {
    const targetStore = storeSnap ?? storeRef.current;
    if (targetStore.activeProfileId === GUEST_PROFILE_ID) {
      setCanImportGuest(false);
      return;
    }
    const summary = await readGuestProgressSummary(targetStore);
    setCanImportGuest(Boolean(summary));
  }, []);

  useEffect(() => {
    storeRef.current = store;
  }, [store]);

  // Register adapters from GameSettingsProvider & ActiveMatchProvider
  const registerSettingsSync = useCallback(
    (fns: { getSnapshot: () => unknown; applySnapshot: (raw: unknown) => void }) => {
      settingsSyncRef.current = fns;
      return () => {
        if (settingsSyncRef.current === fns) settingsSyncRef.current = null;
      };
    },
    [],
  );

  const registerMatchSync = useCallback(
    (fns: {
      getSnapshot: () => ActiveMatchSnapshot | null;
      applySnapshot: (raw: ActiveMatchSnapshot | null) => void;
    }) => {
      matchSyncRef.current = fns;
      return () => {
        if (matchSyncRef.current === fns) matchSyncRef.current = null;
      };
    },
    [],
  );

  const clearAuthError = useCallback(() => setAuthError(null), []);
  const openAuthSheet = useCallback((returnTo?: string, options?: OpenAuthSheetOptions) => {
    const nextReturnTo = returnTo ?? '/profile';
    setAuthError(null);
    setAuthSheetReturnTo(nextReturnTo);
    setAuthSheetAllowGuest(shouldShowAuthSheetGuestOption(nextReturnTo, options));
    setAuthSheetVisible(true);
  }, []);
  const closeAuthSheet = useCallback(() => {
    setAuthSheetVisible(false);
  }, []);

  const applyServerStateForProfile = useCallback(
    async (
      profileId: string,
      rawSettings: unknown,
      rawActiveMatch: unknown,
      opts?: { clearNullActiveMatch?: boolean; applyToMountedContext?: boolean },
    ): Promise<{
      settings: ValidatedSettings | null;
      activeMatch: ActiveMatchSnapshot | null;
    }> => {
      const keys = getProfileStorageKeys(profileId);
      const shouldNotifyContext =
        opts?.applyToMountedContext !== false && storeRef.current.activeProfileId === profileId;

      let validatedSettings: ValidatedSettings | null = null;
      if (rawSettings !== null && rawSettings !== undefined) {
        validatedSettings = validatePersistedSettings(rawSettings);
        if (validatedSettings) {
          await AsyncStorage.setItem(keys.settingsKey, JSON.stringify(validatedSettings)).catch(
            () => {},
          );
          if (shouldNotifyContext) {
            settingsSyncRef.current?.applySnapshot(validatedSettings);
          }
        }
      }

      let validatedMatch: ActiveMatchSnapshot | null = null;
      if (rawActiveMatch !== null && rawActiveMatch !== undefined) {
        if (isValidActiveMatchSnapshot(rawActiveMatch)) {
          validatedMatch = rawActiveMatch;
          await AsyncStorage.setItem(keys.activeMatchKey, JSON.stringify(rawActiveMatch)).catch(
            () => {},
          );
          if (shouldNotifyContext) {
            matchSyncRef.current?.applySnapshot(rawActiveMatch);
          }
        }
      } else if (rawActiveMatch === null && opts?.clearNullActiveMatch) {
        await AsyncStorage.removeItem(keys.activeMatchKey).catch(() => {});
        if (shouldNotifyContext) {
          matchSyncRef.current?.applySnapshot(null);
        }
      }

      return { settings: validatedSettings, activeMatch: validatedMatch };
    },
    [],
  );

  const cancelPendingSync = useCallback(() => {
    if (syncTimerRef.current) {
      clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
  }, []);

  const performSync = useCallback(
    async (overrides?: SyncOverrides): Promise<void> => {
      if (!authConfig.isBackendConfigured) {
        setSyncStatus('local-only');
        return;
      }
      const targetProfileId = storeRef.current.activeProfileId;
      const current = storeRef.current.profiles.find((p) => p.id === targetProfileId);
      if (!current || current.id === GUEST_PROFILE_ID) return;

      if (syncInFlightRef.current) {
        syncQueuedRef.current = true;
        if (overrides) {
          queuedOverridesRef.current = {
            ...queuedOverridesRef.current,
            ...overrides,
          };
        }
        return;
      }

      syncInFlightRef.current = true;
      setSyncStatus('syncing');

      try {
        // Resolve current local state cleanly (read AsyncStorage BEFORE snapshotting live refs
        // so mutations that happen during the async read are never missed)
        const storedLocal = await readLocalProfileState(targetProfileId);
        if (storeRef.current.activeProfileId !== targetProfileId) {
          return;
        }
        const liveProfile =
          storeRef.current.profiles.find((p) => p.id === targetProfileId) ?? current;

        let activeBaseline =
          overrides?.forceBaseline !== undefined
            ? overrides.forceBaseline
            : (baselineByProfileRef.current.get(targetProfileId) ?? storedLocal.baseline);

        let localDisplayName = overrides?.displayName ?? liveProfile.displayName;
        let localStats = overrides?.stats ?? liveProfile.stats;
        let localSettings: ValidatedSettings | null =
          overrides?.settings !== undefined
            ? overrides.settings
            : (validatePersistedSettings(settingsSyncRef.current?.getSnapshot()) ??
              storedLocal.settings);
        let localActiveMatch: ActiveMatchSnapshot | null =
          overrides?.activeMatch !== undefined
            ? overrides.activeMatch
            : (matchSyncRef.current?.getSnapshot() ?? storedLocal.activeMatch);

        let expectedSyncVersion = activeBaseline?.syncVersion ?? liveProfile.syncVersion;

        // Verify active Google backend session matches targetProfileId before attempting a PUT
        if (!backendSessionActiveRef.current) {
          const check = await fetchBackendProfileWithStatus();
          if (storeRef.current.activeProfileId !== targetProfileId) {
            return;
          }
          if (!check.ok || check.snapshot.profile.id !== targetProfileId) {
            backendSessionActiveRef.current = false;
            setSyncStatus(
              !check.ok && check.status === 0 ? 'offline' : 'session-expired',
            );
            return;
          }
          backendSessionActiveRef.current = true;
        }

        for (let attempt = 0; attempt <= MAX_CONFLICT_RETRIES; attempt++) {
          const startedProfileRev = localProfileRevRef.current;
          const startedMutationRev = localMutationRevRef.current;

          const result = await pushBackendProfile(
            {
              expectedSyncVersion,
              displayName: localDisplayName,
              stats: localStats,
              settings: localSettings ?? undefined,
              activeMatch: localActiveMatch,
            },
            targetProfileId,
          );

          // Abort applying result if the user switched accounts or signed out while in flight
          if (storeRef.current.activeProfileId !== targetProfileId) {
            return;
          }

          if (result.ok) {
            backendSessionActiveRef.current = true;
            const profileChangedInFlight = localProfileRevRef.current !== startedProfileRev;
            const anyChangedInFlight = localMutationRevRef.current !== startedMutationRev;

            // Preserve any newer local stats/displayName if the user finished a hand or edited
            // their name while this HTTP request was in flight!
            persistStore((prev) => {
              const latestLocal = prev.profiles.find((p) => p.id === targetProfileId);
              if (!profileChangedInFlight || !latestLocal) {
                return upsertProfileInStore(prev, result.profile);
              }
              return upsertProfileInStore(prev, {
                ...result.profile,
                displayName: latestLocal.displayName,
                stats: latestLocal.stats,
                lastActiveAt: Math.max(result.profile.lastActiveAt, latestLocal.lastActiveAt),
              });
            });

            const nextBaseline = createSyncBaseline({
              profile: result.profile,
              settings: localSettings,
              activeMatch: localActiveMatch,
              updatedAt: result.updatedAt,
              dirty: anyChangedInFlight,
            });
            await saveBaseline(targetProfileId, nextBaseline);
            setLastSyncedAt(result.updatedAt);
            setSyncStatus('synced');
            broadcastSync(targetProfileId, result.profile.syncVersion, result.updatedAt);

            if (anyChangedInFlight) {
              syncQueuedRef.current = true;
            }
            return;
          }

          if (result.conflict && result.serverSnapshot) {
            backendSessionActiveRef.current = true;
            const snap = result.serverSnapshot;
            const latestLocalProfile =
              storeRef.current.profiles.find((p) => p.id === targetProfileId) ?? current;
            const latestLocalSettings =
              localMutationRevRef.current !== startedMutationRev
                ? (validatePersistedSettings(settingsSyncRef.current?.getSnapshot()) ??
                  localSettings)
                : localSettings;
            const latestLocalMatch =
              localMutationRevRef.current !== startedMutationRev
                ? (matchSyncRef.current?.getSnapshot() ?? localActiveMatch)
                : localActiveMatch;
            const merged = reconcileProfileConflict({
              baseline: activeBaseline,
              localProfile: {
                ...latestLocalProfile,
                displayName:
                  localProfileRevRef.current !== startedProfileRev
                    ? latestLocalProfile.displayName
                    : localDisplayName,
                stats:
                  localProfileRevRef.current !== startedProfileRev
                    ? latestLocalProfile.stats
                    : localStats,
              },
              localSettings: latestLocalSettings,
              localActiveMatch: latestLocalMatch,
              serverProfile: snap.profile,
              serverSettings: snap.settings,
              serverActiveMatch: snap.activeMatch,
            });

            localDisplayName = merged.displayName;
            localStats = merged.stats;
            localSettings = merged.settings;
            localActiveMatch = merged.activeMatch;
            expectedSyncVersion = snap.profile.syncVersion;

            // Update local profile & storage with merged state so nothing is lost even if retry fails
            const mergedProfile: UserProfileRecord = {
              ...snap.profile,
              displayName: localDisplayName,
              stats: localStats,
            };
            persistStore((prev) => upsertProfileInStore(prev, mergedProfile));
            await applyServerStateForProfile(targetProfileId, localSettings, localActiveMatch, {
              clearNullActiveMatch: true,
              applyToMountedContext: true,
            });
            activeBaseline = createSyncBaseline({
              profile: snap.profile,
              settings: validatePersistedSettings(snap.settings),
              activeMatch: isValidActiveMatchSnapshot(snap.activeMatch) ? snap.activeMatch : null,
              updatedAt: snap.updatedAt,
              dirty: true,
            });
            await saveBaseline(targetProfileId, activeBaseline);

            if (attempt < MAX_CONFLICT_RETRIES) {
              continue;
            }
            setSyncStatus('error');
            return;
          }

          if (result.status === 401 || result.status === 403) {
            backendSessionActiveRef.current = false;
            setSyncStatus('session-expired');
            logger.warn(
              'profile_sync_unauthorized',
              `Cloud sync returned ${result.status}; pausing auto-sync until user signs in again.`,
              { context: { status: result.status } },
            );
            return;
          }

          const offline = Boolean(
            result.offline ||
              result.error.toLowerCase().includes('network') ||
              result.error.toLowerCase().includes('internet'),
          );
          setSyncStatus(offline ? 'offline' : 'error');
          if (!offline) {
            logger.warn('profile_sync_failed', result.error, {
              context: { status: result.status ?? null },
            });
          }
          return;
        }
      } catch {
        if (storeRef.current.activeProfileId === targetProfileId) {
          setSyncStatus('offline');
        }
      } finally {
        syncInFlightRef.current = false;
        if (syncQueuedRef.current) {
          syncQueuedRef.current = false;
          const queuedOverrides = queuedOverridesRef.current;
          queuedOverridesRef.current = undefined;
          if (
            backendSessionActiveRef.current &&
            storeRef.current.activeProfileId !== GUEST_PROFILE_ID
          ) {
            performSyncRef.current?.(queuedOverrides).catch(() => {});
          }
        }
      }
    },
    [
      applyServerStateForProfile,
      authConfig.isBackendConfigured,
      broadcastSync,
      persistStore,
      saveBaseline,
    ],
  );

  useEffect(() => {
    performSyncRef.current = performSync;
  }, [performSync]);

  const syncNow = useCallback(async () => {
    cancelPendingSync();
    await performSync();
  }, [cancelPendingSync, performSync]);

  const scheduleCloudSync = useCallback(
    (opts?: { immediate?: boolean; debounceMs?: number }) => {
      const profileId = storeRef.current.activeProfileId;
      if (!authConfig.isBackendConfigured) return;
      if (profileId === GUEST_PROFILE_ID) return;
      markLocalDirty(profileId);
      if (!backendSessionActiveRef.current) return;
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
      // Use a tiny 50ms coalesce window for immediate flushes so sibling calls at hand-over
      // (rating + playerMemory + profile stats) land in one atomic PUT /api/profile.
      const delay = opts?.immediate ? 50 : (opts?.debounceMs ?? 1500);
      syncTimerRef.current = setTimeout(() => {
        syncTimerRef.current = null;
        performSync().catch(() => {});
      }, delay);
    },
    [authConfig.isBackendConfigured, markLocalDirty, performSync],
  );

  const reconcileOrApplyServerSnapshot = useCallback(
    async (
      server: {
        profile: UserProfileRecord;
        settings: unknown;
        activeMatch: unknown;
        updatedAt: number;
      },
      opts: { switchActiveProfile: boolean; applyToMountedContext?: boolean },
    ): Promise<'applied' | 'reconcile-pushed'> => {
      const profileId = server.profile.id;
      const existingLocalProfile =
        storeRef.current.profiles.find((p) => p.id === profileId) ?? null;
      const local = await readLocalProfileState(profileId);
      const liveLocalMatch =
        profileId === storeRef.current.activeProfileId
          ? (matchSyncRef.current?.getSnapshot() ?? null)
          : null;
      const effectiveLocalMatch =
        liveLocalMatch && (!local.activeMatch || liveLocalMatch.savedAt >= local.activeMatch.savedAt)
          ? liveLocalMatch
          : local.activeMatch;
      const localBaseline = baselineByProfileRef.current.get(profileId) ?? local.baseline;

      const serverSettingsValidated =
        server.settings !== null && server.settings !== undefined
          ? validatePersistedSettings(server.settings)
          : null;
      const serverMatchValidated = isValidActiveMatchSnapshot(server.activeMatch)
        ? server.activeMatch
        : null;

      const needsPushEmptyServer = shouldPushLocalOverEmptyServer({
        localProfile: existingLocalProfile,
        localSettings: local.settings,
        localActiveMatch: effectiveLocalMatch,
        serverProfile: server.profile,
        serverSettings: server.settings,
        serverActiveMatch: server.activeMatch,
      });

      const localIsDirty = Boolean(localBaseline?.dirty);
      const baseForStore = opts.switchActiveProfile
        ? { ...storeRef.current, activeProfileId: profileId }
        : storeRef.current;

      if (localIsDirty || needsPushEmptyServer) {
        const merged = reconcileProfileConflict({
          baseline: localBaseline,
          localProfile: existingLocalProfile ?? server.profile,
          localSettings: local.settings,
          localActiveMatch: effectiveLocalMatch,
          serverProfile: server.profile,
          serverSettings: server.settings,
          serverActiveMatch: server.activeMatch,
        });

        const mergedProfile: UserProfileRecord = {
          ...server.profile,
          displayName: merged.displayName,
          stats: merged.stats,
          lastActiveAt: Date.now(),
        };

        // Write merged state to AsyncStorage BEFORE switching activeProfileId to avoid hydration race
        await applyServerStateForProfile(profileId, merged.settings, merged.activeMatch, {
          clearNullActiveMatch: true,
          applyToMountedContext: opts.applyToMountedContext ?? false,
        });
        const pendingBaseline = createSyncBaseline({
          profile: server.profile,
          settings: serverSettingsValidated,
          activeMatch: serverMatchValidated,
          updatedAt: server.updatedAt,
          dirty: true,
        });
        await saveBaseline(profileId, pendingBaseline);
        persistStore(() => upsertProfileInStore(baseForStore, mergedProfile));
        backendSessionActiveRef.current = authConfig.isBackendConfigured;

        await performSync({
          displayName: merged.displayName,
          stats: merged.stats,
          settings: merged.settings,
          activeMatch: merged.activeMatch,
          forceBaseline: pendingBaseline,
        });
        return 'reconcile-pushed';
      }

      // Clean local state: hydrate straight from server, writing AsyncStorage BEFORE setStore.
      // Never let a null server match wipe a newer in-progress local match.
      const localHasUnsyncedNewerMatch =
        effectiveLocalMatch !== null &&
        (localBaseline === null ||
          localBaseline.activeMatchSavedAt === null ||
          effectiveLocalMatch.savedAt > localBaseline.activeMatchSavedAt);
      const shouldClearNullMatch =
        !localHasUnsyncedNewerMatch &&
        serverMatchValidated === null &&
        (serverSettingsValidated !== null ||
          server.profile.syncVersion > 1 ||
          (localBaseline !== null && server.profile.syncVersion > localBaseline.syncVersion));

      await applyServerStateForProfile(
        profileId,
        serverSettingsValidated,
        serverMatchValidated,
        {
          clearNullActiveMatch: shouldClearNullMatch,
          applyToMountedContext: opts.applyToMountedContext ?? false,
        },
      );
      const nextBaseline = createSyncBaseline({
        profile: server.profile,
        settings: serverSettingsValidated ?? local.settings,
        activeMatch: shouldClearNullMatch ? null : (serverMatchValidated ?? effectiveLocalMatch),
        updatedAt: server.updatedAt,
        dirty: false,
      });
      await saveBaseline(profileId, nextBaseline);
      persistStore(() =>
        upsertProfileInStore(baseForStore, {
          ...server.profile,
          lastActiveAt: Date.now(),
        }),
      );
      backendSessionActiveRef.current = authConfig.isBackendConfigured;
      setLastSyncedAt(server.updatedAt);
      setSyncStatus(authConfig.isBackendConfigured ? 'synced' : 'local-only');
      return 'applied';
    },
    [
      applyServerStateForProfile,
      authConfig.isBackendConfigured,
      performSync,
      persistStore,
      saveBaseline,
    ],
  );

  const pullLatestFromServer = useCallback(
    async (opts?: { force?: boolean }) => {
      if (!authConfig.isBackendConfigured) return;
      const targetProfileId = storeRef.current.activeProfileId;
      if (targetProfileId === GUEST_PROFILE_ID) return;
      if (syncInFlightRef.current) return;

      const now = Date.now();
      if (!opts?.force && now - lastPullAtRef.current < PULL_THROTTLE_MS) return;
      lastPullAtRef.current = now;

      const fetchRes = await fetchBackendProfileWithStatus();
      if (!fetchRes.ok) {
        if (fetchRes.unauthorized && storeRef.current.activeProfileId === targetProfileId) {
          backendSessionActiveRef.current = false;
          setSyncStatus('session-expired');
          logger.warn(
            'auth_session_expired',
            'Profile refresh returned 401; pausing cloud sync until user signs in again.',
            { report: false },
          );
        }
        return;
      }
      const snap = fetchRes.snapshot;
      if (storeRef.current.activeProfileId !== targetProfileId) return;
      if (snap.profile.id !== targetProfileId) return;

      const baseline = baselineByProfileRef.current.get(targetProfileId);
      const serverNewer = !baseline || snap.profile.syncVersion > baseline.syncVersion;
      const localMissingSettings =
        snap.settings !== null &&
        snap.settings !== undefined &&
        !settingsSyncRef.current?.getSnapshot();

      if (baseline?.dirty) {
        await performSync();
        return;
      }
      if (serverNewer || localMissingSettings || opts?.force) {
        await reconcileOrApplyServerSnapshot(snap, {
          switchActiveProfile: false,
          applyToMountedContext: true,
        });
      }
    },
    [authConfig.isBackendConfigured, performSync, reconcileOrApplyServerSnapshot],
  );

  // Hydrate persisted profile store + full live backend state on startup
  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(PROFILE_STORE_STORAGE_KEY)
      .then(async (raw) => {
        if (!active) return;
        let current = createInitialProfileStore();
        if (raw) {
          try {
            const parsed: unknown = JSON.parse(raw);
            const validated = validateProfileStore(parsed);
            if (validated) {
              current = validated;
            } else {
              AsyncStorage.removeItem(PROFILE_STORE_STORAGE_KEY).catch(() => {});
            }
          } catch {
            AsyncStorage.removeItem(PROFILE_STORE_STORAGE_KEY).catch(() => {});
          }
        }
        storeRef.current = current;
        setStore(current);

        // Preload sync baseline for currently cached profile
        if (current.activeProfileId !== GUEST_PROFILE_ID) {
          const cached = await readLocalProfileState(current.activeProfileId);
          if (cached.baseline && active) {
            baselineByProfileRef.current.set(current.activeProfileId, cached.baseline);
            setHasUnsyncedChanges(cached.baseline.dirty);
          }
        }

        // If backend Auth API is configured, discover enabled providers + confirm session validity AND hydrate full server state
        if (authConfig.isBackendConfigured) {
          const [remoteConfig, session] = await Promise.all([
            fetchBackendAuthConfig(),
            fetchBackendSession({ includeState: true }),
          ]);
          if (remoteConfig && active) {
            setAvailableProviders(remoteConfig.providers);
          }
          if (!active || completedOAuthDuringBootRef.current) return;

          if (session?.authenticated && session.profile) {
            await reconcileOrApplyServerSnapshot(
              {
                profile: session.profile,
                settings: session.settings ?? null,
                activeMatch: session.activeMatch ?? null,
                updatedAt: session.updatedAt ?? session.profile.lastActiveAt,
              },
              {
                switchActiveProfile: true,
                applyToMountedContext: true,
              },
            );
            lastPullAtRef.current = Date.now();
            await refreshGuestImportAvailability(storeRef.current);
          } else if (session && !session.authenticated) {
            backendSessionActiveRef.current = false;
            if (storeRef.current.activeProfileId !== GUEST_PROFILE_ID) {
              setSyncStatus('session-expired');
              logger.warn(
                'auth_session_expired',
                'Backend session is not active for cached signed-in profile; pausing auto-sync until re-auth.',
                { report: false },
              );
            } else {
              setSyncStatus('idle');
            }
          } else {
            setSyncStatus('offline');
          }
        } else {
          await refreshGuestImportAvailability(current);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setHydrated(true);
      });

    return () => {
      active = false;
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    };
  }, [authConfig.isBackendConfigured, reconcileOrApplyServerSnapshot, refreshGuestImportAvailability]);

  // Cross-tab sync (web) + popup auth recovery + pull-on-focus / foreground resume (web & native)
  useEffect(() => {
    if (!authConfig.isBackendConfigured) return;

    const cleanups: (() => void)[] = [];

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const onFocus = () => {
        pullLatestFromServer().catch(() => {});
      };
      const onVisibilityChange = () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
          pullLatestFromServer().catch(() => {});
        }
      };
      window.addEventListener('focus', onFocus);
      document.addEventListener('visibilitychange', onVisibilityChange);
      cleanups.push(() => {
        window.removeEventListener('focus', onFocus);
        document.removeEventListener('visibilitychange', onVisibilityChange);
      });

      const handlePopupAuthRecovery = (raw: unknown) => {
        const parsed = parseWebAuthPopupResult(raw);
        if (!parsed || !parsed.ok) return;
        if (storeRef.current.activeProfileId !== GUEST_PROFILE_ID && backendSessionActiveRef.current) {
          return;
        }
        fetchBackendSession({ includeState: true })
          .then((session) => {
            if (!session?.authenticated || !session.profile) return;
            return reconcileOrApplyServerSnapshot(
              {
                profile: session.profile,
                settings: session.settings ?? null,
                activeMatch: session.activeMatch ?? null,
                updatedAt: session.updatedAt ?? session.profile.lastActiveAt,
              },
              {
                switchActiveProfile: true,
                applyToMountedContext: true,
              },
            ).then(() => {
              lastPullAtRef.current = Date.now();
              setAuthError(null);
              setAuthSheetVisible(false);
              return refreshGuestImportAvailability(storeRef.current);
            });
          })
          .catch(() => {});
      };

      const onMessage = (event: MessageEvent<unknown>) => {
        if (event.origin && event.origin !== window.location.origin) return;
        handlePopupAuthRecovery(event.data);
      };
      const onStorage = (event: StorageEvent) => {
        if (event.key === OAUTH_POPUP_STORAGE_KEY && event.newValue) {
          handlePopupAuthRecovery(event.newValue);
        }
      };
      window.addEventListener('message', onMessage);
      window.addEventListener('storage', onStorage);
      cleanups.push(() => {
        window.removeEventListener('message', onMessage);
        window.removeEventListener('storage', onStorage);
      });

      if (typeof BroadcastChannel !== 'undefined') {
        try {
          if (!tabIdRef.current) {
            tabIdRef.current = `tab_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
          }
          const ch = new BroadcastChannel(SYNC_CHANNEL_NAME);
          syncChannelRef.current = ch;
          ch.onmessage = (event: MessageEvent<SyncBroadcastMessage>) => {
            const msg = event.data;
            if (
              !msg ||
              msg.type !== 'profile-synced' ||
              msg.tabId === tabIdRef.current ||
              msg.profileId !== storeRef.current.activeProfileId
            ) {
              return;
            }
            pullLatestFromServer({ force: true }).catch(() => {});
          };
          const authPopupChannel = new BroadcastChannel(OAUTH_POPUP_CHANNEL_NAME);
          authPopupChannel.onmessage = (event: MessageEvent<unknown>) => {
            handlePopupAuthRecovery(event.data);
          };
          cleanups.push(() => {
            ch.close();
            authPopupChannel.close();
            if (syncChannelRef.current === ch) syncChannelRef.current = null;
          });
        } catch {
          // Ignore environments blocking BroadcastChannel
        }
      }
    } else {
      const sub = AppState.addEventListener('change', (nextState) => {
        if (nextState === 'active') {
          pullLatestFromServer().catch(() => {});
        }
      });
      cleanups.push(() => sub.remove());
    }

    return () => {
      for (const fn of cleanups) fn();
    };
  }, [
    authConfig.isBackendConfigured,
    pullLatestFromServer,
    reconcileOrApplyServerSnapshot,
    refreshGuestImportAvailability,
  ]);

  const activeProfile = useMemo(() => {
    const found = store.profiles.find((p) => p.id === store.activeProfileId);
    if (found) return found;
    return store.profiles.find((p) => p.id === GUEST_PROFILE_ID) ?? store.profiles[0];
  }, [store.activeProfileId, store.profiles]);

  const storageKeys = useMemo(
    () => getProfileStorageKeys(activeProfile.id),
    [activeProfile.id],
  );

  const refreshProfile = useCallback(async () => {
    await pullLatestFromServer({ force: true });
  }, [pullLatestFromServer]);

  const isGuest = activeProfile.id === GUEST_PROFILE_ID;
  const sessionExpired = !isGuest && syncStatus === 'session-expired';
  const isAuthenticated = !isGuest && hasVerifiedAuthAccount(activeProfile);

  // Check if a newly signed-in user should be offered to import existing Guest progress
  const maybeOfferGuestImport = useCallback(
    async (targetProfile: UserProfileRecord, force = false) => {
      if (!force && targetProfile.stats.handsPlayed > 0) return;
      const summary = await readGuestProgressSummary(storeRef.current);
      if (summary) {
        setCanImportGuest(true);
        setPendingGuestImport({
          targetProfileId: targetProfile.id,
          targetProfileName: targetProfile.displayName,
          targetHandsPlayed: targetProfile.stats.handsPlayed,
          ...summary,
        });
      } else {
        setCanImportGuest(false);
      }
    },
    [],
  );

  const requestGuestImport = useCallback(async () => {
    const current = storeRef.current.profiles.find((p) => p.id === storeRef.current.activeProfileId);
    if (!current || current.id === GUEST_PROFILE_ID) return;
    await maybeOfferGuestImport(current, true);
  }, [maybeOfferGuestImport]);

  const handleSuccessfulOAuth = useCallback(
    async (result: Extract<OAuthCallbackResult, { ok: true }>) => {
      completedOAuthDuringBootRef.current = true;
      cancelPendingSync();

      const outcome = await reconcileOrApplyServerSnapshot(
        {
          profile: result.profile,
          settings: result.settings,
          activeMatch: result.activeMatch,
          updatedAt: Date.now(),
        },
        {
          switchActiveProfile: true,
          applyToMountedContext: true,
        },
      );
      lastPullAtRef.current = Date.now();
      setAuthError(null);
      await refreshGuestImportAvailability(storeRef.current);

      const serverIsEmpty =
        result.profile.stats.handsPlayed === 0 &&
        !result.settings &&
        !result.activeMatch;
      if (serverIsEmpty && outcome === 'applied') {
        const refreshedTarget =
          storeRef.current.profiles.find((p) => p.id === result.profile.id) ?? result.profile;
        await maybeOfferGuestImport(refreshedTarget);
      }
    },
    [
      cancelPendingSync,
      maybeOfferGuestImport,
      reconcileOrApplyServerSnapshot,
      refreshGuestImportAvailability,
    ],
  );

  const signInWithProvider = useCallback(
    async (provider: PrimaryAuthProvider, returnTo?: string) => {
      setAuthBusy(true);
      setAuthError(null);
      try {
        const res = await startAuthJsSignIn({
          provider,
          returnTo: returnTo ?? '/profile',
        });
        if (res.ok && 'redirected' in res) {
          return { ok: true, redirected: true };
        }
        if (!res.ok) {
          setAuthError(res.error);
          return { ok: false, error: res.error };
        }
        await handleSuccessfulOAuth(res);
        return { ok: true };
      } finally {
        setAuthBusy(false);
      }
    },
    [handleSuccessfulOAuth],
  );

  const completeOAuthCallback = useCallback(
    async (params: {
      code?: string;
      state?: string;
      error?: string;
      ticket?: string;
      returnTo?: string;
    }) => {
      setAuthBusy(true);
      setAuthError(null);
      try {
        const res = await exchangeNativeAuthTicket(params);
        if (!res.ok) {
          logger.warn('oauth_callback_failed', res.error, {
            context: { code: res.code ?? 'unknown' },
          });
          setAuthError(res.error);
          return res;
        }
        await handleSuccessfulOAuth(res);
        return res;
      } finally {
        setAuthBusy(false);
      }
    },
    [handleSuccessfulOAuth],
  );

  const unlinkGooglePlay = useCallback(async () => {
    if (isGuest) return { ok: false, error: 'Guest profiles cannot have linked accounts.' };
    setAuthBusy(true);
    setAuthError(null);
    try {
      if (authConfig.isBackendConfigured) {
        const res = await unlinkGooglePlayOnBackend(activeProfile.id);
        if (!res.ok) {
          setAuthError(res.error);
          return { ok: false, error: res.error };
        }
        persistStore((prev) => upsertProfileInStore(prev, res.profile));
        const existingBase = baselineByProfileRef.current.get(res.profile.id);
        if (existingBase) {
          await saveBaseline(res.profile.id, {
            ...existingBase,
            syncVersion: res.profile.syncVersion,
          });
        }
        return { ok: true };
      }
      persistStore((prev) => {
        const current = prev.profiles.find((p) => p.id === prev.activeProfileId);
        if (!current) return prev;
        return upsertProfileInStore(prev, unlinkProviderFromProfile(current, 'google-play'));
      });
      return { ok: true };
    } finally {
      setAuthBusy(false);
    }
  }, [activeProfile.id, authConfig.isBackendConfigured, isGuest, persistStore, saveBaseline]);

  const signOut = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    cancelPendingSync();
    const signedOutProfileId = storeRef.current.activeProfileId;
    try {
      await logoutFromBackend();
      backendSessionActiveRef.current = false;
      setPendingGuestImport(null);
      setCanImportGuest(false);
      setHasUnsyncedChanges(false);
      if (signedOutProfileId && signedOutProfileId !== GUEST_PROFILE_ID) {
        const keys = getProfileStorageKeys(signedOutProfileId);
        await Promise.all([
          AsyncStorage.removeItem(keys.settingsKey).catch(() => {}),
          AsyncStorage.removeItem(keys.activeMatchKey).catch(() => {}),
          AsyncStorage.removeItem(keys.syncMetaKey).catch(() => {}),
          import('../utils/handHistoryStore')
            .then(({ clearLocalHandHistoryForProfile }) =>
              clearLocalHandHistoryForProfile(signedOutProfileId),
            )
            .catch(() => {}),
        ]);
        baselineByProfileRef.current.delete(signedOutProfileId);
        persistStore((prev) => removeProfileFromStore(prev, signedOutProfileId));
      } else {
        persistStore((prev) => ({ ...prev, activeProfileId: GUEST_PROFILE_ID }));
      }
      setSyncStatus(authConfig.isBackendConfigured ? 'idle' : 'local-only');
    } finally {
      setAuthBusy(false);
    }
  }, [authConfig.isBackendConfigured, cancelPendingSync, persistStore]);

  const signOutOtherDevices = useCallback(async () => {
    if (isGuest) {
      return { ok: false, error: 'Sign in with Google to manage other device sessions.' };
    }
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res = await logoutOtherSessionsOnBackend(activeProfile.id);
      if (!res.ok) {
        setAuthError(res.error ?? 'Could not sign out other devices.');
      }
      return res;
    } finally {
      setAuthBusy(false);
    }
  }, [activeProfile.id, isGuest]);

  const switchToProfile = useCallback(
    (profileId: string) => {
      cancelPendingSync();
      // Never carry an active backend session across a profile switch until the server confirms identity.
      backendSessionActiveRef.current = false;
      setSyncStatus(authConfig.isBackendConfigured ? 'idle' : 'local-only');
      setAuthError(null);
      const exists = storeRef.current.profiles.some((p) => p.id === profileId);
      if (!exists) return;
      const updated = persistStore((prev) => {
        const target = prev.profiles.find((p) => p.id === profileId);
        if (!target) return prev;
        return upsertProfileInStore(
          { ...prev, activeProfileId: profileId },
          { ...target, lastActiveAt: Date.now() },
        );
      });
      refreshGuestImportAvailability(updated).catch(() => {});
      if (authConfig.isBackendConfigured && profileId !== GUEST_PROFILE_ID) {
        fetchBackendProfileWithStatus()
          .then((res) => {
            if (storeRef.current.activeProfileId !== profileId) return;
            if (!res.ok) {
              if (res.unauthorized) {
                backendSessionActiveRef.current = false;
                setSyncStatus('session-expired');
              }
              return;
            }
            const snap = res.snapshot;
            if (snap.profile.id === profileId) {
              reconcileOrApplyServerSnapshot(snap, {
                switchActiveProfile: false,
                applyToMountedContext: true,
              }).catch(() => {});
            } else {
              // Active backend session belongs to a different Google account; prevent cross-account overwrite.
              backendSessionActiveRef.current = false;
              setSyncStatus('session-expired');
            }
          })
          .catch(() => {});
      }
    },
    [
      authConfig.isBackendConfigured,
      cancelPendingSync,
      persistStore,
      reconcileOrApplyServerSnapshot,
      refreshGuestImportAvailability,
    ],
  );

  const updateProfileDisplayName = useCallback(
    (name: string) => {
      const clean = sanitizePlayerNameInput(name);
      localProfileRevRef.current += 1;
      persistStore((prev) => {
        const current = prev.profiles.find((p) => p.id === prev.activeProfileId);
        if (!current) return prev;
        return upsertProfileInStore(prev, {
          ...current,
          displayName: clean,
          lastActiveAt: Date.now(),
        });
      });
      scheduleCloudSync();
    },
    [persistStore, scheduleCloudSync],
  );

  const recordProfileHandResult = useCallback(
    (seatDelta: number, meta?: CareerHandMeta) => {
      localProfileRevRef.current += 1;
      persistStore((prev) => {
        const current = prev.profiles.find((p) => p.id === prev.activeProfileId);
        if (!current) return prev;
        return upsertProfileInStore(prev, {
          ...current,
          lastActiveAt: Date.now(),
          stats: recordCareerHandResult(current.stats, seatDelta, meta),
        });
      });
      scheduleCloudSync({ immediate: true });
    },
    [persistStore, scheduleCloudSync],
  );

  const resolveGuestImport = useCallback(
    async (importGuestData: boolean) => {
      const pending = pendingGuestImport;
      setPendingGuestImport(null);
      if (!pending || !importGuestData) return;

      cancelPendingSync();
      const guestKeys = getProfileStorageKeys(GUEST_PROFILE_ID);
      const targetKeys = getProfileStorageKeys(pending.targetProfileId);
      try {
        const [rawSettings, rawMatch] = await Promise.all([
          AsyncStorage.getItem(guestKeys.settingsKey),
          AsyncStorage.getItem(guestKeys.activeMatchKey),
        ]);

        let importedSettings: ValidatedSettings | null = null;
        if (rawSettings) {
          const validated = validatePersistedSettings(JSON.parse(rawSettings));
          if (validated) {
            importedSettings = validated;
            await AsyncStorage.setItem(targetKeys.settingsKey, JSON.stringify(validated));
            if (storeRef.current.activeProfileId === pending.targetProfileId) {
              settingsSyncRef.current?.applySnapshot(validated);
            }
          }
        }

        let importedMatch: ActiveMatchSnapshot | null = null;
        if (rawMatch) {
          const parsedMatch: unknown = JSON.parse(rawMatch);
          if (isValidActiveMatchSnapshot(parsedMatch)) {
            importedMatch = parsedMatch;
            await AsyncStorage.setItem(targetKeys.activeMatchKey, JSON.stringify(parsedMatch));
            if (storeRef.current.activeProfileId === pending.targetProfileId) {
              matchSyncRef.current?.applySnapshot(parsedMatch);
            }
          }
        }

        let mergedProfile: UserProfileRecord | null = null;
        await import('../utils/handHistoryStore')
          .then(({ copyGuestHandHistoryToProfile }) =>
            copyGuestHandHistoryToProfile(pending.targetProfileId),
          )
          .catch(() => {});
        localProfileRevRef.current += 1;
        persistStore((prev) => {
          const guest = prev.profiles.find((p) => p.id === GUEST_PROFILE_ID);
          const target = prev.profiles.find((p) => p.id === pending.targetProfileId);
          if (!guest || !target) return prev;
          mergedProfile = mergeGuestProfileIntoRegistered(target, guest);
          return upsertProfileInStore(prev, mergedProfile);
        });

        markLocalDirty(pending.targetProfileId);
        // Prevent double-counting guest career stats if the user clicks Import again
        setCanImportGuest(false);

        if (
          authConfig.isBackendConfigured &&
          storeRef.current.activeProfileId === pending.targetProfileId &&
          mergedProfile
        ) {
          const targetRecord = mergedProfile as UserProfileRecord;
          await performSync({
            displayName: targetRecord.displayName,
            stats: targetRecord.stats,
            settings: importedSettings ?? undefined,
            activeMatch: importedMatch ?? undefined,
          });
        }
      } catch {
        setAuthError('Could not import all guest data. Your guest progress remains safe.');
      }
    },
    [
      authConfig.isBackendConfigured,
      cancelPendingSync,
      markLocalDirty,
      pendingGuestImport,
      performSync,
      persistStore,
    ],
  );

  const deleteActiveAccount = useCallback(async () => {
    if (isGuest) {
      return { ok: false, error: 'Guest profile cannot be deleted.' };
    }
    cancelPendingSync();
    const targetId = activeProfile.id;
    setAuthBusy(true);
    setAuthError(null);
    try {
      if (authConfig.isBackendConfigured) {
        const res = await deleteAccountOnBackend(targetId);
        if (!res.ok) {
          setAuthError(res.error ?? 'Could not delete your account right now. Please try again.');
          return res;
        }
      }
      const keys = getProfileStorageKeys(targetId);
      await Promise.all([
        AsyncStorage.removeItem(keys.settingsKey).catch(() => {}),
        AsyncStorage.removeItem(keys.activeMatchKey).catch(() => {}),
        AsyncStorage.removeItem(keys.syncMetaKey).catch(() => {}),
        import('../utils/handHistoryStore')
          .then(({ clearLocalHandHistoryForProfile }) =>
            clearLocalHandHistoryForProfile(targetId),
          )
          .catch(() => {}),
      ]);
      baselineByProfileRef.current.delete(targetId);
      backendSessionActiveRef.current = false;
      setHasUnsyncedChanges(false);
      setCanImportGuest(false);
      persistStore((prev) => removeProfileFromStore(prev, targetId));
      setSyncStatus(authConfig.isBackendConfigured ? 'idle' : 'local-only');
      return { ok: true };
    } finally {
      setAuthBusy(false);
    }
  }, [activeProfile.id, authConfig.isBackendConfigured, cancelPendingSync, isGuest, persistStore]);

  const value = useMemo<AuthContextValue>(
    () => ({
      hydrated,
      store,
      activeProfile,
      profiles: store.profiles,
      isGuest,
      isAuthenticated,
      sessionExpired,
      storageKeys,
      authConfig,
      availableProviders,
      authSheetVisible,
      authSheetReturnTo,
      authSheetAllowGuest,
      openAuthSheet,
      closeAuthSheet,
      authBusy,
      authError,
      syncStatus,
      lastSyncedAt,
      hasUnsyncedChanges,
      canImportGuest,
      pendingGuestImport,
      clearAuthError,
      signInWithProvider,
      completeOAuthCallback,
      unlinkGooglePlay,
      signOut,
      signOutOtherDevices,
      switchToProfile,
      updateProfileDisplayName,
      recordProfileHandResult,
      requestGuestImport,
      resolveGuestImport,
      syncNow,
      refreshProfile,
      deleteActiveAccount,
      scheduleCloudSync,
      registerSettingsSync,
      registerMatchSync,
    }),
    [
      hydrated,
      store,
      activeProfile,
      isGuest,
      isAuthenticated,
      sessionExpired,
      storageKeys,
      authConfig,
      availableProviders,
      authSheetVisible,
      authSheetReturnTo,
      authSheetAllowGuest,
      openAuthSheet,
      closeAuthSheet,
      authBusy,
      authError,
      syncStatus,
      lastSyncedAt,
      hasUnsyncedChanges,
      canImportGuest,
      pendingGuestImport,
      clearAuthError,
      signInWithProvider,
      completeOAuthCallback,
      unlinkGooglePlay,
      signOut,
      signOutOtherDevices,
      switchToProfile,
      updateProfileDisplayName,
      recordProfileHandResult,
      requestGuestImport,
      resolveGuestImport,
      syncNow,
      refreshProfile,
      deleteActiveAccount,
      scheduleCloudSync,
      registerSettingsSync,
      registerMatchSync,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}

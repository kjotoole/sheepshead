import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  CompletedHandRecord,
  extractHandHistorySummary,
  HandHistorySummary,
  isValidHandHistoryId,
  MAX_LOCAL_HAND_HISTORY,
  mergeHandHistorySummaries,
  validateCompletedHandRecord,
  validateHandHistorySummary,
} from '../engine/handHistoryMeta';
import { getProfileStorageKeys, GUEST_PROFILE_ID } from '../engine/profiles';
import {
  deleteServerHandHistory,
  fetchServerHandDetail,
  fetchServerHandHistory,
  uploadServerHandHistory,
} from './historyApi';

function getDetailKey(profileId: string, handId: string): string {
  const { handHistoryKey } = getProfileStorageKeys(profileId);
  return `${handHistoryKey}:item:${handId}`;
}

export async function loadLocalHandHistorySummaries(
  profileId: string,
): Promise<HandHistorySummary[]> {
  const { handHistoryKey } = getProfileStorageKeys(profileId);
  try {
    const raw = await AsyncStorage.getItem(handHistoryKey);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: HandHistorySummary[] = [];
    for (const item of parsed) {
      const valid = validateHandHistorySummary(item);
      if (valid) out.push(valid);
    }
    return out.sort(
      (a, b) =>
        b.completedAt - a.completedAt ||
        b.handNumber - a.handNumber ||
        b.id.localeCompare(a.id),
    );
  } catch {
    return [];
  }
}

async function persistLocalSummaries(
  profileId: string,
  summaries: readonly HandHistorySummary[],
): Promise<void> {
  const { handHistoryKey } = getProfileStorageKeys(profileId);
  await AsyncStorage.setItem(handHistoryKey, JSON.stringify(summaries)).catch(() => {});
}

export async function loadLocalHandDetail(
  profileId: string,
  handId: string,
): Promise<CompletedHandRecord | null> {
  if (!isValidHandHistoryId(handId)) return null;
  try {
    const raw = await AsyncStorage.getItem(getDetailKey(profileId, handId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return validateCompletedHandRecord(parsed);
  } catch {
    return null;
  }
}

export async function saveHandHistoryRecord(
  profileId: string,
  record: CompletedHandRecord,
  opts?: { syncToServer?: boolean },
): Promise<HandHistorySummary> {
  const summary = extractHandHistorySummary(record);
  const existing = await loadLocalHandHistorySummaries(profileId);

  const merged = mergeHandHistorySummaries(
    [summary],
    existing.filter((item) => item.id !== summary.id),
    MAX_LOCAL_HAND_HISTORY + 25,
  );
  // Restore exact syncedToServer flag for the freshly created local record
  const normalized = merged
    .map((item) =>
      item.id === summary.id ? { ...item, syncedToServer: Boolean(record.syncedToServer) } : item,
    )
    .sort(
      (a, b) =>
        b.completedAt - a.completedAt ||
        b.handNumber - a.handNumber ||
        b.id.localeCompare(a.id),
    );

  const kept = normalized.slice(0, MAX_LOCAL_HAND_HISTORY);
  const dropped = normalized.slice(MAX_LOCAL_HAND_HISTORY);

  await AsyncStorage.setItem(getDetailKey(profileId, record.id), JSON.stringify(record)).catch(
    () => {},
  );
  await persistLocalSummaries(profileId, kept);

  if (dropped.length > 0) {
    await Promise.all(
      dropped.map((d) => AsyncStorage.removeItem(getDetailKey(profileId, d.id)).catch(() => {})),
    );
  }

  let finalSummary = kept.find((s) => s.id === record.id) ?? summary;

  if (opts?.syncToServer && profileId !== GUEST_PROFILE_ID) {
    const uploaded = await uploadServerHandHistory(record, profileId);
    if (uploaded.ok) {
      finalSummary = { ...finalSummary, syncedToServer: true };
      const latest = await loadLocalHandHistorySummaries(profileId);
      const updatedList = latest.map((item) =>
        item.id === record.id ? { ...item, syncedToServer: true } : item,
      );
      await persistLocalSummaries(profileId, updatedList);
    }
  }

  return finalSummary;
}

export async function removeHandHistoryRecord(
  profileId: string,
  handId: string,
  opts?: { syncToServer?: boolean },
): Promise<void> {
  if (!isValidHandHistoryId(handId)) return;
  const existing = await loadLocalHandHistorySummaries(profileId);
  const next = existing.filter((item) => item.id !== handId);
  await persistLocalSummaries(profileId, next);
  await AsyncStorage.removeItem(getDetailKey(profileId, handId)).catch(() => {});

  if (opts?.syncToServer && profileId !== GUEST_PROFILE_ID) {
    await deleteServerHandHistory(handId, profileId).catch(() => {});
  }
}

export async function syncHandHistoryWithServer(
  profileId: string,
  opts?: { limit?: number; before?: number },
): Promise<{
  items: HandHistorySummary[];
  hasMore: boolean;
  nextBefore: number | null;
  syncedCount: number;
  onlineError?: string;
}> {
  let local = await loadLocalHandHistorySummaries(profileId);
  if (profileId === GUEST_PROFILE_ID) {
    return { items: local, hasMore: false, nextBefore: null, syncedCount: 0 };
  }

  let syncedCount = 0;
  // Upload unsynced local hands (only on initial page fetch, not Load More pagination)
  if (opts?.before === undefined) {
    const unsynced = local.filter((item) => !item.syncedToServer).slice(0, 15);
    const syncedIds = new Set<string>();
    for (const item of unsynced) {
      const detail = await loadLocalHandDetail(profileId, item.id);
      if (!detail) continue;
      const res = await uploadServerHandHistory(detail, profileId);
      if (res.ok) {
        syncedIds.add(item.id);
        syncedCount++;
      } else if (res.status === 0 || res.status === 401 || res.status === 403 || res.status >= 500) {
        break;
      }
    }
    if (syncedIds.size > 0) {
      local = local.map((item) =>
        syncedIds.has(item.id) ? { ...item, syncedToServer: true } : item,
      );
      await persistLocalSummaries(profileId, local);
    }
  }

  const remoteRes = await fetchServerHandHistory({
    limit: opts?.limit ?? 50,
    before: opts?.before,
    expectedProfileId: profileId,
  });

  if (!remoteRes.ok) {
    return {
      items: local,
      hasMore: false,
      nextBefore: null,
      syncedCount,
      onlineError: remoteRes.error,
    };
  }

  const validRemote: HandHistorySummary[] = [];
  for (const item of remoteRes.data.items ?? []) {
    const valid = validateHandHistorySummary(item);
    if (valid) validRemote.push({ ...valid, syncedToServer: true });
  }

  const merged = mergeHandHistorySummaries(local, validRemote, MAX_LOCAL_HAND_HISTORY);
  await persistLocalSummaries(profileId, merged);

  return {
    items: merged,
    hasMore: Boolean(remoteRes.data.hasMore),
    nextBefore:
      typeof remoteRes.data.nextBefore === 'number' ? remoteRes.data.nextBefore : null,
    syncedCount,
  };
}

export async function loadHandDetailWithFallback(
  profileId: string,
  handId: string,
  isAuthenticated: boolean,
): Promise<CompletedHandRecord | null> {
  if (!isValidHandHistoryId(handId)) return null;
  const local = await loadLocalHandDetail(profileId, handId);
  if (local) return local;
  if (!isAuthenticated || profileId === GUEST_PROFILE_ID) return null;

  const res = await fetchServerHandDetail(handId, profileId);
  if (!res.ok) return null;
  const validated = validateCompletedHandRecord(res.data.hand);
  if (!validated) return null;

  await AsyncStorage.setItem(
    getDetailKey(profileId, validated.id),
    JSON.stringify({ ...validated, syncedToServer: true }),
  ).catch(() => {});
  return { ...validated, syncedToServer: true };
}

export async function clearLocalHandHistoryForProfile(profileId: string): Promise<void> {
  const { handHistoryKey } = getProfileStorageKeys(profileId);
  const summaries = await loadLocalHandHistorySummaries(profileId);
  await Promise.all([
    AsyncStorage.removeItem(handHistoryKey).catch(() => {}),
    ...summaries.map((s) => AsyncStorage.removeItem(getDetailKey(profileId, s.id)).catch(() => {})),
  ]);
}

export async function copyGuestHandHistoryToProfile(targetProfileId: string): Promise<number> {
  if (!targetProfileId || targetProfileId === GUEST_PROFILE_ID) return 0;
  const guestSummaries = await loadLocalHandHistorySummaries(GUEST_PROFILE_ID);
  if (guestSummaries.length === 0) return 0;

  const targetSummaries = await loadLocalHandHistorySummaries(targetProfileId);
  const existingIds = new Set(targetSummaries.map((s) => s.id));
  const copied: HandHistorySummary[] = [];

  for (const gs of guestSummaries) {
    if (existingIds.has(gs.id)) continue;
    const detail = await loadLocalHandDetail(GUEST_PROFILE_ID, gs.id);
    if (!detail) continue;
    const clonedDetail: CompletedHandRecord = { ...detail, syncedToServer: false };
    await AsyncStorage.setItem(
      getDetailKey(targetProfileId, clonedDetail.id),
      JSON.stringify(clonedDetail),
    ).catch(() => {});
    copied.push({ ...gs, syncedToServer: false });
  }

  if (copied.length > 0) {
    const merged = [...copied, ...targetSummaries]
      .sort(
        (a, b) =>
          b.completedAt - a.completedAt ||
          b.handNumber - a.handNumber ||
          b.id.localeCompare(a.id),
      )
      .slice(0, MAX_LOCAL_HAND_HISTORY);
    await persistLocalSummaries(targetProfileId, merged);
  }
  return copied.length;
}

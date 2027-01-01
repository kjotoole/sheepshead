import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultPlayers } from '../ai';
import { createEmptyPlayerMemory } from '../playerMemory';
import {
  createEmptyCareerStats,
  createGuestProfile,
  getProfileStorageKeys,
  GUEST_PROFILE_ID,
  mergeGuestProfileIntoRegistered,
  recordCareerHandResult,
  UserProfileRecord,
  validateUserProfile,
} from '../profiles';

function makeRegisteredProfile(
  idSuffix: string,
  displayName: string,
  email?: string,
  now: number = 100,
): UserProfileRecord {
  const safeId = `google_${idSuffix.replace(/[^a-zA-Z0-9]/g, '').padEnd(16, '0').slice(0, 24)}`;
  const profile = validateUserProfile({
    id: safeId,
    kind: 'registered',
    displayName,
    email,
    linkedAccounts: [
      {
        provider: 'google',
        providerAccountId: idSuffix,
        email,
        displayName,
        linkedAt: now,
        verified: true,
      },
    ],
    stats: createEmptyCareerStats(),
    createdAt: now,
    lastActiveAt: now,
    syncVersion: 1,
  });
  assert.ok(profile, 'fixture profile must be valid');
  return profile;
}
import {
  createSyncBaseline,
  hasMeaningfulSettingsProgress,
  mergeActiveMatchThreeWay,
  mergeCareerStatsThreeWay,
  mergeSettingsThreeWay,
  reconcileProfileConflict,
  shouldPushLocalOverEmptyServer,
  validateSyncBaseline,
} from '../profileSync';
import { SETTINGS_SCHEMA_VERSION, ValidatedSettings } from '../settingsValidation';
import { DEFAULT_HOUSE_RULES } from '../rules';
import { ActiveMatchSnapshot } from '../matchSession';

function makeSettings(overrides: Partial<ValidatedSettings> = {}): ValidatedSettings {
  return {
    settingsVersion: SETTINGS_SCHEMA_VERSION,
    rules: DEFAULT_HOUSE_RULES,
    players: createDefaultPlayers(5, 'medium'),
    deckStyle: 'jumbo',
    deckStyleCustomized: false,
    deckColorMode: '4-color',
    themeMode: 'system',
    coachMode: 'coach',
    showBotBanter: true,
    humanRating: 1200,
    humanAvatarId: 'human-classic',
    showTrumpBadges: true,
    showPointBadges: true,
    soundEnabled: true,
    soundVolume: 80,
    animationSpeed: 'normal',
    autoAdvanceTricks: true,
    confirmSoloBury: true,
    disabledRuleReminders: [],
    completedLessons: [],
    playerMemory: createEmptyPlayerMemory(),
    ...overrides,
  };
}

test('mergeGuestProfileIntoRegistered preserves server-owned syncVersion to prevent 409 wipes', () => {
  const guest = createGuestProfile(100);
  let guestStats = createEmptyCareerStats();
  guestStats = recordCareerHandResult(guestStats, 4, { isPicker: true, trickPoints: 70, playedAt: 200 });
  guestStats = recordCareerHandResult(guestStats, -2, { trickPoints: 25, playedAt: 300 });

  const googleUser = makeRegisteredProfile('subguestimport1', 'Kevin', 'kevin@example.com', 150);
  assert.equal(googleUser.syncVersion, 1);

  const merged = mergeGuestProfileIntoRegistered(googleUser, { ...guest, stats: guestStats }, 400);
  assert.equal(merged.syncVersion, 1, 'must NOT bump syncVersion client-side before server PUT');
  assert.equal(merged.stats.handsPlayed, 2);
  assert.equal(merged.stats.handsWon, 1);
  assert.equal(merged.stats.netScore, 2);

  // Storage keys include isolated syncMetaKey
  const guestKeys = getProfileStorageKeys(GUEST_PROFILE_ID);
  const userKeys = getProfileStorageKeys(googleUser.id);
  assert.notEqual(guestKeys.syncMetaKey, userKeys.syncMetaKey);
});

test('mergeCareerStatsThreeWay reconciles guest import, concurrent multi-browser play, and stale clients', () => {
  // 1. Guest import (+20 hands) while another browser played 3 hands simultaneously
  let base = createEmptyCareerStats();
  let local = createEmptyCareerStats();
  for (let i = 0; i < 20; i++) {
    local = recordCareerHandResult(local, i % 2 === 0 ? 2 : -1, { trickPoints: 40, playedAt: 100 + i });
  }
  let server = createEmptyCareerStats();
  for (let i = 0; i < 3; i++) {
    server = recordCareerHandResult(server, 3, { isPicker: true, trickPoints: 65, playedAt: 500 + i });
  }
  const importMerged = mergeCareerStatsThreeWay(base, local, server);
  assert.equal(importMerged.handsPlayed, 23);
  assert.equal(importMerged.handsWon, 13);
  assert.equal(importMerged.picks, 3);
  assert.equal(importMerged.netScore, 10 + 9);

  // 2. Concurrent offline play from common ancestor
  base = server; // 3 hands, 3 wins, +9 net
  local = recordCareerHandResult(base, 4, { isPicker: true, isSolo: true, trickPoints: 80, playedAt: 600 });
  const remote = recordCareerHandResult(base, -2, { trickPoints: 20, playedAt: 700 });
  const concurrentMerged = mergeCareerStatsThreeWay(base, local, remote);
  assert.equal(concurrentMerged.handsPlayed, 5);
  assert.equal(concurrentMerged.handsWon, 4);
  assert.equal(concurrentMerged.solos, 1);
  assert.equal(concurrentMerged.soloWins, 1);
  assert.equal(concurrentMerged.netScore, 9 + 4 - 2);
  assert.equal(concurrentMerged.lastPlayedAt, 700);
  assert.equal(concurrentMerged.currentStreak, 0);
  assert.equal(concurrentMerged.bestStreak, 4);

  // 3. Stale/reset local client never subtracts hands from server
  const staleMerged = mergeCareerStatsThreeWay(remote, createEmptyCareerStats(), remote);
  assert.equal(staleMerged.handsPlayed, remote.handsPlayed);
  assert.equal(staleMerged.netScore, remote.netScore);

  // 4. Null baseline avoids double-counting and preserves non-zero progress
  const noBase = mergeCareerStatsThreeWay(null, local, createEmptyCareerStats());
  assert.equal(noBase.handsPlayed, local.handsPlayed);
  const noBaseBoth = mergeCareerStatsThreeWay(null, local, remote);
  assert.equal(noBaseBoth.handsPlayed, 4);
});

test('mergeSettingsThreeWay applies rating deltas, unions lessons, and never wipes with null server', () => {
  const baseSettings = makeSettings({
    humanRating: 1200,
    completedLessons: ['deck-points'],
    playerMemory: { ...createEmptyPlayerMemory(), handsObserved: 5, picks: 2 },
  });
  const googleProfile = makeRegisteredProfile('subsettings1', 'Klara', undefined, 100);
  const baseline = createSyncBaseline({
    profile: googleProfile,
    settings: baseSettings,
    activeMatch: null,
    updatedAt: 100,
    dirty: false,
  });

  // Local gained +25 rating, completed trump-order, observed 2 more hands
  const local = makeSettings({
    humanRating: 1225,
    completedLessons: ['deck-points', 'trump-order'],
    playerMemory: { ...createEmptyPlayerMemory(), handsObserved: 7, picks: 3 },
  });

  // Server changed deckStyle to classic, gained -10 rating, completed follow-suit, observed 1 more hand
  const server = makeSettings({
    deckStyle: 'classic',
    humanRating: 1190,
    completedLessons: ['deck-points', 'follow-suit'],
    playerMemory: { ...createEmptyPlayerMemory(), handsObserved: 6, picks: 2 },
  });

  const merged = mergeSettingsThreeWay(baseline, local, server, true);
  assert.ok(merged);
  assert.equal(merged.deckStyle, 'classic'); // keeps remote pref
  assert.equal(merged.humanRating, 1215); // 1190 + (1225 - 1200)
  assert.equal(merged.players[0].rating, 1215);
  assert.deepEqual(
    new Set(merged.completedLessons),
    new Set(['deck-points', 'trump-order', 'follow-suit']),
  );
  assert.equal(merged.playerMemory.handsObserved, 8); // 6 + (7 - 5)
  assert.equal(merged.playerMemory.picks, 3); // 2 + (3 - 2)

  // Server null must keep local settings (never wipe!)
  const keepLocal = mergeSettingsThreeWay(null, local, null);
  assert.equal(keepLocal?.humanRating, 1225);
});

test('mergeActiveMatchThreeWay selects newer savedAt and respects explicit clears', () => {
  const older = { matchId: 'm1', savedAt: 1000 } as unknown as ActiveMatchSnapshot;
  const newer = { matchId: 'm2', savedAt: 2000 } as unknown as ActiveMatchSnapshot;

  assert.equal(
    mergeActiveMatchThreeWay({ baseActiveMatchSavedAt: 1000, local: older, server: newer }),
    newer,
  );
  assert.equal(
    mergeActiveMatchThreeWay({ baseActiveMatchSavedAt: 1000, local: null, server: older }),
    null,
  );
  assert.equal(
    mergeActiveMatchThreeWay({ baseActiveMatchSavedAt: 1000, local: null, server: newer }),
    newer,
  );
  assert.equal(
    mergeActiveMatchThreeWay({ baseActiveMatchSavedAt: 1000, local: older, server: null }),
    null,
  );
  assert.equal(
    mergeActiveMatchThreeWay({ baseActiveMatchSavedAt: 1000, local: newer, server: null }),
    newer,
  );
});

test('shouldPushLocalOverEmptyServer self-heals legacy unsynced clients & validateSyncBaseline blocks pollution', () => {
  const emptyServer = makeRegisteredProfile('subheal1', 'Fritz', undefined, 100);
  const localSettings = makeSettings({ humanRating: 1295, completedLessons: ['deck-points'] });

  assert.equal(hasMeaningfulSettingsProgress(makeSettings()), false);
  assert.equal(hasMeaningfulSettingsProgress(localSettings), true);

  assert.equal(
    shouldPushLocalOverEmptyServer({
      localProfile: emptyServer,
      localSettings,
      localActiveMatch: null,
      serverProfile: emptyServer,
      serverSettings: null,
      serverActiveMatch: null,
    }),
    true,
  );

  // If server already has settings, don't override
  assert.equal(
    shouldPushLocalOverEmptyServer({
      localProfile: emptyServer,
      localSettings,
      localActiveMatch: null,
      serverProfile: emptyServer,
      serverSettings: makeSettings({ humanRating: 1310 }),
      serverActiveMatch: null,
    }),
    false,
  );

  const valid = createSyncBaseline({
    profile: emptyServer,
    settings: localSettings,
    activeMatch: null,
    updatedAt: 500,
    dirty: true,
  });
  const roundTripped = validateSyncBaseline(JSON.parse(JSON.stringify(valid)));
  assert.ok(roundTripped);
  assert.equal(roundTripped.dirty, true);
  assert.equal(roundTripped.humanRating, 1295);

  const poisoned = JSON.parse('{"version":1,"__proto__":{"evil":true}}');
  assert.equal(validateSyncBaseline(poisoned), null);

  // Full reconcileProfileConflict test preserves local renamed displayName & merged stats
  const localProfile = {
    ...emptyServer,
    displayName: 'Fritz Pro',
    stats: recordCareerHandResult(emptyServer.stats, 2, { trickPoints: 61, playedAt: 900 }),
  };
  const reconciled = reconcileProfileConflict({
    baseline: createSyncBaseline({
      profile: emptyServer,
      settings: makeSettings(),
      activeMatch: null,
      updatedAt: 100,
    }),
    localProfile,
    localSettings,
    localActiveMatch: null,
    serverProfile: emptyServer,
    serverSettings: null,
    serverActiveMatch: null,
  });
  assert.equal(reconciled.displayName, 'Fritz Pro');
  assert.equal(reconciled.stats.handsPlayed, 1);
  assert.equal(reconciled.settings?.humanRating, 1295);
});

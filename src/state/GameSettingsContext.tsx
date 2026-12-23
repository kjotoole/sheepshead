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
import { Dimensions } from 'react-native';
import { createDefaultPlayers, makePersonality } from '../engine/ai';
import { createPlayerFromBot, getBotById, normalizePlayerConfig } from '../engine/bots';
import {
  commitHandToPlayerMemory,
  createEmptyPlayerMemory,
  HandStyleObservation,
  PlayerHandHighlight,
  PlayerStyleMemory,
} from '../engine/playerMemory';
import { RuleReminderId } from '../engine/ruleReminders';
import { DEFAULT_HOUSE_RULES } from '../engine/rules';
import {
  AnimationSpeed,
  sanitizePlayerNameInput,
  SETTINGS_SCHEMA_VERSION,
  VALID_HUMAN_AVATAR_IDS,
  validatePersistedSettings,
} from '../engine/settingsValidation';
import {
  AIPersonality,
  AIPersonalityPreset,
  AvatarId,
  CoachAssistMode,
  DeckColorMode,
  DeckStyleId,
  Difficulty,
  GameState,
  HouseRules,
  PlayerConfig,
  PlayerCount,
} from '../engine/types';
import { configureSound, preloadCardSounds } from '../utils/sounds';
import { useAuth } from './AuthContext';

export type { AnimationSpeed };

export interface PersistedSettings {
  settingsVersion: number;
  rules: HouseRules;
  players: PlayerConfig[];
  deckStyle: DeckStyleId;
  deckStyleCustomized?: boolean;
  deckColorMode: DeckColorMode;
  showTips: boolean;
  coachMode: CoachAssistMode;
  showBotBanter: boolean;
  humanRating: number;
  humanAvatarId: AvatarId;
  passAndPlayHumanSeats: number[];
  passAndPlayHumanNames: Record<number, string>;
  passAndPlayHumanAvatars: Record<number, AvatarId>;
  showTrumpBadges: boolean;
  showPointBadges: boolean;
  soundEnabled: boolean;
  soundVolume: number; // 0..100
  animationSpeed: AnimationSpeed;
  autoAdvanceTricks: boolean;
  confirmSoloBury: boolean;
  showLeasterRules: boolean;
  disabledRuleReminders: RuleReminderId[];
  completedLessons: string[];
  playerMemory: PlayerStyleMemory;
}

function getDefaultDeckStyleForViewport(): DeckStyleId {
  const { width } = Dimensions.get('window');
  return width > 0 && width < 600 ? 'jumbo' : 'classic';
}

function createInitialSettings(): PersistedSettings {
  return {
    settingsVersion: SETTINGS_SCHEMA_VERSION,
    rules: DEFAULT_HOUSE_RULES,
    players: createDefaultPlayers(5, 'medium'),
    deckStyle: getDefaultDeckStyleForViewport(),
    deckStyleCustomized: false,
    deckColorMode: '4-color',
    showTips: true,
    coachMode: 'coach',
    showBotBanter: true,
    humanRating: 1200,
    humanAvatarId: 'human-classic',
    passAndPlayHumanSeats: [0, 1],
    passAndPlayHumanNames: {},
    passAndPlayHumanAvatars: {},
    showTrumpBadges: true,
    showPointBadges: true,
    soundEnabled: true,
    soundVolume: 80,
    animationSpeed: 'normal',
    autoAdvanceTricks: true,
    confirmSoloBury: true,
    showLeasterRules: true,
    disabledRuleReminders: [],
    completedLessons: [],
    playerMemory: createEmptyPlayerMemory(),
  };
}

interface GameSettingsContextValue {
  settings: PersistedSettings;
  hydrated: boolean;
  updateRules: (patch: Partial<HouseRules>) => void;
  setPlayerCount: (count: PlayerCount) => void;
  setDeckStyle: (style: DeckStyleId) => void;
  setDeckColorMode: (mode: DeckColorMode) => void;
  toggleDeckColorMode: () => void;
  toggleTips: () => void;
  setShowTips: (val: boolean) => void;
  setCoachMode: (mode: CoachAssistMode) => void;
  setShowBotBanter: (val: boolean) => void;
  toggleBotBanter: () => void;
  setHumanAvatarId: (avatarId: AvatarId) => void;
  assignBotToSeat: (seat: number, botId: string) => void;
  recordHumanHandResult: (seatDelta: number, avgOpponentRating: number) => {
    before: number;
    after: number;
    delta: number;
  };
  setPassAndPlayHumanSeats: (seats: number[]) => void;
  setPassAndPlayHumanName: (seat: number, name: string) => void;
  setPassAndPlayHumanAvatar: (seat: number, avatarId: AvatarId) => void;
  setShowTrumpBadges: (val: boolean) => void;
  setShowPointBadges: (val: boolean) => void;
  toggleSound: () => void;
  setSoundEnabled: (val: boolean) => void;
  setSoundVolume: (vol: number) => void;
  setAnimationSpeed: (speed: AnimationSpeed) => void;
  setAutoAdvanceTricks: (val: boolean) => void;
  toggleAutoAdvanceTricks: () => void;
  setConfirmSoloBury: (val: boolean) => void;
  setShowLeasterRules: (val: boolean) => void;
  setRuleReminderEnabled: (id: RuleReminderId, enabled: boolean) => void;
  resetRuleReminders: () => void;
  setAllCpuDifficulty: (difficulty: Difficulty) => void;
  updatePlayerPersonality: (seat: number, patch: Partial<AIPersonality>) => void;
  applyPlayerPreset: (seat: number, preset: Exclude<AIPersonalityPreset, 'custom'>) => void;
  updatePlayerName: (seat: number, name: string) => void;
  markLessonCompleted: (lessonId: string) => void;
  recordHandMemory: (
    obs: HandStyleObservation,
    endState: GameState,
  ) => PlayerHandHighlight | null;
  resetPlayerMemory: () => void;
  resetDefaults: () => void;
}

const GameSettingsContext = createContext<GameSettingsContextValue | null>(null);

function syncHumanMetadata(
  players: PlayerConfig[],
  humanRating: number,
  humanAvatarId: AvatarId,
): PlayerConfig[] {
  return players.map((p, idx) => {
    const norm = normalizePlayerConfig({ ...p, seat: idx });
    if (idx === 0 && norm.isHuman) {
      return {
        ...norm,
        rating: humanRating,
        avatarId: humanAvatarId,
      };
    }
    return norm;
  });
}

function applyPlayerCountChange(prev: PersistedSettings, count: PlayerCount): PersistedSettings {
  if (prev.rules.playerCount === count && prev.players.length === count) return prev;
  const defaults = createDefaultPlayers(
    count,
    prev.players[1]?.personality.difficulty ?? 'medium',
  );
  const merged = defaults.map((def, idx) =>
    prev.players[idx] ? { ...prev.players[idx], seat: idx } : def,
  );
  const players = syncHumanMetadata(merged, prev.humanRating, prev.humanAvatarId);
  const filteredSeats = prev.passAndPlayHumanSeats.filter((s) => s < count);
  const passAndPlayHumanSeats = filteredSeats.length >= 2 ? filteredSeats : [0, 1];
  const passAndPlayHumanNames: Record<number, string> = {};
  for (const [k, v] of Object.entries(prev.passAndPlayHumanNames)) {
    const seat = Number(k);
    if (Number.isInteger(seat) && seat >= 0 && seat < count) {
      passAndPlayHumanNames[seat] = v;
    }
  }
  const passAndPlayHumanAvatars: Record<number, AvatarId> = {};
  for (const [k, v] of Object.entries(prev.passAndPlayHumanAvatars)) {
    const seat = Number(k);
    if (Number.isInteger(seat) && seat >= 0 && seat < count) {
      passAndPlayHumanAvatars[seat] = v;
    }
  }
  return {
    ...prev,
    rules: { ...prev.rules, playerCount: count },
    players,
    passAndPlayHumanSeats,
    passAndPlayHumanNames,
    passAndPlayHumanAvatars,
  };
}

export function GameSettingsProvider({ children }: { children: React.ReactNode }) {
  const {
    storageKeys,
    hydrated: authHydrated,
    isGuest,
    activeProfile,
    registerSettingsSync,
    scheduleCloudSync,
  } = useAuth();
  const storageKey = storageKeys.settingsKey;
  const storageKeyRef = useRef(storageKey);
  const activeDisplayNameRef = useRef(activeProfile.displayName);
  const localRevisionRef = useRef(0);
  const [settings, setSettings] = useState<PersistedSettings>(() => createInitialSettings());
  const settingsRef = useRef<PersistedSettings>(settings);
  const [hydratedKey, setHydratedKey] = useState<string | null>(null);
  const hydrated = authHydrated && hydratedKey === storageKey;

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    storageKeyRef.current = storageKey;
  }, [storageKey]);

  useEffect(() => {
    activeDisplayNameRef.current = activeProfile.displayName;
  }, [activeProfile.displayName]);

  useEffect(() => {
    if (!authHydrated) return;
    let active = true;
    const keyToLoad = storageKey;
    const startRev = localRevisionRef.current;
    AsyncStorage.getItem(keyToLoad)
      .then((raw) => {
        if (!active || localRevisionRef.current !== startRev) return;
        const fallbackInitial = createInitialSettings();
        if (!raw) {
          // Seed registered profile Seat 0 display name from profile if fresh
          const seeded = !isGuest
            ? {
                ...fallbackInitial,
                players: fallbackInitial.players.map((p) =>
                  p.seat === 0 && p.isHuman
                    ? { ...p, name: activeDisplayNameRef.current }
                    : p,
                ),
              }
            : fallbackInitial;
          settingsRef.current = seeded;
          setSettings(seeded);
          return;
        }
        try {
          const parsed: unknown = JSON.parse(raw);
          const validated = validatePersistedSettings(parsed);
          if (!validated) {
            AsyncStorage.removeItem(keyToLoad).catch(() => {});
            settingsRef.current = fallbackInitial;
            setSettings(fallbackInitial);
            return;
          }
          const viewportDefaultDeck = getDefaultDeckStyleForViewport();
          const shouldPromoteMobileJumbo =
            viewportDefaultDeck === 'jumbo' &&
            !validated.deckStyleCustomized &&
            validated.deckStyle === 'classic';
          const synced: PersistedSettings = {
            ...validated,
            deckStyle: shouldPromoteMobileJumbo ? 'jumbo' : validated.deckStyle,
            players: syncHumanMetadata(
              validated.players,
              validated.humanRating,
              validated.humanAvatarId,
            ),
          };
          settingsRef.current = synced;
          setSettings(synced);
          if (shouldPromoteMobileJumbo) {
            AsyncStorage.setItem(keyToLoad, JSON.stringify(synced)).catch(() => {});
          }
        } catch {
          AsyncStorage.removeItem(keyToLoad).catch(() => {});
          settingsRef.current = fallbackInitial;
          setSettings(fallbackInitial);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setHydratedKey(keyToLoad);
      });
    return () => {
      active = false;
    };
  }, [authHydrated, isGuest, storageKey]);

  useEffect(() => {
    return registerSettingsSync({
      getSnapshot: () => settingsRef.current,
      applySnapshot: (raw) => {
        const validated = validatePersistedSettings(raw);
        if (!validated) return;
        const synced: PersistedSettings = {
          ...validated,
          players: syncHumanMetadata(
            validated.players,
            validated.humanRating,
            validated.humanAvatarId,
          ),
        };
        localRevisionRef.current += 1;
        settingsRef.current = synced;
        setSettings(synced);
      },
    });
  }, [registerSettingsSync]);

  const persist = useCallback(
    (updater: (prev: PersistedSettings) => PersistedSettings) => {
      localRevisionRef.current += 1;
      const next = updater(settingsRef.current);
      settingsRef.current = next;
      setSettings(next);
      AsyncStorage.setItem(storageKeyRef.current, JSON.stringify(next)).catch(() => {});
      scheduleCloudSync();
    },
    [scheduleCloudSync],
  );

  const setPlayerCount = useCallback(
    (count: PlayerCount) => {
      persist((prev) => applyPlayerCountChange(prev, count));
    },
    [persist],
  );

  const updateRules = useCallback(
    (patch: Partial<HouseRules>) => {
      persist((prev) => {
        const base =
          patch.playerCount && (patch.playerCount === 3 || patch.playerCount === 5)
            ? applyPlayerCountChange(prev, patch.playerCount)
            : prev;
        return {
          ...base,
          rules: { ...base.rules, ...patch },
        };
      });
    },
    [persist],
  );

  const setDeckStyle = useCallback(
    (deckStyle: DeckStyleId) =>
      persist((prev) => ({ ...prev, deckStyle, deckStyleCustomized: true })),
    [persist],
  );

  const setDeckColorMode = useCallback(
    (deckColorMode: DeckColorMode) => persist((prev) => ({ ...prev, deckColorMode })),
    [persist],
  );

  const toggleDeckColorMode = useCallback(
    () =>
      persist((prev) => ({
        ...prev,
        deckColorMode: prev.deckColorMode === '4-color' ? '2-color' : '4-color',
      })),
    [persist],
  );

  const setCoachMode = useCallback(
    (coachMode: CoachAssistMode) =>
      persist((prev) => ({
        ...prev,
        coachMode,
        showTips: coachMode === 'coach',
      })),
    [persist],
  );

  const toggleTips = useCallback(
    () =>
      persist((prev) => {
        const nextMode: CoachAssistMode =
          prev.coachMode === 'coach'
            ? 'hints'
            : prev.coachMode === 'hints'
              ? 'challenge'
              : 'coach';
        return {
          ...prev,
          coachMode: nextMode,
          showTips: nextMode === 'coach',
        };
      }),
    [persist],
  );

  const setShowTips = useCallback(
    (showTips: boolean) =>
      persist((prev) => ({
        ...prev,
        showTips,
        coachMode: showTips ? 'coach' : 'challenge',
      })),
    [persist],
  );

  const setShowBotBanter = useCallback(
    (showBotBanter: boolean) => persist((prev) => ({ ...prev, showBotBanter })),
    [persist],
  );

  const toggleBotBanter = useCallback(
    () => persist((prev) => ({ ...prev, showBotBanter: !prev.showBotBanter })),
    [persist],
  );

  const setHumanAvatarId = useCallback(
    (humanAvatarId: AvatarId) => {
      if (!VALID_HUMAN_AVATAR_IDS.has(humanAvatarId)) return;
      persist((prev) => ({
        ...prev,
        humanAvatarId,
        players: syncHumanMetadata(prev.players, prev.humanRating, humanAvatarId),
      }));
    },
    [persist],
  );

  const assignBotToSeat = useCallback(
    (seat: number, botId: string) => {
      const bot = getBotById(botId);
      if (!bot) return;
      persist((prev) => ({
        ...prev,
        players: prev.players.map((p) =>
          p.seat === seat && !p.isHuman ? createPlayerFromBot(seat, bot) : p,
        ),
      }));
    },
    [persist],
  );

  const recordHumanHandResult = useCallback(
    (seatDelta: number, avgOpponentRating: number) => {
      const before = settingsRef.current.humanRating;
      if (!Number.isFinite(seatDelta) || seatDelta === 0) {
        return { before, after: before, delta: 0 };
      }
      const safeOpp = Number.isFinite(avgOpponentRating) ? avgOpponentRating : 1200;
      const expected = 1 / (1 + Math.pow(10, (safeOpp - before) / 400));
      const actual = seatDelta > 0 ? 1 : 0;
      const kFactor = 20;
      const rawDelta = Math.round(kFactor * (actual - expected));
      const clampedDelta =
        seatDelta > 0
          ? Math.max(4, Math.min(18, rawDelta))
          : -Math.max(4, Math.min(18, Math.abs(rawDelta)));
      const after = Math.max(400, Math.min(2600, before + clampedDelta));
      const finalDelta = after - before;

      persist((prev) => {
        const nextRating = Math.max(400, Math.min(2600, prev.humanRating + clampedDelta));
        return {
          ...prev,
          humanRating: nextRating,
          players: syncHumanMetadata(prev.players, nextRating, prev.humanAvatarId),
        };
      });

      return { before, after, delta: finalDelta };
    },
    [persist],
  );

  const setPassAndPlayHumanSeats = useCallback(
    (seats: number[]) =>
      persist((prev) => {
        const clean = Array.from(
          new Set(seats.filter((s) => Number.isInteger(s) && s >= 0 && s < prev.rules.playerCount)),
        ).sort((a, b) => a - b);
        return {
          ...prev,
          passAndPlayHumanSeats: clean.length >= 1 ? clean : [0],
        };
      }),
    [persist],
  );

  const setPassAndPlayHumanName = useCallback(
    (seat: number, name: string) =>
      persist((prev) => {
        if (!Number.isInteger(seat) || seat < 0 || seat >= prev.rules.playerCount) return prev;
        const clean = sanitizePlayerNameInput(name);
        if (seat === 0) {
          return {
            ...prev,
            players: prev.players.map((p) => (p.seat === 0 ? { ...p, name: clean } : p)),
            passAndPlayHumanNames: { ...prev.passAndPlayHumanNames, 0: clean },
          };
        }
        return {
          ...prev,
          passAndPlayHumanNames: { ...prev.passAndPlayHumanNames, [seat]: clean },
        };
      }),
    [persist],
  );

  const setPassAndPlayHumanAvatar = useCallback(
    (seat: number, avatarId: AvatarId) => {
      if (!VALID_HUMAN_AVATAR_IDS.has(avatarId)) return;
      persist((prev) => {
        if (!Number.isInteger(seat) || seat < 0 || seat >= prev.rules.playerCount) return prev;
        if (seat === 0) {
          return {
            ...prev,
            humanAvatarId: avatarId,
            players: syncHumanMetadata(prev.players, prev.humanRating, avatarId),
            passAndPlayHumanAvatars: { ...prev.passAndPlayHumanAvatars, 0: avatarId },
          };
        }
        return {
          ...prev,
          passAndPlayHumanAvatars: { ...prev.passAndPlayHumanAvatars, [seat]: avatarId },
        };
      });
    },
    [persist],
  );

  const setShowTrumpBadges = useCallback(
    (showTrumpBadges: boolean) => persist((prev) => ({ ...prev, showTrumpBadges })),
    [persist],
  );

  const setShowPointBadges = useCallback(
    (showPointBadges: boolean) => persist((prev) => ({ ...prev, showPointBadges })),
    [persist],
  );

  const toggleSound = useCallback(
    () => persist((prev) => ({ ...prev, soundEnabled: !prev.soundEnabled })),
    [persist],
  );

  const setSoundEnabled = useCallback(
    (soundEnabled: boolean) => persist((prev) => ({ ...prev, soundEnabled })),
    [persist],
  );

  const setSoundVolume = useCallback(
    (soundVolume: number) =>
      persist((prev) => ({
        ...prev,
        soundVolume: Number.isFinite(soundVolume)
          ? Math.max(0, Math.min(100, Math.round(soundVolume)))
          : prev.soundVolume,
      })),
    [persist],
  );

  useEffect(() => {
    configureSound({
      enabled: settings.soundEnabled,
      volume: settings.soundVolume / 100,
    });
    if (settings.soundEnabled) {
      preloadCardSounds();
    }
  }, [settings.soundEnabled, settings.soundVolume]);

  const setAnimationSpeed = useCallback(
    (animationSpeed: AnimationSpeed) => persist((prev) => ({ ...prev, animationSpeed })),
    [persist],
  );

  const setAutoAdvanceTricks = useCallback(
    (autoAdvanceTricks: boolean) => persist((prev) => ({ ...prev, autoAdvanceTricks })),
    [persist],
  );

  const toggleAutoAdvanceTricks = useCallback(
    () => persist((prev) => ({ ...prev, autoAdvanceTricks: !prev.autoAdvanceTricks })),
    [persist],
  );

  const setConfirmSoloBury = useCallback(
    (confirmSoloBury: boolean) => persist((prev) => ({ ...prev, confirmSoloBury })),
    [persist],
  );

  const setRuleReminderEnabled = useCallback(
    (id: RuleReminderId, enabled: boolean) =>
      persist((prev) => {
        const nextSet = new Set<RuleReminderId>(prev.disabledRuleReminders);
        if (enabled) {
          nextSet.delete(id);
        } else {
          nextSet.add(id);
        }
        const disabledRuleReminders = Array.from(nextSet);
        return {
          ...prev,
          disabledRuleReminders,
          showLeasterRules: !nextSet.has('leaster'),
        };
      }),
    [persist],
  );

  const setShowLeasterRules = useCallback(
    (showLeasterRules: boolean) => setRuleReminderEnabled('leaster', showLeasterRules),
    [setRuleReminderEnabled],
  );

  const resetRuleReminders = useCallback(
    () =>
      persist((prev) => ({
        ...prev,
        disabledRuleReminders: [],
        showLeasterRules: true,
      })),
    [persist],
  );

  const setAllCpuDifficulty = useCallback(
    (difficulty: Difficulty) =>
      persist((prev) => ({
        ...prev,
        players: prev.players.map((p) => {
          if (p.isHuman) return p;
          const nextRating =
            difficulty === 'easy'
              ? Math.min(p.rating ?? 650, 750)
              : difficulty === 'hard'
                ? Math.max(p.rating ?? 1850, 1800)
                : 1250;
          return {
            ...p,
            rating: nextRating,
            personality: { ...p.personality, difficulty },
          };
        }),
      })),
    [persist],
  );

  const updatePlayerPersonality = useCallback(
    (seat: number, patch: Partial<AIPersonality>) =>
      persist((prev) => ({
        ...prev,
        players: prev.players.map((p) => {
          if (p.seat !== seat) return p;
          const clampTrait = (v: number | undefined, fb: number) =>
            typeof v === 'number' && Number.isFinite(v)
              ? Math.max(0, Math.min(100, Math.round(v)))
              : fb;
          const nextPers: AIPersonality = {
            ...p.personality,
            ...patch,
            riskAppetite: clampTrait(patch.riskAppetite, p.personality.riskAppetite),
            goAloneTendency: clampTrait(patch.goAloneTendency, p.personality.goAloneTendency),
            schmearAggression: clampTrait(patch.schmearAggression, p.personality.schmearAggression),
            trumpAggression: clampTrait(patch.trumpAggression, p.personality.trumpAggression),
            preset: patch.preset ?? 'custom',
          };
          return { ...p, personality: nextPers };
        }),
      })),
    [persist],
  );

  const applyPlayerPreset = useCallback(
    (seat: number, preset: Exclude<AIPersonalityPreset, 'custom'>) =>
      persist((prev) => ({
        ...prev,
        players: prev.players.map((p) =>
          p.seat === seat
            ? { ...p, personality: makePersonality(preset, p.personality.difficulty) }
            : p,
        ),
      })),
    [persist],
  );

  const updatePlayerName = useCallback(
    (seat: number, name: string) => {
      const clean = sanitizePlayerNameInput(name);
      persist((prev) => ({
        ...prev,
        players: prev.players.map((p) => (p.seat === seat ? { ...p, name: clean } : p)),
        ...(seat === 0
          ? { passAndPlayHumanNames: { ...prev.passAndPlayHumanNames, 0: clean } }
          : {}),
      }));
    },
    [persist],
  );

  const markLessonCompleted = useCallback(
    (lessonId: string) =>
      persist((prev) =>
        prev.completedLessons.includes(lessonId)
          ? prev
          : { ...prev, completedLessons: [...prev.completedLessons, lessonId] },
      ),
    [persist],
  );

  const recordHandMemory = useCallback(
    (obs: HandStyleObservation, endState: GameState): PlayerHandHighlight | null => {
      const { next, highlight } = commitHandToPlayerMemory(
        settingsRef.current.playerMemory,
        obs,
        endState,
      );
      if (next !== settingsRef.current.playerMemory) {
        persist((prev) => ({
          ...prev,
          playerMemory: commitHandToPlayerMemory(prev.playerMemory, obs, endState).next,
        }));
      }
      return highlight;
    },
    [persist],
  );

  const resetPlayerMemory = useCallback(() => {
    persist((prev) => ({ ...prev, playerMemory: createEmptyPlayerMemory() }));
  }, [persist]);

  const resetDefaults = useCallback(() => {
    persist(() => createInitialSettings());
  }, [persist]);

  const value = useMemo<GameSettingsContextValue>(
    () => ({
      settings,
      hydrated,
      updateRules,
      setPlayerCount,
      setDeckStyle,
      setDeckColorMode,
      toggleDeckColorMode,
      toggleTips,
      setShowTips,
      setCoachMode,
      setShowBotBanter,
      toggleBotBanter,
      setHumanAvatarId,
      assignBotToSeat,
      recordHumanHandResult,
      setPassAndPlayHumanSeats,
      setPassAndPlayHumanName,
      setPassAndPlayHumanAvatar,
      setShowTrumpBadges,
      setShowPointBadges,
      toggleSound,
      setSoundEnabled,
      setSoundVolume,
      setAnimationSpeed,
      setAutoAdvanceTricks,
      toggleAutoAdvanceTricks,
      setConfirmSoloBury,
      setShowLeasterRules,
      setRuleReminderEnabled,
      resetRuleReminders,
      setAllCpuDifficulty,
      updatePlayerPersonality,
      applyPlayerPreset,
      updatePlayerName,
      markLessonCompleted,
      recordHandMemory,
      resetPlayerMemory,
      resetDefaults,
    }),
    [
      settings,
      hydrated,
      updateRules,
      setPlayerCount,
      setDeckStyle,
      setDeckColorMode,
      toggleDeckColorMode,
      toggleTips,
      setShowTips,
      setCoachMode,
      setShowBotBanter,
      toggleBotBanter,
      setHumanAvatarId,
      assignBotToSeat,
      recordHumanHandResult,
      setPassAndPlayHumanSeats,
      setPassAndPlayHumanName,
      setPassAndPlayHumanAvatar,
      setShowTrumpBadges,
      setShowPointBadges,
      toggleSound,
      setSoundEnabled,
      setSoundVolume,
      setAnimationSpeed,
      setAutoAdvanceTricks,
      toggleAutoAdvanceTricks,
      setConfirmSoloBury,
      setShowLeasterRules,
      setRuleReminderEnabled,
      resetRuleReminders,
      setAllCpuDifficulty,
      updatePlayerPersonality,
      applyPlayerPreset,
      updatePlayerName,
      markLessonCompleted,
      recordHandMemory,
      resetPlayerMemory,
      resetDefaults,
    ],
  );

  return (
    <GameSettingsContext.Provider value={value}>
      {children}
    </GameSettingsContext.Provider>
  );
}

export function useGameSettings(): GameSettingsContextValue {
  const ctx = useContext(GameSettingsContext);
  if (!ctx) {
    throw new Error('useGameSettings must be used inside GameSettingsProvider');
  }
  return ctx;
}

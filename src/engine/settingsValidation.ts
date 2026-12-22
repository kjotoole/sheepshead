import { createDefaultPlayers } from './ai';
import { getBotById } from './bots';
import {
  createEmptyPlayerMemory,
  PlayerStyleMemory,
  sanitizePlayerStyleMemory,
} from './playerMemory';
import { RuleReminderId, sanitizeRuleReminderIds } from './ruleReminders';
import { DEFAULT_HOUSE_RULES } from './rules';
import {
  AIPersonality,
  AIPersonalityPreset,
  AvatarId,
  CoachAssistMode,
  DeckColorMode,
  DeckStyleId,
  Difficulty,
  HouseRules,
  PlayerConfig,
  PlayerCount,
} from './types';

export type AnimationSpeed = 'fast' | 'normal' | 'relaxed';

/**
 * Schema version for persisted settings.
 * v2 changed the default for `autoAdvanceTricks` from `false` (manual click) to `true` (auto-advance).
 */
export const SETTINGS_SCHEMA_VERSION = 2;

export interface ValidatedSettings {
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
  soundVolume: number;
  animationSpeed: AnimationSpeed;
  autoAdvanceTricks: boolean;
  confirmSoloBury: boolean;
  showLeasterRules: boolean;
  disabledRuleReminders: RuleReminderId[];
  completedLessons: string[];
  playerMemory: PlayerStyleMemory;
}

export const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const VALID_AVATAR_IDS = new Set<AvatarId>([
  'human-classic',
  'human-cap',
  'human-glasses',
  'human-crown',
  'coach',
  'bot-fritz',
  'bot-merlin',
  'bot-klara',
  'bot-danny',
  'bot-otto',
  'bot-greta',
  'bot-loren',
  'bot-heidi',
  'bot-tim',
  'bot-karl',
  'bot-liesl',
]);

export const VALID_HUMAN_AVATAR_IDS = new Set<AvatarId>([
  'human-classic',
  'human-cap',
  'human-glasses',
  'human-crown',
]);

const VALID_DECK_STYLES = new Set<DeckStyleId>(['classic', 'heritage', 'modern', 'jumbo']);
const VALID_COACH_MODES = new Set<CoachAssistMode>(['coach', 'hints', 'challenge']);
const VALID_ANIM_SPEEDS = new Set<AnimationSpeed>(['fast', 'normal', 'relaxed']);
const VALID_DIFFICULTIES = new Set<Difficulty>(['easy', 'medium', 'hard']);
const VALID_PRESETS = new Set<AIPersonalityPreset>([
  'maverick',
  'bold',
  'balanced',
  'cautious',
  'rock',
  'custom',
]);
const VALID_LESSON_IDS = new Set<string>([
  'deck-points',
  'trump-order',
  'follow-suit',
  'pick-bury-call',
  'schmear-scoring',
]);

// Strip ASCII C0/C1 control characters and Unicode bidi override / zero-width spoofing marks
const UNSAFE_NAME_CHARS =
  /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

export const MAX_PLAYER_NAME_LENGTH = 16;

export function isPlainObject(val: unknown): val is Record<string, unknown> {
  if (typeof val !== 'object' || val === null || Array.isArray(val)) return false;
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

export function sanitizePlayerName(raw: unknown, fallback = 'Player'): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(UNSAFE_NAME_CHARS, '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, MAX_PLAYER_NAME_LENGTH);
}

/** Light sanitizer for live TextInput typing (preserves spaces inside multi-word names). */
export function sanitizePlayerNameInput(raw: string): string {
  return raw.replace(UNSAFE_NAME_CHARS, '').slice(0, MAX_PLAYER_NAME_LENGTH);
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, Math.round(val)));
}

export function sanitizePersonality(raw: unknown, fallback: AIPersonality): AIPersonality {
  if (!isPlainObject(raw)) return { ...fallback };
  const preset =
    typeof raw.preset === 'string' && VALID_PRESETS.has(raw.preset as AIPersonalityPreset)
      ? (raw.preset as AIPersonalityPreset)
      : fallback.preset;
  const difficulty =
    typeof raw.difficulty === 'string' && VALID_DIFFICULTIES.has(raw.difficulty as Difficulty)
      ? (raw.difficulty as Difficulty)
      : fallback.difficulty;
  return {
    preset,
    difficulty,
    riskAppetite: clampInt(raw.riskAppetite, 0, 100, fallback.riskAppetite),
    goAloneTendency: clampInt(raw.goAloneTendency, 0, 100, fallback.goAloneTendency),
    schmearAggression: clampInt(raw.schmearAggression, 0, 100, fallback.schmearAggression),
    trumpAggression: clampInt(raw.trumpAggression, 0, 100, fallback.trumpAggression),
  };
}

export function sanitizeHouseRules(
  raw: unknown,
  fallback: HouseRules = DEFAULT_HOUSE_RULES,
): HouseRules {
  if (!isPlainObject(raw)) return { ...fallback };
  const playerCount: PlayerCount = raw.playerCount === 3 ? 3 : raw.playerCount === 5 ? 5 : fallback.playerCount;
  const partnerRule =
    raw.partnerRule === 'jack-of-diamonds' || raw.partnerRule === 'called-ace'
      ? raw.partnerRule
      : fallback.partnerRule;
  const allPassRule =
    raw.allPassRule === 'doublers' || raw.allPassRule === 'leasters'
      ? raw.allPassRule
      : fallback.allPassRule;
  return {
    playerCount,
    partnerRule,
    allPassRule,
    allowCracking: typeof raw.allowCracking === 'boolean' ? raw.allowCracking : fallback.allowCracking,
    allowCallTen: typeof raw.allowCallTen === 'boolean' ? raw.allowCallTen : fallback.allowCallTen,
    allowUnknown: typeof raw.allowUnknown === 'boolean' ? raw.allowUnknown : fallback.allowUnknown,
    schneiderBonus: typeof raw.schneiderBonus === 'boolean' ? raw.schneiderBonus : fallback.schneiderBonus,
    noTrickerBonus: typeof raw.noTrickerBonus === 'boolean' ? raw.noTrickerBonus : fallback.noTrickerBonus,
    doubleOnTheBump:
      typeof raw.doubleOnTheBump === 'boolean' ? raw.doubleOnTheBump : fallback.doubleOnTheBump,
  };
}

export function sanitizePlayerConfig(
  raw: unknown,
  seat: number,
  fallback: PlayerConfig,
): PlayerConfig {
  if (!isPlainObject(raw)) return { ...fallback, seat };
  const isHuman = typeof raw.isHuman === 'boolean' ? raw.isHuman : fallback.isHuman;
  const rawAvatar = typeof raw.avatarId === 'string' ? raw.avatarId : undefined;
  const avatarId =
    rawAvatar && VALID_AVATAR_IDS.has(rawAvatar as AvatarId)
      ? (rawAvatar as AvatarId)
      : fallback.avatarId;
  const rawBotId = typeof raw.botId === 'string' ? raw.botId : undefined;
  const matchedBot = !isHuman && rawBotId ? getBotById(rawBotId) : undefined;
  const rating = clampInt(raw.rating, 400, 2600, matchedBot?.rating ?? fallback.rating ?? 1200);
  const name = sanitizePlayerName(raw.name, matchedBot?.name ?? fallback.name);
  const region =
    typeof raw.region === 'string' ? raw.region.replace(UNSAFE_NAME_CHARS, '').trim().slice(0, 8) : fallback.region;
  const bio =
    typeof raw.bio === 'string' ? raw.bio.replace(UNSAFE_NAME_CHARS, '').trim().slice(0, 240) : fallback.bio;
  const avatar =
    typeof raw.avatar === 'string'
      ? raw.avatar.replace(UNSAFE_NAME_CHARS, '').trim().slice(0, 4) || fallback.avatar
      : fallback.avatar;
  const id =
    typeof raw.id === 'string' && /^[A-Za-z0-9_-]{1,48}$/.test(raw.id)
      ? raw.id
      : fallback.id;

  return {
    ...fallback,
    seat,
    id,
    name,
    isHuman,
    seatType: isHuman ? 'local-human' : 'bot',
    botId: !isHuman ? (matchedBot?.id ?? (rawBotId && /^[a-z0-9_-]{1,24}$/i.test(rawBotId) ? rawBotId : fallback.botId)) : undefined,
    avatar,
    avatarId,
    rating,
    region,
    bio,
    connectionStatus: 'connected',
    personality: sanitizePersonality(raw.personality, fallback.personality),
  };
}

function sanitizeHumanNamesMap(raw: unknown, playerCount: PlayerCount): Record<number, string> {
  const out: Record<number, string> = {};
  if (!isPlainObject(raw)) return out;
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    const seat = Number(key);
    if (!Number.isInteger(seat) || seat < 0 || seat >= playerCount) continue;
    const val = sanitizePlayerName(raw[key], '');
    if (val) out[seat] = val;
  }
  return out;
}

function sanitizeHumanAvatarsMap(raw: unknown, playerCount: PlayerCount): Record<number, AvatarId> {
  const out: Record<number, AvatarId> = {};
  if (!isPlainObject(raw)) return out;
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    const seat = Number(key);
    if (!Number.isInteger(seat) || seat < 0 || seat >= playerCount) continue;
    const val = raw[key];
    if (typeof val === 'string' && VALID_HUMAN_AVATAR_IDS.has(val as AvatarId)) {
      out[seat] = val as AvatarId;
    }
  }
  return out;
}

/**
 * Strictly validates and sanitizes a persisted settings payload loaded from storage.
 * Rejects prototype-pollution keys, invalid enums, out-of-range numbers, and malformed player records.
 */
export function validatePersistedSettings(raw: unknown): ValidatedSettings | null {
  if (!isPlainObject(raw)) return null;

  const rules = sanitizeHouseRules(raw.rules, DEFAULT_HOUSE_RULES);
  const expectedCount = rules.playerCount;
  const defaultPlayers = createDefaultPlayers(expectedCount, 'medium');

  const humanRating = clampInt(raw.humanRating, 400, 2600, 1200);
  const humanAvatarId: AvatarId =
    typeof raw.humanAvatarId === 'string' && VALID_HUMAN_AVATAR_IDS.has(raw.humanAvatarId as AvatarId)
      ? (raw.humanAvatarId as AvatarId)
      : 'human-classic';

  let players: PlayerConfig[];
  if (Array.isArray(raw.players) && raw.players.length === expectedCount) {
    players = raw.players.map((entry, idx) =>
      sanitizePlayerConfig(entry, idx, defaultPlayers[idx]),
    );
  } else {
    players = defaultPlayers;
  }

  const deckStyle: DeckStyleId =
    typeof raw.deckStyle === 'string' && VALID_DECK_STYLES.has(raw.deckStyle as DeckStyleId)
      ? (raw.deckStyle as DeckStyleId)
      : 'classic';
  const deckStyleCustomized = raw.deckStyleCustomized === true;

  const deckColorMode: DeckColorMode = raw.deckColorMode === '2-color' ? '2-color' : '4-color';

  const showTipsRaw = typeof raw.showTips === 'boolean' ? raw.showTips : true;
  const coachMode: CoachAssistMode =
    typeof raw.coachMode === 'string' && VALID_COACH_MODES.has(raw.coachMode as CoachAssistMode)
      ? (raw.coachMode as CoachAssistMode)
      : showTipsRaw
        ? 'coach'
        : 'challenge';

  const animationSpeed: AnimationSpeed =
    typeof raw.animationSpeed === 'string' && VALID_ANIM_SPEEDS.has(raw.animationSpeed as AnimationSpeed)
      ? (raw.animationSpeed as AnimationSpeed)
      : 'normal';

  const rawPassSeats = Array.isArray(raw.passAndPlayHumanSeats)
    ? raw.passAndPlayHumanSeats.filter(
        (s): s is number =>
          typeof s === 'number' && Number.isInteger(s) && s >= 0 && s < expectedCount,
      )
    : [];
  const uniquePassSeats = Array.from(new Set(rawPassSeats)).sort((a, b) => a - b);
  const passAndPlayHumanSeats = uniquePassSeats.length >= 2 ? uniquePassSeats : [0, 1];

  const completedLessons = Array.isArray(raw.completedLessons)
    ? Array.from(
        new Set(
          raw.completedLessons.filter(
            (id): id is string => typeof id === 'string' && VALID_LESSON_IDS.has(id),
          ),
        ),
      )
    : [];

  const hasCurrentAutoAdvanceSchema = raw.settingsVersion === SETTINGS_SCHEMA_VERSION;
  const autoAdvanceTricks =
    hasCurrentAutoAdvanceSchema && typeof raw.autoAdvanceTricks === 'boolean'
      ? raw.autoAdvanceTricks
      : true;

  const rawShowLeaster =
    typeof raw.showLeasterRules === 'boolean' ? raw.showLeasterRules : true;
  const disabledSet = new Set<RuleReminderId>(
    sanitizeRuleReminderIds(raw.disabledRuleReminders),
  );
  if (!rawShowLeaster) {
    disabledSet.add('leaster');
  }
  const disabledRuleReminders = Array.from(disabledSet);
  const showLeasterRules = !disabledSet.has('leaster');

  return {
    settingsVersion: SETTINGS_SCHEMA_VERSION,
    rules,
    players,
    deckStyle,
    deckStyleCustomized,
    deckColorMode,
    showTips: coachMode === 'coach' ? true : showTipsRaw,
    coachMode,
    showBotBanter: typeof raw.showBotBanter === 'boolean' ? raw.showBotBanter : true,
    humanRating,
    humanAvatarId,
    passAndPlayHumanSeats,
    passAndPlayHumanNames: sanitizeHumanNamesMap(raw.passAndPlayHumanNames, expectedCount),
    passAndPlayHumanAvatars: sanitizeHumanAvatarsMap(raw.passAndPlayHumanAvatars, expectedCount),
    showTrumpBadges: typeof raw.showTrumpBadges === 'boolean' ? raw.showTrumpBadges : true,
    showPointBadges: typeof raw.showPointBadges === 'boolean' ? raw.showPointBadges : true,
    soundEnabled: typeof raw.soundEnabled === 'boolean' ? raw.soundEnabled : true,
    soundVolume: clampInt(raw.soundVolume, 0, 100, 80),
    animationSpeed,
    autoAdvanceTricks,
    confirmSoloBury: typeof raw.confirmSoloBury === 'boolean' ? raw.confirmSoloBury : true,
    showLeasterRules,
    disabledRuleReminders,
    completedLessons,
    playerMemory: raw.playerMemory
      ? sanitizePlayerStyleMemory(raw.playerMemory)
      : createEmptyPlayerMemory(),
  };
}

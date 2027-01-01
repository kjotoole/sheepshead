import { getCard, MASTER_DECK } from './cards';
import {
  InProgressHandTape,
  validateInProgressHandTape,
} from './handHistoryMeta';
import { disambiguatePlayers } from './playerNames';
import { FORBIDDEN_KEYS, isPlainObject, sanitizePlayerName } from './settingsValidation';
import {
  ActionLogEntry,
  AIPersonality,
  AIPersonalityPreset,
  AvatarId,
  BlitzRule,
  BlitzType,
  CalledCardInfo,
  Card,
  CardId,
  ConnectionStatus,
  Difficulty,
  EffectiveSuit,
  FailSuit,
  GamePhase,
  GameState,
  HandScoreBreakdown,
  HouseRules,
  MoveReviewEntry,
  MoveReviewMcStats,
  MoveReviewPlayContext,
  PlayedCard,
  PlayerConfig,
  SeatType,
  Trick,
} from './types';

export const ACTIVE_MATCH_SCHEMA_VERSION = 1 as const;
export const MAX_ACTIVE_MATCH_JSON_BYTES = 64 * 1024;

export type ActiveMatchMode = 'solo-bots';

export interface ActiveMatchSnapshot {
  version: typeof ACTIVE_MATCH_SCHEMA_VERSION;
  matchId: string;
  mode: ActiveMatchMode;
  localSeats: number[];
  viewerSeat: number;
  confirmedSeat?: number | null;
  state: GameState;
  handReviewEntries: MoveReviewEntry[];
  lastMoveReview: MoveReviewEntry | null;
  suspectsState: {
    handNumber: number;
    byViewer: Record<number, number[]>;
  };
  ratingChange: { before: number; after: number; delta: number } | null;
  handTape?: InProgressHandTape | null;
  savedAt: number;
}

export interface ActiveMatchSummary {
  mode: ActiveMatchMode;
  modeLabel: string;
  rulesSummary: string;
  handNumber: number;
  handLabel: string;
  phaseLabel: string;
  scoreSummary: string;
  isBetweenHands: boolean;
  hasProgress: boolean;
}

const VALID_GAME_PHASES = new Set<GamePhase>([
  'picking',
  'burying',
  'calling',
  'cracking',
  'playing',
  'trick-over',
  'hand-over',
]);

const VALID_CARD_IDS = new Set<string>(MASTER_DECK.map((c) => c.id));
const SAFE_MATCH_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

const VALID_FAIL_SUITS = new Set(['clubs', 'spades', 'hearts']);

function isValidCardObj(val: unknown): boolean {
  if (!isPlainObject(val)) return false;
  if (typeof val.id !== 'string' || !VALID_CARD_IDS.has(val.id)) return false;
  const canonical = getCard(val.id as CardId);
  return (
    val.suit === canonical.suit &&
    val.rank === canonical.rank &&
    val.isTrump === canonical.isTrump &&
    val.trumpOrder === canonical.trumpOrder &&
    val.failOrder === canonical.failOrder &&
    val.points === canonical.points &&
    val.effectiveSuit === canonical.effectiveSuit
  );
}

function isValidReviewEntryObj(entry: unknown): boolean {
  return (
    isPlainObject(entry) &&
    typeof entry.id === 'string' &&
    typeof entry.playerActionLabel === 'string' &&
    typeof entry.bestActionLabel === 'string' &&
    typeof entry.coachComment === 'string' &&
    (entry.classification === 'best' ||
      entry.classification === 'good' ||
      entry.classification === 'mistake' ||
      entry.classification === 'blunder')
  );
}

function isValidCardArray(val: unknown, maxLen: number): boolean {
  return Array.isArray(val) && val.length <= maxLen && val.every(isValidCardObj);
}

function isValidPlayArray(val: unknown, playerCount: number): boolean {
  if (!Array.isArray(val) || val.length > playerCount) return false;
  return val.every(
    (p) =>
      isPlainObject(p) &&
      typeof p.seat === 'number' &&
      Number.isInteger(p.seat) &&
      p.seat >= 0 &&
      p.seat < playerCount &&
      isValidCardObj(p.card) &&
      (p.isCardUnder === undefined || typeof p.isCardUnder === 'boolean'),
  );
}

function isValidSeatIndex(val: unknown, playerCount: number): val is number {
  return typeof val === 'number' && Number.isInteger(val) && val >= 0 && val < playerCount;
}

function formatSignedScore(score: number): string {
  if (score > 0) return `+${score}`;
  return `${score}`;
}

/**
 * Runtime validator for persisted ActiveMatchSnapshot payloads loaded from storage.
 */
export function isValidActiveMatchSnapshot(raw: unknown): raw is ActiveMatchSnapshot {
  if (!isPlainObject(raw)) return false;
  if (raw.version !== ACTIVE_MATCH_SCHEMA_VERSION) return false;
  if (typeof raw.matchId !== 'string' || !SAFE_MATCH_ID_RE.test(raw.matchId)) return false;
  if (raw.mode !== 'solo-bots') return false;
  if (typeof raw.savedAt !== 'number' || !Number.isFinite(raw.savedAt) || raw.savedAt < 0) return false;

  if (!isPlainObject(raw.state)) return false;
  const state = raw.state;

  if (!isPlainObject(state.rules)) return false;
  const playerCount = state.rules.playerCount;
  if (playerCount !== 3 && playerCount !== 5) return false;
  if (state.rules.partnerRule !== 'called-ace' && state.rules.partnerRule !== 'jack-of-diamonds') return false;
  if (state.rules.allPassRule !== 'leasters' && state.rules.allPassRule !== 'doublers') return false;
  if (
    typeof state.rules.allowCracking !== 'boolean' ||
    typeof state.rules.allowCallTen !== 'boolean' ||
    (state.rules.allowUnknown !== undefined &&
      typeof state.rules.allowUnknown !== 'boolean') ||
    typeof state.rules.schneiderBonus !== 'boolean' ||
    typeof state.rules.noTrickerBonus !== 'boolean' ||
    (state.rules.doubleOnTheBump !== undefined &&
      typeof state.rules.doubleOnTheBump !== 'boolean') ||
    (state.rules.blitzRule !== undefined &&
      state.rules.blitzRule !== 'none' &&
      state.rules.blitzRule !== 'high-queens' &&
      state.rules.blitzRule !== 'both-queens') ||
    (state.rules.allowNoAceNoFaceNoTrump !== undefined &&
      typeof state.rules.allowNoAceNoFaceNoTrump !== 'boolean')
  ) {
    return false;
  }

  if (
    typeof state.handNumber !== 'number' ||
    !Number.isInteger(state.handNumber) ||
    state.handNumber < 1 ||
    state.handNumber > 100000
  ) {
    return false;
  }

  if (!isValidSeatIndex(state.dealerSeat, playerCount)) return false;
  if (!isValidSeatIndex(state.turnSeat, playerCount)) return false;
  if (
    typeof state.doublerMultiplier !== 'number' ||
    !Number.isInteger(state.doublerMultiplier) ||
    state.doublerMultiplier < 1 ||
    state.doublerMultiplier > 8
  ) {
    return false;
  }
  if (state.pickerSeat !== null && !isValidSeatIndex(state.pickerSeat, playerCount)) return false;
  if (state.partnerSeat !== null && !isValidSeatIndex(state.partnerSeat, playerCount)) return false;
  if (state.crackedBySeat !== null && !isValidSeatIndex(state.crackedBySeat, playerCount)) return false;
  if (
    state.blitzedBySeat !== undefined &&
    state.blitzedBySeat !== null &&
    !isValidSeatIndex(state.blitzedBySeat, playerCount)
  ) {
    return false;
  }
  if (
    state.blitzType !== undefined &&
    state.blitzType !== null &&
    state.blitzType !== 'high-queens' &&
    state.blitzType !== 'low-queens'
  ) {
    return false;
  }
  if (
    state.blitzCards !== undefined &&
    (!Array.isArray(state.blitzCards) ||
      state.blitzCards.length > 2 ||
      !state.blitzCards.every((id) => typeof id === 'string' && VALID_CARD_IDS.has(id)))
  ) {
    return false;
  }
  if (
    typeof state.partnerRevealed !== 'boolean' ||
    typeof state.goingAlone !== 'boolean' ||
    typeof state.isLeaster !== 'boolean' ||
    typeof state.calledSuitLed !== 'boolean' ||
    typeof state.recracked !== 'boolean'
  ) {
    return false;
  }

  if (typeof state.phase !== 'string' || !VALID_GAME_PHASES.has(state.phase as GamePhase)) {
    return false;
  }

  if (!Array.isArray(state.players) || state.players.length !== playerCount) return false;
  for (let i = 0; i < playerCount; i++) {
    const p = state.players[i];
    if (!isPlainObject(p) || typeof p.name !== 'string' || typeof p.isHuman !== 'boolean') {
      return false;
    }
    if (!isPlainObject(p.personality)) return false;
    const pers = p.personality as Record<string, unknown>;
    for (const numKey of [
      'riskAppetite',
      'goAloneTendency',
      'schmearAggression',
      'trumpAggression',
    ]) {
      if (
        pers[numKey] !== undefined &&
        (typeof pers[numKey] !== 'number' || !Number.isFinite(pers[numKey]))
      ) {
        return false;
      }
    }
  }

  if (!Array.isArray(state.hands) || state.hands.length !== playerCount) return false;
  const maxHand = playerCount === 5 ? 8 : 12;
  if (!state.hands.every((h) => isValidCardArray(h, maxHand))) return false;
  if (!isValidCardArray(state.blind, 2)) return false;
  if (!isValidCardArray(state.buried, 2)) return false;

  if (
    !Array.isArray(state.scores) ||
    state.scores.length !== playerCount ||
    !state.scores.every((s) => typeof s === 'number' && Number.isFinite(s) && Math.abs(s) <= 1_000_000)
  ) {
    return false;
  }
  if (
    !Array.isArray(state.trickPoints) ||
    state.trickPoints.length !== playerCount ||
    !state.trickPoints.every((s) => typeof s === 'number' && Number.isInteger(s) && s >= 0 && s <= 120)
  ) {
    return false;
  }
  if (
    !Array.isArray(state.trickCounts) ||
    state.trickCounts.length !== playerCount ||
    !state.trickCounts.every((s) => typeof s === 'number' && Number.isInteger(s) && s >= 0 && s <= 10)
  ) {
    return false;
  }

  if (
    !Array.isArray(state.passedSeats) ||
    state.passedSeats.length > playerCount ||
    !state.passedSeats.every((s) => isValidSeatIndex(s, playerCount))
  ) {
    return false;
  }
  if (
    !Array.isArray(state.crackingQueue) ||
    state.crackingQueue.length > playerCount ||
    !state.crackingQueue.every((s) => isValidSeatIndex(s, playerCount))
  ) {
    return false;
  }

  const maxTricks = playerCount === 5 ? 6 : 10;
  if (!Array.isArray(state.completedTricks) || state.completedTricks.length > maxTricks) return false;
  for (const trick of state.completedTricks) {
    if (!isPlainObject(trick) || !isValidPlayArray(trick.plays, playerCount)) return false;
  }

  if (!isPlainObject(state.currentTrick)) return false;
  if (!isValidPlayArray(state.currentTrick.plays, playerCount)) return false;
  if (
    typeof state.currentTrick.number !== 'number' ||
    !Number.isInteger(state.currentTrick.number) ||
    state.currentTrick.number < 1 ||
    state.currentTrick.number > maxTricks
  ) {
    return false;
  }

  if (state.calledPartnerCardId !== null) {
    if (typeof state.calledPartnerCardId !== 'string' || !VALID_CARD_IDS.has(state.calledPartnerCardId)) {
      return false;
    }
  }
  if (state.calledCard !== null) {
    if (
      !isPlainObject(state.calledCard) ||
      typeof state.calledCard.cardId !== 'string' ||
      !VALID_CARD_IDS.has(state.calledCard.cardId) ||
      typeof state.calledCard.suit !== 'string' ||
      !VALID_FAIL_SUITS.has(state.calledCard.suit) ||
      (state.calledCard.rank !== 'A' && state.calledCard.rank !== '10') ||
      state.calledCard.cardId !== `${state.calledCard.rank}-${state.calledCard.suit}` ||
      (state.calledCard.isUnknown !== undefined &&
        typeof state.calledCard.isUnknown !== 'boolean') ||
      (state.calledCard.underCardId !== undefined &&
        (typeof state.calledCard.underCardId !== 'string' ||
          !VALID_CARD_IDS.has(state.calledCard.underCardId)))
    ) {
      return false;
    }
  }

  // Enforce card uniqueness across live zones (hands, buried, completedTricks, currentTrick,
  // plus blind only when no one has picked it up yet; after picking, `state.blind` retains the historical deal).
  const seenCardIds = new Set<string>();
  const recordUnique = (c: { id: string }): boolean => {
    if (seenCardIds.has(c.id)) return false;
    seenCardIds.add(c.id);
    return true;
  };
  for (const h of state.hands as { id: string }[][]) {
    for (const c of h) if (!recordUnique(c)) return false;
  }
  if (state.pickerSeat === null) {
    for (const c of state.blind as { id: string }[]) {
      if (!recordUnique(c)) return false;
    }
  } else {
    const blindIds = new Set<string>();
    for (const c of state.blind as { id: string }[]) {
      if (blindIds.has(c.id)) return false;
      blindIds.add(c.id);
    }
  }
  for (const c of state.buried as { id: string }[]) {
    if (!recordUnique(c)) return false;
  }
  for (const t of state.completedTricks as { plays: { card: { id: string } }[] }[]) {
    for (const p of t.plays) if (!recordUnique(p.card)) return false;
  }
  const currentTrickPlays = (
    state.currentTrick as { plays: { seat: number; card: { id: string } }[] }
  ).plays;
  // At `hand-over`, `advanceAfterTrick` keeps the final trick mirrored in `currentTrick.plays`
  // for display. Allow that exact mirror while enforcing strict uniqueness everywhere else.
  const lastCompletedPlays =
    state.phase === 'hand-over' && state.completedTricks.length > 0
      ? (
          state.completedTricks[state.completedTricks.length - 1] as {
            plays: { seat: number; card: { id: string } }[];
          }
        ).plays
      : null;
  const mirrorsLastCompletedTrick =
    lastCompletedPlays !== null &&
    currentTrickPlays.length === lastCompletedPlays.length &&
    currentTrickPlays.every(
      (p, i) =>
        p.seat === lastCompletedPlays[i].seat &&
        p.card.id === lastCompletedPlays[i].card.id,
    );
  if (!mirrorsLastCompletedTrick) {
    for (const p of currentTrickPlays) {
      if (!recordUnique(p.card)) return false;
    }
  }

  if (!Array.isArray(state.actionLog) || state.actionLog.length > 50) return false;
  if (
    !state.actionLog.every(
      (entry) =>
        isPlainObject(entry) &&
        typeof entry.id === 'string' &&
        typeof entry.text === 'string' &&
        entry.text.length <= 400,
    )
  ) {
    return false;
  }

  if (state.lastHandResult !== null) {
    const res = state.lastHandResult;
    if (
      !isPlainObject(res) ||
      !Array.isArray(res.seatDeltas) ||
      res.seatDeltas.length !== playerCount ||
      !res.seatDeltas.every((n) => typeof n === 'number' && Number.isFinite(n)) ||
      !Array.isArray(res.reasons) ||
      res.reasons.length > 20 ||
      !res.reasons.every((r) => typeof r === 'string' && r.length <= 400)
    ) {
      return false;
    }
  }

  if (raw.ratingChange !== null) {
    const rc = raw.ratingChange;
    if (
      !isPlainObject(rc) ||
      typeof rc.before !== 'number' ||
      !Number.isFinite(rc.before) ||
      typeof rc.after !== 'number' ||
      !Number.isFinite(rc.after) ||
      typeof rc.delta !== 'number' ||
      !Number.isFinite(rc.delta)
    ) {
      return false;
    }
  }

  if (!Array.isArray(raw.localSeats) || raw.localSeats.length === 0 || raw.localSeats.length > playerCount) {
    return false;
  }
  for (const seat of raw.localSeats) {
    if (!isValidSeatIndex(seat, playerCount)) return false;
  }

  if (!isValidSeatIndex(raw.viewerSeat, playerCount)) return false;
  if (raw.confirmedSeat !== undefined && raw.confirmedSeat !== null && !isValidSeatIndex(raw.confirmedSeat, playerCount)) return false;

  if (raw.lastMoveReview !== undefined && raw.lastMoveReview !== null) {
    if (!isValidReviewEntryObj(raw.lastMoveReview)) return false;
  }

  if (!Array.isArray(raw.handReviewEntries) || raw.handReviewEntries.length > 50) return false;
  if (!raw.handReviewEntries.every(isValidReviewEntryObj)) {
    return false;
  }

  if (!isPlainObject(raw.suspectsState)) return false;
  if (
    typeof raw.suspectsState.handNumber !== 'number' ||
    !Number.isFinite(raw.suspectsState.handNumber) ||
    !isPlainObject(raw.suspectsState.byViewer)
  ) {
    return false;
  }
  for (const key of Object.keys(raw.suspectsState.byViewer)) {
    if (FORBIDDEN_KEYS.has(key)) return false;
    const seatKey = Number(key);
    if (!isValidSeatIndex(seatKey, playerCount)) return false;
    const list = raw.suspectsState.byViewer[key];
    if (!Array.isArray(list) || list.length > playerCount || !list.every((s) => isValidSeatIndex(s, playerCount))) {
      return false;
    }
  }

  if (raw.handTape !== undefined && raw.handTape !== null) {
    const validTape = validateInProgressHandTape(raw.handTape, playerCount);
    if (!validTape) return false;
  }

  state.rules.allowUnknown = state.rules.allowUnknown === true;
  state.rules.doubleOnTheBump = state.rules.doubleOnTheBump === true;

  // Normalize player display names via safe bounds check (strip control/bidi chars in saved names)
  for (const p of state.players) {
    const clean = sanitizePlayerName((p as PlayerConfig).name, 'Player');
    (p as PlayerConfig).name = clean;
  }

  return true;
}

const VALID_PERSONALITY_PRESETS = new Set<AIPersonalityPreset>([
  'balanced',
  'aggressive',
  'mauerer',
  'trump-enforcer',
  'schmear-artist',
  'partner-first',
  'sharp-cracker',
  'maverick',
  'bold',
  'cautious',
  'rock',
  'custom',
]);
const VALID_DIFFICULTIES = new Set<Difficulty>(['easy', 'medium', 'hard']);
const VALID_SEAT_TYPES = new Set<SeatType>(['local-human', 'remote-human', 'bot']);
const VALID_CONNECTION_STATUSES = new Set<ConnectionStatus>([
  'connected',
  'reconnecting',
  'disconnected',
  'ready',
]);

function hasForbiddenKeysDeepBounded(value: unknown, depth = 0): boolean {
  if (depth > 14) return true;
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenKeysDeepBounded(item, depth + 1));
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      if (FORBIDDEN_KEYS.has(key)) return true;
      if (hasForbiddenKeysDeepBounded(value[key], depth + 1)) return true;
    }
  }
  return false;
}

function clampFiniteNumber(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

function sanitizeCardClone(raw: Card): Card {
  const canonical = getCard(raw.id);
  return { ...canonical };
}

function sanitizePlayedCardClone(raw: PlayedCard): PlayedCard {
  return {
    seat: raw.seat,
    card: sanitizeCardClone(raw.card),
    ...(typeof raw.isCardUnder === 'boolean' ? { isCardUnder: raw.isCardUnder } : {}),
  };
}

function sanitizeTrickClone(raw: Trick, playerCount: number): Trick | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.number !== 'number' || !Number.isInteger(raw.number) || raw.number < 1) {
    return null;
  }
  if (!isValidSeatIndex(raw.leadSeat, playerCount)) return null;
  const effSuit = raw.leadEffectiveSuit;
  if (
    effSuit !== null &&
    effSuit !== 'trump' &&
    (typeof effSuit !== 'string' || !VALID_FAIL_SUITS.has(effSuit))
  ) {
    return null;
  }
  if (raw.winnerSeat !== null && !isValidSeatIndex(raw.winnerSeat, playerCount)) {
    return null;
  }
  if (typeof raw.points !== 'number' || !Number.isInteger(raw.points) || raw.points < 0 || raw.points > 120) {
    return null;
  }
  return {
    number: raw.number,
    leadSeat: raw.leadSeat,
    leadEffectiveSuit: effSuit as EffectiveSuit | null,
    plays: raw.plays.map(sanitizePlayedCardClone),
    winnerSeat: raw.winnerSeat,
    points: raw.points,
  };
}

function sanitizePersonalityClone(raw: unknown): AIPersonality {
  const rec = isPlainObject(raw) ? raw : {};
  const preset =
    typeof rec.preset === 'string' && VALID_PERSONALITY_PRESETS.has(rec.preset as AIPersonalityPreset)
      ? (rec.preset as AIPersonalityPreset)
      : 'balanced';
  const difficulty =
    typeof rec.difficulty === 'string' && VALID_DIFFICULTIES.has(rec.difficulty as Difficulty)
      ? (rec.difficulty as Difficulty)
      : 'medium';
  return {
    preset,
    difficulty,
    riskAppetite: clampFiniteNumber(rec.riskAppetite, 0, 100, 50),
    goAloneTendency: clampFiniteNumber(rec.goAloneTendency, 0, 100, 30),
    schmearAggression: clampFiniteNumber(rec.schmearAggression, 0, 100, 50),
    trumpAggression: clampFiniteNumber(rec.trumpAggression, 0, 100, 50),
    ...(typeof rec.earlyPassTightness === 'number' && Number.isFinite(rec.earlyPassTightness)
      ? { earlyPassTightness: clampFiniteNumber(rec.earlyPassTightness, 0, 100, 0) }
      : {}),
  };
}

function sanitizePlayerConfigClone(raw: PlayerConfig, seatIdx: number): PlayerConfig {
  const rec = raw as unknown as Record<string, unknown>;
  return {
    seat: isValidSeatIndex(rec.seat, 5) ? rec.seat : seatIdx,
    name: sanitizePlayerName(raw.name, 'Player'),
    isHuman: raw.isHuman === true,
    avatar: typeof rec.avatar === 'string' ? rec.avatar.slice(0, 32) : '',
    personality: sanitizePersonalityClone(raw.personality),
    ...(typeof rec.id === 'string' && rec.id ? { id: rec.id.slice(0, 80) } : {}),
    ...(typeof rec.seatType === 'string' && VALID_SEAT_TYPES.has(rec.seatType as SeatType)
      ? { seatType: rec.seatType as SeatType }
      : {}),
    ...(typeof rec.botId === 'string' && rec.botId ? { botId: rec.botId.slice(0, 64) } : {}),
    ...(typeof rec.avatarId === 'string' && rec.avatarId
      ? { avatarId: rec.avatarId.slice(0, 48) as AvatarId }
      : {}),
    ...(typeof rec.rating === 'number' && Number.isFinite(rec.rating)
      ? { rating: clampFiniteNumber(rec.rating, 0, 5000, 1200) }
      : {}),
    ...(typeof rec.playStyleLabel === 'string' && rec.playStyleLabel
      ? { playStyleLabel: rec.playStyleLabel.slice(0, 80) }
      : {}),
    ...(typeof rec.region === 'string' && rec.region ? { region: rec.region.slice(0, 80) } : {}),
    ...(typeof rec.bio === 'string' && rec.bio ? { bio: rec.bio.slice(0, 240) } : {}),
    ...(typeof rec.connectionStatus === 'string' &&
    VALID_CONNECTION_STATUSES.has(rec.connectionStatus as ConnectionStatus)
      ? { connectionStatus: rec.connectionStatus as ConnectionStatus }
      : {}),
  };
}

function sanitizeHandResultClone(raw: HandScoreBreakdown, playerCount: number): HandScoreBreakdown | null {
  const rec = raw as unknown as Record<string, unknown>;
  if (
    typeof rec.isLeaster !== 'boolean' ||
    typeof rec.isDoublerRedeal !== 'boolean' ||
    (rec.isMisdealRedeal !== undefined && typeof rec.isMisdealRedeal !== 'boolean') ||
    (rec.misdealBySeat !== undefined &&
      rec.misdealBySeat !== null &&
      !isValidSeatIndex(rec.misdealBySeat, playerCount)) ||
    typeof rec.pickerWon !== 'boolean' ||
    typeof rec.pickerPoints !== 'number' ||
    !Number.isFinite(rec.pickerPoints) ||
    typeof rec.defenderPoints !== 'number' ||
    !Number.isFinite(rec.defenderPoints) ||
    typeof rec.buryPoints !== 'number' ||
    !Number.isFinite(rec.buryPoints) ||
    typeof rec.pickerTricks !== 'number' ||
    !Number.isFinite(rec.pickerTricks) ||
    typeof rec.defenderTricks !== 'number' ||
    !Number.isFinite(rec.defenderTricks) ||
    typeof rec.multiplier !== 'number' ||
    !Number.isFinite(rec.multiplier) ||
    !Array.isArray(rec.leasterWinnerSeats) ||
    rec.leasterWinnerSeats.length > playerCount ||
    !rec.leasterWinnerSeats.every((s) => isValidSeatIndex(s, playerCount)) ||
    !Array.isArray(rec.leasterSeatPoints) ||
    rec.leasterSeatPoints.length > playerCount ||
    !rec.leasterSeatPoints.every((n) => typeof n === 'number' && Number.isFinite(n)) ||
    !Array.isArray(rec.leasterSeatTricks) ||
    rec.leasterSeatTricks.length > playerCount ||
    !rec.leasterSeatTricks.every((n) => typeof n === 'number' && Number.isFinite(n))
  ) {
    return null;
  }
  return {
    isLeaster: rec.isLeaster,
    isDoublerRedeal: rec.isDoublerRedeal,
    ...(rec.isMisdealRedeal === true ? { isMisdealRedeal: true } : {}),
    ...(rec.misdealBySeat !== undefined ? { misdealBySeat: rec.misdealBySeat as number | null } : {}),
    pickerWon: rec.pickerWon,
    pickerPoints: rec.pickerPoints,
    defenderPoints: rec.defenderPoints,
    buryPoints: rec.buryPoints,
    pickerTricks: rec.pickerTricks,
    defenderTricks: rec.defenderTricks,
    multiplier: rec.multiplier,
    reasons: raw.reasons.map((r) => String(r).slice(0, 400)),
    seatDeltas: [...raw.seatDeltas],
    leasterWinnerSeats: [...(rec.leasterWinnerSeats as number[])],
    leasterSeatPoints: [...(rec.leasterSeatPoints as number[])],
    leasterSeatTricks: [...(rec.leasterSeatTricks as number[])],
  };
}

function sanitizeReviewPlayContext(
  raw: unknown,
  playerCount: number,
): MoveReviewPlayContext | undefined {
  if (!isPlainObject(raw)) return undefined;
  if (typeof raw.playedCardId !== 'string' || !VALID_CARD_IDS.has(raw.playedCardId)) {
    return undefined;
  }
  if (
    raw.bestCardId !== null &&
    (typeof raw.bestCardId !== 'string' || !VALID_CARD_IDS.has(raw.bestCardId))
  ) {
    return undefined;
  }
  if (!isValidSeatIndex(raw.leadSeat, playerCount)) return undefined;
  const eff = raw.leadEffectiveSuit;
  if (eff !== null && eff !== 'trump' && (typeof eff !== 'string' || !VALID_FAIL_SUITS.has(eff))) {
    return undefined;
  }
  if (!Array.isArray(raw.playsBefore) || raw.playsBefore.length > playerCount) return undefined;
  const playsBefore: { seat: number; cardId: CardId }[] = [];
  for (const p of raw.playsBefore) {
    if (
      !isPlainObject(p) ||
      !isValidSeatIndex(p.seat, playerCount) ||
      typeof p.cardId !== 'string' ||
      !VALID_CARD_IDS.has(p.cardId)
    ) {
      return undefined;
    }
    playsBefore.push({ seat: p.seat, cardId: p.cardId as CardId });
  }
  let winningPlayBefore: { seat: number; cardId: CardId } | null = null;
  if (raw.winningPlayBefore !== null) {
    if (
      !isPlainObject(raw.winningPlayBefore) ||
      !isValidSeatIndex(raw.winningPlayBefore.seat, playerCount) ||
      typeof raw.winningPlayBefore.cardId !== 'string' ||
      !VALID_CARD_IDS.has(raw.winningPlayBefore.cardId)
    ) {
      return undefined;
    }
    winningPlayBefore = {
      seat: raw.winningPlayBefore.seat,
      cardId: raw.winningPlayBefore.cardId as CardId,
    };
  }
  if (
    typeof raw.trickPointsBefore !== 'number' ||
    !Number.isFinite(raw.trickPointsBefore) ||
    !Array.isArray(raw.handBeforeIds) ||
    raw.handBeforeIds.length > 12 ||
    !raw.handBeforeIds.every((id) => typeof id === 'string' && VALID_CARD_IDS.has(id)) ||
    !Array.isArray(raw.legalPlayIds) ||
    raw.legalPlayIds.length > 12 ||
    !raw.legalPlayIds.every((id) => typeof id === 'string' && VALID_CARD_IDS.has(id)) ||
    typeof raw.partnerRevealedBefore !== 'boolean' ||
    (raw.pickerSeat !== null && !isValidSeatIndex(raw.pickerSeat, playerCount)) ||
    (raw.partnerSeat !== null && !isValidSeatIndex(raw.partnerSeat, playerCount)) ||
    typeof raw.goingAlone !== 'boolean' ||
    typeof raw.isLeaster !== 'boolean'
  ) {
    return undefined;
  }
  const eqBest =
    Array.isArray(raw.equivalentBestCardIds) &&
    raw.equivalentBestCardIds.length <= 12 &&
    raw.equivalentBestCardIds.every((id) => typeof id === 'string' && VALID_CARD_IDS.has(id))
      ? (raw.equivalentBestCardIds as CardId[])
      : undefined;
  return {
    playedCardId: raw.playedCardId as CardId,
    bestCardId: (raw.bestCardId as CardId | null) ?? null,
    ...(eqBest ? { equivalentBestCardIds: [...eqBest] } : {}),
    leadSeat: raw.leadSeat,
    leadEffectiveSuit: eff as EffectiveSuit | null,
    playsBefore,
    winningPlayBefore,
    trickPointsBefore: raw.trickPointsBefore,
    handBeforeIds: [...(raw.handBeforeIds as CardId[])],
    legalPlayIds: [...(raw.legalPlayIds as CardId[])],
    partnerRevealedBefore: raw.partnerRevealedBefore,
    pickerSeat: raw.pickerSeat,
    partnerSeat: raw.partnerSeat,
    goingAlone: raw.goingAlone,
    isLeaster: raw.isLeaster,
    ...(typeof raw.tacticTag === 'string' && raw.tacticTag
      ? { tacticTag: raw.tacticTag.slice(0, 64) }
      : {}),
  };
}

function sanitizeReviewMcStats(raw: unknown): MoveReviewMcStats | undefined {
  if (!isPlainObject(raw)) return undefined;
  if (
    typeof raw.rollouts !== 'number' ||
    !Number.isFinite(raw.rollouts) ||
    typeof raw.playedWinPct !== 'number' ||
    !Number.isFinite(raw.playedWinPct) ||
    typeof raw.bestWinPct !== 'number' ||
    !Number.isFinite(raw.bestWinPct) ||
    typeof raw.playedAvgDelta !== 'number' ||
    !Number.isFinite(raw.playedAvgDelta) ||
    typeof raw.bestAvgDelta !== 'number' ||
    !Number.isFinite(raw.bestAvgDelta) ||
    typeof raw.evDiff !== 'number' ||
    !Number.isFinite(raw.evDiff)
  ) {
    return undefined;
  }
  return {
    rollouts: clampFiniteNumber(raw.rollouts, 0, 100_000, 0),
    playedWinPct: clampFiniteNumber(raw.playedWinPct, 0, 100, 0),
    bestWinPct: clampFiniteNumber(raw.bestWinPct, 0, 100, 0),
    playedAvgDelta: clampFiniteNumber(raw.playedAvgDelta, -1000, 1000, 0),
    bestAvgDelta: clampFiniteNumber(raw.bestAvgDelta, -1000, 1000, 0),
    evDiff: clampFiniteNumber(raw.evDiff, -1000, 1000, 0),
    ...(typeof raw.upgraded === 'boolean' ? { upgraded: raw.upgraded } : {}),
  };
}

function sanitizeReviewEntryClone(raw: MoveReviewEntry, playerCount: number): MoveReviewEntry {
  const rec = raw as unknown as Record<string, unknown>;
  const playContext = sanitizeReviewPlayContext(rec.playContext, playerCount);
  const mcStats = sanitizeReviewMcStats(rec.mcStats);
  return {
    id: raw.id.slice(0, 80),
    seat: isValidSeatIndex(rec.seat, playerCount) ? rec.seat : 0,
    phase:
      typeof rec.phase === 'string' && VALID_GAME_PHASES.has(rec.phase as GamePhase)
        ? (rec.phase as GamePhase)
        : 'playing',
    trickNumber:
      typeof rec.trickNumber === 'number' && Number.isInteger(rec.trickNumber)
        ? Math.max(0, Math.min(10, rec.trickNumber))
        : 1,
    playerActionLabel: raw.playerActionLabel.slice(0, 200),
    bestActionLabel: raw.bestActionLabel.slice(0, 200),
    classification: raw.classification,
    accuracyScore: clampFiniteNumber(rec.accuracyScore, 0, 100, 0),
    coachComment: raw.coachComment.slice(0, 600),
    ...(playContext ? { playContext } : {}),
    ...(mcStats ? { mcStats } : {}),
  };
}

function sanitizeActionLogEntry(raw: ActionLogEntry, playerCount: number): ActionLogEntry {
  const rec = raw as unknown as Record<string, unknown>;
  const emphasis =
    rec.emphasis === 'normal' || rec.emphasis === 'highlight' || rec.emphasis === 'warn'
      ? rec.emphasis
      : undefined;
  return {
    id: raw.id.slice(0, 80),
    text: raw.text.slice(0, 400),
    ...(isValidSeatIndex(rec.seat, playerCount) ? { seat: rec.seat } : {}),
    ...(emphasis ? { emphasis } : {}),
  };
}

/**
 * Validates and reconstructs an ActiveMatchSnapshot using a strict schema allowlist
 * (stripping all unknown/smuggled properties and enforcing `MAX_ACTIVE_MATCH_JSON_BYTES`).
 * Returns `null` if validation fails or serialized size exceeds bounds.
 */
export function sanitizeActiveMatchSnapshot(raw: unknown): ActiveMatchSnapshot | null {
  if (!isPlainObject(raw) || hasForbiddenKeysDeepBounded(raw)) return null;
  let serialized: string;
  try {
    serialized = JSON.stringify(raw);
  } catch {
    return null;
  }
  const byteLen =
    typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(serialized).byteLength
      : serialized.length;
  if (byteLen > MAX_ACTIVE_MATCH_JSON_BYTES) return null;

  let candidate: unknown;
  try {
    candidate = JSON.parse(serialized);
  } catch {
    return null;
  }
  if (!isValidActiveMatchSnapshot(candidate)) return null;

  const st = candidate.state;
  const playerCount = st.rules.playerCount;

  const currentTrick = sanitizeTrickClone(st.currentTrick, playerCount);
  if (!currentTrick) return null;

  const completedTricks: Trick[] = [];
  for (const t of st.completedTricks) {
    const cleanTrick = sanitizeTrickClone(t, playerCount);
    if (!cleanTrick) return null;
    completedTricks.push(cleanTrick);
  }

  let lastHandResult: HandScoreBreakdown | null = null;
  if (st.lastHandResult !== null) {
    lastHandResult = sanitizeHandResultClone(st.lastHandResult, playerCount);
    if (!lastHandResult) return null;
  }

  const calledCard: CalledCardInfo | null = st.calledCard
    ? {
        suit: st.calledCard.suit as FailSuit,
        rank: st.calledCard.rank,
        cardId: st.calledCard.cardId,
        ...(st.calledCard.isUnknown === true ? { isUnknown: true } : {}),
        ...(st.calledCard.underCardId ? { underCardId: st.calledCard.underCardId } : {}),
      }
    : null;

  const cleanRules: HouseRules = {
    playerCount: st.rules.playerCount,
    partnerRule: st.rules.partnerRule,
    allPassRule: st.rules.allPassRule,
    allowCracking: st.rules.allowCracking,
    allowCallTen: st.rules.allowCallTen,
    allowUnknown: st.rules.allowUnknown === true,
    schneiderBonus: st.rules.schneiderBonus,
    noTrickerBonus: st.rules.noTrickerBonus,
    doubleOnTheBump: st.rules.doubleOnTheBump === true,
    blitzRule:
      st.rules.blitzRule === 'high-queens' || st.rules.blitzRule === 'both-queens'
        ? (st.rules.blitzRule as BlitzRule)
        : 'none',
    allowNoAceNoFaceNoTrump: st.rules.allowNoAceNoFaceNoTrump === true,
  };

  const cleanState: GameState = {
    handNumber: st.handNumber,
    dealerSeat: st.dealerSeat,
    doublerMultiplier: st.doublerMultiplier,
    rules: cleanRules,
    players: st.players.map((p, idx) => sanitizePlayerConfigClone(p, idx)),
    hands: st.hands.map((h) => h.map(sanitizeCardClone)),
    blind: st.blind.map(sanitizeCardClone),
    buried: st.buried.map(sanitizeCardClone),
    phase: st.phase,
    turnSeat: st.turnSeat,
    passedSeats: [...st.passedSeats],
    pickerSeat: st.pickerSeat,
    partnerSeat: st.partnerSeat,
    partnerRevealed: st.partnerRevealed,
    goingAlone: st.goingAlone,
    isLeaster: st.isLeaster,
    calledCard,
    calledPartnerCardId: st.calledPartnerCardId,
    calledSuitLed: st.calledSuitLed,
    crackingQueue: [...st.crackingQueue],
    crackedBySeat: st.crackedBySeat,
    recracked: st.recracked,
    blitzedBySeat:
      st.blitzedBySeat === undefined ? null : (st.blitzedBySeat as number | null),
    blitzType:
      st.blitzType === 'high-queens' || st.blitzType === 'low-queens'
        ? (st.blitzType as BlitzType)
        : null,
    blitzCards: Array.isArray(st.blitzCards) ? [...(st.blitzCards as CardId[])] : [],
    currentTrick,
    completedTricks,
    trickPoints: [...st.trickPoints],
    trickCounts: [...st.trickCounts],
    scores: [...st.scores],
    lastHandResult,
    actionLog: st.actionLog.map((e) => sanitizeActionLogEntry(e, playerCount)),
  };

  const cleanSuspectsByViewer: Record<number, number[]> = {};
  for (const key of Object.keys(candidate.suspectsState.byViewer)) {
    const seatKey = Number(key);
    cleanSuspectsByViewer[seatKey] = [...candidate.suspectsState.byViewer[seatKey]];
  }

  const cleanTape =
    candidate.handTape === undefined
      ? undefined
      : candidate.handTape === null
        ? null
        : validateInProgressHandTape(candidate.handTape, playerCount);

  return {
    version: ACTIVE_MATCH_SCHEMA_VERSION,
    matchId: candidate.matchId,
    mode: 'solo-bots',
    localSeats: [...candidate.localSeats],
    viewerSeat: candidate.viewerSeat,
    ...(candidate.confirmedSeat !== undefined ? { confirmedSeat: candidate.confirmedSeat } : {}),
    state: cleanState,
    handReviewEntries: candidate.handReviewEntries.map((e) =>
      sanitizeReviewEntryClone(e, playerCount),
    ),
    lastMoveReview: candidate.lastMoveReview
      ? sanitizeReviewEntryClone(candidate.lastMoveReview, playerCount)
      : null,
    suspectsState: {
      handNumber: Math.floor(candidate.suspectsState.handNumber),
      byViewer: cleanSuspectsByViewer,
    },
    ratingChange: candidate.ratingChange
      ? {
          before: candidate.ratingChange.before,
          after: candidate.ratingChange.after,
          delta: candidate.ratingChange.delta,
        }
      : null,
    ...(cleanTape !== undefined ? { handTape: cleanTape } : {}),
    savedAt: candidate.savedAt,
  };
}

/**
 * Returns true once any player has acted, cards have been played, or hands/scores have progressed.
 */
export function hasMatchProgress(state: GameState): boolean {
  if (state.handNumber > 1) return true;
  if (state.phase !== 'picking') return true;
  if (state.passedSeats.length > 0) return true;
  if (state.completedTricks.length > 0) return true;
  if (state.currentTrick.plays.length > 0) return true;
  if (state.scores.some((s) => s !== 0)) return true;
  return false;
}

/**
 * Produces a concise, UI-ready summary of an active or paused match.
 */
export function describeActiveMatch(snapshot: ActiveMatchSnapshot): ActiveMatchSummary {
  const { state, mode, viewerSeat } = snapshot;
  const { rules } = state;
  const totalTricks = rules.playerCount === 5 ? 6 : 10;

  const modeLabel = 'Solo vs. Bots';
  const rulesSummary = [
    `${rules.playerCount}-Player`,
    rules.playerCount === 5
      ? rules.partnerRule === 'called-ace'
        ? 'Called Ace'
        : 'Jack of Diamonds'
      : '1 vs. 2',
    rules.allPassRule === 'leasters' ? 'Leasters' : 'Doublers',
    rules.allowCracking ? 'Cracking On' : null,
    rules.blitzRule === 'high-queens'
      ? 'Blitz (High Queens)'
      : rules.blitzRule === 'both-queens'
        ? 'Blitz (High & Low)'
        : null,
    rules.allowNoAceNoFaceNoTrump ? 'Misdeal Rule' : null,
    rules.playerCount === 5 && rules.partnerRule === 'called-ace' && rules.allowUnknown
      ? 'Unknown On'
      : null,
    rules.doubleOnTheBump ? 'Double on Bump' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  let phaseLabel: string;
  switch (state.phase) {
    case 'picking':
      phaseLabel = 'Picking';
      break;
    case 'burying':
      phaseLabel = 'Burying';
      break;
    case 'calling':
      phaseLabel = 'Calling Partner';
      break;
    case 'cracking':
      phaseLabel = 'Cracking';
      break;
    case 'playing':
    case 'trick-over':
      phaseLabel = `Trick ${Math.max(1, state.currentTrick.number)}/${totalTricks}`;
      break;
    case 'hand-over':
      phaseLabel = 'Hand Complete';
      break;
  }

  const safeViewer = viewerSeat >= 0 && viewerSeat < state.scores.length ? viewerSeat : 0;
  const score = state.scores[safeViewer] ?? 0;
  const scoreSummary = `Your score: ${formatSignedScore(score)}`;

  return {
    mode,
    modeLabel,
    rulesSummary,
    handNumber: state.handNumber,
    handLabel: `Hand #${state.handNumber}`,
    phaseLabel,
    scoreSummary,
    isBetweenHands: state.phase === 'hand-over',
    hasProgress: hasMatchProgress(state),
  };
}

/**
 * Merges live Settings changes into an active match without mutating structural rules
 * (playerCount, partnerRule, allPassRule, allowCracking) or corrupting seat roles.
 */
export function mergeLiveSettingsIntoMatch(params: {
  matchPlayers: PlayerConfig[];
  matchRules: HouseRules;
  livePlayers: PlayerConfig[];
  liveRules: HouseRules;
}): {
  players: PlayerConfig[];
  rules: HouseRules;
  coreRulesDiffer: boolean;
} {
  const { matchPlayers, matchRules, livePlayers, liveRules } = params;

  const coreRulesDiffer =
    liveRules.playerCount !== matchRules.playerCount ||
    liveRules.partnerRule !== matchRules.partnerRule ||
    liveRules.allPassRule !== matchRules.allPassRule ||
    liveRules.allowCracking !== matchRules.allowCracking ||
    liveRules.blitzRule !== matchRules.blitzRule ||
    liveRules.allowNoAceNoFaceNoTrump !== matchRules.allowNoAceNoFaceNoTrump;

  const rules: HouseRules = {
    ...matchRules,
    allowCallTen: liveRules.allowCallTen,
    allowUnknown: liveRules.allowUnknown,
    schneiderBonus: liveRules.schneiderBonus,
    noTrickerBonus: liveRules.noTrickerBonus,
    doubleOnTheBump: liveRules.doubleOnTheBump,
  };

  if (livePlayers.length !== matchPlayers.length) {
    if (livePlayers[0]?.isHuman && matchPlayers[0]?.isHuman) {
      const updated = matchPlayers.map((p, idx) =>
        idx === 0
          ? {
              ...p,
              name: livePlayers[0].name,
              avatarId: livePlayers[0].avatarId,
              rating: livePlayers[0].rating,
            }
          : p,
      );
      return { players: disambiguatePlayers(updated), rules, coreRulesDiffer };
    }
    return { players: matchPlayers, rules, coreRulesDiffer };
  }

  const players = matchPlayers.map((matchPlayer, idx) => {
    const livePlayer = livePlayers[idx];
    if (!matchPlayer.isHuman || !livePlayer?.isHuman) {
      return matchPlayer;
    }
    return {
      ...matchPlayer,
      name: livePlayer.name,
      avatarId: livePlayer.avatarId,
      rating: livePlayer.rating,
    };
  });
  return { players: disambiguatePlayers(players), rules, coreRulesDiffer };
}

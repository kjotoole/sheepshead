import { getCard, MASTER_DECK } from './cards';
import {
  InProgressHandTape,
  validateInProgressHandTape,
} from './handHistoryMeta';
import { disambiguatePlayers } from './playerNames';
import { FORBIDDEN_KEYS, isPlainObject, sanitizePlayerName } from './settingsValidation';
import {
  CardId,
  GamePhase,
  GameState,
  HouseRules,
  MoveReviewEntry,
  PlayerConfig,
} from './types';

export const ACTIVE_MATCH_SCHEMA_VERSION = 1 as const;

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
      typeof state.rules.doubleOnTheBump !== 'boolean')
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
      'aggression',
      'riskAppetite',
      'goAloneTendency',
      'schmearTendency',
      'trumpLeadTendency',
      'buryPointsBias',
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

/**
 * Pure normalization helper for a validated ActiveMatchSnapshot (no in-place mutation inside the type guard).
 */
export function normalizeActiveMatchSnapshot(snapshot: ActiveMatchSnapshot): ActiveMatchSnapshot {
  return {
    ...snapshot,
    state: {
      ...snapshot.state,
      rules: {
        ...snapshot.state.rules,
        allowUnknown: snapshot.state.rules.allowUnknown === true,
        doubleOnTheBump: snapshot.state.rules.doubleOnTheBump === true,
      },
      players: snapshot.state.players.map((p) => ({
        ...p,
        name: sanitizePlayerName(p.name, 'Player'),
      })),
    },
  };
}

export type { CardId };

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
  mode: ActiveMatchMode;
  localSeats: readonly number[];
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
    liveRules.allowCracking !== matchRules.allowCracking;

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

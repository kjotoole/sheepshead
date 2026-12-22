import { MASTER_DECK } from './cards';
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

export type ActiveMatchMode = 'solo-bots' | 'pass-and-play';

export interface ActiveMatchSnapshot {
  version: typeof ACTIVE_MATCH_SCHEMA_VERSION;
  matchId: string;
  mode: ActiveMatchMode;
  localSeats: number[];
  viewerSeat: number;
  confirmedSeat: number | null;
  state: GameState;
  handReviewEntries: MoveReviewEntry[];
  lastMoveReview: MoveReviewEntry | null;
  suspectsState: {
    handNumber: number;
    byViewer: Record<number, number[]>;
  };
  ratingChange: { before: number; after: number; delta: number } | null;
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

function isValidCardObj(val: unknown): boolean {
  if (!isPlainObject(val)) return false;
  if (typeof val.id !== 'string' || !VALID_CARD_IDS.has(val.id)) return false;
  return (
    typeof val.isTrump === 'boolean' &&
    typeof val.trumpOrder === 'number' &&
    Number.isFinite(val.trumpOrder) &&
    typeof val.failOrder === 'number' &&
    Number.isFinite(val.failOrder) &&
    typeof val.points === 'number' &&
    Number.isFinite(val.points) &&
    (val.effectiveSuit === 'trump' ||
      val.effectiveSuit === 'clubs' ||
      val.effectiveSuit === 'spades' ||
      val.effectiveSuit === 'hearts')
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
  if (raw.mode !== 'solo-bots' && raw.mode !== 'pass-and-play') return false;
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
      (state.calledCard.isUnknown !== undefined &&
        typeof state.calledCard.isUnknown !== 'boolean') ||
      (state.calledCard.underCardId !== undefined &&
        (typeof state.calledCard.underCardId !== 'string' ||
          !VALID_CARD_IDS.has(state.calledCard.underCardId)))
    ) {
      return false;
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
  if (raw.confirmedSeat !== null && !isValidSeatIndex(raw.confirmedSeat, playerCount)) return false;

  if (!Array.isArray(raw.handReviewEntries) || raw.handReviewEntries.length > 50) return false;
  if (
    !raw.handReviewEntries.every(
      (entry) =>
        isPlainObject(entry) &&
        typeof entry.id === 'string' &&
        typeof entry.playerActionLabel === 'string' &&
        typeof entry.bestActionLabel === 'string' &&
        typeof entry.coachComment === 'string' &&
        (entry.classification === 'best' ||
          entry.classification === 'good' ||
          entry.classification === 'mistake' ||
          entry.classification === 'blunder'),
    )
  ) {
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

  state.rules.allowUnknown = state.rules.allowUnknown === true;
  state.rules.doubleOnTheBump = state.rules.doubleOnTheBump === true;

  // Normalize player display names in-place only via safe bounds check (reject control chars in saved names)
  for (const p of state.players) {
    const clean = sanitizePlayerName((p as PlayerConfig).name, 'Player');
    (p as PlayerConfig).name = clean;
  }

  return true;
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
  const { state, mode, viewerSeat, localSeats } = snapshot;
  const { rules } = state;
  const totalTricks = rules.playerCount === 5 ? 6 : 10;

  const modeLabel = mode === 'pass-and-play' ? 'Pass & Play' : 'Solo vs. Bots';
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

  let scoreSummary: string;
  if (mode === 'solo-bots') {
    const safeViewer = viewerSeat >= 0 && viewerSeat < state.scores.length ? viewerSeat : 0;
    const score = state.scores[safeViewer] ?? 0;
    scoreSummary = `Your score: ${formatSignedScore(score)}`;
  } else {
    const humanSeats =
      localSeats.length > 0
        ? localSeats
        : state.players.filter((p) => p.isHuman).map((p) => p.seat);
    const parts = humanSeats.map((seat) => {
      const name = state.players[seat]?.name ?? `Player ${seat + 1}`;
      const score = state.scores[seat] ?? 0;
      return `${name} ${formatSignedScore(score)}`;
    });
    scoreSummary = parts.length > 0 ? parts.join(' · ') : 'Table score: 0';
  }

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
  const { matchPlayers, matchRules, livePlayers, liveRules, mode, localSeats } = params;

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
    if (mode === 'solo-bots' && livePlayers[0]?.isHuman && matchPlayers[0]?.isHuman) {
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
      return { players: updated, rules, coreRulesDiffer };
    }
    return { players: matchPlayers, rules, coreRulesDiffer };
  }

  if (mode === 'solo-bots') {
    const players = matchPlayers.map((matchPlayer, idx) => {
      const livePlayer = livePlayers[idx];
      if (!livePlayer) return matchPlayer;
      if (matchPlayer.isHuman) {
        return livePlayer.isHuman
          ? {
              ...matchPlayer,
              name: livePlayer.name,
              avatarId: livePlayer.avatarId,
              rating: livePlayer.rating,
            }
          : matchPlayer;
      }
      return !livePlayer.isHuman ? { ...livePlayer, seat: matchPlayer.seat } : matchPlayer;
    });
    return { players, rules, coreRulesDiffer };
  }

  const localSeatSet = new Set(localSeats);
  const players = matchPlayers.map((matchPlayer, idx) => {
    const livePlayer = livePlayers[idx];
    const isLocalHuman = localSeatSet.has(matchPlayer.seat) || matchPlayer.isHuman;
    if (isLocalHuman) {
      if (livePlayer?.isHuman) {
        return {
          ...matchPlayer,
          name: livePlayer.name,
          avatarId: livePlayer.avatarId,
          rating: livePlayer.rating,
          isHuman: true,
          seatType: 'local-human' as const,
        };
      }
      return matchPlayer;
    }

    if (livePlayer && !livePlayer.isHuman) {
      return {
        ...livePlayer,
        seat: matchPlayer.seat,
        isHuman: false,
        seatType: 'bot' as const,
      };
    }
    return matchPlayer;
  });

  return { players, rules, coreRulesDiffer };
}

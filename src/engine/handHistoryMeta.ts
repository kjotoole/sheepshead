import { formatCardShort, MASTER_DECK } from './cards';
import { FORBIDDEN_KEYS, isPlainObject, sanitizeHouseRules, sanitizePlayerName } from './settingsValidation';
import {
  AvatarId,
  BlitzType,
  CallOption,
  CardId,
  FailSuit,
  GameModeId,
  GamePhase,
  HandReviewSummary,
  HandScoreBreakdown,
  HouseRules,
  MoveClassification,
  MoveReviewEntry,
  MoveReviewPlayContext,
  MoveReviewPriorPlay,
  PlayerCount,
  SeatType,
} from './types';

export const HAND_HISTORY_SCHEMA_VERSION = 1 as const;
export const MAX_LOCAL_HAND_HISTORY = 150;
/** @public Loaded dynamically by server/firestoreStore.mjs */
export const MAX_SERVER_HAND_HISTORY = 200;
/** @public Loaded dynamically by server/authServer.mjs */
export const MAX_HISTORY_LIST_LIMIT = 100;
const SAFE_HAND_HISTORY_ID_RE = /^[A-Za-z0-9_-]{6,96}$/;

const SAFE_MATCH_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const SAFE_ROOM_CODE_RE = /^[A-Z0-9]{4,16}$/;
const VALID_CARD_ID_SET = new Set<string>(MASTER_DECK.map((c) => c.id));
const VALID_FAIL_SUITS = new Set<FailSuit>(['clubs', 'spades', 'hearts']);
const VALID_ROLES = new Set<HandViewerRole>(['picker', 'solo', 'partner', 'defender', 'leaster']);
const VALID_MODES = new Set<HandHistoryMode>(['solo-bots', 'online-multiplayer']);
const VALID_CLASSIFICATIONS = new Set<MoveClassification>(['best', 'good', 'mistake', 'blunder']);
const VALID_SEAT_TYPES = new Set<SeatType>(['local-human', 'remote-human', 'bot']);
const VALID_AVATAR_IDS = new Set<AvatarId>([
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
const VALID_PHASES = new Set<GamePhase>([
  'picking',
  'burying',
  'calling',
  'cracking',
  'playing',
  'trick-over',
  'hand-over',
]);

export type HandHistoryMode = GameModeId;
export type HandViewerRole = 'picker' | 'solo' | 'partner' | 'defender' | 'leaster';

export interface HandHistoryPlayer {
  seat: number;
  name: string;
  isHuman: boolean;
  seatType: SeatType;
  avatarId: AvatarId;
  botId?: string;
  playStyleLabel?: string;
  rating?: number;
}

export type RecordedHandAction =
  | { type: 'pick'; seat: number; pick: boolean; blitz?: BlitzType }
  | { type: 'bury'; seat: number; cardIds: [CardId, CardId] }
  | {
      type: 'call';
      seat: number;
      option:
        | { type: 'alone' }
        | {
            type: 'call';
            suit: FailSuit;
            rank: 'A' | '10';
            cardId: CardId;
            isUnknown?: boolean;
            underCardId?: CardId;
          };
    }
  | { type: 'crack'; seat: number; crack: boolean }
  | { type: 'play-card'; seat: number; cardId: CardId };

export interface InProgressHandTape {
  handNumber: number;
  dealerSeat: number;
  doublerMultiplier: number;
  scoresBefore: number[];
  initialHands: CardId[][];
  initialBlind: CardId[];
  actions: RecordedHandAction[];
}

export interface HandHistorySummary {
  id: string;
  version: typeof HAND_HISTORY_SCHEMA_VERSION;
  mode: HandHistoryMode;
  matchId: string;
  roomCode?: string;
  handNumber: number;
  completedAt: number;
  rules: HouseRules;
  viewerSeat: number;
  viewerName: string;
  viewerRole: HandViewerRole;
  players: HandHistoryPlayer[];
  dealerSeat: number;
  pickerSeat: number | null;
  partnerSeat: number | null;
  goingAlone: boolean;
  isLeaster: boolean;
  isDoublerRedeal: boolean;
  isMisdealRedeal?: boolean;
  calledCardId: CardId | null;
  calledIsUnknown?: boolean;
  crackedBySeat: number | null;
  recracked: boolean;
  doublerMultiplier: number;
  contractSummary: string;
  pickerPoints: number;
  defenderPoints: number;
  buryPoints: number;
  multiplier: number;
  viewerDelta: number;
  viewerWon: boolean;
  viewerScoreAfter: number;
  accuracy: number | null;
  moveCounts: Record<MoveClassification, number>;
  decisionCount: number;
  coachHeadline: string;
  syncedToServer?: boolean;
}

export interface CompletedHandRecord extends HandHistorySummary {
  initialHands: CardId[][];
  initialBlind: CardId[];
  scoresBefore: number[];
  scoresAfter: number[];
  actions: RecordedHandAction[];
  buriedCardIds: CardId[];
  result: HandScoreBreakdown;
  review: HandReviewSummary;
}

export interface HandHistoryFilter {
  mode?: 'all' | HandHistoryMode;
  outcome?: 'all' | 'wins' | 'losses';
  mistakesOnly?: boolean;
  role?: 'all' | HandViewerRole;
  matchId?: string | null;
}

export interface HandHistoryAggregateStats {
  totalHands: number;
  onlineHands: number;
  soloHands: number;
  wins: number;
  losses: number;
  winRate: number;
  netScore: number;
  avgAccuracy: number | null;
  moveCounts: Record<MoveClassification, number>;
  mistakeHands: number;
  recentAccuracies: { id: string; accuracy: number; won: boolean; mode: HandHistoryMode }[];
}

export interface HandHistoryContractInput {
  rules: Pick<HouseRules, 'playerCount' | 'partnerRule'>;
  isLeaster: boolean;
  isDoublerRedeal: boolean;
  isMisdealRedeal?: boolean;
  goingAlone: boolean;
  pickerSeat: number | null;
  calledCardId: CardId | null;
  calledIsUnknown?: boolean;
  crackedBySeat: number | null;
  recracked: boolean;
  doublerMultiplier: number;
}

function hasForbiddenKeysDeep(value: unknown, depth = 0): boolean {
  if (depth > 10) return true;
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenKeysDeep(item, depth + 1));
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      if (FORBIDDEN_KEYS.has(key)) return true;
      if (hasForbiddenKeysDeep(value[key], depth + 1)) return true;
    }
  }
  return false;
}

function isValidSeat(val: unknown, playerCount: number): val is number {
  return typeof val === 'number' && Number.isInteger(val) && val >= 0 && val < playerCount;
}

function isValidCardId(val: unknown): val is CardId {
  return typeof val === 'string' && VALID_CARD_ID_SET.has(val);
}

function sanitizeShortString(raw: unknown, maxLen: number, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  return raw.replace(/[\u0000-\u001F\u007F-\u009F]/g, '').trim().slice(0, maxLen);
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, Math.round(val)));
}

export function isValidHandHistoryId(raw: unknown): raw is string {
  return typeof raw === 'string' && SAFE_HAND_HISTORY_ID_RE.test(raw);
}

export function validateRecordedHandAction(
  raw: unknown,
  playerCount: PlayerCount,
): RecordedHandAction | null {
  if (!isPlainObject(raw) || hasForbiddenKeysDeep(raw)) return null;
  const seat = raw.seat;
  if (!isValidSeat(seat, playerCount)) return null;

  if (raw.type === 'pick') {
    if (typeof raw.pick !== 'boolean') return null;
    if (raw.blitz !== undefined) {
      if (!raw.pick) return null;
      if (raw.blitz !== 'high-queens' && raw.blitz !== 'low-queens') return null;
      return { type: 'pick', seat, pick: raw.pick, blitz: raw.blitz };
    }
    return { type: 'pick', seat, pick: raw.pick };
  }
  if (raw.type === 'crack') {
    if (typeof raw.crack !== 'boolean') return null;
    return { type: 'crack', seat, crack: raw.crack };
  }
  if (raw.type === 'play-card') {
    if (!isValidCardId(raw.cardId)) return null;
    return { type: 'play-card', seat, cardId: raw.cardId };
  }
  if (raw.type === 'bury') {
    if (!Array.isArray(raw.cardIds) || raw.cardIds.length !== 2) return null;
    const [a, b] = raw.cardIds;
    if (!isValidCardId(a) || !isValidCardId(b) || a === b) return null;
    return { type: 'bury', seat, cardIds: [a, b] };
  }
  if (raw.type === 'call') {
    if (!isPlainObject(raw.option)) return null;
    const opt = raw.option;
    if (opt.type === 'alone') {
      return { type: 'call', seat, option: { type: 'alone' } };
    }
    if (opt.type === 'call') {
      if (
        typeof opt.suit !== 'string' ||
        !VALID_FAIL_SUITS.has(opt.suit as FailSuit) ||
        (opt.rank !== 'A' && opt.rank !== '10')
      ) {
        return null;
      }
      const expectedId = `${opt.rank}-${opt.suit}` as CardId;
      if (opt.cardId !== expectedId) return null;
      const isUnknown = opt.isUnknown === true;
      let underCardId: CardId | undefined;
      if (opt.underCardId !== undefined) {
        if (!isValidCardId(opt.underCardId)) return null;
        underCardId = opt.underCardId;
      }
      return {
        type: 'call',
        seat,
        option: {
          type: 'call',
          suit: opt.suit as FailSuit,
          rank: opt.rank,
          cardId: expectedId,
          ...(isUnknown ? { isUnknown: true } : {}),
          ...(underCardId ? { underCardId } : {}),
        },
      };
    }
  }
  return null;
}

export function validateInitialDeal(
  rawHands: unknown,
  rawBlind: unknown,
  playerCount: PlayerCount,
): { initialHands: CardId[][]; initialBlind: CardId[] } | null {
  const expectedHandSize = playerCount === 5 ? 6 : 10;
  if (!Array.isArray(rawHands) || rawHands.length !== playerCount) return null;
  if (!Array.isArray(rawBlind) || rawBlind.length !== 2) return null;

  const seen = new Set<CardId>();
  const initialHands: CardId[][] = [];

  for (const h of rawHands) {
    if (!Array.isArray(h) || h.length !== expectedHandSize) return null;
    const handIds: CardId[] = [];
    for (const id of h) {
      if (!isValidCardId(id) || seen.has(id)) return null;
      seen.add(id);
      handIds.push(id);
    }
    initialHands.push(handIds);
  }

  const initialBlind: CardId[] = [];
  for (const id of rawBlind) {
    if (!isValidCardId(id) || seen.has(id)) return null;
    seen.add(id);
    initialBlind.push(id);
  }

  if (seen.size !== 32) return null;
  return { initialHands, initialBlind };
}

export function validateInProgressHandTape(
  raw: unknown,
  playerCount: PlayerCount,
): InProgressHandTape | null {
  if (!isPlainObject(raw) || hasForbiddenKeysDeep(raw)) return null;
  if (
    typeof raw.handNumber !== 'number' ||
    !Number.isInteger(raw.handNumber) ||
    raw.handNumber < 1 ||
    raw.handNumber > 100_000
  ) {
    return null;
  }
  if (!isValidSeat(raw.dealerSeat, playerCount)) return null;
  if (
    typeof raw.doublerMultiplier !== 'number' ||
    !Number.isInteger(raw.doublerMultiplier) ||
    raw.doublerMultiplier < 1 ||
    raw.doublerMultiplier > 8
  ) {
    return null;
  }
  if (
    !Array.isArray(raw.scoresBefore) ||
    raw.scoresBefore.length !== playerCount ||
    !raw.scoresBefore.every((s) => typeof s === 'number' && Number.isFinite(s) && Math.abs(s) <= 1_000_000)
  ) {
    return null;
  }

  const deal = validateInitialDeal(raw.initialHands, raw.initialBlind, playerCount);
  if (!deal) return null;

  if (!Array.isArray(raw.actions) || raw.actions.length > 64) return null;
  const actions: RecordedHandAction[] = [];
  for (const a of raw.actions) {
    const valid = validateRecordedHandAction(a, playerCount);
    if (!valid) return null;
    actions.push(valid);
  }

  return {
    handNumber: raw.handNumber,
    dealerSeat: raw.dealerSeat,
    doublerMultiplier: raw.doublerMultiplier,
    scoresBefore: raw.scoresBefore.map((s) => Math.round(s)),
    initialHands: deal.initialHands,
    initialBlind: deal.initialBlind,
    actions,
  };
}

function validateHistoryPlayer(raw: unknown, expectedSeat: number): HandHistoryPlayer | null {
  if (!isPlainObject(raw)) return null;
  const seat = raw.seat === expectedSeat ? expectedSeat : -1;
  if (seat < 0) return null;
  const name = sanitizePlayerName(raw.name, `Player ${expectedSeat + 1}`);
  const isHuman = Boolean(raw.isHuman);
  const rawSeatType = typeof raw.seatType === 'string' && VALID_SEAT_TYPES.has(raw.seatType as SeatType)
    ? (raw.seatType as SeatType)
    : isHuman
      ? 'local-human'
      : 'bot';
  const rawAvatar = typeof raw.avatarId === 'string' && VALID_AVATAR_IDS.has(raw.avatarId as AvatarId)
    ? (raw.avatarId as AvatarId)
    : isHuman
      ? 'human-classic'
      : 'bot-karl';
  const botId = typeof raw.botId === 'string' ? sanitizeShortString(raw.botId, 32) : undefined;
  const playStyleLabel =
    typeof raw.playStyleLabel === 'string' ? sanitizeShortString(raw.playStyleLabel, 32) : undefined;
  const rating =
    typeof raw.rating === 'number' && Number.isFinite(raw.rating)
      ? clampInt(raw.rating, 400, 2600, 1200)
      : undefined;

  return {
    seat,
    name,
    isHuman,
    seatType: rawSeatType,
    avatarId: rawAvatar,
    ...(botId ? { botId } : {}),
    ...(playStyleLabel ? { playStyleLabel } : {}),
    ...(rating !== undefined ? { rating } : {}),
  };
}

function validateMoveCounts(raw: unknown): Record<MoveClassification, number> | null {
  if (!isPlainObject(raw)) return null;
  const out: Record<MoveClassification, number> = {
    best: clampInt(raw.best, 0, 64, 0),
    good: clampInt(raw.good, 0, 64, 0),
    mistake: clampInt(raw.mistake, 0, 64, 0),
    blunder: clampInt(raw.blunder, 0, 64, 0),
  };
  return out;
}

export function validateHandHistorySummary(raw: unknown): HandHistorySummary | null {
  if (!isPlainObject(raw) || hasForbiddenKeysDeep(raw)) return null;
  if (raw.version !== HAND_HISTORY_SCHEMA_VERSION) return null;
  if (!isValidHandHistoryId(raw.id)) return null;
  if (typeof raw.mode !== 'string' || !VALID_MODES.has(raw.mode as HandHistoryMode)) return null;
  if (typeof raw.matchId !== 'string' || !SAFE_MATCH_ID_RE.test(raw.matchId)) return null;
  const roomCode =
    raw.roomCode !== undefined
      ? typeof raw.roomCode === 'string' && SAFE_ROOM_CODE_RE.test(raw.roomCode)
        ? raw.roomCode
        : undefined
      : undefined;
  if (
    typeof raw.handNumber !== 'number' ||
    !Number.isInteger(raw.handNumber) ||
    raw.handNumber < 1 ||
    raw.handNumber > 100_000
  ) {
    return null;
  }
  if (typeof raw.completedAt !== 'number' || !Number.isFinite(raw.completedAt) || raw.completedAt < 0) {
    return null;
  }
  if (!isPlainObject(raw.rules)) return null;
  const rules = sanitizeHouseRules(raw.rules);
  const playerCount = rules.playerCount;

  if (!isValidSeat(raw.viewerSeat, playerCount)) return null;
  if (!isValidSeat(raw.dealerSeat, playerCount)) return null;
  if (raw.pickerSeat !== null && !isValidSeat(raw.pickerSeat, playerCount)) return null;
  if (raw.partnerSeat !== null && !isValidSeat(raw.partnerSeat, playerCount)) return null;
  if (raw.crackedBySeat !== null && !isValidSeat(raw.crackedBySeat, playerCount)) return null;
  if (typeof raw.viewerRole !== 'string' || !VALID_ROLES.has(raw.viewerRole as HandViewerRole)) {
    return null;
  }

  if (!Array.isArray(raw.players) || raw.players.length !== playerCount) return null;
  const players: HandHistoryPlayer[] = [];
  for (let i = 0; i < playerCount; i++) {
    const p = validateHistoryPlayer(raw.players[i], i);
    if (!p) return null;
    players.push(p);
  }

  const calledCardId =
    raw.calledCardId === null ? null : isValidCardId(raw.calledCardId) ? raw.calledCardId : null;
  const moveCounts = validateMoveCounts(raw.moveCounts);
  if (!moveCounts) return null;

  const accuracy =
    raw.accuracy === null
      ? null
      : typeof raw.accuracy === 'number' && Number.isFinite(raw.accuracy)
        ? clampInt(raw.accuracy, 0, 100, 0)
        : null;

  const viewerDelta = clampInt(raw.viewerDelta, -10_000, 10_000, 0);
  const summary: HandHistorySummary = {
    id: raw.id,
    version: HAND_HISTORY_SCHEMA_VERSION,
    mode: raw.mode as HandHistoryMode,
    matchId: raw.matchId,
    ...(roomCode ? { roomCode } : {}),
    handNumber: raw.handNumber,
    completedAt: Math.round(raw.completedAt),
    rules,
    viewerSeat: raw.viewerSeat,
    viewerName: sanitizePlayerName(raw.viewerName, players[raw.viewerSeat].name),
    viewerRole: raw.viewerRole as HandViewerRole,
    players,
    dealerSeat: raw.dealerSeat,
    pickerSeat: raw.pickerSeat,
    partnerSeat: raw.partnerSeat,
    goingAlone: raw.goingAlone === true,
    isLeaster: raw.isLeaster === true,
    isDoublerRedeal: raw.isDoublerRedeal === true,
    ...(raw.isMisdealRedeal === true ? { isMisdealRedeal: true } : {}),
    calledCardId,
    ...(raw.calledIsUnknown === true ? { calledIsUnknown: true } : {}),
    crackedBySeat: raw.crackedBySeat,
    recracked: raw.recracked === true,
    doublerMultiplier: clampInt(raw.doublerMultiplier, 1, 8, 1),
    contractSummary: sanitizeShortString(raw.contractSummary, 100, 'Hand'),
    pickerPoints: clampInt(raw.pickerPoints, 0, 120, 0),
    defenderPoints: clampInt(raw.defenderPoints, 0, 120, 0),
    buryPoints: clampInt(raw.buryPoints, 0, 120, 0),
    multiplier: clampInt(raw.multiplier, 1, 256, 1),
    viewerDelta,
    viewerWon: typeof raw.viewerWon === 'boolean' ? raw.viewerWon : viewerDelta > 0,
    viewerScoreAfter: clampInt(raw.viewerScoreAfter, -1_000_000, 1_000_000, 0),
    accuracy,
    moveCounts,
    decisionCount: clampInt(raw.decisionCount, 0, 64, 0),
    coachHeadline: sanitizeShortString(raw.coachHeadline, 280),
    ...(raw.syncedToServer === true ? { syncedToServer: true } : {}),
  };

  return summary;
}

function validatePriorPlay(raw: unknown, playerCount: number): MoveReviewPriorPlay | null {
  if (!isPlainObject(raw)) return null;
  if (!isValidSeat(raw.seat, playerCount) || !isValidCardId(raw.cardId)) return null;
  return { seat: raw.seat, cardId: raw.cardId };
}

function validatePlayContext(raw: unknown, playerCount: number): MoveReviewPlayContext | null {
  if (!isPlainObject(raw)) return null;
  if (!isValidCardId(raw.playedCardId)) return null;
  const bestCardId =
    raw.bestCardId === null ? null : isValidCardId(raw.bestCardId) ? raw.bestCardId : null;
  if (!isValidSeat(raw.leadSeat, playerCount)) return null;
  const leadEffectiveSuit =
    raw.leadEffectiveSuit === null ||
    raw.leadEffectiveSuit === 'trump' ||
    raw.leadEffectiveSuit === 'clubs' ||
    raw.leadEffectiveSuit === 'spades' ||
    raw.leadEffectiveSuit === 'hearts'
      ? raw.leadEffectiveSuit
      : null;

  const playsBefore: MoveReviewPriorPlay[] = [];
  if (Array.isArray(raw.playsBefore)) {
    for (const p of raw.playsBefore.slice(0, playerCount)) {
      const vp = validatePriorPlay(p, playerCount);
      if (!vp) return null;
      playsBefore.push(vp);
    }
  }
  const winningPlayBefore =
    raw.winningPlayBefore === null
      ? null
      : validatePriorPlay(raw.winningPlayBefore, playerCount);

  const handBeforeIds: CardId[] = [];
  if (Array.isArray(raw.handBeforeIds)) {
    for (const id of raw.handBeforeIds.slice(0, 12)) {
      if (isValidCardId(id)) handBeforeIds.push(id);
    }
  }
  const legalPlayIds: CardId[] = [];
  if (Array.isArray(raw.legalPlayIds)) {
    for (const id of raw.legalPlayIds.slice(0, 12)) {
      if (isValidCardId(id)) legalPlayIds.push(id);
    }
  }
  const equivalentBestCardIds: CardId[] | undefined = Array.isArray(raw.equivalentBestCardIds)
    ? raw.equivalentBestCardIds.filter(isValidCardId).slice(0, 12)
    : undefined;

  return {
    playedCardId: raw.playedCardId,
    bestCardId,
    ...(equivalentBestCardIds ? { equivalentBestCardIds } : {}),
    leadSeat: raw.leadSeat,
    leadEffectiveSuit,
    playsBefore,
    winningPlayBefore,
    trickPointsBefore: clampInt(raw.trickPointsBefore, 0, 120, 0),
    handBeforeIds,
    legalPlayIds,
    partnerRevealedBefore: raw.partnerRevealedBefore === true,
    pickerSeat: raw.pickerSeat !== null && isValidSeat(raw.pickerSeat, playerCount) ? raw.pickerSeat : null,
    partnerSeat:
      raw.partnerSeat !== null && isValidSeat(raw.partnerSeat, playerCount) ? raw.partnerSeat : null,
    goingAlone: raw.goingAlone === true,
    isLeaster: raw.isLeaster === true,
    ...(typeof raw.tacticTag === 'string'
      ? { tacticTag: sanitizeShortString(raw.tacticTag, 48) }
      : {}),
  };
}

function validateReviewEntry(raw: unknown, playerCount: number): MoveReviewEntry | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.id !== 'string' || !raw.id || raw.id.length > 96) return null;
  if (!isValidSeat(raw.seat, playerCount)) return null;
  if (typeof raw.phase !== 'string' || !VALID_PHASES.has(raw.phase as GamePhase)) return null;
  if (
    typeof raw.classification !== 'string' ||
    !VALID_CLASSIFICATIONS.has(raw.classification as MoveClassification)
  ) {
    return null;
  }
  const playContext =
    raw.playContext !== undefined ? validatePlayContext(raw.playContext, playerCount) : null;

  return {
    id: sanitizeShortString(raw.id, 96),
    seat: raw.seat,
    phase: raw.phase as GamePhase,
    trickNumber: clampInt(raw.trickNumber, 0, 10, 0),
    playerActionLabel: sanitizeShortString(raw.playerActionLabel, 80),
    bestActionLabel: sanitizeShortString(raw.bestActionLabel, 80),
    classification: raw.classification as MoveClassification,
    accuracyScore: clampInt(raw.accuracyScore, 0, 100, 0),
    coachComment: sanitizeShortString(raw.coachComment, 800),
    ...(playContext ? { playContext } : {}),
  };
}

function validateHandScoreBreakdown(
  raw: unknown,
  playerCount: PlayerCount,
): HandScoreBreakdown | null {
  if (!isPlainObject(raw)) return null;
  if (
    !Array.isArray(raw.seatDeltas) ||
    raw.seatDeltas.length !== playerCount ||
    !raw.seatDeltas.every((n) => typeof n === 'number' && Number.isFinite(n))
  ) {
    return null;
  }
  const reasons = Array.isArray(raw.reasons)
    ? raw.reasons
        .filter((r): r is string => typeof r === 'string')
        .slice(0, 20)
        .map((r) => sanitizeShortString(r, 200))
    : [];
  const leasterWinnerSeats = Array.isArray(raw.leasterWinnerSeats)
    ? raw.leasterWinnerSeats.filter((s): s is number => isValidSeat(s, playerCount))
    : [];
  const leasterSeatPoints =
    Array.isArray(raw.leasterSeatPoints) && raw.leasterSeatPoints.length === playerCount
      ? raw.leasterSeatPoints.map((n) => clampInt(n, 0, 120, 0))
      : Array(playerCount).fill(0);
  const leasterSeatTricks =
    Array.isArray(raw.leasterSeatTricks) && raw.leasterSeatTricks.length === playerCount
      ? raw.leasterSeatTricks.map((n) => clampInt(n, 0, 10, 0))
      : Array(playerCount).fill(0);

  return {
    isLeaster: raw.isLeaster === true,
    isDoublerRedeal: raw.isDoublerRedeal === true,
    ...(raw.isMisdealRedeal === true ? { isMisdealRedeal: true } : {}),
    ...(raw.misdealBySeat !== undefined &&
    (raw.misdealBySeat === null || isValidSeat(raw.misdealBySeat, playerCount))
      ? { misdealBySeat: raw.misdealBySeat }
      : {}),
    pickerWon: raw.pickerWon === true,
    pickerPoints: clampInt(raw.pickerPoints, 0, 120, 0),
    defenderPoints: clampInt(raw.defenderPoints, 0, 120, 0),
    buryPoints: clampInt(raw.buryPoints, 0, 120, 0),
    pickerTricks: clampInt(raw.pickerTricks, 0, 10, 0),
    defenderTricks: clampInt(raw.defenderTricks, 0, 10, 0),
    multiplier: clampInt(raw.multiplier, 1, 256, 1),
    reasons,
    seatDeltas: raw.seatDeltas.map((n) => clampInt(n, -10_000, 10_000, 0)),
    leasterWinnerSeats,
    leasterSeatPoints,
    leasterSeatTricks,
  };
}

export function validateCompletedHandRecord(raw: unknown): CompletedHandRecord | null {
  const summary = validateHandHistorySummary(raw);
  if (!summary || !isPlainObject(raw)) return null;
  const playerCount = summary.rules.playerCount;

  const deal = validateInitialDeal(raw.initialHands, raw.initialBlind, playerCount);
  if (!deal) return null;

  if (
    !Array.isArray(raw.scoresBefore) ||
    raw.scoresBefore.length !== playerCount ||
    !raw.scoresBefore.every((s) => typeof s === 'number' && Number.isFinite(s) && Math.abs(s) <= 1_000_000)
  ) {
    return null;
  }
  if (
    !Array.isArray(raw.scoresAfter) ||
    raw.scoresAfter.length !== playerCount ||
    !raw.scoresAfter.every((s) => typeof s === 'number' && Number.isFinite(s) && Math.abs(s) <= 1_000_000)
  ) {
    return null;
  }

  if (!Array.isArray(raw.actions) || raw.actions.length > 64) return null;
  const actions: RecordedHandAction[] = [];
  for (const a of raw.actions) {
    const valid = validateRecordedHandAction(a, playerCount);
    if (!valid) return null;
    actions.push(valid);
  }

  if (!Array.isArray(raw.buriedCardIds) || raw.buriedCardIds.length > 2) return null;
  const buriedCardIds: CardId[] = [];
  for (const id of raw.buriedCardIds) {
    if (!isValidCardId(id)) return null;
    buriedCardIds.push(id);
  }

  const result = validateHandScoreBreakdown(raw.result, playerCount);
  if (!result) return null;

  if (!isPlainObject(raw.review)) return null;
  if (!isValidSeat(raw.review.seat, playerCount)) return null;
  const counts = validateMoveCounts(raw.review.counts);
  if (!counts) return null;
  if (!Array.isArray(raw.review.entries) || raw.review.entries.length > 64) return null;
  const entries: MoveReviewEntry[] = [];
  for (const e of raw.review.entries) {
    const validEntry = validateReviewEntry(e, playerCount);
    if (!validEntry) return null;
    entries.push(validEntry);
  }

  const review: HandReviewSummary = {
    seat: raw.review.seat,
    accuracy: clampInt(raw.review.accuracy, 0, 100, 100),
    counts,
    entries,
    coachSummary: sanitizeShortString(raw.review.coachSummary, 400),
  };

  return {
    ...summary,
    initialHands: deal.initialHands,
    initialBlind: deal.initialBlind,
    scoresBefore: raw.scoresBefore.map((s) => Math.round(s)),
    scoresAfter: raw.scoresAfter.map((s) => Math.round(s)),
    actions,
    buriedCardIds,
    result,
    review,
  };
}

export function extractHandHistorySummary(record: CompletedHandRecord): HandHistorySummary {
  return {
    id: record.id,
    version: record.version,
    mode: record.mode,
    matchId: record.matchId,
    ...(record.roomCode ? { roomCode: record.roomCode } : {}),
    handNumber: record.handNumber,
    completedAt: record.completedAt,
    rules: record.rules,
    viewerSeat: record.viewerSeat,
    viewerName: record.viewerName,
    viewerRole: record.viewerRole,
    players: record.players,
    dealerSeat: record.dealerSeat,
    pickerSeat: record.pickerSeat,
    partnerSeat: record.partnerSeat,
    goingAlone: record.goingAlone,
    isLeaster: record.isLeaster,
    isDoublerRedeal: record.isDoublerRedeal,
    ...(record.isMisdealRedeal ? { isMisdealRedeal: true } : {}),
    calledCardId: record.calledCardId,
    ...(record.calledIsUnknown ? { calledIsUnknown: true } : {}),
    crackedBySeat: record.crackedBySeat,
    recracked: record.recracked,
    doublerMultiplier: record.doublerMultiplier,
    contractSummary: record.contractSummary,
    pickerPoints: record.pickerPoints,
    defenderPoints: record.defenderPoints,
    buryPoints: record.buryPoints,
    multiplier: record.multiplier,
    viewerDelta: record.viewerDelta,
    viewerWon: record.viewerWon,
    viewerScoreAfter: record.viewerScoreAfter,
    accuracy: record.accuracy,
    moveCounts: { ...record.moveCounts },
    decisionCount: record.decisionCount,
    coachHeadline: record.coachHeadline,
    ...(record.syncedToServer ? { syncedToServer: true } : {}),
  };
}

export function mergeHandHistorySummaries(
  local: readonly HandHistorySummary[],
  remote: readonly HandHistorySummary[],
  maxCount: number = MAX_LOCAL_HAND_HISTORY,
): HandHistorySummary[] {
  const byId = new Map<string, HandHistorySummary>();

  for (const item of local) {
    byId.set(item.id, item);
  }
  for (const item of remote) {
    const existing = byId.get(item.id);
    const merged: HandHistorySummary = {
      ...(existing ?? item),
      ...item,
      syncedToServer: true,
    };
    byId.set(item.id, merged);
  }

  return Array.from(byId.values())
    .sort((a, b) => {
      if (b.completedAt !== a.completedAt) return b.completedAt - a.completedAt;
      if (b.handNumber !== a.handNumber) return b.handNumber - a.handNumber;
      return b.id.localeCompare(a.id);
    })
    .slice(0, maxCount);
}

export function filterHandHistorySummaries(
  items: readonly HandHistorySummary[],
  filter: HandHistoryFilter,
): HandHistorySummary[] {
  return items.filter((item) => {
    if (filter.mode && filter.mode !== 'all' && item.mode !== filter.mode) {
      return false;
    }
    if (filter.outcome === 'wins' && !item.viewerWon) {
      return false;
    }
    if (filter.outcome === 'losses' && (item.viewerWon || item.viewerDelta >= 0)) {
      return false;
    }
    if (filter.mistakesOnly && item.moveCounts.mistake + item.moveCounts.blunder === 0) {
      return false;
    }
    if (filter.role && filter.role !== 'all' && item.viewerRole !== filter.role) {
      return false;
    }
    if (filter.matchId && item.matchId !== filter.matchId) {
      return false;
    }
    return true;
  });
}

export function computeHandHistoryStats(
  items: readonly HandHistorySummary[],
): HandHistoryAggregateStats {
  const moveCounts: Record<MoveClassification, number> = {
    best: 0,
    good: 0,
    mistake: 0,
    blunder: 0,
  };
  let onlineHands = 0;
  let soloHands = 0;
  let wins = 0;
  let losses = 0;
  let netScore = 0;
  let accSum = 0;
  let accCount = 0;
  let mistakeHands = 0;

  for (const item of items) {
    if (item.mode === 'online-multiplayer') onlineHands++;
    else soloHands++;

    if (!item.isDoublerRedeal && !item.isMisdealRedeal) {
      if (item.viewerWon) wins++;
      else if (item.viewerDelta < 0) losses++;
    }
    netScore += item.viewerDelta;
    moveCounts.best += item.moveCounts.best;
    moveCounts.good += item.moveCounts.good;
    moveCounts.mistake += item.moveCounts.mistake;
    moveCounts.blunder += item.moveCounts.blunder;
    if (item.moveCounts.mistake + item.moveCounts.blunder > 0) {
      mistakeHands++;
    }
    if (item.accuracy !== null && item.decisionCount > 0) {
      accSum += item.accuracy;
      accCount++;
    }
  }

  const decided = wins + losses;
  const recentAccuracies = [...items]
    .filter((item): item is HandHistorySummary & { accuracy: number } => item.accuracy !== null && item.decisionCount > 0)
    .sort((a, b) => a.completedAt - b.completedAt || a.handNumber - b.handNumber)
    .slice(-12)
    .map((item) => ({
      id: item.id,
      accuracy: item.accuracy,
      won: item.viewerWon,
      mode: item.mode,
    }));

  return {
    totalHands: items.length,
    onlineHands,
    soloHands,
    wins,
    losses,
    winRate: decided > 0 ? Math.round((wins / decided) * 100) : 0,
    netScore,
    avgAccuracy: accCount > 0 ? Math.round(accSum / accCount) : null,
    moveCounts,
    mistakeHands,
    recentAccuracies,
  };
}

export function formatHandHistoryContract(info: HandHistoryContractInput): string {
  if (info.isMisdealRedeal) {
    return 'Misdeal · No Ace, No Face, No Trump';
  }
  if (info.isDoublerRedeal) {
    return `All Passed · ${info.doublerMultiplier}x Doubler`;
  }
  if (info.isLeaster) {
    return 'Leaster';
  }
  const suffixParts: string[] = [];
  if (info.doublerMultiplier > 1) {
    suffixParts.push(`${info.doublerMultiplier}x Doubler`);
  }
  if (info.recracked) {
    suffixParts.push('Recracked 4x');
  } else if (info.crackedBySeat !== null) {
    suffixParts.push('Cracked 2x');
  }
  const suffix = suffixParts.length > 0 ? ` · ${suffixParts.join(' · ')}` : '';

  if (info.rules.playerCount === 3) {
    return `1 vs. 2${suffix}`;
  }
  if (info.goingAlone) {
    if (info.rules.partnerRule === 'jack-of-diamonds') {
      return `Silent Solo (J♦)${suffix}`;
    }
    return `Going Alone${suffix}`;
  }
  if (info.rules.partnerRule === 'jack-of-diamonds') {
    return `Partner J♦${suffix}`;
  }
  if (info.calledCardId) {
    const cardLabel = formatCardShort(info.calledCardId);
    return `Called ${cardLabel}${info.calledIsUnknown ? ' (Unknown)' : ''}${suffix}`;
  }
  return `Called Ace${suffix}`;
}

export function resolveViewerRole(
  stateLike: {
    isLeaster: boolean;
    pickerSeat: number | null;
    partnerSeat: number | null;
    goingAlone: boolean;
  },
  viewerSeat: number,
): HandViewerRole {
  if (stateLike.isLeaster) return 'leaster';
  if (stateLike.pickerSeat === viewerSeat) {
    return stateLike.goingAlone ? 'solo' : 'picker';
  }
  if (!stateLike.goingAlone && stateLike.partnerSeat === viewerSeat) {
    return 'partner';
  }
  return 'defender';
}

export function getAdjacentMatchHands(
  summaries: readonly HandHistorySummary[],
  current: Pick<HandHistorySummary, 'id' | 'matchId' | 'handNumber'>,
): { prev: HandHistorySummary | null; next: HandHistorySummary | null; index: number; total: number } {
  const sameMatch = summaries
    .filter((item) => item.matchId === current.matchId)
    .sort((a, b) => a.handNumber - b.handNumber || a.completedAt - b.completedAt);

  const idx = sameMatch.findIndex((item) => item.id === current.id);
  if (idx < 0) {
    return { prev: null, next: null, index: 0, total: sameMatch.length };
  }
  return {
    prev: idx > 0 ? sameMatch[idx - 1] : null,
    next: idx + 1 < sameMatch.length ? sameMatch[idx + 1] : null,
    index: idx,
    total: sameMatch.length,
  };
}

export function toCallOptionLabel(option: RecordedHandAction): CallOption | null {
  if (option.type !== 'call') return null;
  if (option.option.type === 'alone') {
    return {
      type: 'alone',
      label: 'Go Alone',
      description: 'Play 1 vs. 4 for double stakes.',
    };
  }
  const short = formatCardShort(option.option.cardId);
  return {
    type: 'call',
    suit: option.option.suit,
    rank: option.option.rank,
    cardId: option.option.cardId,
    label: option.option.isUnknown ? `Call ${short} (Unknown)` : `Call ${short}`,
    description: option.option.isUnknown
      ? 'Play Card Under until the called suit is led.'
      : `Call ${short} as partner.`,
    ...(option.option.isUnknown ? { isUnknown: true } : {}),
    ...(option.option.underCardId ? { underCardId: option.option.underCardId } : {}),
  };
}

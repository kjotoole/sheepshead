import { getCard, MASTER_DECK } from './cards';
import { canSeatSeeGoingAlone, getIllegalPlayReasons, getLegalPlays } from './rules';
import { FORBIDDEN_KEYS, isPlainObject } from './settingsValidation';
import {
  BlitzType,
  CallOption,
  Card,
  CardId,
  FailSuit,
  GameState,
  HouseRules,
  PlayedCard,
  PlayerConfig,
  AvatarId,
  ConnectionStatus,
} from './types';

type OnlineRoomStatus = 'waiting' | 'playing' | 'closed';
export type TurnTimerSeconds = 0 | 30 | 60 | 120;

export const TURN_TIMER_OPTIONS: readonly TurnTimerSeconds[] = [0, 30, 60, 120];
export const DEFAULT_TURN_TIMER_SECONDS: TurnTimerSeconds = 60;
export const ONLINE_TRICK_PAUSE_MS = 1600;
export const ONLINE_BOT_DELAY_MS = 640;
export const ONLINE_ROOM_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
/** @public Loaded dynamically by server/roomService.mjs */
export const ONLINE_DISCONNECT_BANK_MS = 60_000; // 60s per game per human player
/** @public Loaded dynamically by server/roomService.mjs */
export const ONLINE_RECONNECTING_THRESHOLD_MS = 12_000;
/** @public Loaded dynamically by server/roomService.mjs */
export const ONLINE_DISCONNECT_THRESHOLD_MS = 18_000;
/** @public Loaded dynamically by server/roomService.mjs */
export const ONLINE_LONG_POLL_MAX_MS = 10_000;

// Unambiguous Crockford-inspired uppercase alphabet (no 0/O/1/I/L)
export const ROOM_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
/** @public Loaded dynamically by server/roomService.mjs */
export const ROOM_CODE_LENGTH = 10;

const VALID_CARD_ID_SET = new Set<string>(MASTER_DECK.map((c) => c.id));
const VALID_FAIL_SUITS = new Set<FailSuit>(['clubs', 'spades', 'hearts']);
const VALID_ROOM_CODE_RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{10}$/;
const VALID_INVITE_TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;
const VALID_CLIENT_ACTION_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export type OnlineReactionId =
  | 'nice'
  | 'schmear'
  | 'trump'
  | 'ouch'
  | 'oops'
  | 'cheers'
  | 'hurry'
  | 'gg';

export interface OnlineReactionDef {
  id: OnlineReactionId;
  label: string;
}

export const ONLINE_REACTIONS: readonly OnlineReactionDef[] = [
  { id: 'nice', label: 'Nice!' },
  { id: 'schmear', label: 'Schmear!' },
  { id: 'trump', label: 'Big trump!' },
  { id: 'ouch', label: 'Ouch!' },
  { id: 'oops', label: 'Oops' },
  { id: 'cheers', label: 'Cheers' },
  { id: 'hurry', label: 'Your turn' },
  { id: 'gg', label: 'Good hand' },
];

const VALID_REACTION_ID_SET = new Set<string>(ONLINE_REACTIONS.map((r) => r.id));

export function isValidReactionId(raw: unknown): raw is OnlineReactionId {
  return typeof raw === 'string' && VALID_REACTION_ID_SET.has(raw);
}

export function getReactionById(id: string): OnlineReactionDef | undefined {
  return ONLINE_REACTIONS.find((r) => r.id === id);
}

export interface OnlineReactionEvent {
  id: string;
  seat: number;
  reactionId: OnlineReactionId;
  createdAt: number;
}

export interface OnlineTableNotice {
  id: string;
  type: 'player-disconnected' | 'player-reconnected' | 'bot-takeover' | 'human-returned';
  seat: number;
  displayName: string;
  message: string;
  createdAt: number;
}

/**
 * Strictly public, zero-hidden-information event emitted for each authoritative
 * step inside a batched bot chain so clients can replay bot turns & trick clears
 * smoothly at Play-vs-Bots cadence from a SINGLE server round-trip.
 */
export interface OnlineActionEvent {
  seq: number;
  handNumber: number;
  phase: GameState['phase'];
  type:
    | 'pick'
    | 'pass'
    | 'bury'
    | 'call'
    | 'crack'
    | 'no-crack'
    | 'play-card'
    | 'advance-trick'
    | 'player-disconnected'
    | 'player-reconnected'
    | 'bot-takeover'
    | 'human-returned';
  seat?: number;
  card?: Card;
  isCardUnder?: boolean;
  trickNumber?: number;
  leadSeat?: number;
  winnerSeat?: number | null;
  trickPoints?: number;
  partnerRevealed?: boolean;
  goingAlone?: boolean;
  isLeaster?: boolean;
  blitzType?: BlitzType;
  logText?: string;
  logEmphasis?: 'normal' | 'highlight' | 'warn';
  delayMs: number;
}

interface OnlineSeatSummary {
  seat: number;
  occupied: boolean;
  displayName: string;
  avatarId: AvatarId;
  avatarUrl?: string;
  rating: number;
  seatType: 'remote-human' | 'bot' | 'empty';
  botId?: string;
  playStyleLabel?: string;
  isHost: boolean;
  isReady: boolean;
  isYou: boolean;
  hasPlayBadge: boolean;
  connectionStatus: ConnectionStatus;
  readyForNextHand: boolean;
  disconnectBankRemainingMs?: number;
  disconnectDeadlineAt?: number | null;
  botReplacedHuman?: boolean;
  canReclaim?: boolean;
}

export interface OnlineLobbyPreview {
  roomCode: string;
  status: OnlineRoomStatus;
  hostName: string;
  rules: HouseRules;
  turnTimerSeconds: TurnTimerSeconds;
  seats: OnlineSeatSummary[];
  openSeatCount: number;
  occupiedCount: number;
  humanCount: number;
  canJoin: boolean;
  isMember: boolean;
  viewerSeat: number | null;
  createdAt: number;
  expiresAt: number;
}

export interface OnlineMyRoomSummary {
  roomCode: string;
  status: OnlineRoomStatus;
  hostName: string;
  playerCount: number;
  humanCount: number;
  handNumber: number;
  phase: GameState['phase'] | null;
  isHost: boolean;
  isYourTurn: boolean;
  replacedByBot?: boolean;
  viewerSeat: number;
  rules: HouseRules;
  updatedAt: number;
  expiresAt: number;
}

export interface OnlineViewerPrivate {
  legalPlayIds: CardId[];
  illegalPlayReasons: Partial<Record<CardId, string>>;
  callableOptions: CallOption[];
  canCrack?: boolean;
}

export interface SanitizedOnlineGameState extends GameState {
  handCounts: number[];
  blindCount: number;
  buriedCount: number;
}

export interface OnlineRoomView {
  roomCode: string;
  status: OnlineRoomStatus;
  version: number;
  hostSeat: number;
  viewerSeat: number;
  inviteToken?: string;
  rules: HouseRules;
  turnTimerSeconds: TurnTimerSeconds;
  seats: OnlineSeatSummary[];
  turnDeadlineAt: number | null;
  trickAdvanceAt: number | null;
  nextTickAt: number | null;
  serverNow: number;
  game: SanitizedOnlineGameState | null;
  viewerPrivate: OnlineViewerPrivate | null;
  lastReaction: OnlineReactionEvent | null;
  lastTableNotice?: OnlineTableNotice | null;
  recentEvents?: OnlineActionEvent[];
  eventSeq?: number;
  readyNextHandCount: number;
  humanCount: number;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
}

export interface OnlineRoomPollUnchanged {
  ok: true;
  unchanged: true;
  version: number;
  serverNow: number;
  nextTickAt: number | null;
  turnDeadlineAt: number | null;
  trickAdvanceAt: number | null;
  seats: OnlineSeatSummary[];
  lastReaction: OnlineReactionEvent | null;
  lastTableNotice?: OnlineTableNotice | null;
  eventSeq?: number;
}

export type ClientOnlineAction =
  | { type: 'pick'; pick: boolean; blitz?: BlitzType }
  | { type: 'bury'; cardIds: [CardId, CardId] }
  | { type: 'call'; option: CallOption }
  | { type: 'crack'; crack: boolean }
  | { type: 'play-card'; cardId: CardId };

export function normalizeRoomCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function formatRoomCodeDisplay(code: string): string {
  const clean = normalizeRoomCode(code);
  if (clean.length !== ROOM_CODE_LENGTH) return clean;
  return `${clean.slice(0, 5)}-${clean.slice(5)}`;
}

export function isValidRoomCode(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  return VALID_ROOM_CODE_RE.test(normalizeRoomCode(raw));
}

export function isValidInviteToken(raw: unknown): raw is string {
  return typeof raw === 'string' && VALID_INVITE_TOKEN_RE.test(raw.trim());
}

export function isValidClientActionId(raw: unknown): raw is string {
  return typeof raw === 'string' && VALID_CLIENT_ACTION_ID_RE.test(raw.trim());
}

export function isValidTurnTimer(raw: unknown): raw is TurnTimerSeconds {
  return raw === 0 || raw === 30 || raw === 60 || raw === 120;
}

export function buildInviteUrl(origin: string, roomCode: string, inviteToken: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const cleanCode = normalizeRoomCode(roomCode);
  return `${cleanOrigin}/join?code=${encodeURIComponent(cleanCode)}&t=${encodeURIComponent(inviteToken.trim())}`;
}

export function extractInviteFromInput(rawInput: string): {
  code: string;
  inviteToken: string;
} | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  // Try parsing as a full invite URL or query path
  if (trimmed.includes('code=') || trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('/join')) {
    try {
      const url = trimmed.startsWith('/')
        ? new URL(trimmed, 'https://sheepshead.local')
        : new URL(trimmed);
      const code = normalizeRoomCode(url.searchParams.get('code') ?? '');
      const token = (url.searchParams.get('t') ?? url.searchParams.get('token') ?? '').trim();
      if (isValidRoomCode(code)) {
        return { code, inviteToken: isValidInviteToken(token) ? token : '' };
      }
    } catch {
      // Fall through to raw code check
    }
  }

  const normalized = normalizeRoomCode(trimmed);
  if (isValidRoomCode(normalized)) {
    return { code: normalized, inviteToken: '' };
  }
  return null;
}

function hasForbiddenKeysDeep(value: unknown, depth = 0): boolean {
  if (depth > 8) return true;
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

export function isValidCardId(raw: unknown): raw is CardId {
  return typeof raw === 'string' && VALID_CARD_ID_SET.has(raw);
}

/**
 * Strictly validates an untrusted client multiplayer action payload.
 * Rejects prototype-pollution keys, invalid card IDs, `advance-trick`, `start-next-hand`,
 * and any spoofed `seat` field that does not match `actorSeat`.
 */
export function validateClientGameAction(
  raw: unknown,
  actorSeat?: number,
): { ok: true; action: ClientOnlineAction } | { ok: false; error: string } {
  if (!isPlainObject(raw) || hasForbiddenKeysDeep(raw)) {
    return { ok: false, error: 'Invalid action payload' };
  }

  if (raw.seat !== undefined) {
    if (actorSeat === undefined || typeof raw.seat !== 'number' || raw.seat !== actorSeat) {
      return { ok: false, error: 'Action seat does not match your seat' };
    }
  }

  const type = raw.type;
  if (type === 'pick') {
    if (typeof raw.pick !== 'boolean') {
      return { ok: false, error: 'pick action requires boolean pick' };
    }
    if (raw.blitz !== undefined) {
      if (!raw.pick) {
        return { ok: false, error: 'Cannot declare blitz when passing' };
      }
      if (raw.blitz !== 'high-queens' && raw.blitz !== 'low-queens') {
        return { ok: false, error: 'Invalid blitz type' };
      }
      return { ok: true, action: { type: 'pick', pick: raw.pick, blitz: raw.blitz } };
    }
    return { ok: true, action: { type: 'pick', pick: raw.pick } };
  }

  if (type === 'crack') {
    if (typeof raw.crack !== 'boolean') {
      return { ok: false, error: 'crack action requires boolean crack' };
    }
    return { ok: true, action: { type: 'crack', crack: raw.crack } };
  }

  if (type === 'play-card') {
    if (!isValidCardId(raw.cardId)) {
      return { ok: false, error: 'Invalid cardId' };
    }
    return { ok: true, action: { type: 'play-card', cardId: raw.cardId } };
  }

  if (type === 'bury') {
    if (!Array.isArray(raw.cardIds) || raw.cardIds.length !== 2) {
      return { ok: false, error: 'bury action requires exactly 2 cardIds' };
    }
    const [a, b] = raw.cardIds;
    if (!isValidCardId(a) || !isValidCardId(b) || a === b) {
      return { ok: false, error: 'bury action requires 2 distinct valid cardIds' };
    }
    return { ok: true, action: { type: 'bury', cardIds: [a, b] } };
  }

  if (type === 'call') {
    if (!isPlainObject(raw.option)) {
      return { ok: false, error: 'call action requires an option object' };
    }
    const opt = raw.option;
    if (opt.type === 'alone') {
      return {
        ok: true,
        action: {
          type: 'call',
          option: {
            type: 'alone',
            label: 'Go Alone',
            description: 'Play 1 vs. 4 for double stakes.',
          },
        },
      };
    }
    if (opt.type === 'call') {
      if (
        typeof opt.suit !== 'string' ||
        !VALID_FAIL_SUITS.has(opt.suit as FailSuit) ||
        (opt.rank !== 'A' && opt.rank !== '10')
      ) {
        return { ok: false, error: 'Invalid called card suit or rank' };
      }
      const expectedCardId = `${opt.rank}-${opt.suit}` as CardId;
      if (opt.cardId !== undefined && opt.cardId !== expectedCardId) {
        return { ok: false, error: 'Called cardId does not match suit and rank' };
      }
      const isUnknown = opt.isUnknown === true;
      let underCardId: CardId | undefined;
      if (isUnknown) {
        if (!isValidCardId(opt.underCardId)) {
          return { ok: false, error: 'Unknown call requires a valid underCardId' };
        }
        if (getCard(opt.underCardId).isTrump) {
          return { ok: false, error: 'Unknown call Card Under must be a fail card' };
        }
        underCardId = opt.underCardId;
      }
      return {
        ok: true,
        action: {
          type: 'call',
          option: {
            type: 'call',
            suit: opt.suit as FailSuit,
            rank: opt.rank,
            cardId: expectedCardId,
            label: `Call ${opt.rank}`,
            description: '',
            ...(isUnknown ? { isUnknown: true, underCardId } : {}),
          },
        },
      };
    }
    return { ok: false, error: 'Invalid call option type' };
  }

  return { ok: false, error: 'Unsupported online action type' };
}

function cloneCard(card: Card): Card {
  return {
    id: card.id,
    suit: card.suit,
    rank: card.rank,
    isTrump: card.isTrump,
    trumpOrder: card.trumpOrder,
    failOrder: card.failOrder,
    points: card.points,
    effectiveSuit: card.effectiveSuit,
  };
}

function sanitizePlayerConfigForPublic(p: PlayerConfig): PlayerConfig {
  return {
    seat: p.seat,
    name: p.name,
    isHuman: p.isHuman,
    avatar: p.avatar,
    personality: {
      preset: p.personality.preset,
      difficulty: p.personality.difficulty,
      riskAppetite: 50,
      goAloneTendency: 50,
      schmearAggression: 50,
      trumpAggression: 50,
    },
    ...(p.seatType ? { seatType: p.seatType } : {}),
    ...(p.botId ? { botId: p.botId } : {}),
    ...(p.playStyleLabel ? { playStyleLabel: p.playStyleLabel } : {}),
    ...(p.avatarId ? { avatarId: p.avatarId } : {}),
    ...(typeof p.rating === 'number' ? { rating: p.rating } : {}),
    ...(p.connectionStatus ? { connectionStatus: p.connectionStatus } : {}),
  };
}

function hasCardUnderBeenPlayed(state: GameState): boolean {
  for (const trick of state.completedTricks) {
    if (trick.plays.some((p) => p.isCardUnder)) return true;
  }
  return state.currentTrick.plays.some((p) => p.isCardUnder);
}

/**
 * STRICT allowlist hidden-information sanitizer for online multiplayer.
 *
 * Guarantees ZERO information disclosure to bots or modified clients:
 * - Other seats' hands are ALWAYS `[]` (only `handCounts` integers are sent).
 * - `blind` is ALWAYS `[]` (only `blindCount` integer is sent).
 * - `buried` is `[]` for everyone except the Picker (and revealed only at `hand-over`).
 * - `partnerSeat` is `null` for everyone except the secret partner themselves until revealed or `hand-over`.
 * - `calledCard.underCardId` is stripped for everyone except the Picker until played or `hand-over`.
 * - `lastHandResult` is `null` until `hand-over`.
 * - Never spreads raw `...state`, so future secret fields cannot leak accidentally.
 */
export function sanitizeOnlineGameState(
  state: GameState,
  viewerSeat: number,
): SanitizedOnlineGameState {
  const count = state.rules.playerCount;
  const safeViewer =
    Number.isInteger(viewerSeat) && viewerSeat >= 0 && viewerSeat < count
      ? viewerSeat
      : -1;

  const visibleGoingAlone = canSeatSeeGoingAlone(state, safeViewer);

  const canSeePartner =
    visibleGoingAlone ||
    state.partnerRevealed ||
    state.phase === 'hand-over' ||
    (safeViewer >= 0 && state.partnerSeat === safeViewer);

  const canSeeBuried =
    state.phase === 'hand-over' ||
    (safeViewer >= 0 && state.pickerSeat === safeViewer);

  const canSeeUnderCardId =
    state.phase === 'hand-over' ||
    (safeViewer >= 0 && state.pickerSeat === safeViewer) ||
    hasCardUnderBeenPlayed(state);

  const sanitizedHands: Card[][] = state.hands.map((hand, seatIdx) =>
    seatIdx === safeViewer ? hand.map(cloneCard) : [],
  );
  const handCounts = state.hands.map((hand) => hand.length);

  const sanitizedBuried = canSeeBuried ? state.buried.map(cloneCard) : [];

  const sanitizedCalledCard = state.calledCard
    ? {
        suit: state.calledCard.suit,
        rank: state.calledCard.rank,
        cardId: state.calledCard.cardId,
        ...(state.calledCard.isUnknown ? { isUnknown: true } : {}),
        ...(state.calledCard.isUnknown && canSeeUnderCardId && state.calledCard.underCardId
          ? { underCardId: state.calledCard.underCardId }
          : {}),
      }
    : null;

  return {
    handNumber: state.handNumber,
    dealerSeat: state.dealerSeat,
    doublerMultiplier: state.doublerMultiplier,
    rules: {
      playerCount: state.rules.playerCount,
      partnerRule: state.rules.partnerRule,
      allPassRule: state.rules.allPassRule,
      allowCracking: state.rules.allowCracking,
      allowCallTen: state.rules.allowCallTen,
      allowUnknown: state.rules.allowUnknown,
      schneiderBonus: state.rules.schneiderBonus,
      noTrickerBonus: state.rules.noTrickerBonus,
      doubleOnTheBump: state.rules.doubleOnTheBump,
      blitzRule: state.rules.blitzRule ?? 'none',
      allowNoAceNoFaceNoTrump: state.rules.allowNoAceNoFaceNoTrump === true,
    },
    players: state.players.map(sanitizePlayerConfigForPublic),
    hands: sanitizedHands,
    handCounts,
    blind: [],
    blindCount: state.blind.length,
    buried: sanitizedBuried,
    buriedCount: state.buried.length,
    phase: state.phase,
    turnSeat: state.turnSeat,
    passedSeats: [...state.passedSeats],
    pickerSeat: state.pickerSeat,
    partnerSeat: canSeePartner ? state.partnerSeat : null,
    partnerRevealed: state.partnerRevealed,
    goingAlone: visibleGoingAlone,
    isLeaster: state.isLeaster,
    calledCard: sanitizedCalledCard,
    calledPartnerCardId: state.calledPartnerCardId,
    calledSuitLed: state.calledSuitLed,
    crackingQueue: [...state.crackingQueue],
    crackedBySeat: state.crackedBySeat,
    recracked: state.recracked,
    blitzedBySeat: state.blitzedBySeat ?? null,
    blitzType: state.blitzType ?? null,
    blitzCards: Array.isArray(state.blitzCards) ? [...state.blitzCards] : [],
    currentTrick: {
      number: state.currentTrick.number,
      leadSeat: state.currentTrick.leadSeat,
      leadEffectiveSuit: state.currentTrick.leadEffectiveSuit,
      plays: state.currentTrick.plays.map((play) => ({
        seat: play.seat,
        card: cloneCard(play.card),
        ...(play.isCardUnder ? { isCardUnder: true } : {}),
      })),
      winnerSeat: state.currentTrick.winnerSeat,
      points: state.currentTrick.points,
    },
    completedTricks: state.completedTricks.map((trick) => ({
      number: trick.number,
      leadSeat: trick.leadSeat,
      leadEffectiveSuit: trick.leadEffectiveSuit,
      plays: trick.plays.map((play) => ({
        seat: play.seat,
        card: cloneCard(play.card),
        ...(play.isCardUnder ? { isCardUnder: true } : {}),
      })),
      winnerSeat: trick.winnerSeat,
      points: trick.points,
    })),
    trickPoints: [...state.trickPoints],
    trickCounts: [...state.trickCounts],
    scores: [...state.scores],
    lastHandResult: state.phase === 'hand-over' && state.lastHandResult
      ? {
          isLeaster: state.lastHandResult.isLeaster,
          isDoublerRedeal: state.lastHandResult.isDoublerRedeal,
          ...(state.lastHandResult.isMisdealRedeal ? { isMisdealRedeal: true } : {}),
          ...(state.lastHandResult.misdealBySeat !== undefined
            ? { misdealBySeat: state.lastHandResult.misdealBySeat }
            : {}),
          pickerWon: state.lastHandResult.pickerWon,
          pickerPoints: state.lastHandResult.pickerPoints,
          defenderPoints: state.lastHandResult.defenderPoints,
          buryPoints: state.lastHandResult.buryPoints,
          pickerTricks: state.lastHandResult.pickerTricks,
          defenderTricks: state.lastHandResult.defenderTricks,
          multiplier: state.lastHandResult.multiplier,
          reasons: [...state.lastHandResult.reasons],
          seatDeltas: [...state.lastHandResult.seatDeltas],
          leasterWinnerSeats: [...state.lastHandResult.leasterWinnerSeats],
          leasterSeatPoints: [...state.lastHandResult.leasterSeatPoints],
          leasterSeatTricks: [...state.lastHandResult.leasterSeatTricks],
        }
      : null,
    actionLog: state.actionLog.slice(-40).map((entry) => ({
      id: entry.id,
      text: entry.text,
      ...(entry.seat !== undefined ? { seat: entry.seat } : {}),
      ...(entry.emphasis ? { emphasis: entry.emphasis } : {}),
    })),
  };
}

/**
 * Computes ONLY the private legal moves / callable options for `viewerSeat` when it is their turn.
 */
export function buildOnlineViewerPrivate(
  state: GameState,
  viewerSeat: number,
  callableOptionsForPicker?: CallOption[],
): OnlineViewerPrivate {
  const isPlayingTurn = state.phase === 'playing' && state.turnSeat === viewerSeat;
  const isCallingTurn = state.phase === 'calling' && state.pickerSeat === viewerSeat && state.turnSeat === viewerSeat;
  const isCrackingTurn = state.phase === 'cracking' && state.turnSeat === viewerSeat;
  const canCrack =
    isCrackingTurn &&
    (viewerSeat === state.pickerSeat ||
      ((state.goingAlone || viewerSeat !== state.partnerSeat) &&
        !state.passedSeats.includes(viewerSeat)));

  return {
    legalPlayIds: isPlayingTurn ? getLegalPlays(state, viewerSeat).map((c) => c.id) : [],
    illegalPlayReasons: isPlayingTurn ? getIllegalPlayReasons(state, viewerSeat) : {},
    callableOptions: isCallingTurn && callableOptionsForPicker ? callableOptionsForPicker : [],
    ...(isCrackingTurn ? { canCrack } : {}),
  };
}

export interface OnlineReplayFrame {
  trickNumber: number;
  plays: PlayedCard[];
  phase: 'picking' | 'burying' | 'calling' | 'cracking' | 'playing' | 'trick-over';
  winnerSeat: number | null;
  trickPoints: number;
  activeSeat: number | null;
  partnerRevealed: boolean;
  logText?: string;
  logEmphasis?: 'normal' | 'highlight' | 'warn';
  durationMs: number;
  sound?: 'play' | 'trumpSlam' | 'sweep' | 'bury' | 'select';
}

export interface OnlineReplayBaseState {
  trickNumber: number;
  plays: PlayedCard[];
  phase: string;
  winnerSeat: number | null;
  partnerRevealed?: boolean;
}

export function buildOnlineDisplayGameState(
  state: SanitizedOnlineGameState,
  replayFrame: OnlineReplayFrame | null,
  viewerSeat: number,
): SanitizedOnlineGameState {
  if (!replayFrame) return state;
  const isPreContract = replayFrame.phase === 'picking';
  const isPreCall =
    isPreContract || replayFrame.phase === 'burying' || replayFrame.phase === 'calling';
  const partnerRevealed = isPreCall ? false : Boolean(replayFrame.partnerRevealed);
  const canSeePartnerNow =
    !isPreCall && (partnerRevealed || state.partnerSeat === viewerSeat);
  const partnerSeat = canSeePartnerNow ? state.partnerSeat : null;
  const visibleGoingAlone = isPreCall
    ? false
    : canSeatSeeGoingAlone({ ...state, partnerRevealed }, viewerSeat);
  const completedTricks = state.completedTricks.filter(
    (t) => t.number < replayFrame.trickNumber,
  );
  const playerCount = state.rules.playerCount;
  const initialHandSize = playerCount === 5 ? 6 : 10;
  const seatCount = state.handCounts.length;
  let handCounts: number[];
  if (replayFrame.phase === 'playing' || replayFrame.phase === 'trick-over') {
    const playedBeforeTrick = Math.max(0, replayFrame.trickNumber - 1);
    const playedInFrameSeats = new Set(replayFrame.plays.map((p) => p.seat));
    handCounts = Array.from({ length: seatCount }, (_, seat) =>
      Math.max(0, initialHandSize - playedBeforeTrick - (playedInFrameSeats.has(seat) ? 1 : 0)),
    );
  } else if (
    replayFrame.phase === 'burying' &&
    replayFrame.sound !== 'bury' &&
    state.pickerSeat !== null
  ) {
    handCounts = Array.from({ length: seatCount }, (_, seat) =>
      seat === state.pickerSeat ? initialHandSize + 2 : initialHandSize,
    );
  } else {
    handCounts = Array.from({ length: seatCount }, () => initialHandSize);
  }

  // Rewind scores until hand-over replay completes so no delta appears early.
  const scores =
    state.phase === 'hand-over' && state.lastHandResult
      ? state.scores.map((s, idx) => s - (state.lastHandResult!.seatDeltas[idx] ?? 0))
      : state.scores;

  // Rewind trickPoints & trickCounts strictly to tricks fully played out on screen.
  const trickPoints = Array(seatCount).fill(0);
  const trickCounts = Array(seatCount).fill(0);
  for (const trick of completedTricks) {
    if (
      trick.winnerSeat !== null &&
      trick.winnerSeat >= 0 &&
      trick.winnerSeat < seatCount
    ) {
      trickPoints[trick.winnerSeat] += trick.points;
      trickCounts[trick.winnerSeat] += 1;
    }
  }
  if (
    replayFrame.phase === 'trick-over' &&
    replayFrame.winnerSeat !== null &&
    replayFrame.winnerSeat >= 0 &&
    replayFrame.winnerSeat < seatCount
  ) {
    trickPoints[replayFrame.winnerSeat] += replayFrame.trickPoints;
    trickCounts[replayFrame.winnerSeat] += 1;
  }

  // Rewind currentTrick so acting-order badges and trick stats match the visible frame.
  const matchedTrick =
    state.completedTricks.find((t) => t.number === replayFrame.trickNumber) ??
    (state.currentTrick.number === replayFrame.trickNumber ? state.currentTrick : null);
  const prevTrickWinner =
    completedTricks.length > 0
      ? completedTricks[completedTricks.length - 1].winnerSeat
      : null;
  const leadSeat =
    replayFrame.plays.length > 0
      ? replayFrame.plays[0].seat
      : matchedTrick
        ? matchedTrick.leadSeat
        : prevTrickWinner !== null
          ? prevTrickWinner
          : (state.dealerSeat + 1) % playerCount;
  const currentTrick = {
    number: replayFrame.trickNumber,
    leadSeat,
    leadEffectiveSuit:
      replayFrame.plays.length > 0 ? replayFrame.plays[0].card.effectiveSuit : null,
    plays: replayFrame.plays,
    winnerSeat: replayFrame.winnerSeat,
    points: replayFrame.trickPoints,
  };

  // Rewind doublerMultiplier when replaying a completed hand or doubler redeal.
  let doublerMultiplier = state.doublerMultiplier;
  if (state.phase === 'hand-over' && state.lastHandResult) {
    if (state.lastHandResult.isDoublerRedeal) {
      doublerMultiplier = Math.max(1, Math.floor(state.doublerMultiplier / 2));
    } else {
      for (const reason of state.lastHandResult.reasons) {
        const match = /^Doubler stakes \((\d+)x\)$/.exec(reason);
        if (match) {
          doublerMultiplier = Number(match[1]);
          break;
        }
      }
    }
  }

  const isPreBuryComplete =
    isPreContract || (replayFrame.phase === 'burying' && replayFrame.sound !== 'bury');
  const blindCount = isPreContract
    ? 2
    : isPreBuryComplete
      ? 0
      : state.isLeaster
        ? 2
        : 0;
  const buried = isPreBuryComplete ? [] : state.buried;
  const buriedCount = isPreBuryComplete ? 0 : state.isLeaster ? 0 : state.buriedCount;

  return {
    ...state,
    phase: replayFrame.phase,
    turnSeat: replayFrame.activeSeat ?? state.turnSeat,
    pickerSeat: isPreContract ? null : state.pickerSeat,
    partnerSeat,
    partnerRevealed,
    goingAlone: visibleGoingAlone,
    isLeaster: isPreContract ? false : state.isLeaster,
    calledCard: isPreCall ? null : state.calledCard,
    calledPartnerCardId: isPreCall ? null : state.calledPartnerCardId,
    crackedBySeat: isPreCall ? null : state.crackedBySeat,
    recracked: isPreCall ? false : state.recracked,
    blitzedBySeat: isPreContract ? null : state.blitzedBySeat,
    blitzType: isPreContract ? null : state.blitzType,
    blitzCards: isPreContract ? [] : state.blitzCards,
    doublerMultiplier,
    blindCount,
    buried,
    buriedCount,
    currentTrick,
    completedTricks,
    trickPoints,
    trickCounts,
    scores,
    lastHandResult: null,
    handCounts,
  };
}

export function buildOnlineReplayFrames(
  events: OnlineActionEvent[],
  base: OnlineReplayBaseState,
  viewerSeat: number,
  opts?: { isFreshHandStart?: boolean; elapsedMs?: number },
): OnlineReplayFrame[] {
  const frames: OnlineReplayFrame[] = [];
  let curTrickNum = base.trickNumber;
  let curPlays: PlayedCard[] = [...base.plays];
  let curPhase: OnlineReplayFrame['phase'] =
    base.phase === 'trick-over'
      ? 'trick-over'
      : base.phase === 'picking' ||
          base.phase === 'burying' ||
          base.phase === 'calling' ||
          base.phase === 'cracking'
        ? base.phase
        : 'playing';
  let curWinner: number | null = base.winnerSeat;
  let curPoints = curPlays.reduce((sum, p) => sum + (p.card?.points ?? 0), 0);
  let curPartnerRevealed = opts?.isFreshHandStart ? false : Boolean(base.partnerRevealed);
  let insertedPreBotBeat = false;
  let lastFrameWasTrickOver = curPhase === 'trick-over';

  if (opts?.isFreshHandStart) {
    frames.push({
      trickNumber: 1,
      plays: [],
      phase: 'picking',
      winnerSeat: null,
      trickPoints: 0,
      activeSeat: null,
      partnerRevealed: false,
      logText: 'Dealing new hand…',
      logEmphasis: 'normal',
      durationMs: 500,
    });
    insertedPreBotBeat = true;
    lastFrameWasTrickOver = false;
  }

  for (const ev of events) {
    const isSelf = ev.seat === viewerSeat;

    if (ev.type === 'play-card' && ev.card && typeof ev.seat === 'number') {
      const evTrickNum = ev.trickNumber ?? curTrickNum;
      if (evTrickNum !== curTrickNum) {
        curTrickNum = evTrickNum;
        curPlays = [];
        curWinner = null;
        curPhase = 'playing';
        lastFrameWasTrickOver = false;
      }

      if (!isSelf && ev.delayMs > 0 && !insertedPreBotBeat && !opts?.isFreshHandStart) {
        const preDelay =
          typeof opts?.elapsedMs === 'number'
            ? Math.max(200, ONLINE_BOT_DELAY_MS - opts.elapsedMs)
            : ONLINE_BOT_DELAY_MS;
        frames.push({
          trickNumber: curTrickNum,
          plays: [...curPlays],
          phase: 'playing',
          winnerSeat: null,
          trickPoints: curPoints,
          activeSeat: ev.seat,
          partnerRevealed: curPartnerRevealed,
          durationMs: preDelay,
        });
        insertedPreBotBeat = true;
      }

      if (ev.partnerRevealed) {
        curPartnerRevealed = true;
      }

      if (!curPlays.some((p) => p.seat === ev.seat && p.card.id === ev.card!.id)) {
        curPlays = [
          ...curPlays,
          {
            seat: ev.seat,
            card: ev.card,
            ...(ev.isCardUnder ? { isCardUnder: true } : {}),
          },
        ];
      }
      curPoints = curPlays.reduce((sum, p) => sum + (p.card?.points ?? 0), 0);
      if (ev.phase === 'trick-over') {
        curPhase = 'trick-over';
        curWinner = ev.winnerSeat ?? null;
      } else {
        curPhase = 'playing';
        curWinner = null;
      }
      if (!isSelf && ev.delayMs > 0) {
        const isBigTrump = ev.card.isTrump && ev.card.trumpOrder >= 11;
        const isTrickOver = ev.phase === 'trick-over';
        frames.push({
          trickNumber: curTrickNum,
          plays: curPlays,
          phase: curPhase,
          winnerSeat: curWinner,
          trickPoints: ev.trickPoints ?? curPoints,
          activeSeat: ev.seat,
          partnerRevealed: curPartnerRevealed,
          logText: ev.logText,
          logEmphasis: ev.logEmphasis,
          durationMs: isTrickOver ? ONLINE_TRICK_PAUSE_MS : ONLINE_BOT_DELAY_MS,
          sound: isBigTrump ? 'trumpSlam' : 'play',
        });
        lastFrameWasTrickOver = isTrickOver;
        insertedPreBotBeat = true;
      }
      continue;
    }

    if (ev.type === 'advance-trick') {
      if (curPlays.length > 0 && ev.delayMs > 0) {
        frames.push({
          trickNumber: ev.trickNumber ?? curTrickNum,
          plays: curPlays,
          phase: 'trick-over',
          winnerSeat: curWinner,
          trickPoints: curPoints,
          activeSeat: null,
          partnerRevealed: curPartnerRevealed,
          logText: ev.logText,
          logEmphasis: ev.logEmphasis,
          durationMs: lastFrameWasTrickOver ? 120 : ONLINE_TRICK_PAUSE_MS,
          sound: 'sweep',
        });
      }
      if (ev.partnerRevealed) {
        curPartnerRevealed = true;
      }
      curTrickNum = (ev.trickNumber ?? curTrickNum) + 1;
      curPlays = [];
      curPhase = 'playing';
      curWinner = null;
      curPoints = 0;
      lastFrameWasTrickOver = false;
      continue;
    }

    if (ev.partnerRevealed) {
      curPartnerRevealed = true;
    }

    if (!isSelf && ev.delayMs > 0) {
      curPhase =
        ev.phase === 'picking' ||
        ev.phase === 'burying' ||
        ev.phase === 'calling' ||
        ev.phase === 'cracking'
          ? ev.phase
          : curPhase;
      frames.push({
        trickNumber: ev.trickNumber ?? curTrickNum,
        plays: curPlays,
        phase: curPhase,
        winnerSeat: curWinner,
        trickPoints: curPoints,
        activeSeat: ev.seat ?? null,
        partnerRevealed: curPartnerRevealed,
        logText: ev.logText,
        logEmphasis: ev.logEmphasis,
        durationMs: ev.delayMs,
        sound: ev.type === 'bury' ? 'bury' : 'select',
      });
      lastFrameWasTrickOver = false;
    }
  }

  return frames;
}

const TECHNICAL_ONLINE_ERROR_RE =
  /invalid action payload|cardid|boolean pick|boolean crack|undercardid|unsupported online action|malformed|origin not allowed|unsupported api|request failed \(\d+\)|server url|http\s*\d{3}|json|aborted/i;

/**
 * Strips technical protocol/HTTP jargon from online room errors while keeping
 * clear, player-friendly messages intact.
 */
export function sanitizeOnlineErrorForUi(rawError: unknown, fallback: string): string {
  if (typeof rawError !== 'string') return fallback;
  const trimmed = rawError.trim();
  if (!trimmed) return fallback;
  if (TECHNICAL_ONLINE_ERROR_RE.test(trimmed)) {
    return fallback;
  }
  return trimmed;
}

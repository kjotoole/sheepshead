import { sortHand } from './cards';
import {
  advanceAfterTrick,
  applyBury,
  applyCallDecision,
  applyCrackDecision,
  applyPickDecision,
  applyPlayCard,
  canSeatSeeGoingAlone,
  getIllegalPlayReasons,
  getLegalPlays,
  startNewHand,
} from './rules';
import {
  BlitzType,
  CallOption,
  Card,
  CardId,
  GameModeId,
  GameState,
  HouseRules,
  PlayerConfig,
} from './types';

export type GameAction =
  | { type: 'pick'; seat: number; pick: boolean; blitz?: BlitzType }
  | { type: 'bury'; seat: number; cardIds: [CardId, CardId] }
  | { type: 'call'; seat: number; option: CallOption }
  | { type: 'crack'; seat: number; crack: boolean }
  | { type: 'play-card'; seat: number; cardId: CardId }
  | { type: 'advance-trick' }
  | { type: 'start-next-hand' };

export interface DispatchActionOptions {
  players?: PlayerConfig[];
  rules?: HouseRules;
  rng?: () => number;
  force?: boolean;
}

/**
 * Pure authoritative state reducer for both local games and future server-authoritative multiplayer.
 */
export function dispatchGameAction(
  state: GameState,
  action: GameAction,
  opts?: DispatchActionOptions,
): GameState {
  switch (action.type) {
    case 'pick':
      return applyPickDecision(state, action.seat, action.pick, action.blitz);
    case 'bury':
      return applyBury(state, action.seat, action.cardIds);
    case 'call':
      return applyCallDecision(state, action.seat, action.option);
    case 'crack':
      return applyCrackDecision(state, action.seat, action.crack);
    case 'play-card':
      return applyPlayCard(state, action.seat, action.cardId);
    case 'advance-trick':
      return advanceAfterTrick(state);
    case 'start-next-hand': {
      if (state.phase !== 'hand-over' && !opts?.force) {
        throw new Error(`Cannot start next hand during phase ${state.phase}`);
      }
      const players = opts?.players ?? state.players;
      const rules = opts?.rules ?? state.rules;
      return startNewHand({
        players,
        rules,
        dealerSeat: (state.dealerSeat + 1) % rules.playerCount,
        handNumber: state.handNumber + 1,
        scores: state.scores,
        doublerMultiplier:
          state.lastHandResult?.isDoublerRedeal || state.lastHandResult?.isMisdealRedeal
            ? state.doublerMultiplier
            : 1,
        rng: opts?.rng,
      });
    }
  }
}

/**
 * Seat-scoped projection of GameState that enforces hidden-information boundaries
 * (opponent hands, blind, buried cards, and secret partner identity) for any viewerSeat.
 */
export interface PlayerGameView {
  viewerSeat: number;
  opponentSeats: number[];
  viewerHand: Card[];
  handCounts: number[];
  canSeePartner: boolean;
  canSeeBuried: boolean;
  isViewerTurn: boolean;
  legalPlayIds: Set<CardId>;
  illegalPlayReasons: Partial<Record<CardId, string>>;
}

export function createPlayerView(state: GameState, viewerSeat: number): PlayerGameView {
  const count = state.rules.playerCount;
  const safeViewer = ((viewerSeat % count) + count) % count;

  const opponentSeats: number[] = [];
  for (let offset = 1; offset < count; offset++) {
    opponentSeats.push((safeViewer + offset) % count);
  }

  const viewerHand = state.hands[safeViewer] ?? [];
  const handCounts = state.hands.map((h) => h.length);
  const canSeePartner =
    canSeatSeeGoingAlone(state, safeViewer) ||
    state.partnerRevealed ||
    state.partnerSeat === safeViewer ||
    state.phase === 'hand-over';
  const canSeeBuried =
    state.phase === 'hand-over' || state.pickerSeat === safeViewer;
  const isViewerTurn =
    state.turnSeat === safeViewer &&
    state.phase !== 'trick-over' &&
    state.phase !== 'hand-over';

  const isPlayingTurn = isViewerTurn && state.phase === 'playing';
  const legalPlayIds = isPlayingTurn
    ? new Set(getLegalPlays(state, safeViewer).map((c) => c.id))
    : new Set<CardId>();
  const illegalPlayReasons = isPlayingTurn
    ? getIllegalPlayReasons(state, safeViewer)
    : {};

  return {
    viewerSeat: safeViewer,
    opponentSeats,
    viewerHand,
    handCounts,
    canSeePartner,
    canSeeBuried,
    isViewerTurn,
    legalPlayIds,
    illegalPlayReasons,
  };
}

export interface HandSlot {
  card: Card;
  played: boolean;
}

/**
 * Returns the viewer's hand cards locked in their sorted slot positions for the
 * entire hand, marking already-played cards as `played: true` so the UI can
 * render empty halo frames in place without shifting or resizing remaining cards.
 */
export function getPlayerHandSlots(state: GameState, viewerSeat: number): HandSlot[] {
  const count = state.rules.playerCount;
  const safeViewer = ((viewerSeat % count) + count) % count;
  const remaining = state.hands[safeViewer] ?? [];
  const remainingIds = new Set(remaining.map((c) => c.id));

  const cardMap = new Map<CardId, Card>();
  for (const c of remaining) {
    cardMap.set(c.id, c);
  }
  for (const trick of state.completedTricks) {
    for (const play of trick.plays) {
      if (play.seat === safeViewer && !cardMap.has(play.card.id)) {
        cardMap.set(play.card.id, play.card);
      }
    }
  }
  for (const play of state.currentTrick.plays) {
    if (play.seat === safeViewer && !cardMap.has(play.card.id)) {
      cardMap.set(play.card.id, play.card);
    }
  }

  return sortHand(Array.from(cardMap.values())).map((card) => ({
    card,
    played: !remainingIds.has(card.id),
  }));
}

export interface MatchCapabilities {
  supportsCoachLive: boolean;
  supportsBotBanter: boolean;
  supportsManualTrickAdvance: boolean;
  isAuthoritativeRemote: boolean;
}

export interface MatchSessionConfig {
  mode: GameModeId;
  players: PlayerConfig[];
  rules: HouseRules;
  localSeats: number[];
  roomCode?: string;
}

export interface MatchTransport {
  readonly mode: GameModeId;
  readonly capabilities: MatchCapabilities;
  getState(): GameState;
  getViewerSeat(): number;
  dispatch(action: GameAction): GameState;
  syncConfig(players: PlayerConfig[], rules: HouseRules): void;
  resetMatch(dealerSeat?: number): GameState;
  subscribe(listener: (state: GameState) => void): () => void;
  dispose(): void;
}

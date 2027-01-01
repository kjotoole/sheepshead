import { formatCardShort, getCard, sortHand } from './cards';
import { evaluateHumanDecision, summarizeHandReview } from './coachReview';
import {
  CompletedHandRecord,
  formatHandHistoryContract,
  HAND_HISTORY_SCHEMA_VERSION,
  HandHistoryMode,
  HandHistoryPlayer,
  InProgressHandTape,
  RecordedHandAction,
  resolveViewerRole,
  toCallOptionLabel,
} from './handHistoryMeta';
import { enrichHandReviewWithMonteCarlo, ReviewDecisionSnapshot } from './monteCarlo';
import { dispatchGameAction, GameAction } from './protocol';
import { analyzeSuspicionThroughTrick, TrickSuspicionAnalysis } from './suspicion';
import {
  GamePhase,
  GameState,
  HandReviewSummary,
  MoveReviewEntry,
  PlayerConfig,
} from './types';

function makeDefaultPersonality() {
  return {
    preset: 'balanced' as const,
    difficulty: 'hard' as const,
    riskAppetite: 50,
    goAloneTendency: 50,
    schmearAggression: 50,
    trumpAggression: 50,
  };
}

export function canCreateHandTape(state: GameState): boolean {
  if (state.phase !== 'picking') return false;
  if (state.passedSeats.length > 0) return false;
  if (state.pickerSeat !== null) return false;
  if (state.completedTricks.length > 0) return false;
  if (state.currentTrick.plays.length > 0) return false;
  if (state.blind.length !== 2) return false;
  const expectedHandSize = state.rules.playerCount === 5 ? 6 : 10;
  if (state.hands.length !== state.rules.playerCount) return false;
  const seen = new Set<string>();
  for (const hand of state.hands) {
    if (hand.length !== expectedHandSize) return false;
    for (const c of hand) {
      if (seen.has(c.id)) return false;
      seen.add(c.id);
    }
  }
  for (const c of state.blind) {
    if (seen.has(c.id)) return false;
    seen.add(c.id);
  }
  return seen.size === 32;
}

export function createInProgressHandTape(
  state: GameState,
  scoresBefore?: readonly number[],
): InProgressHandTape {
  return {
    handNumber: state.handNumber,
    dealerSeat: state.dealerSeat,
    doublerMultiplier: state.doublerMultiplier,
    scoresBefore: scoresBefore ? [...scoresBefore] : [...state.scores],
    initialHands: state.hands.map((hand) => hand.map((c) => c.id)),
    initialBlind: state.blind.map((c) => c.id),
    actions: [],
  };
}

/** @public Loaded dynamically by server/roomService.mjs */
export function toRecordedHandAction(action: GameAction): RecordedHandAction | null {
  switch (action.type) {
    case 'pick':
      return {
        type: 'pick',
        seat: action.seat,
        pick: action.pick,
        ...(action.blitz ? { blitz: action.blitz } : {}),
      };
    case 'bury':
      return {
        type: 'bury',
        seat: action.seat,
        cardIds: [action.cardIds[0], action.cardIds[1]],
      };
    case 'call':
      if (action.option.type === 'alone') {
        return { type: 'call', seat: action.seat, option: { type: 'alone' } };
      }
      return {
        type: 'call',
        seat: action.seat,
        option: {
          type: 'call',
          suit: action.option.suit,
          rank: action.option.rank,
          cardId: action.option.cardId,
          ...(action.option.isUnknown ? { isUnknown: true } : {}),
          ...(action.option.underCardId ? { underCardId: action.option.underCardId } : {}),
        },
      };
    case 'crack':
      return { type: 'crack', seat: action.seat, crack: action.crack };
    case 'play-card':
      return { type: 'play-card', seat: action.seat, cardId: action.cardId };
    case 'advance-trick':
    case 'start-next-hand':
      return null;
  }
}

export function appendActionToHandTape(
  tape: InProgressHandTape,
  action: GameAction,
): InProgressHandTape {
  const recorded = toRecordedHandAction(action);
  if (!recorded) return tape;
  return {
    ...tape,
    actions: [...tape.actions, recorded],
  };
}

function recordedToGameAction(recorded: RecordedHandAction): GameAction {
  switch (recorded.type) {
    case 'pick':
      return {
        type: 'pick',
        seat: recorded.seat,
        pick: recorded.pick,
        ...(recorded.blitz ? { blitz: recorded.blitz } : {}),
      };
    case 'bury':
      return { type: 'bury', seat: recorded.seat, cardIds: recorded.cardIds };
    case 'crack':
      return { type: 'crack', seat: recorded.seat, crack: recorded.crack };
    case 'play-card':
      return { type: 'play-card', seat: recorded.seat, cardId: recorded.cardId };
    case 'call': {
      const option = toCallOptionLabel(recorded);
      if (!option) {
        return {
          type: 'call',
          seat: recorded.seat,
          option: { type: 'alone', label: 'Go Alone', description: 'Play 1 vs. 4 for double stakes.' },
        };
      }
      return { type: 'call', seat: recorded.seat, option };
    }
  }
}

function toHistoryPlayers(players: readonly PlayerConfig[]): HandHistoryPlayer[] {
  return players.map((p) => ({
    seat: p.seat,
    name: p.name,
    isHuman: p.isHuman,
    seatType: p.seatType ?? (p.isHuman ? 'local-human' : 'bot'),
    avatarId: p.avatarId ?? (p.isHuman ? 'human-classic' : 'bot-karl'),
    ...(p.botId ? { botId: p.botId } : {}),
    ...(p.playStyleLabel ? { playStyleLabel: p.playStyleLabel } : {}),
    ...(typeof p.rating === 'number' ? { rating: p.rating } : {}),
  }));
}

function createInitialStateFromTape(params: {
  handNumber: number;
  dealerSeat: number;
  doublerMultiplier: number;
  scoresBefore: readonly number[];
  initialHands: readonly (readonly string[])[];
  initialBlind: readonly string[];
  players: readonly (PlayerConfig | HandHistoryPlayer)[];
  rules: GameState['rules'];
}): GameState {
  const playerCount = params.rules.playerCount;
  const fullPlayers: PlayerConfig[] = params.players.map((p) => {
    if ('personality' in p && p.personality) {
      return p;
    }
    return {
      seat: p.seat,
      name: p.name,
      isHuman: p.isHuman,
      seatType: p.seatType,
      avatar: p.isHuman ? 'H' : 'B',
      avatarId: p.avatarId,
      ...(p.botId ? { botId: p.botId } : {}),
      ...(p.playStyleLabel ? { playStyleLabel: p.playStyleLabel } : {}),
      ...(typeof p.rating === 'number' ? { rating: p.rating } : {}),
      personality: makeDefaultPersonality(),
    };
  });

  const hands = params.initialHands.map((ids) =>
    sortHand(ids.map((id) => getCard(id as Parameters<typeof getCard>[0]))),
  );
  const blind = params.initialBlind.map((id) => getCard(id as Parameters<typeof getCard>[0]));
  const firstTurn = (params.dealerSeat + 1) % playerCount;

  return {
    handNumber: params.handNumber,
    dealerSeat: params.dealerSeat,
    doublerMultiplier: params.doublerMultiplier,
    rules: params.rules,
    players: fullPlayers,
    hands,
    blind,
    buried: [],
    phase: 'picking',
    turnSeat: firstTurn,
    passedSeats: [],
    pickerSeat: null,
    partnerSeat: null,
    partnerRevealed: false,
    goingAlone: false,
    isLeaster: false,
    calledCard: null,
    calledPartnerCardId: null,
    calledSuitLed: false,
    crackingQueue: [],
    crackedBySeat: null,
    recracked: false,
    blitzedBySeat: null,
    blitzType: null,
    blitzCards: [],
    currentTrick: {
      number: 1,
      leadSeat: firstTurn,
      leadEffectiveSuit: null,
      plays: [],
      winnerSeat: null,
      points: 0,
    },
    completedTricks: [],
    trickPoints: Array(playerCount).fill(0),
    trickCounts: Array(playerCount).fill(0),
    scores: [...params.scoresBefore],
    lastHandResult: null,
    actionLog: [],
  };
}

function formatActionSummaryLabel(action: RecordedHandAction, players: readonly PlayerConfig[]): string {
  const actor = players[action.seat]?.name ?? `Seat ${action.seat + 1}`;
  switch (action.type) {
    case 'pick':
      return action.pick
        ? action.blitz
          ? `${actor} blitzes (${action.blitz === 'high-queens' ? 'Q♣ Q♠' : 'Q♥ Q♦'}) & picks`
          : `${actor} picks blind`
        : `${actor} passes`;
    case 'bury':
      return `${actor} buries 2 cards`;
    case 'call':
      return action.option.type === 'alone'
        ? `${actor} goes alone`
        : `${actor} calls ${formatCardShort(action.option.cardId)}${action.option.isUnknown ? ' (Unknown)' : ''}`;
    case 'crack':
      return action.crack ? `${actor} cracks` : `${actor} holds`;
    case 'play-card':
      return `${actor} plays ${formatCardShort(action.cardId)}`;
  }
}

export interface HandTimelineFrame {
  index: number;
  kind: 'deal' | 'action' | 'trick-over' | 'hand-over';
  phase: GamePhase;
  trickNumber: number;
  actorSeat: number | null;
  action: RecordedHandAction | null;
  stateBefore: GameState;
  stateAfter: GameState;
  isViewerDecision: boolean;
  reviewEntry: MoveReviewEntry | null;
  suspicion: TrickSuspicionAnalysis | null;
  label: string;
}

export interface HandReplayTimeline {
  frames: HandTimelineFrame[];
  finalState: GameState;
  decisionFrameIndices: number[];
  keyMomentFrameIndices: number[];
}

function isAutoSkippablePartnerCrack(state: GameState, nextRecorded?: RecordedHandAction): boolean {
  if (state.phase !== 'cracking') return false;
  if (state.goingAlone || state.partnerSeat !== state.turnSeat) return false;
  if (nextRecorded && nextRecorded.type === 'crack' && nextRecorded.seat === state.turnSeat) {
    return false;
  }
  return true;
}

export function replayHandTimeline(record: CompletedHandRecord): HandReplayTimeline {
  const initialState = createInitialStateFromTape({
    handNumber: record.handNumber,
    dealerSeat: record.dealerSeat,
    doublerMultiplier: record.doublerMultiplier,
    scoresBefore: record.scoresBefore,
    initialHands: record.initialHands,
    initialBlind: record.initialBlind,
    players: record.players,
    rules: record.rules,
  });

  const frames: HandTimelineFrame[] = [
    {
      index: 0,
      kind: 'deal',
      phase: 'picking',
      trickNumber: 0,
      actorSeat: null,
      action: null,
      stateBefore: initialState,
      stateAfter: initialState,
      isViewerDecision: false,
      reviewEntry: null,
      suspicion: null,
      label: `Hand #${record.handNumber} dealt`,
    },
  ];

  // Build ordered review queue per (phase, trickNumber) so every viewer decision matches cleanly
  const reviewBuckets = new Map<string, MoveReviewEntry[]>();
  for (const entry of record.review.entries) {
    const key = `${entry.phase}:${entry.trickNumber}`;
    const list = reviewBuckets.get(key);
    if (list) list.push(entry);
    else reviewBuckets.set(key, [entry]);
  }
  const consumeReviewEntry = (phase: GamePhase, trickNumber: number): MoveReviewEntry | null => {
    const key = `${phase}:${trickNumber}`;
    const list = reviewBuckets.get(key);
    if (!list || list.length === 0) return null;
    return list.shift() ?? null;
  };

  let curState = initialState;

  for (let i = 0; i < record.actions.length; i++) {
    const recorded = record.actions[i];

    // Resilience: offline solo matches auto-skip the human viewer's secret partner crack
    // without dispatching a recorded crack event. Advance silently when safe.
    while (isAutoSkippablePartnerCrack(curState, recorded)) {
      curState = dispatchGameAction(curState, {
        type: 'crack',
        seat: curState.turnSeat,
        crack: false,
      });
    }

    if (curState.phase === 'hand-over') break;

    const stateBefore = curState;
    const gameAction = recordedToGameAction(recorded);
    const trickNumber =
      stateBefore.phase === 'playing' || stateBefore.phase === 'trick-over'
        ? stateBefore.currentTrick.number
        : 0;

    let stateAfter: GameState;
    try {
      stateAfter = dispatchGameAction(stateBefore, gameAction);
    } catch {
      break;
    }

    const isViewerDecision =
      recorded.seat === record.viewerSeat &&
      !(
        stateBefore.phase === 'cracking' &&
        !stateBefore.goingAlone &&
        stateBefore.partnerSeat === record.viewerSeat
      );

    const reviewEntry = isViewerDecision
      ? consumeReviewEntry(stateBefore.phase, trickNumber)
      : null;

    frames.push({
      index: frames.length,
      kind: 'action',
      phase: stateBefore.phase,
      trickNumber,
      actorSeat: recorded.seat,
      action: recorded,
      stateBefore,
      stateAfter,
      isViewerDecision,
      reviewEntry,
      suspicion: null,
      label: formatActionSummaryLabel(recorded, stateBefore.players),
    });

    curState = stateAfter;

    if (curState.phase === 'trick-over') {
      const finishedTrick = curState.currentTrick;
      const winSeat = finishedTrick.winnerSeat ?? finishedTrick.leadSeat;
      const winnerName = curState.players[winSeat]?.name ?? `Seat ${winSeat + 1}`;
      const stateBeforeAdvance = curState;
      const stateAfterAdvance = dispatchGameAction(stateBeforeAdvance, { type: 'advance-trick' });
      const trickSuspicion =
        record.rules.playerCount === 5 &&
        record.rules.partnerRule === 'called-ace' &&
        !record.isLeaster &&
        !record.goingAlone
          ? analyzeSuspicionThroughTrick(
              stateAfterAdvance,
              finishedTrick.number,
              record.viewerSeat,
            )
          : null;
      frames.push({
        index: frames.length,
        kind: 'trick-over',
        phase: 'trick-over',
        trickNumber: finishedTrick.number,
        actorSeat: winSeat,
        action: null,
        stateBefore: stateBeforeAdvance,
        stateAfter: stateBeforeAdvance,
        isViewerDecision: false,
        reviewEntry: null,
        suspicion: trickSuspicion,
        label: `Trick ${finishedTrick.number}: ${winnerName} wins (+${finishedTrick.points} pts)`,
      });

      curState = stateAfterAdvance;
    }
  }

  // Handle trailing auto-skipped partner crack if any
  while (isAutoSkippablePartnerCrack(curState)) {
    curState = dispatchGameAction(curState, {
      type: 'crack',
      seat: curState.turnSeat,
      crack: false,
    });
  }

  const finalLabel = curState.lastHandResult?.isMisdealRedeal
    ? 'Misdeal — No Ace, No Face, No Trump redeal'
    : curState.lastHandResult?.isDoublerRedeal
      ? `All passed — ${curState.doublerMultiplier}x Doubler redeal`
      : curState.lastHandResult?.isLeaster
        ? 'Leaster complete'
        : curState.lastHandResult?.pickerWon
          ? 'Hand complete — Picker side wins'
          : 'Hand complete — Defenders win';

  frames.push({
    index: frames.length,
    kind: 'hand-over',
    phase: 'hand-over',
    trickNumber: curState.completedTricks.length,
    actorSeat: null,
    action: null,
    stateBefore: curState,
    stateAfter: curState,
    isViewerDecision: false,
    reviewEntry: null,
    suspicion: null,
    label: finalLabel,
  });

  const decisionFrameIndices: number[] = [];
  const keyMomentFrameIndices: number[] = [];
  for (const frame of frames) {
    if (frame.isViewerDecision) {
      decisionFrameIndices.push(frame.index);
      if (
        frame.reviewEntry &&
        (frame.reviewEntry.classification === 'mistake' ||
          frame.reviewEntry.classification === 'blunder')
      ) {
        keyMomentFrameIndices.push(frame.index);
      }
    }
  }

  return {
    frames,
    finalState: curState,
    decisionFrameIndices,
    keyMomentFrameIndices,
  };
}

export function analyzeCompletedHand(
  params: {
    handNumber: number;
    dealerSeat: number;
    doublerMultiplier: number;
    scoresBefore: readonly number[];
    initialHands: readonly (readonly string[])[];
    initialBlind: readonly string[];
    players: readonly (PlayerConfig | HandHistoryPlayer)[];
    rules: GameState['rules'];
    actions: readonly RecordedHandAction[];
    viewerSeat: number;
  },
  opts?: { includeMonteCarlo?: boolean; mcRollouts?: number },
): HandReviewSummary {
  let curState = createInitialStateFromTape(params);
  const entries: MoveReviewEntry[] = [];
  const snapshots: ReviewDecisionSnapshot[] = [];

  for (let i = 0; i < params.actions.length; i++) {
    const recorded = params.actions[i];
    while (isAutoSkippablePartnerCrack(curState, recorded)) {
      curState = dispatchGameAction(curState, {
        type: 'crack',
        seat: curState.turnSeat,
        crack: false,
      });
    }
    if (curState.phase === 'hand-over') break;

    const stateBefore = curState;
    const gameAction = recordedToGameAction(recorded);
    const shouldEvaluate =
      recorded.seat === params.viewerSeat &&
      !(
        stateBefore.phase === 'cracking' &&
        !stateBefore.goingAlone &&
        stateBefore.partnerSeat === params.viewerSeat
      );

    if (shouldEvaluate) {
      const entry = evaluateHumanDecision(stateBefore, gameAction);
      if (entry) {
        entries.push(entry);
        if (
          opts?.includeMonteCarlo &&
          gameAction.type === 'play-card' &&
          entry.classification !== 'best' &&
          entry.playContext?.bestCardId &&
          entry.playContext.bestCardId !== gameAction.cardId
        ) {
          snapshots.push({
            entryId: entry.id,
            stateBefore,
            seat: gameAction.seat,
            playedCardId: gameAction.cardId,
            bestCardId: entry.playContext.bestCardId,
          });
        }
      }
    }

    try {
      curState = dispatchGameAction(stateBefore, gameAction);
    } catch {
      break;
    }
    if (curState.phase === 'trick-over') {
      curState = dispatchGameAction(curState, { type: 'advance-trick' });
    }
  }

  const finalEntries =
    opts?.includeMonteCarlo && snapshots.length > 0
      ? enrichHandReviewWithMonteCarlo(entries, snapshots, {
          rollouts: opts.mcRollouts ?? 16,
        })
      : entries;

  return summarizeHandReview(params.viewerSeat, finalEntries);
}

export function buildCompletedHandRecordFromTape(params: {
  id: string;
  mode: HandHistoryMode;
  matchId: string;
  roomCode?: string;
  tape: InProgressHandTape;
  finalState: GameState;
  viewerSeat: number;
  completedAt?: number;
  existingReviewEntries?: readonly MoveReviewEntry[];
  includeMonteCarlo?: boolean;
  mcRollouts?: number;
}): CompletedHandRecord {
  const { tape, finalState, viewerSeat } = params;
  const result = finalState.lastHandResult;
  if (!result) {
    throw new Error('Cannot archive hand before lastHandResult is computed');
  }

  const players = toHistoryPlayers(finalState.players);
  const review = params.existingReviewEntries
    ? summarizeHandReview(viewerSeat, params.existingReviewEntries)
    : analyzeCompletedHand(
        {
          handNumber: tape.handNumber,
          dealerSeat: tape.dealerSeat,
          doublerMultiplier: tape.doublerMultiplier,
          scoresBefore: tape.scoresBefore,
          initialHands: tape.initialHands,
          initialBlind: tape.initialBlind,
          players,
          rules: finalState.rules,
          actions: tape.actions,
          viewerSeat,
        },
        {
          includeMonteCarlo: params.includeMonteCarlo ?? false,
          mcRollouts: params.mcRollouts,
        },
      );

  const viewerDelta = result.seatDeltas[viewerSeat] ?? 0;
  const viewerWon = !result.isDoublerRedeal && !result.isMisdealRedeal && viewerDelta > 0;
  const calledCardId = finalState.calledCard?.cardId ?? finalState.calledPartnerCardId ?? null;
  const calledIsUnknown = finalState.calledCard?.isUnknown === true;
  const contractSummary = formatHandHistoryContract({
    rules: finalState.rules,
    isLeaster: result.isLeaster,
    isDoublerRedeal: result.isDoublerRedeal,
    isMisdealRedeal: result.isMisdealRedeal,
    goingAlone: finalState.goingAlone,
    pickerSeat: finalState.pickerSeat,
    calledCardId,
    calledIsUnknown,
    crackedBySeat: finalState.crackedBySeat,
    recracked: finalState.recracked,
    doublerMultiplier: tape.doublerMultiplier,
  });

  const decisionCount = review.entries.length;
  const accuracy = decisionCount > 0 ? review.accuracy : null;

  return {
    id: params.id,
    version: HAND_HISTORY_SCHEMA_VERSION,
    mode: params.mode,
    matchId: params.matchId,
    ...(params.roomCode ? { roomCode: params.roomCode } : {}),
    handNumber: tape.handNumber,
    completedAt: params.completedAt ?? Date.now(),
    rules: { ...finalState.rules },
    viewerSeat,
    viewerName: players[viewerSeat]?.name ?? `Player ${viewerSeat + 1}`,
    viewerRole: resolveViewerRole(finalState, viewerSeat),
    players,
    dealerSeat: tape.dealerSeat,
    pickerSeat: finalState.pickerSeat,
    partnerSeat: finalState.partnerSeat,
    goingAlone: finalState.goingAlone,
    isLeaster: result.isLeaster,
    isDoublerRedeal: result.isDoublerRedeal,
    ...(result.isMisdealRedeal ? { isMisdealRedeal: true } : {}),
    calledCardId,
    ...(calledIsUnknown ? { calledIsUnknown: true } : {}),
    crackedBySeat: finalState.crackedBySeat,
    recracked: finalState.recracked,
    doublerMultiplier: tape.doublerMultiplier,
    contractSummary,
    pickerPoints: result.pickerPoints,
    defenderPoints: result.defenderPoints,
    buryPoints: result.buryPoints,
    multiplier: result.multiplier,
    viewerDelta,
    viewerWon,
    viewerScoreAfter: finalState.scores[viewerSeat] ?? 0,
    accuracy,
    moveCounts: { ...review.counts },
    decisionCount,
    coachHeadline: review.coachSummary,
    initialHands: tape.initialHands.map((h) => [...h]),
    initialBlind: [...tape.initialBlind],
    scoresBefore: [...tape.scoresBefore],
    scoresAfter: [...finalState.scores],
    actions: [...tape.actions],
    buriedCardIds: finalState.buried.map((c) => c.id),
    result: {
      ...result,
      reasons: [...result.reasons],
      seatDeltas: [...result.seatDeltas],
      leasterWinnerSeats: [...result.leasterWinnerSeats],
      leasterSeatPoints: [...result.leasterSeatPoints],
      leasterSeatTricks: [...result.leasterSeatTricks],
    },
    review,
  };
}

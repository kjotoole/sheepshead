import { formatCardShort, formatSuitWithSymbol } from './cards';
import { isSecondPerson, objectName, possessiveName, subjectName } from './grammar';
import { compareCardsInTrick, getTrickWinningPlay } from './rules';
import { Card, CardId, GameState, Trick } from './types';

export type SuspicionLevel =
  | 'picker'
  | 'revealed'
  | 'high'
  | 'moderate'
  | 'low'
  | 'none'
  | 'cleared';

export type SuspicionTellPolarity = 'suspicious' | 'unlikely' | 'cleared';

export type SuspicionTellKind =
  | 'schmear-big-offsuit-to-picker'
  | 'schmear-trump-pointer-to-picker'
  | 'schmear-big-onsuit-to-picker'
  | 'schmear-king-offsuit-to-picker'
  | 'cracked-hand'
  | 'led-called-suit-non-card'
  | 'void-called-suit'
  | 'overtook-picker-trump'
  | 'schmeared-to-cleared-defender';

export interface SuspicionTell {
  seat: number;
  playerName: string;
  trickNumber: number;
  /** 0-based order index within the trick (-1 for pre-play events like cracking) */
  orderIndex: number;
  kind: SuspicionTellKind;
  polarity: SuspicionTellPolarity;
  level: 'high' | 'moderate' | 'unlikely' | 'cleared';
  /** Positive increases partner suspicion; negative signals defender */
  scoreDelta: number;
  cardId: CardId | null;
  points: number;
  isOffSuit: boolean;
  isLastToAct: boolean;
  /** Concise pill text, e.g. "Threw A♣ (+11p) to Danny" */
  shortLabel: string;
  /** Full Coach-quality explanation grounded strictly in public play */
  reason: string;
}

export interface SeatSuspicionSummary {
  seat: number;
  playerName: string;
  score: number;
  level: SuspicionLevel;
  isCleared: boolean;
  isRevealed: boolean;
  tells: SuspicionTell[];
  /** Strongest single tell explaining this seat's current status */
  primaryTell: SuspicionTell | null;
}

export interface TrickSuspicionAnalysis {
  trickNumber: number;
  /** Was the partner still unrevealed at the start of this trick? */
  partnerUnrevealedAtStart: boolean;
  /** Was the partner revealed during this trick? */
  partnerRevealedInTrick: boolean;
  /** Seat states known BEFORE this trick began (includes cracking and prior tricks) */
  priorBySeat: Record<number, SeatSuspicionSummary>;
  /** Notable tells that happened DURING this trick (in chronological order) */
  currentTrickTells: SuspicionTell[];
  /** Per-seat tell lookup for tells that happened during this trick */
  tellBySeatInTrick: Record<number, SuspicionTell>;
  /** Seat states AFTER this trick completed */
  afterBySeat: Record<number, SeatSuspicionSummary>;
}

/**
 * Partner suspicion only applies to 5-player partner hands (Called Ace or J♦).
 */
export function isSuspicionApplicable(state: GameState): boolean {
  return (
    state.rules.playerCount === 5 &&
    !state.isLeaster &&
    !state.goingAlone &&
    state.pickerSeat !== null
  );
}

function getRevealCardId(state: GameState): CardId | null {
  return state.calledPartnerCardId ?? state.calledCard?.cardId ?? null;
}

function resolveLevel(
  seat: number,
  pickerSeat: number,
  score: number,
  isCleared: boolean,
  isRevealed: boolean,
): SuspicionLevel {
  if (seat === pickerSeat) return 'picker';
  if (isRevealed) return 'revealed';
  if (isCleared) return 'cleared';
  if (score >= 55) return 'high';
  if (score >= 25) return 'moderate';
  if (score <= -25) return 'low';
  return 'none';
}

function pickPrimaryTell(tells: readonly SuspicionTell[]): SuspicionTell | null {
  if (tells.length === 0) return null;
  const rank = (t: SuspicionTell): number => {
    if (t.polarity === 'cleared') return 100;
    return Math.abs(t.scoreDelta);
  };
  let best = tells[0];
  for (let i = 1; i < tells.length; i++) {
    if (rank(tells[i]) > rank(best)) {
      best = tells[i];
    }
  }
  return best;
}

function cloneSeatMap(
  source: Record<number, SeatSuspicionSummary>,
): Record<number, SeatSuspicionSummary> {
  const out: Record<number, SeatSuspicionSummary> = {};
  for (const key of Object.keys(source)) {
    const k = Number(key);
    const s = source[k];
    out[k] = { ...s, tells: [...s.tells] };
  }
  return out;
}

function createInitialSeatMap(state: GameState): Record<number, SeatSuspicionSummary> {
  const map: Record<number, SeatSuspicionSummary> = {};
  const pickerSeat = state.pickerSeat!;

  for (let s = 0; s < state.rules.playerCount; s++) {
    const playerName = subjectName(state.players[s]?.name, `Seat ${s + 1}`);
    map[s] = {
      seat: s,
      playerName,
      score: 0,
      level: s === pickerSeat ? 'picker' : 'none',
      isCleared: false,
      isRevealed: false,
      tells: [],
      primaryTell: null,
    };
  }

  // Cracking strongly signals Defender (never partner by table convention / AI rule).
  if (
    state.crackedBySeat !== null &&
    state.crackedBySeat !== pickerSeat &&
    map[state.crackedBySeat]
  ) {
    const seat = state.crackedBySeat;
    const name = map[seat].playerName;
    const tell: SuspicionTell = {
      seat,
      playerName: name,
      trickNumber: 0,
      orderIndex: -1,
      kind: 'cracked-hand',
      polarity: 'cleared',
      level: 'cleared',
      scoreDelta: -100,
      cardId: null,
      points: 0,
      isOffSuit: false,
      isLastToAct: false,
      shortLabel: 'Cracked (Defender)',
      reason: isSecondPerson(name)
        ? 'You cracked the hand—marking you as a Defender.'
        : `${name} cracked the hand—almost certainly a Defender, not the partner.`,
    };
    const entry = map[seat];
    entry.isCleared = true;
    entry.score = -100;
    entry.tells.push(tell);
    entry.primaryTell = tell;
    entry.level = 'cleared';
  }

  return map;
}

function recordTell(
  map: Record<number, SeatSuspicionSummary>,
  pickerSeat: number,
  tell: SuspicionTell,
): void {
  const entry = map[tell.seat];
  if (!entry || tell.seat === pickerSeat || entry.isRevealed) return;
  if (tell.polarity === 'cleared') {
    entry.isCleared = true;
  }
  entry.score += tell.scoreDelta;
  entry.tells.push(tell);
  entry.primaryTell = pickPrimaryTell(entry.tells);
  entry.level = resolveLevel(
    tell.seat,
    pickerSeat,
    entry.score,
    entry.isCleared,
    entry.isRevealed,
  );
}

interface PlayEvaluationContext {
  state: GameState;
  trick: Trick;
  playIndex: number;
  seat: number;
  card: Card;
  calledSuitLedBeforePlay: boolean;
  map: Record<number, SeatSuspicionSummary>;
}

/**
 * Evaluates a single publicly observable play for partner suspicion tells.
 * Strictly NEVER reads `state.partnerSeat` or opponents' hidden hands.
 */
function evaluatePlayTell(ctx: PlayEvaluationContext): SuspicionTell | null {
  const { state, trick, playIndex, seat, card, calledSuitLedBeforePlay, map } = ctx;
  const pickerSeat = state.pickerSeat!;
  if (seat === pickerSeat) return null;

  const playerName = subjectName(state.players[seat]?.name, `Seat ${seat + 1}`);
  const pickerName = subjectName(state.players[pickerSeat]?.name, `Seat ${pickerSeat + 1}`);
  const pickerObj = objectName(pickerName);
  const pickerPoss = possessiveName(pickerName, false);
  const actorIsYou = isSecondPerson(playerName);
  const pickerIsYou = isSecondPerson(pickerName);
  const cardLabel = formatCardShort(card);
  const leadSuit = trick.leadEffectiveSuit;
  const isLeading = playIndex === 0;
  const isLastToAct = playIndex === state.rules.playerCount - 1;
  const isOffSuit = leadSuit !== null && !isLeading && card.effectiveSuit !== leadSuit;
  const lateHandSuffix = trick.number >= 5 ? ' (unless forced to shed)' : '';
  const pickerTag = pickerIsYou ? 'you (Picker)' : `${pickerObj} (Picker)`;

  const winningBefore = isLeading
    ? null
    : getTrickWinningPlay({
        ...trick,
        plays: trick.plays.slice(0, playIndex),
      });
  const pickerWinningBefore = winningBefore !== null && winningBefore.seat === pickerSeat;
  const beatsWinningBefore =
    winningBefore !== null && leadSuit !== null
      ? compareCardsInTrick(card, winningBefore.card, leadSuit) > 0
      : false;

  // 1. Definite rule-based Defender clears in Called Ace mode
  if (state.calledCard !== null && !calledSuitLedBeforePlay) {
    if (
      isLeading &&
      card.effectiveSuit === state.calledCard.suit &&
      card.id !== state.calledCard.cardId
    ) {
      return {
        seat,
        playerName,
        trickNumber: trick.number,
        orderIndex: playIndex,
        kind: 'led-called-suit-non-card',
        polarity: 'cleared',
        level: 'cleared',
        scoreDelta: -100,
        cardId: card.id,
        points: card.points,
        isOffSuit: false,
        isLastToAct: false,
        shortLabel: `Led ${cardLabel} (not partner)`,
        reason: actorIsYou
          ? `You led ${cardLabel} before ${formatCardShort(state.calledCard.cardId)} was out—rules forbid the partner from doing that, proving you're a Defender.`
          : `${playerName} led ${cardLabel} before ${formatCardShort(state.calledCard.cardId)} was out—rules forbid the partner from doing that, confirming a Defender.`,
      };
    }

    if (leadSuit === state.calledCard.suit && isOffSuit) {
      const suitLabel = formatSuitWithSymbol(state.calledCard.suit);
      return {
        seat,
        playerName,
        trickNumber: trick.number,
        orderIndex: playIndex,
        kind: 'void-called-suit',
        polarity: 'cleared',
        level: 'cleared',
        scoreDelta: -100,
        cardId: card.id,
        points: card.points,
        isOffSuit: true,
        isLastToAct,
        shortLabel: `Void in ${suitLabel} (Defender)`,
        reason: actorIsYou
          ? `You showed void in ${suitLabel} before ${formatCardShort(state.calledCard.cardId)} appeared—you can't be the partner.`
          : `${playerName} showed void in ${suitLabel} before ${formatCardShort(state.calledCard.cardId)} appeared—cannot be the partner.`,
      };
    }
  }

  // 2. High suspicion: off-suit Ace or 10 (≥10 pts) schmeared onto the Picker's winning trick
  if (pickerWinningBefore && !card.isTrump && isOffSuit && card.points >= 10) {
    const scoreDelta = isLastToAct ? 75 : 65;
    const winCardLabel = formatCardShort(winningBefore!.card);
    const positionPhrase = isLastToAct ? ' as last to act' : '';
    return {
      seat,
      playerName,
      trickNumber: trick.number,
      orderIndex: playIndex,
      kind: 'schmear-big-offsuit-to-picker',
      polarity: 'suspicious',
      level: 'high',
      scoreDelta,
      cardId: card.id,
      points: card.points,
      isOffSuit: true,
      isLastToAct,
      shortLabel: `Schmeared ${cardLabel} (+${card.points}p) to ${pickerName}`,
      reason: actorIsYou
        ? `Even before reveal, throwing ${cardLabel} (+${card.points} pts) off-suit onto ${pickerPoss} winning ${winCardLabel}${positionPhrase} is a strong tell to the table that you're the partner${lateHandSuffix}.`
        : `Even though the partner wasn't revealed, ${playerName} schmeared ${cardLabel} (+${card.points} pts) off-suit onto ${pickerPoss} winning ${winCardLabel}${positionPhrase}—highly suspicious partner tell${lateHandSuffix}.`,
    };
  }

  // 3. Trump pointer (A♦ or 10♦) dropped onto the Picker's winning trick
  if (
    pickerWinningBefore &&
    !beatsWinningBefore &&
    card.isTrump &&
    (card.rank === 'A' || card.rank === '10')
  ) {
    const isHigh = isLastToAct || trick.number <= 3;
    const winCardLabel = formatCardShort(winningBefore!.card);
    const positionPhrase = isLastToAct ? ' as last to act' : '';
    return {
      seat,
      playerName,
      trickNumber: trick.number,
      orderIndex: playIndex,
      kind: 'schmear-trump-pointer-to-picker',
      polarity: 'suspicious',
      level: isHigh ? 'high' : 'moderate',
      scoreDelta: isHigh ? (isLastToAct ? 60 : 55) : 40,
      cardId: card.id,
      points: card.points,
      isOffSuit,
      isLastToAct,
      shortLabel: `Dropped ${cardLabel} (+${card.points}p) to ${pickerName}`,
      reason: actorIsYou
        ? `Dropping ${cardLabel} (+${card.points} pts) onto ${pickerPoss} winning ${winCardLabel}${positionPhrase} looks like a clear partner tell to the table (unless forced to follow trump).`
        : `Even though the partner wasn't revealed, ${playerName} dropped ${cardLabel} (+${card.points} pts) onto ${pickerPoss} winning ${winCardLabel}${positionPhrase}—${isHigh ? 'highly' : 'moderately'} suspicious (unless forced to follow trump).`,
    };
  }

  // 4. On-suit Ace or 10 (≥10 pts) fed under Picker's winning card
  if (
    pickerWinningBefore &&
    !beatsWinningBefore &&
    !card.isTrump &&
    !isOffSuit &&
    card.points >= 10
  ) {
    const winCardLabel = formatCardShort(winningBefore!.card);
    const scoreDelta = isLastToAct && card.rank === '10' ? 45 : 35;
    return {
      seat,
      playerName,
      trickNumber: trick.number,
      orderIndex: playIndex,
      kind: 'schmear-big-onsuit-to-picker',
      polarity: 'suspicious',
      level: 'moderate',
      scoreDelta,
      cardId: card.id,
      points: card.points,
      isOffSuit: false,
      isLastToAct,
      shortLabel: `Fed ${cardLabel} (+${card.points}p) to ${pickerName}`,
      reason: actorIsYou
        ? `Feeding ${cardLabel} (+${card.points} pts) onto ${pickerPoss} winning ${winCardLabel} draws suspicion—unless forced to follow suit.`
        : `${playerName} fed ${cardLabel} (+${card.points} pts) on-suit onto ${pickerPoss} winning ${winCardLabel}—moderately suspicious (could be forced to follow suit).`,
    };
  }

  // 5. Off-suit King (4 pts) sloughed onto the Picker's winning trick
  if (pickerWinningBefore && !card.isTrump && isOffSuit && card.rank === 'K') {
    const winCardLabel = formatCardShort(winningBefore!.card);
    return {
      seat,
      playerName,
      trickNumber: trick.number,
      orderIndex: playIndex,
      kind: 'schmear-king-offsuit-to-picker',
      polarity: 'suspicious',
      level: 'moderate',
      scoreDelta: 30,
      cardId: card.id,
      points: card.points,
      isOffSuit: true,
      isLastToAct,
      shortLabel: `Sloughed ${cardLabel} (+4p) to ${pickerName}`,
      reason: actorIsYou
        ? `Sloughing ${cardLabel} (+4 pts) off-suit onto ${pickerPoss} winning ${winCardLabel} looks suspicious to the table${lateHandSuffix}.`
        : `${playerName} sloughed ${cardLabel} (+4 pts) off-suit onto ${pickerPoss} winning ${winCardLabel}—moderately suspicious feeder play${lateHandSuffix}.`,
    };
  }

  // 6. Overtaking the Picker's winning trick with a Jack or Queen -> unlikely to be partner
  if (pickerWinningBefore && beatsWinningBefore && card.isTrump && card.trumpOrder >= 7) {
    const winCardLabel = formatCardShort(winningBefore!.card);
    const scoreDelta =
      card.trumpOrder >= 11 || winningBefore!.card.trumpOrder >= 7 ? -40 : -30;
    return {
      seat,
      playerName,
      trickNumber: trick.number,
      orderIndex: playIndex,
      kind: 'overtook-picker-trump',
      polarity: 'unlikely',
      level: 'unlikely',
      scoreDelta,
      cardId: card.id,
      points: card.points,
      isOffSuit,
      isLastToAct,
      shortLabel: `Overtook ${pickerName} w/ ${cardLabel}`,
      reason: actorIsYou
        ? `You overtook ${pickerPoss} winning ${winCardLabel} with ${cardLabel}—signals to the table that you're likely a Defender.`
        : `${playerName} overtook ${pickerPoss} winning ${winCardLabel} with ${cardLabel}—strong Defender signal (unlikely to be the partner).`,
    };
  }

  // 7. Feeding big points (≥10 pts) off-suit / trump-pointer onto a cleared/likely Defender
  if (
    winningBefore !== null &&
    !pickerWinningBefore &&
    !beatsWinningBefore &&
    card.points >= 10 &&
    (isOffSuit || (card.isTrump && (card.rank === 'A' || card.rank === '10')))
  ) {
    const winnerSummary = map[winningBefore.seat];
    if (winnerSummary && (winnerSummary.isCleared || winnerSummary.level === 'low')) {
      const winnerObj = objectName(winnerSummary.playerName);
      return {
        seat,
        playerName,
        trickNumber: trick.number,
        orderIndex: playIndex,
        kind: 'schmeared-to-cleared-defender',
        polarity: 'unlikely',
        level: 'unlikely',
        scoreDelta: -30,
        cardId: card.id,
        points: card.points,
        isOffSuit,
        isLastToAct,
        shortLabel: `Fed ${cardLabel} (+${card.points}p) to ${winnerSummary.playerName}`,
        reason: actorIsYou
          ? `Feeding ${cardLabel} (+${card.points} pts) to ${winnerObj} (already looking like a Defender) signals Defender against ${pickerTag}.`
          : `${playerName} fed ${cardLabel} (+${card.points} pts) to ${winnerObj} (already looking like a Defender)—unlikely to be the partner.`,
      };
    }
  }

  return null;
}

/**
 * Analyzes publicly observable partner suspicion tells across tricks 1..trickNumber.
 * Strictly NEVER reads `state.partnerSeat` or opponents' hidden hands.
 */
export function analyzeSuspicionThroughTrick(
  state: GameState,
  trickNumber: number,
): TrickSuspicionAnalysis | null {
  if (!isSuspicionApplicable(state)) return null;

  const pickerSeat = state.pickerSeat!;
  const revealCardId = getRevealCardId(state);
  const map = createInitialSeatMap(state);
  let partnerRevealed = false;
  let calledSuitLed = false;

  const targetTrick = state.completedTricks.find((t) => t.number === trickNumber);
  if (!targetTrick) return null;

  const orderedTricks = [...state.completedTricks]
    .filter((t) => t.number <= trickNumber)
    .sort((a, b) => a.number - b.number);

  let priorBySeat = cloneSeatMap(map);
  let partnerUnrevealedAtStart = true;
  let partnerRevealedInTrick = false;
  const currentTrickTells: SuspicionTell[] = [];
  const tellBySeatInTrick: Record<number, SuspicionTell> = {};

  for (const trick of orderedTricks) {
    const isTarget = trick.number === trickNumber;
    if (isTarget) {
      priorBySeat = cloneSeatMap(map);
      partnerUnrevealedAtStart = !partnerRevealed;
    }

    const calledSuitLedAtTrickStart = calledSuitLed;

    for (let i = 0; i < trick.plays.length; i++) {
      const play = trick.plays[i];
      if (!partnerRevealed) {
        const isRevealPlay = revealCardId !== null && play.card.id === revealCardId;
        if (isRevealPlay) {
          partnerRevealed = true;
          const entry = map[play.seat];
          if (entry) {
            entry.isRevealed = true;
            entry.level = 'revealed';
          }
          if (isTarget) {
            partnerRevealedInTrick = true;
          }
        } else {
          const tell = evaluatePlayTell({
            state,
            trick,
            playIndex: i,
            seat: play.seat,
            card: play.card,
            calledSuitLedBeforePlay: calledSuitLedAtTrickStart,
            map,
          });
          if (tell) {
            recordTell(map, pickerSeat, tell);
            if (isTarget) {
              currentTrickTells.push(tell);
              tellBySeatInTrick[play.seat] = tell;
            }
          }
        }
      }

      if (
        state.calledCard !== null &&
        !calledSuitLed &&
        i === 0 &&
        play.card.effectiveSuit === state.calledCard.suit
      ) {
        calledSuitLed = true;
      }
    }
  }

  return {
    trickNumber,
    partnerUnrevealedAtStart,
    partnerRevealedInTrick,
    priorBySeat,
    currentTrickTells,
    tellBySeatInTrick,
    afterBySeat: cloneSeatMap(map),
  };
}

/**
 * Computes publicly observable partner suspicion strictly BEFORE the next play in `state.currentTrick`.
 * Used by `evaluateHumanDecision` so Coach Review only references tells already visible at decision time.
 */
export function getSuspicionBeforePlay(
  state: GameState,
): Record<number, SeatSuspicionSummary> | null {
  if (!isSuspicionApplicable(state)) return null;
  if (state.partnerRevealed) return null;

  const pickerSeat = state.pickerSeat!;
  const revealCardId = getRevealCardId(state);
  const map = createInitialSeatMap(state);
  let calledSuitLed = false;

  const orderedTricks = [...state.completedTricks].sort((a, b) => a.number - b.number);
  for (const trick of orderedTricks) {
    const calledSuitLedAtTrickStart = calledSuitLed;
    for (let i = 0; i < trick.plays.length; i++) {
      const play = trick.plays[i];
      if (revealCardId !== null && play.card.id === revealCardId) {
        return null;
      }
      const tell = evaluatePlayTell({
        state,
        trick,
        playIndex: i,
        seat: play.seat,
        card: play.card,
        calledSuitLedBeforePlay: calledSuitLedAtTrickStart,
        map,
      });
      if (tell) {
        recordTell(map, pickerSeat, tell);
      }
      if (
        state.calledCard !== null &&
        !calledSuitLed &&
        i === 0 &&
        play.card.effectiveSuit === state.calledCard.suit
      ) {
        calledSuitLed = true;
      }
    }
  }

  const trick = state.currentTrick;
  const calledSuitLedAtTrickStart = calledSuitLed;
  for (let i = 0; i < trick.plays.length; i++) {
    const play = trick.plays[i];
    if (revealCardId !== null && play.card.id === revealCardId) {
      return null;
    }
    const tell = evaluatePlayTell({
      state,
      trick,
      playIndex: i,
      seat: play.seat,
      card: play.card,
      calledSuitLedBeforePlay: calledSuitLedAtTrickStart,
      map,
    });
    if (tell) {
      recordTell(map, pickerSeat, tell);
    }
  }

  return map;
}

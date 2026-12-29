import { formatCardShort, formatSuitWithSymbol } from './cards';
import {
  formatNameList,
  isSecondPerson,
  objectName,
  possessiveName,
  subjectName,
} from './grammar';
import { comparePlayAgainstBest, getTrickWinningPlay } from './rules';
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
  | 'followed-called-suit-non-card'
  | 'void-called-suit'
  | 'overtook-picker-trump'
  | 'schmeared-to-cleared-defender'
  | 'eliminated-by-defenders';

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
 * Partner suspicion applies to 5-player partner hands (Called Ace or J♦).
 * In J♦ mode, defenders do not know whether the Picker is secretly alone until J♦ is played;
 * the Picker always knows they hold or buried J♦, so suspicion never applies to the Picker.
 */
export function isSuspicionApplicable(state: GameState, viewerSeat?: number): boolean {
  if (state.rules.playerCount !== 5 || state.isLeaster || state.pickerSeat === null) {
    return false;
  }
  if (!state.goingAlone) return true;
  if (state.rules.partnerRule !== 'jack-of-diamonds') return false;
  if (viewerSeat === state.pickerSeat) return false;
  return true;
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

function isLikelyDefenderSummary(summary: SeatSuspicionSummary): boolean {
  return !summary.isRevealed && (summary.isCleared || summary.level === 'low');
}

/**
 * Returns true when `viewerSeat` knows they are a Defender (self-knowledge only,
 * matching `tableRoles.ts`—never reveals which other seat holds the called card).
 */
function isViewerKnownDefender(
  state: GameState,
  viewerSeat: number | undefined,
): boolean {
  if (viewerSeat === undefined) return false;
  if (viewerSeat < 0 || viewerSeat >= state.rules.playerCount) return false;
  if (viewerSeat === state.pickerSeat) return false;
  return state.partnerSeat !== viewerSeat;
}

interface EliminationCandidate {
  seat: number;
  defenderSeats: number[];
  allCleared: boolean;
  viewerIsDefender: boolean;
  trickNumber: number;
  orderIndex: number;
}

/**
 * Detects when all other non-picker candidate seats are noted as likely/cleared Defenders,
 * leaving a single remaining seat as the likely partner by elimination.
 * - From a Defender viewer's perspective: 2 of 3 other non-picker seats → 1 remaining.
 * - From the table/Picker perspective: 3 of 4 non-picker seats → 1 remaining.
 */
function findEliminationCandidate(
  state: GameState,
  baseMap: Record<number, SeatSuspicionSummary>,
  viewerSeat: number | undefined,
  partnerRevealed: boolean,
  trickNumber: number,
  orderIndex: number,
): EliminationCandidate | null {
  if (partnerRevealed) return null;
  const pickerSeat = state.pickerSeat!;
  const viewerIsDefender = isViewerKnownDefender(state, viewerSeat);

  const candidates: number[] = [];
  for (let s = 0; s < state.rules.playerCount; s++) {
    if (s === pickerSeat) continue;
    if (viewerIsDefender && s === viewerSeat) continue;
    candidates.push(s);
  }

  if (candidates.length < 2) return null;

  const defenderSeats: number[] = [];
  const remainingSeats: number[] = [];
  for (const s of candidates) {
    const summary = baseMap[s];
    if (!summary || summary.isRevealed) return null;
    if (isLikelyDefenderSummary(summary)) {
      defenderSeats.push(s);
    } else {
      remainingSeats.push(s);
    }
  }

  if (remainingSeats.length !== 1 || defenderSeats.length !== candidates.length - 1) {
    return null;
  }

  const allCleared = defenderSeats.every((s) => baseMap[s]?.isCleared === true);
  return {
    seat: remainingSeats[0],
    defenderSeats,
    allCleared,
    viewerIsDefender,
    trickNumber,
    orderIndex,
  };
}

function buildEliminationTell(
  baseMap: Record<number, SeatSuspicionSummary>,
  elim: EliminationCandidate,
): SuspicionTell {
  const targetName = baseMap[elim.seat].playerName;
  const targetIsYou = isSecondPerson(targetName);
  const defNames = elim.defenderSeats.map((s) => baseMap[s].playerName);
  const defListSubject = formatNameList(defNames, 'subject');
  const defListObject = formatNameList(defNames, 'object');
  const shortStatus = elim.allCleared ? 'cleared as Defenders' : 'likely Defenders';
  const shortNames =
    defNames.length === 2
      ? `${subjectName(defNames[0])} & ${subjectName(defNames[1])}`
      : defListSubject;
  const statusVerb = elim.allCleared
    ? defNames.length === 2
      ? 'both cleared as Defenders'
      : 'all cleared as Defenders'
    : defNames.length === 2
      ? 'both reading as Defenders'
      : 'all reading as Defenders';
  const selfNote = elim.viewerIsDefender ? ' (and you defending)' : '';

  const reason = targetIsYou
    ? `With ${defListSubject} ${statusVerb}, you are the only remaining option—looking like the partner to the table.`
    : elim.allCleared
      ? `With ${defListObject} ${statusVerb}${selfNote}, ${targetName} is the only remaining option—almost certainly the partner.`
      : `With ${defListObject} ${statusVerb}${selfNote}, ${targetName} is the only remaining option—likely the partner.`;

  return {
    seat: elim.seat,
    playerName: targetName,
    trickNumber: elim.trickNumber,
    orderIndex: elim.orderIndex,
    kind: 'eliminated-by-defenders',
    polarity: 'suspicious',
    level: elim.allCleared ? 'high' : 'moderate',
    scoreDelta: elim.allCleared ? 60 : 40,
    cardId: null,
    points: 0,
    isOffSuit: false,
    isLastToAct: false,
    shortLabel: `${shortNames} ${shortStatus}`,
    reason,
  };
}

function applyEliminationToSnapshot(
  baseMap: Record<number, SeatSuspicionSummary>,
  state: GameState,
  viewerSeat: number | undefined,
  partnerRevealed: boolean,
  fallbackTrickNumber: number,
  fallbackOrderIndex: number,
  lastElimMeta: { seat: number; allCleared: boolean; trickNumber: number; orderIndex: number } | null,
): Record<number, SeatSuspicionSummary> {
  const map = cloneSeatMap(baseMap);
  const elim = findEliminationCandidate(
    state,
    baseMap,
    viewerSeat,
    partnerRevealed,
    fallbackTrickNumber,
    fallbackOrderIndex,
  );
  if (!elim) return map;

  if (lastElimMeta && lastElimMeta.seat === elim.seat) {
    elim.trickNumber = lastElimMeta.trickNumber;
    elim.orderIndex = lastElimMeta.orderIndex;
  }

  const tell = buildEliminationTell(baseMap, elim);
  recordTell(map, state.pickerSeat!, tell);
  return map;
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
  const pickerWinningBefore =
    winningBefore !== null && !winningBefore.isCardUnder && winningBefore.seat === pickerSeat;
  const beatsWinningBefore =
    winningBefore !== null && leadSuit !== null
      ? comparePlayAgainstBest(card, winningBefore, leadSuit) > 0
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

    if (
      !isLeading &&
      leadSuit === state.calledCard.suit &&
      !isOffSuit &&
      card.id !== state.calledCard.cardId
    ) {
      const calledShort = formatCardShort(state.calledCard.cardId);
      const suitLabel = formatSuitWithSymbol(state.calledCard.suit);
      return {
        seat,
        playerName,
        trickNumber: trick.number,
        orderIndex: playIndex,
        kind: 'followed-called-suit-non-card',
        polarity: 'cleared',
        level: 'cleared',
        scoreDelta: -100,
        cardId: card.id,
        points: card.points,
        isOffSuit: false,
        isLastToAct,
        shortLabel: `Followed w/ ${cardLabel} (Defender)`,
        reason: actorIsYou
          ? `You followed ${suitLabel} with ${cardLabel} before ${calledShort} appeared—rules force the partner to play ${calledShort}, proving you're a Defender.`
          : `${playerName} followed ${suitLabel} with ${cardLabel} before ${calledShort} appeared—rules force the partner to play ${calledShort}, confirming a Defender.`,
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

  // 6. Overtaking the Picker's winning trick -> unlikely to be partner.
  // On a trump trick when players still remain behind (!isLastToAct), overtaking Picker's
  // low diamond trump (7♦–A♦, trumpOrder <= 6) is expected partner play to take control
  // (not a valid Defender signal). Flag only:
  // - Fail tricks: trumping Picker's winning fail card (any trump), or overruffing Picker's
  //   trump with a Jack/Queen;
  // - Trump tricks: overtaking Picker with a Jack/Queen when last to act (stealing a won trick)
  //   or when Picker is already winning with a face trump (Jack or Queen, trumpOrder >= 7).
  if (pickerWinningBefore && beatsWinningBefore && card.isTrump) {
    const winningCard = winningBefore!.card;
    const isTrumpLead = leadSuit === 'trump';
    const isValidOvertakeSignal = !isTrumpLead
      ? !winningCard.isTrump || card.trumpOrder >= 7
      : card.trumpOrder >= 7 && (isLastToAct || winningCard.trumpOrder >= 7);
    if (isValidOvertakeSignal) {
      const winCardLabel = formatCardShort(winningCard);
      const scoreDelta =
        card.trumpOrder >= 11 ||
        winningCard.trumpOrder >= 7 ||
        (!winningCard.isTrump && winningCard.points >= 10)
          ? -40
          : -30;
      const actionVerb = !isTrumpLead && !winningCard.isTrump ? 'trumped' : 'overtook';
      const lastClause = isLastToAct ? ' as last to act' : '';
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
          ? `You ${actionVerb} ${pickerPoss} winning ${winCardLabel} with ${cardLabel}${lastClause}—signals to the table that you're likely a Defender.`
          : `${playerName} ${actionVerb} ${pickerPoss} winning ${winCardLabel} with ${cardLabel}${lastClause}—strong Defender signal (unlikely to be the partner).`,
      };
    }
  }

  // 7. Feeding big points (≥10 pts) off-suit / trump-pointer onto a cleared/likely Defender
  if (
    winningBefore !== null &&
    !winningBefore.isCardUnder &&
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
 * Direct play tells never read `state.partnerSeat`. When `viewerSeat` is supplied and is
 * a Defender, elimination narrows the remaining seat once the other 2 non-picker seats
 * read as likely/cleared Defenders (or 3 of 4 from the table/Picker perspective).
 */
export function analyzeSuspicionThroughTrick(
  state: GameState,
  trickNumber: number,
  viewerSeat?: number,
): TrickSuspicionAnalysis | null {
  if (!isSuspicionApplicable(state, viewerSeat)) return null;

  const pickerSeat = state.pickerSeat!;
  const revealCardId = getRevealCardId(state);
  const baseMap = createInitialSeatMap(state);
  let partnerRevealed = false;
  let calledSuitLed = false;
  let lastElimMeta: {
    seat: number;
    allCleared: boolean;
    trickNumber: number;
    orderIndex: number;
  } | null = null;

  const targetTrick = state.completedTricks.find((t) => t.number === trickNumber);
  if (!targetTrick) return null;

  const orderedTricks = [...state.completedTricks]
    .filter((t) => t.number <= trickNumber)
    .sort((a, b) => a.number - b.number);

  let priorBySeat = cloneSeatMap(baseMap);
  let partnerUnrevealedAtStart = true;
  let partnerRevealedInTrick = false;
  const currentTrickTells: SuspicionTell[] = [];
  const tellBySeatInTrick: Record<number, SuspicionTell> = {};

  for (const trick of orderedTricks) {
    const isTarget = trick.number === trickNumber;
    if (isTarget) {
      priorBySeat = applyEliminationToSnapshot(
        baseMap,
        state,
        viewerSeat,
        partnerRevealed,
        Math.max(0, trickNumber - 1),
        -1,
        lastElimMeta,
      );
      partnerUnrevealedAtStart = !partnerRevealed;
    }

    const calledSuitLedAtTrickStart = calledSuitLed;
    const elimBeforeTrick = lastElimMeta;

    for (let i = 0; i < trick.plays.length; i++) {
      const play = trick.plays[i];
      if (!partnerRevealed) {
        const isRevealPlay = revealCardId !== null && play.card.id === revealCardId;
        if (isRevealPlay) {
          partnerRevealed = true;
          lastElimMeta = null;
          const entry = baseMap[play.seat];
          if (entry && play.seat !== pickerSeat) {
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
            map: baseMap,
          });
          if (tell) {
            recordTell(baseMap, pickerSeat, tell);
            if (isTarget) {
              currentTrickTells.push(tell);
              tellBySeatInTrick[play.seat] = tell;
            }
          }

          const nextElim = findEliminationCandidate(
            state,
            baseMap,
            viewerSeat,
            partnerRevealed,
            trick.number,
            i,
          );
          if (!nextElim) {
            lastElimMeta = null;
          } else {
            const isNewOrUpgraded =
              !lastElimMeta ||
              lastElimMeta.seat !== nextElim.seat ||
              (nextElim.allCleared && !lastElimMeta.allCleared);
            if (isNewOrUpgraded) {
              lastElimMeta = {
                seat: nextElim.seat,
                allCleared: nextElim.allCleared,
                trickNumber: trick.number,
                orderIndex: i,
              };
            }
          }
        }
      }

      if (
        state.calledCard !== null &&
        !calledSuitLed &&
        i === 0 &&
        trick.leadEffectiveSuit === state.calledCard.suit
      ) {
        calledSuitLed = true;
      }
    }

    if (isTarget && !partnerRevealed && trick.number < 6) {
      const finalElim = findEliminationCandidate(
        state,
        baseMap,
        viewerSeat,
        partnerRevealed,
        trick.number,
        lastElimMeta?.orderIndex ?? -1,
      );
      if (finalElim) {
        const isNewOrUpgradedInTrick =
          !elimBeforeTrick ||
          elimBeforeTrick.seat !== finalElim.seat ||
          (finalElim.allCleared && !elimBeforeTrick.allCleared);
        if (isNewOrUpgradedInTrick) {
          currentTrickTells.push(buildEliminationTell(baseMap, finalElim));
        }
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
    afterBySeat: applyEliminationToSnapshot(
      baseMap,
      state,
      viewerSeat,
      partnerRevealed,
      trickNumber,
      -1,
      lastElimMeta,
    ),
  };
}

/**
 * Computes publicly observable partner suspicion strictly BEFORE the next play in `state.currentTrick`.
 * Used by `evaluateHumanDecision` so Coach Review only references tells already visible at decision time.
 */
export function getSuspicionBeforePlay(
  state: GameState,
  viewerSeat?: number,
): Record<number, SeatSuspicionSummary> | null {
  if (!isSuspicionApplicable(state, viewerSeat)) return null;
  if (state.partnerRevealed) return null;

  const pickerSeat = state.pickerSeat!;
  const revealCardId = getRevealCardId(state);
  const baseMap = createInitialSeatMap(state);
  let calledSuitLed = false;
  let lastElimMeta: {
    seat: number;
    allCleared: boolean;
    trickNumber: number;
    orderIndex: number;
  } | null = null;

  const trackElimination = (trickNumber: number, orderIndex: number) => {
    const nextElim = findEliminationCandidate(
      state,
      baseMap,
      viewerSeat,
      false,
      trickNumber,
      orderIndex,
    );
    if (!nextElim) {
      lastElimMeta = null;
      return;
    }
    const isNewOrUpgraded =
      !lastElimMeta ||
      lastElimMeta.seat !== nextElim.seat ||
      (nextElim.allCleared && !lastElimMeta.allCleared);
    if (isNewOrUpgraded) {
      lastElimMeta = {
        seat: nextElim.seat,
        allCleared: nextElim.allCleared,
        trickNumber,
        orderIndex,
      };
    }
  };

  const orderedTricks = state.completedTricks.toSorted((a, b) => a.number - b.number);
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
        map: baseMap,
      });
      if (tell) {
        recordTell(baseMap, pickerSeat, tell);
      }
      trackElimination(trick.number, i);
      if (
        state.calledCard !== null &&
        !calledSuitLed &&
        i === 0 &&
        trick.leadEffectiveSuit === state.calledCard.suit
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
      map: baseMap,
    });
    if (tell) {
      recordTell(baseMap, pickerSeat, tell);
    }
    trackElimination(trick.number, i);
  }

  return applyEliminationToSnapshot(
    baseMap,
    state,
    viewerSeat,
    false,
    trick.number,
    -1,
    lastElimMeta,
  );
}

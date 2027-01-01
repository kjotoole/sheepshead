import {
  chooseBury,
  chooseCallOption,
  choosePlayCard,
  chooseUnderCard,
  decideBlitz,
  decideCrack,
  decidePick,
  evaluateHandStrength,
} from './ai';
import { createSeededRng, MASTER_DECK } from './cards';
import { lookupCfrCrack, lookupCfrPick, lookupCfrSolo } from './cfrTables';
import { sampleDeterminizedHands } from './monteCarlo';
import {
  advanceAfterTrick,
  applyBury,
  applyCallDecision,
  applyCrackDecision,
  applyPickDecision,
  applyPlayCard,
  canSeatSeeGoingAlone,
  getCallableOptions,
  getLegalPlays,
} from './rules';
import { analyzeSuspicionThroughTrick } from './suspicion';
import type {
  AIPersonality,
  BlitzType,
  CallOption,
  Card,
  CardId,
  EffectiveSuit,
  GameState,
  HouseRules,
} from './types';

type BotSearchProfile = 'solo' | 'server' | 'fast';

export interface BotSearchOptions {
  profile?: BotSearchProfile;
  maxWorlds?: number;
  ddNodeLimit?: number;
}

export interface DoubleDummyResult {
  bestCardId: CardId;
  scoresByCard: Partial<Record<CardId, number>>;
  exact: boolean;
  nodesSearched: number;
}

interface WeightedDeterminization {
  hands: Card[][];
  buried: Card[];
  partnerSeat: number | null;
  goingAlone: boolean;
  underCardId?: CardId;
  weight: number;
}

// ---------------------------------------------------------------------------
// Bitmask deck tables (indices 0..31 matching MASTER_DECK order)
// ---------------------------------------------------------------------------

const SUIT_TO_IDX: Record<EffectiveSuit, number> = {
  trump: 0,
  clubs: 1,
  spades: 2,
  hearts: 3,
};

export const CARD_ID_TO_IDX: Readonly<Record<string, number>> = (() => {
  const m: Record<string, number> = {};
  for (let i = 0; i < MASTER_DECK.length; i++) {
    m[MASTER_DECK[i].id] = i;
  }
  return m;
})();

export const IDX_TO_CARD_ID: readonly CardId[] = MASTER_DECK.map((c) => c.id);
const IDX_POINTS = new Uint8Array(32);
const IDX_IS_TRUMP = new Uint8Array(32);
const IDX_SUIT = new Uint8Array(32);
const IDX_TRUMP_ORDER = new Uint8Array(32);
const IDX_FAIL_ORDER = new Uint8Array(32);
const SUIT_MASKS = new Int32Array(4);

for (let i = 0; i < MASTER_DECK.length; i++) {
  const c = MASTER_DECK[i];
  IDX_POINTS[i] = c.points;
  IDX_IS_TRUMP[i] = c.isTrump ? 1 : 0;
  const si = SUIT_TO_IDX[c.effectiveSuit];
  IDX_SUIT[i] = si;
  IDX_TRUMP_ORDER[i] = c.trumpOrder;
  IDX_FAIL_ORDER[i] = c.failOrder;
  SUIT_MASKS[si] |= 1 << i;
}

function cardsToMask(cards: readonly Card[]): number {
  let mask = 0;
  for (let i = 0; i < cards.length; i++) {
    mask |= 1 << CARD_ID_TO_IDX[cards[i].id];
  }
  return mask;
}

function maskToIndices(mask: number): number[] {
  const out: number[] = [];
  let m = mask;
  while (m !== 0) {
    const lsb = m & -m;
    out.push(31 - Math.clz32(lsb));
    m ^= lsb;
  }
  return out;
}

function popSumPoints(mask: number): number {
  let total = 0;
  let m = mask;
  while (m !== 0) {
    const lsb = m & -m;
    total += IDX_POINTS[31 - Math.clz32(lsb)];
    m ^= lsb;
  }
  return total;
}

function popCount(mask: number): number {
  let m = mask >>> 0;
  m = m - ((m >>> 1) & 0x55555555);
  m = (m & 0x33333333) + ((m >>> 2) & 0x33333333);
  return (((m + (m >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/**
 * Exact bitmask equivalent of `evaluateLegalPlays` in `src/engine/rules.ts`.
 * Verified against `getLegalPlays` by randomized fuzz tests in `botSearch.test.ts`.
 */
export function getLegalMask(
  handMask: number,
  seat: number,
  leadSuit: number, // -1 when leading, else 0=trump, 1=clubs, 2=spades, 3=hearts
  isLeading: boolean,
  calledSuit: number, // -1 if none/inactive
  calledCardIdx: number, // -1 if none/inactive
  calledSuitLed: boolean,
  isUnknown: boolean,
  underCardIdx: number, // -1 if none
  pickerSeat: number,
  partnerSeat: number,
  goingAlone: boolean,
  isLeaster: boolean,
): number {
  if (handMask === 0) return 0;
  if ((handMask & (handMask - 1)) === 0) return handMask; // single card

  const calledActive = !goingAlone && !isLeaster && calledCardIdx >= 0 && !calledSuitLed;
  const calledBit = calledCardIdx >= 0 ? 1 << calledCardIdx : 0;
  const isPartnerHoldingCalled =
    calledActive && seat === partnerSeat && (handMask & calledBit) !== 0;
  const isPickerWithCalled = calledActive && seat === pickerSeat;

  const underBit = underCardIdx >= 0 ? 1 << underCardIdx : 0;
  const reservedUnderBit =
    isPickerWithCalled &&
    isUnknown &&
    underCardIdx >= 0 &&
    (handMask & underBit) !== 0 &&
    !isLeading &&
    leadSuit !== calledSuit
      ? underBit
      : 0;

  let candidates = handMask;
  if (!isLeading && leadSuit >= 0) {
    const followPool = reservedUnderBit !== 0 ? handMask & ~reservedUnderBit : handMask;
    const matching = followPool & SUIT_MASKS[leadSuit];
    candidates = matching !== 0 ? matching : followPool;
  }

  if (isPartnerHoldingCalled) {
    if (!isLeading && leadSuit === calledSuit) {
      return calledBit;
    }
    if (isLeading) {
      const filtered = candidates & ~(SUIT_MASKS[calledSuit] & ~calledBit);
      if (filtered !== 0) candidates = filtered;
    } else {
      const withoutCalled = candidates & ~calledBit;
      if (withoutCalled !== 0) candidates = withoutCalled;
    }
  }

  if (isPickerWithCalled) {
    if (isUnknown && underCardIdx >= 0 && (handMask & underBit) !== 0) {
      if (!isLeading && leadSuit === calledSuit) {
        return underBit;
      }
      if (!isLeading) {
        const withoutUnder = candidates & ~underBit;
        if (withoutUnder !== 0) candidates = withoutUnder;
      }
    } else {
      const holdCards = handMask & SUIT_MASKS[calledSuit];
      if (!isLeading && leadSuit !== calledSuit && holdCards !== 0 && (holdCards & (holdCards - 1)) === 0) {
        const withoutHold = candidates & ~holdCards;
        if (withoutHold !== 0) candidates = withoutHold;
      }
    }
  }

  return candidates;
}

/**
 * Collapses strictly equivalent legal cards (same effective suit, same point value,
 * no unplayed cards strictly between them in rank, and not an unrevealed partner card).
 */
function pruneEquivalentMoves(
  legalMask: number,
  unplayedMask: number,
  partnerRevealed: boolean,
  calledPartnerCardIdx: number,
): number {
  if ((legalMask & (legalMask - 1)) === 0) return legalMask;

  let kept = 0;
  for (let s = 0; s < 4; s++) {
    const suitLegal = legalMask & SUIT_MASKS[s];
    if (suitLegal === 0) continue;
    if ((suitLegal & (suitLegal - 1)) === 0) {
      kept |= suitLegal;
      continue;
    }

    // Iterate cards in this suit from lowest rank to highest rank
    const idxs = maskToIndices(suitLegal).sort((a, b) =>
      s === 0 ? IDX_TRUMP_ORDER[a] - IDX_TRUMP_ORDER[b] : IDX_FAIL_ORDER[a] - IDX_FAIL_ORDER[b],
    );
    const suitUnplayed = unplayedMask & SUIT_MASKS[s];

    let prevIdx = idxs[0];
    kept |= 1 << prevIdx;

    for (let k = 1; k < idxs.length; k++) {
      const curIdx = idxs[k];
      const protectPartnerCard =
        !partnerRevealed &&
        calledPartnerCardIdx >= 0 &&
        (prevIdx === calledPartnerCardIdx || curIdx === calledPartnerCardIdx);
      const samePoints = IDX_POINTS[prevIdx] === IDX_POINTS[curIdx];

      let equivalent = samePoints && !protectPartnerCard;
      if (equivalent) {
        const loOrder = s === 0 ? IDX_TRUMP_ORDER[prevIdx] : IDX_FAIL_ORDER[prevIdx];
        const hiOrder = s === 0 ? IDX_TRUMP_ORDER[curIdx] : IDX_FAIL_ORDER[curIdx];
        let u = suitUnplayed;
        while (u !== 0) {
          const lsb = u & -u;
          const ui = 31 - Math.clz32(lsb);
          const uo = s === 0 ? IDX_TRUMP_ORDER[ui] : IDX_FAIL_ORDER[ui];
          if (uo > loOrder && uo < hiOrder) {
            equivalent = false;
            break;
          }
          u ^= lsb;
        }
      }

      if (!equivalent) {
        kept |= 1 << curIdx;
      }
      prevIdx = curIdx;
    }
  }

  return kept;
}

function compareIdxInTrick(
  aIdx: number,
  aUnder: boolean,
  bIdx: number,
  bUnder: boolean,
  leadSuit: number,
): number {
  if (aUnder && !bUnder) return -1;
  if (!aUnder && bUnder) return 1;
  if (aUnder && bUnder) return 0;

  const aTrump = IDX_IS_TRUMP[aIdx] === 1;
  const bTrump = IDX_IS_TRUMP[bIdx] === 1;
  if (aTrump && !bTrump) return 1;
  if (!aTrump && bTrump) return -1;
  if (aTrump && bTrump) return IDX_TRUMP_ORDER[aIdx] - IDX_TRUMP_ORDER[bIdx];

  const aFollow = IDX_SUIT[aIdx] === leadSuit;
  const bFollow = IDX_SUIT[bIdx] === leadSuit;
  if (aFollow && !bFollow) return 1;
  if (!aFollow && bFollow) return -1;
  if (aFollow && bFollow) return IDX_FAIL_ORDER[aIdx] - IDX_FAIL_ORDER[bIdx];
  return 0;
}

/**
 * Exact team score multiplier (Picker side perspective) matching `scoreHand` in `src/engine/rules.ts`.
 */
function computePickerTeamValue(
  pickerPts: number,
  pickerTricks: number,
  defenderTricks: number,
  rules: HouseRules,
  baseMult: number,
): number {
  const defenderPts = 120 - pickerPts;
  let m = baseMult;
  if (pickerPts >= 61) {
    if (defenderTricks === 0 && rules.noTrickerBonus) m *= 3;
    else if (defenderPts < 31 && rules.schneiderBonus) m *= 2;
    return m * 1000 + pickerPts;
  }
  if (pickerTricks === 0 && rules.noTrickerBonus) m *= 3;
  else if (pickerPts < 31 && rules.schneiderBonus) m *= 2;
  if (rules.doubleOnTheBump) m *= 2;
  return -m * 1000 + pickerPts;
}

function hashPublicSeed(state: GameState, seat: number): number {
  let h = 2166136261;
  const mix = (n: number) => {
    h ^= n & 0xff;
    h = Math.imul(h, 16777619);
    h ^= (n >>> 8) & 0xff;
    h = Math.imul(h, 16777619);
  };
  mix(state.handNumber);
  mix(state.dealerSeat);
  mix(state.currentTrick.number);
  mix(state.currentTrick.plays.length);
  mix(seat);
  mix(state.passedSeats.length);
  for (let i = 0; i < state.completedTricks.length; i++) {
    const t = state.completedTricks[i];
    for (let j = 0; j < t.plays.length; j++) {
      mix(CARD_ID_TO_IDX[t.plays[j].card.id] + 1);
    }
  }
  for (let j = 0; j < state.currentTrick.plays.length; j++) {
    mix(CARD_ID_TO_IDX[state.currentTrick.plays[j].card.id] + 1);
  }
  return h >>> 0;
}

// ---------------------------------------------------------------------------
// Exact Double-Dummy Alpha-Beta Endgame Solver
// ---------------------------------------------------------------------------

/**
 * Solves a concrete (all-cards-known) non-Leaster Sheepshead position using
 * alpha-beta search with point-bound pruning, move ordering, and a trick-boundary TT.
 * Maximizes Picker-team payoff; minimizes for Defense.
 */
export function solveDoubleDummy(
  state: GameState,
  viewerSeat: number,
  options?: { nodeLimit?: number; candidateCardIds?: readonly CardId[] },
): DoubleDummyResult {
  const count = state.rules.playerCount;
  const pickerSeat = state.pickerSeat ?? 0;
  const partnerSeat = state.goingAlone ? -1 : (state.partnerSeat ?? -1);
  const rules = state.rules;
  const baseMult =
    state.doublerMultiplier * (state.recracked ? 4 : state.crackedBySeat !== null ? 2 : 1);

  const isPickerSideSeat = (s: number) => s === pickerSeat || (!state.goingAlone && s === partnerSeat);

  const handsMask = new Int32Array(count);
  let unplayedMask = 0;
  for (let s = 0; s < count; s++) {
    const m = cardsToMask(state.hands[s] ?? []);
    handsMask[s] = m;
    unplayedMask |= m;
  }

  let buryPts = 0;
  for (let i = 0; i < state.buried.length; i++) buryPts += state.buried[i].points;

  let initPickerPts = buryPts + (state.trickPoints[pickerSeat] ?? 0);
  let initPickerTricks = state.trickCounts[pickerSeat] ?? 0;
  let initDefTricks = 0;
  for (let s = 0; s < count; s++) {
    if (s === pickerSeat) continue;
    if (!state.goingAlone && s === partnerSeat) {
      initPickerPts += state.trickPoints[s] ?? 0;
      initPickerTricks += state.trickCounts[s] ?? 0;
    } else {
      initDefTricks += state.trickCounts[s] ?? 0;
    }
  }

  const called = !state.goingAlone && !state.isLeaster ? state.calledCard : null;
  const calledSuit = called ? SUIT_TO_IDX[called.suit] : -1;
  const calledCardIdx = called ? CARD_ID_TO_IDX[called.cardId] : -1;
  const calledPartnerCardIdx =
    !state.goingAlone && state.calledPartnerCardId
      ? CARD_ID_TO_IDX[state.calledPartnerCardId]
      : -1;
  const isUnknown = Boolean(called?.isUnknown);
  const underCardIdx =
    called?.isUnknown && called.underCardId ? CARD_ID_TO_IDX[called.underCardId] : -1;

  const initPlays = state.currentTrick.plays;
  const initLeadSuit =
    initPlays.length > 0 && state.currentTrick.leadEffectiveSuit
      ? SUIT_TO_IDX[state.currentTrick.leadEffectiveSuit]
      : -1;
  let initBestIdx = -1;
  let initBestSeat = -1;
  let initBestUnder = false;
  let initTrickPts = 0;
  for (let i = 0; i < initPlays.length; i++) {
    const pl = initPlays[i];
    const ci = CARD_ID_TO_IDX[pl.card.id];
    const cu = Boolean(pl.isCardUnder);
    initTrickPts += IDX_POINTS[ci];
    if (i === 0 || compareIdxInTrick(ci, cu, initBestIdx, initBestUnder, initLeadSuit) > 0) {
      initBestIdx = ci;
      initBestSeat = pl.seat;
      initBestUnder = cu;
    }
  }

  const nodeLimit = options?.nodeLimit ?? 10000;
  let nodesLeft = nodeLimit;
  let nodesSearched = 0;
  let exact = true;

  const tt = new Map<number, number>();
  const TT_MAX = 16384;
  const TT_VAL_OFFSET = 1_048_576;

  function makeTtKey(
    unplayed: number,
    leadSeat: number,
    pickerPts: number,
    pHasTrick: boolean,
    dHasTrick: boolean,
    cLed: boolean,
  ): number {
    // 32 bits unplayed + 3 bits leadSeat + 7 bits pickerPts + 3 bits flags = 45 bits (< 53)
    const flags = (pHasTrick ? 1 : 0) | (dHasTrick ? 2 : 0) | (cLed ? 4 : 0);
    return (unplayed >>> 0) * 8192 + leadSeat * 1024 + pickerPts * 8 + flags;
  }

  function search(
    seat: number,
    playsInTrick: number,
    leadSuit: number,
    bestIdx: number,
    bestSeat: number,
    bestUnder: boolean,
    trickPts: number,
    pickerPts: number,
    pickerTricks: number,
    defTricks: number,
    calledLed: boolean,
    unplayed: number,
    alpha: number,
    beta: number,
  ): number {
    nodesSearched++;
    nodesLeft--;
    if (unplayed === 0) {
      return computePickerTeamValue(pickerPts, pickerTricks, defTricks, rules, baseMult);
    }

    const isLeading = playsInTrick === 0;
    const isMax = isPickerSideSeat(seat);

    let origAlpha = alpha;
    let origBeta = beta;
    let ttKey = 0;

    if (isLeading) {
      const remPts = popSumPoints(unplayed);
      const loPts = pickerPts;
      const hiPts = pickerPts + remPts;
      const remTricks = popCount(unplayed) / count;
      const loVal = computePickerTeamValue(
        loPts,
        pickerTricks,
        defTricks + remTricks,
        rules,
        baseMult,
      );
      const hiVal = computePickerTeamValue(
        hiPts,
        pickerTricks + remTricks,
        defTricks,
        rules,
        baseMult,
      );
      if (loVal === hiVal || hiVal <= alpha) return hiVal;
      if (loVal >= beta) return loVal;

      ttKey = makeTtKey(unplayed, seat, pickerPts, pickerTricks > 0, defTricks > 0, calledLed);
      const packed = tt.get(ttKey);
      if (packed !== undefined) {
        const hitFlag = packed & 3;
        const hitVal = Math.floor(packed / 4) - TT_VAL_OFFSET;
        if (hitFlag === 0) return hitVal;
        if (hitFlag === 1 && hitVal > alpha) alpha = hitVal;
        else if (hitFlag === 2 && hitVal < beta) beta = hitVal;
        if (alpha >= beta) return hitVal;
      }
    }

    if (nodesLeft <= 0) {
      exact = false;
      const remPts = popSumPoints(unplayed);
      const estPts = Math.round(pickerPts + remPts * 0.5);
      return computePickerTeamValue(estPts, pickerTricks, defTricks, rules, baseMult);
    }

    const rawLegal = getLegalMask(
      handsMask[seat],
      seat,
      leadSuit,
      isLeading,
      calledSuit,
      calledCardIdx,
      calledLed,
      isUnknown,
      underCardIdx,
      pickerSeat,
      partnerSeat,
      state.goingAlone,
      false,
    );
    const legal = pruneEquivalentMoves(rawLegal, unplayed, true, calledPartnerCardIdx);
    const moves = maskToIndices(legal);

    // Lightweight move ordering for alpha-beta cutoffs: high trumps & pointers first
    if (moves.length > 1) {
      moves.sort((a, b) => {
        const scoreA = IDX_IS_TRUMP[a] ? 20 + IDX_TRUMP_ORDER[a] : IDX_POINTS[a];
        const scoreB = IDX_IS_TRUMP[b] ? 20 + IDX_TRUMP_ORDER[b] : IDX_POINTS[b];
        return scoreB - scoreA;
      });
    }

    let bestVal = isMax ? -Infinity : Infinity;
    for (let i = 0; i < moves.length; i++) {
      const ci = moves[i];
      const bit = 1 << ci;
      const isCardUnder =
        isUnknown &&
        !calledLed &&
        seat === pickerSeat &&
        ci === underCardIdx &&
        (isLeading || leadSuit === calledSuit);

      const nextLeadSuit = isLeading ? (isCardUnder ? calledSuit : IDX_SUIT[ci]) : leadSuit;
      const nextTrickPts = trickPts + IDX_POINTS[ci];
      let nextBestIdx = bestIdx;
      let nextBestSeat = bestSeat;
      let nextBestUnder = bestUnder;
      if (isLeading || compareIdxInTrick(ci, isCardUnder, bestIdx, bestUnder, nextLeadSuit) > 0) {
        nextBestIdx = ci;
        nextBestSeat = seat;
        nextBestUnder = isCardUnder;
      }

      handsMask[seat] ^= bit;
      const nextUnplayed = unplayed ^ bit;
      let nextCalledLed = calledLed;
      if (!nextCalledLed && calledSuit >= 0) {
        if (nextLeadSuit === calledSuit || ci === calledCardIdx || isCardUnder) {
          nextCalledLed = true;
        }
      }

      let val: number;
      if (playsInTrick + 1 === count) {
        const winnerIsPicker = isPickerSideSeat(nextBestSeat);
        val = search(
          nextBestSeat,
          0,
          -1,
          -1,
          -1,
          false,
          0,
          winnerIsPicker ? pickerPts + nextTrickPts : pickerPts,
          winnerIsPicker ? pickerTricks + 1 : pickerTricks,
          winnerIsPicker ? defTricks : defTricks + 1,
          nextCalledLed,
          nextUnplayed,
          alpha,
          beta,
        );
      } else {
        val = search(
          (seat + 1) % count,
          playsInTrick + 1,
          nextLeadSuit,
          nextBestIdx,
          nextBestSeat,
          nextBestUnder,
          nextTrickPts,
          pickerPts,
          pickerTricks,
          defTricks,
          nextCalledLed,
          nextUnplayed,
          alpha,
          beta,
        );
      }
      handsMask[seat] ^= bit;

      if (isMax) {
        if (val > bestVal) bestVal = val;
        if (bestVal > alpha) alpha = bestVal;
      } else {
        if (val < bestVal) bestVal = val;
        if (bestVal < beta) beta = bestVal;
      }
      if (alpha >= beta) break;
    }

    if (isLeading && exact && tt.size < TT_MAX) {
      const flag = bestVal <= origAlpha ? 2 : bestVal >= origBeta ? 1 : 0;
      tt.set(ttKey, (bestVal + TT_VAL_OFFSET) * 4 + flag);
    }
    return bestVal;
  }

  const rootSeat = viewerSeat;
  const rootLegal = getLegalMask(
    handsMask[rootSeat],
    rootSeat,
    initLeadSuit,
    initPlays.length === 0,
    calledSuit,
    calledCardIdx,
    state.calledSuitLed,
    isUnknown,
    underCardIdx,
    pickerSeat,
    partnerSeat,
    state.goingAlone,
    false,
  );
  const rootMoves = options?.candidateCardIds?.length
    ? maskToIndices(rootLegal).filter((ci) =>
        options.candidateCardIds!.includes(IDX_TO_CARD_ID[ci]),
      )
    : maskToIndices(
        pruneEquivalentMoves(rootLegal, unplayedMask, state.partnerRevealed, calledPartnerCardIdx),
      );
  const effectiveRootMoves = rootMoves.length > 0 ? rootMoves : maskToIndices(rootLegal);
  const rootIsMax = isPickerSideSeat(rootSeat);
  const scoresByCard: Partial<Record<CardId, number>> = {};
  let bestCardId = IDX_TO_CARD_ID[effectiveRootMoves[0] ?? 0];
  let bestRootScore = rootIsMax ? -Infinity : Infinity;

  for (let i = 0; i < effectiveRootMoves.length; i++) {
    const ci = effectiveRootMoves[i];
    const bit = 1 << ci;
    const isLeading = initPlays.length === 0;
    const isCardUnder =
      isUnknown &&
      !state.calledSuitLed &&
      rootSeat === pickerSeat &&
      ci === underCardIdx &&
      (isLeading || initLeadSuit === calledSuit);

    const nextLeadSuit = isLeading ? (isCardUnder ? calledSuit : IDX_SUIT[ci]) : initLeadSuit;
    const nextTrickPts = initTrickPts + IDX_POINTS[ci];
    let nextBestIdx = initBestIdx;
    let nextBestSeat = initBestSeat;
    let nextBestUnder = initBestUnder;
    if (isLeading || compareIdxInTrick(ci, isCardUnder, initBestIdx, initBestUnder, nextLeadSuit) > 0) {
      nextBestIdx = ci;
      nextBestSeat = rootSeat;
      nextBestUnder = isCardUnder;
    }

    handsMask[rootSeat] ^= bit;
    const nextUnplayed = unplayedMask ^ bit;
    let nextCalledLed = state.calledSuitLed;
    if (!nextCalledLed && calledSuit >= 0) {
      if (nextLeadSuit === calledSuit || ci === calledCardIdx || isCardUnder) {
        nextCalledLed = true;
      }
    }

    const score =
      initPlays.length + 1 === count
        ? search(
            nextBestSeat,
            0,
            -1,
            -1,
            -1,
            false,
            0,
            isPickerSideSeat(nextBestSeat) ? initPickerPts + nextTrickPts : initPickerPts,
            isPickerSideSeat(nextBestSeat) ? initPickerTricks + 1 : initPickerTricks,
            isPickerSideSeat(nextBestSeat) ? initDefTricks : initDefTricks + 1,
            nextCalledLed,
            nextUnplayed,
            -Infinity,
            Infinity,
          )
        : search(
            (rootSeat + 1) % count,
            initPlays.length + 1,
            nextLeadSuit,
            nextBestIdx,
            nextBestSeat,
            nextBestUnder,
            nextTrickPts,
            initPickerPts,
            initPickerTricks,
            initDefTricks,
            nextCalledLed,
            nextUnplayed,
            -Infinity,
            Infinity,
          );
    handsMask[rootSeat] ^= bit;

    const cid = IDX_TO_CARD_ID[ci];
    scoresByCard[cid] = rootIsMax ? score : -score;
    if (rootIsMax ? score > bestRootScore : score < bestRootScore) {
      bestRootScore = score;
      bestCardId = cid;
    }
  }

  return { bestCardId, scoresByCard, exact, nodesSearched };
}

// ---------------------------------------------------------------------------
// Bayesian Signal-Consistent Weighted Determinization
// ---------------------------------------------------------------------------

function countDealtTrumps(
  detHands: readonly Card[][],
  seat: number,
  playedQueens: ArrayLike<number>,
  playedTrumps: ArrayLike<number>,
): { queens: number; trumps: number } {
  let queens = playedQueens[seat] ?? 0;
  let trumps = playedTrumps[seat] ?? 0;
  const hand = detHands[seat] ?? [];
  for (let i = 0; i < hand.length; i++) {
    const c = hand[i];
    if (!c.isTrump) continue;
    trumps++;
    if (c.rank === 'Q') queens++;
  }
  return { queens, trumps };
}

function sampleWeightedDeterminizations(
  state: GameState,
  viewerSeat: number,
  count: number,
  rng: () => number,
): WeightedDeterminization[] {
  const viewerKnowsBuried = viewerSeat === state.pickerSeat;
  const viewerSeesAlone = canSeatSeeGoingAlone(state, viewerSeat);
  const seatCount = state.rules.playerCount;
  const playedQueens = new Int8Array(seatCount);
  const playedTrumps = new Int8Array(seatCount);
  for (let ti = 0; ti < state.completedTricks.length; ti++) {
    const plays = state.completedTricks[ti].plays;
    for (let pi = 0; pi < plays.length; pi++) {
      const c = plays[pi].card;
      if (!c.isTrump) continue;
      const ps = plays[pi].seat;
      playedTrumps[ps]++;
      if (c.rank === 'Q') playedQueens[ps]++;
    }
  }
  for (let pi = 0; pi < state.currentTrick.plays.length; pi++) {
    const pl = state.currentTrick.plays[pi];
    if (!pl.card.isTrump) continue;
    playedTrumps[pl.seat]++;
    if (pl.card.rank === 'Q') playedQueens[pl.seat]++;
  }
  const checkSuspicion =
    !state.isLeaster &&
    !state.goingAlone &&
    !state.partnerRevealed &&
    state.rules.playerCount === 5 &&
    viewerSeat !== state.partnerSeat &&
    state.completedTricks.length > 0;

  const suspicionSeats = new Set<number>();
  if (checkSuspicion) {
    try {
      const report = analyzeSuspicionThroughTrick(
        state,
        state.completedTricks.length,
        viewerSeat,
      );
      if (report) {
        for (const summary of Object.values(report.afterBySeat)) {
          if (summary.level === 'high' || summary.level === 'moderate') {
            suspicionSeats.add(summary.seat);
          }
        }
      }
    } catch {
      // Ignore if state snapshot is incomplete
    }
  }

  const raw: { det: ReturnType<typeof sampleDeterminizedHands>; logW: number }[] = [];
  let maxLogW = -Infinity;

  for (let i = 0; i < count; i++) {
    const det = sampleDeterminizedHands(state, viewerSeat, rng);
    let logW = 0;

    // 1. Picker bury plausibility (when viewer doesn't see buried cards)
    if (!viewerKnowsBuried && state.pickerSeat !== null && det.buried.length > 0) {
      let failBuryPts = 0;
      for (let b = 0; b < det.buried.length; b++) {
        const c = det.buried[b];
        if (c.isTrump) {
          if (c.rank === 'Q') logW -= 3.5;
          else if (c.rank === 'J') logW -= 2.0;
          else logW -= 0.7;
        } else {
          failBuryPts += c.points;
        }
      }
      logW += failBuryPts * 0.1;

      const pickerDealt = countDealtTrumps(det.hands, state.pickerSeat, playedQueens, playedTrumps);
      if (pickerDealt.trumps < 3) logW -= 1.2;
      if (viewerSeesAlone || state.recracked) {
        if (pickerDealt.queens >= 2 && pickerDealt.trumps >= 5) logW += 1.5;
        else if (pickerDealt.queens < 2 || pickerDealt.trumps < 4) logW -= 2.0;
      }
    }

    // 2. Cracker signal
    if (state.crackedBySeat !== null && state.crackedBySeat !== viewerSeat) {
      const cd = countDealtTrumps(det.hands, state.crackedBySeat, playedQueens, playedTrumps);
      if (cd.queens >= 2 && cd.trumps >= 4) logW += 1.6;
      else if (cd.queens < 2) logW -= 2.2;
    }

    // 3. Pre-reveal partner suspicion signal
    if (suspicionSeats.size > 0 && det.partnerSeat !== null && suspicionSeats.has(det.partnerSeat)) {
      logW += 1.3;
    }

    // 4. Mild early-pass signal (soft to respect Mauerers)
    for (let p = 0; p < Math.min(2, state.passedSeats.length); p++) {
      const ps = state.passedSeats[p];
      if (ps === viewerSeat || ps === state.pickerSeat) continue;
      const pd = countDealtTrumps(det.hands, ps, playedQueens, playedTrumps);
      if (pd.queens >= 3 && pd.trumps >= 5) logW -= 0.5;
    }

    if (logW > maxLogW) maxLogW = logW;
    raw.push({ det, logW });
  }

  let wSum = 0;
  const weights = raw.map((r) => {
    const w = Math.exp(Math.max(-10, r.logW - maxLogW));
    wSum += w;
    return w;
  });

  return raw.map((r, i) => ({
    ...r.det,
    weight: wSum > 0 ? weights[i] / wSum : 1 / raw.length,
  }));
}

// ---------------------------------------------------------------------------
// Fast paired rollout helper
// ---------------------------------------------------------------------------

function rolloutToEnd(
  detState: GameState,
  seat: number,
  personality: AIPersonality,
  rng: () => number,
): number {
  let sim = detState;
  let guard = 0;
  while (sim.phase !== 'hand-over' && guard < 160) {
    guard++;
    if (sim.phase === 'trick-over') {
      sim = advanceAfterTrick(sim);
      continue;
    }
    const s = sim.turnSeat;
    if (sim.phase === 'picking') {
      sim = applyPickDecision(sim, s, decidePick(sim, s, personality, rng));
      continue;
    }
    if (sim.phase === 'burying') {
      sim = applyBury(sim, s, chooseBury(sim, s, personality, rng));
      continue;
    }
    if (sim.phase === 'calling') {
      sim = applyCallDecision(sim, s, chooseCallOption(sim, s, personality));
      continue;
    }
    if (sim.phase === 'cracking') {
      sim = applyCrackDecision(sim, s, decideCrack(sim, s, personality));
      continue;
    }
    const legal = getLegalPlays(sim, s);
    if (legal.length === 0) break;
    const rawNext =
      legal.length === 1 ? legal[0].id : choosePlayCard(sim, s, personality, rng);
    const nextId =
      typeof rawNext === 'string' && legal.some((c) => c.id === rawNext)
        ? rawNext
        : legal[0].id;
    sim = applyPlayCard(sim, s, nextId);
  }
  return sim.lastHandResult?.seatDeltas[seat] ?? 0;
}

function getProfileBudget(profile: BotSearchProfile | undefined) {
  switch (profile) {
    case 'server':
      return {
        ddWorlds: 6,
        ddNodeLimit: 3000,
        pimcStage1: 3,
        pimcStage2: 0,
        buryCandidates: 3,
        buryWorlds: 4,
        callWorlds: 4,
      };
    case 'fast':
      return {
        ddWorlds: 4,
        ddNodeLimit: 2000,
        pimcStage1: 3,
        pimcStage2: 0,
        buryCandidates: 1,
        buryWorlds: 0,
        callWorlds: 0,
      };
    default:
      return {
        ddWorlds: 16,
        ddNodeLimit: 8000,
        pimcStage1: 8,
        pimcStage2: 8,
        buryCandidates: 5,
        buryWorlds: 10,
        callWorlds: 10,
      };
  }
}

// ---------------------------------------------------------------------------
// Unified Bot Decision API (DD + Weighted PIMC + CFR+)
// ---------------------------------------------------------------------------

export function chooseBotPick(
  state: GameState,
  seat: number,
  personality: AIPersonality,
  rng?: () => number,
  _options?: BotSearchOptions,
): boolean {
  if (personality.difficulty === 'easy') {
    return decidePick(state, seat, personality, rng ?? createSeededRng(hashPublicSeed(state, seat)));
  }

  const hand = state.hands[seat];
  const ev = evaluateHandStrength(hand, state.rules.playerCount);
  const isJD =
    state.rules.playerCount === 5 && state.rules.partnerRule === 'jack-of-diamonds';
  const hasJD = isJD && hand.some((c) => c.id === 'J-diamonds');
  const mode =
    state.rules.playerCount === 3
      ? '3p'
      : hasJD
        ? '5p-jd-hasJD'
        : isJD
          ? '5p-jd'
          : '5p-ca';

  const cfr = lookupCfrPick(mode, state.passedSeats.length, ev.score);
  if (!cfr || cfr.samples < 40) {
    return decidePick(state, seat, personality, rng ?? createSeededRng(hashPublicSeed(state, seat)));
  }

  // Personality adjustment in EV units (~±0.25 max)
  const riskBias = (personality.riskAppetite - 52) * 0.014;
  const earlyMauerAdj =
    state.passedSeats.length <= 1 ? -(personality.earlyPassTightness ?? 0) * 0.035 : 0;
  const bumpPenalty = state.rules.doubleOnTheBump ? -0.25 : 0;
  const doublerAdj = state.doublerMultiplier > 1 ? (personality.riskAppetite - 50) * 0.005 : 0;

  const threshold = (mode === '5p-ca' && state.passedSeats.length <= 3) || mode === '3p' ? 0.05 : 0;
  return cfr.evDiff + riskBias + earlyMauerAdj + bumpPenalty + doublerAdj >= threshold;
}

export function chooseBotBlitz(
  state: GameState,
  seat: number,
  personality: AIPersonality,
): BlitzType | undefined {
  return decideBlitz(state, seat, personality);
}

export function chooseBotBury(
  state: GameState,
  seat: number,
  personality: AIPersonality,
  rng?: () => number,
  options?: BotSearchOptions,
): [CardId, CardId] {
  const detRng = rng ?? createSeededRng(hashPublicSeed(state, seat));
  const bestHeur = chooseBury(state, seat, personality, detRng);
  if (personality.difficulty === 'easy') return bestHeur;

  const budget = getProfileBudget(options?.profile);
  const k = budget.buryCandidates;
  const worlds = options?.maxWorlds ?? budget.buryWorlds;
  if (k <= 1 || worlds <= 0) return bestHeur;

  const hand = state.hands[seat];
  const len = hand.length;
  const candidates: { pair: [CardId, CardId]; hScore: number }[] = [];

  for (let i = 0; i < len; i++) {
    for (let j = i + 1; j < len; j++) {
      const a = hand[i];
      const b = hand[j];
      const isHeur =
        (a.id === bestHeur[0] && b.id === bestHeur[1]) ||
        (a.id === bestHeur[1] && b.id === bestHeur[0]);
      let hScore = isHeur ? 1000 : 0;
      if (!a.isTrump) hScore += a.points * 2.5;
      else hScore -= 20 + a.trumpOrder * 3;
      if (!b.isTrump) hScore += b.points * 2.5;
      else hScore -= 20 + b.trumpOrder * 3;
      candidates.push({ pair: [a.id, b.id], hScore });
    }
  }

  candidates.sort((x, y) => y.hScore - x.hScore);
  const top = candidates.slice(0, Math.min(k, candidates.length));
  if (top.length <= 1) return bestHeur;

  const sums = new Float64Array(top.length);
  for (let w = 0; w < worlds; w++) {
    const det = sampleDeterminizedHands(state, seat, detRng);
    const detState: GameState = {
      ...state,
      hands: det.hands,
      buried: det.buried,
      partnerSeat: det.partnerSeat,
      goingAlone: det.goingAlone,
    };
    for (let ci = 0; ci < top.length; ci++) {
      try {
        let sim = applyBury(detState, seat, top[ci].pair);
        if (sim.phase === 'calling') {
          const callOpts = getCallableOptions(sim.hands[seat], sim.rules, sim.buried);
          const opt = chooseCallOption(sim, seat, personality);
          const matched = callOpts.find(
            (o) =>
              o.type === opt.type &&
              (o.type === 'alone' ||
                (opt.type === 'call' &&
                  o.cardId === opt.cardId &&
                  Boolean(o.isUnknown) === Boolean(opt.isUnknown))),
          );
          if (!matched) continue;
          const callToApply: CallOption =
            matched.type === 'call' && matched.isUnknown
              ? { ...matched, underCardId: chooseUnderCard(sim.hands[seat]) }
              : matched;
          sim = applyCallDecision(sim, seat, callToApply);
        }
        sums[ci] += rolloutToEnd(sim, seat, personality, detRng);
      } catch {
        return bestHeur;
      }
    }
  }

  let bestIdx = 0;
  let bestAvg = sums[0] / worlds;
  for (let ci = 1; ci < top.length; ci++) {
    const avg = sums[ci] / worlds;
    if (avg > bestAvg + 0.05) {
      bestAvg = avg;
      bestIdx = ci;
    }
  }
  return top[bestIdx].pair;
}

export function chooseBotCallOption(
  state: GameState,
  seat: number,
  personality: AIPersonality,
  rng?: () => number,
  options?: BotSearchOptions,
): CallOption {
  const hand = state.hands[seat];
  const legalOpts = getCallableOptions(hand, state.rules, state.buried);
  if (legalOpts.length <= 1) return legalOpts[0];

  const heurOpt = chooseCallOption(state, seat, personality);
  if (personality.difficulty === 'easy') return heurOpt;

  const aloneOpt = legalOpts.find((o) => o.type === 'alone');
  const partnerOpts = legalOpts.filter((o) => o.type !== 'alone');
  if (partnerOpts.length === 0) return aloneOpt ?? heurOpt;

  // Check CFR+ solo equilibrium when both Alone and Partner are available
  const ev = evaluateHandStrength(hand, state.rules.playerCount);
  const hasQC = hand.some((c) => c.id === 'Q-clubs');
  const isUnknownOnly = partnerOpts.every((o) => o.type === 'call' && o.isUnknown);
  const sMode = isUnknownOnly ? '5p-ca-unknown' : '5p-ca';
  const cfrSolo = lookupCfrSolo(sMode, ev.queenCount, hasQC, ev.trumpCount);

  if (aloneOpt && cfrSolo && cfrSolo.samples >= 20) {
    const aloneBias = (personality.goAloneTendency - 38) * 0.015;
    if (cfrSolo.evDiff + aloneBias >= 0.65) {
      return aloneOpt;
    }
  }

  const budget = getProfileBudget(options?.profile);
  const worlds = options?.maxWorlds ?? budget.callWorlds;
  if (worlds <= 0 || (partnerOpts.length <= 1 && (!cfrSolo || Math.abs(cfrSolo.evDiff) >= 1.2))) {
    return heurOpt;
  }

  const detRng = rng ?? createSeededRng(hashPublicSeed(state, seat));
  const candidates: CallOption[] = partnerOpts.map((o) =>
    o.type === 'call' && o.isUnknown ? { ...o, underCardId: chooseUnderCard(hand) } : o,
  );
  if (aloneOpt && ev.queenCount >= 2 && ev.trumpCount >= 4) {
    candidates.push(aloneOpt);
  }
  if (candidates.length <= 1) return candidates[0];

  const sums = new Float64Array(candidates.length);
  for (let w = 0; w < worlds; w++) {
    const det = sampleDeterminizedHands(state, seat, detRng);
    const detState: GameState = {
      ...state,
      hands: det.hands,
      buried: det.buried,
      partnerSeat: det.partnerSeat,
      goingAlone: det.goingAlone,
    };
    for (let ci = 0; ci < candidates.length; ci++) {
      const sim = applyCallDecision(detState, seat, candidates[ci]);
      sums[ci] += rolloutToEnd(sim, seat, personality, detRng);
    }
  }

  let bestIdx = 0;
  let bestAvg = sums[0] / worlds;
  for (let ci = 1; ci < candidates.length; ci++) {
    const avg = sums[ci] / worlds;
    if (avg > bestAvg + 0.05) {
      bestAvg = avg;
      bestIdx = ci;
    }
  }
  return candidates[bestIdx];
}

export function chooseBotCrack(
  state: GameState,
  seat: number,
  personality: AIPersonality,
  _rng?: () => number,
  _options?: BotSearchOptions,
): boolean {
  const isRecrack = seat === state.pickerSeat;
  if (!isRecrack && (seat === state.partnerSeat || state.passedSeats.includes(seat))) {
    return false;
  }
  if (isRecrack || personality.difficulty === 'easy') {
    return decideCrack(state, seat, personality);
  }

  const hand = state.hands[seat];
  const ev = evaluateHandStrength(hand, state.rules.playerCount);
  if (ev.queenCount < 2 || ev.trumpCount < 3) return false;

  const hasQC = hand.some((c) => c.id === 'Q-clubs');
  const mode =
    state.rules.playerCount === 3
      ? '3p'
      : state.rules.partnerRule === 'jack-of-diamonds'
        ? '5p-jd'
        : '5p-ca';
  const cfr = lookupCfrCrack(mode, false, ev.queenCount, hasQC, ev.trumpCount);
  if (!cfr || cfr.samples < 60) {
    return decideCrack(state, seat, personality);
  }

  const riskBias = (personality.riskAppetite - 52) * 0.012;
  return cfr.prob >= 0.62 && cfr.evDiff + riskBias >= 0.1;
}

export function chooseBotPlayCard(
  state: GameState,
  seat: number,
  personality: AIPersonality,
  rng?: () => number,
  options?: BotSearchOptions,
): CardId {
  const legal = getLegalPlays(state, seat);
  if (legal.length === 0) return '' as CardId;
  if (legal.length === 1) return legal[0].id;

  const detRng = rng ?? createSeededRng(hashPublicSeed(state, seat));
  const heurId = choosePlayCard(state, seat, personality, detRng);
  if (personality.difficulty === 'easy') return heurId;

  // Deduplicate strictly equivalent legal cards using only public info + own hand
  let playedMask = 0;
  for (let i = 0; i < state.completedTricks.length; i++) {
    const plays = state.completedTricks[i].plays;
    for (let pi = 0; pi < plays.length; pi++) {
      playedMask |= 1 << CARD_ID_TO_IDX[plays[pi].card.id];
    }
  }
  for (let pi = 0; pi < state.currentTrick.plays.length; pi++) {
    playedMask |= 1 << CARD_ID_TO_IDX[state.currentTrick.plays[pi].card.id];
  }
  const unplayedMask = ~playedMask & ~0;
  const legalMask = cardsToMask(legal);
  const partnerCardIdx =
    !state.goingAlone && state.calledPartnerCardId
      ? CARD_ID_TO_IDX[state.calledPartnerCardId]
      : -1;
  const prunedMask = pruneEquivalentMoves(
    legalMask,
    unplayedMask,
    state.partnerRevealed,
    partnerCardIdx,
  );
  const candidates = maskToIndices(prunedMask).map((i) => IDX_TO_CARD_ID[i]);
  if (candidates.length <= 1) return heurId;

  const budget = getProfileBudget(options?.profile);
  const remainingTricks = state.hands[seat].length;
  const useExactDD = !state.isLeaster && remainingTricks <= 3;

  // Helper to evaluate a set of candidate moves across weighted determinized worlds
  const evalCandidates = (
    cands: readonly CardId[],
    worlds: readonly WeightedDeterminization[],
    exact: boolean,
  ): Float64Array => {
    const totals = new Float64Array(cands.length);
    for (let wi = 0; wi < worlds.length; wi++) {
      const w = worlds[wi];
      const detState: GameState = {
        ...state,
        hands: w.hands,
        buried: w.buried,
        partnerSeat: w.partnerSeat,
        goingAlone: w.goingAlone,
        ...(w.underCardId && state.calledCard?.isUnknown
          ? { calledCard: { ...state.calledCard, underCardId: w.underCardId } }
          : {}),
      };

      if (exact) {
        const dd = solveDoubleDummy(detState, seat, {
          nodeLimit: options?.ddNodeLimit ?? budget.ddNodeLimit,
          candidateCardIds: cands,
        });
        for (let ci = 0; ci < cands.length; ci++) {
          const val = dd.scoresByCard[cands[ci]];
          if (typeof val === 'number') {
            totals[ci] += w.weight * (val / 1000);
          }
        }
      } else {
        for (let ci = 0; ci < cands.length; ci++) {
          const sim = applyPlayCard(detState, seat, cands[ci]);
          totals[ci] += w.weight * rolloutToEnd(sim, seat, personality, detRng);
        }
      }
    }
    return totals;
  };

  let scores: Float64Array;
  let finalCands: readonly CardId[] = candidates;

  try {
    if (useExactDD) {
      const wCount = options?.maxWorlds ?? budget.ddWorlds;
      const worlds = sampleWeightedDeterminizations(state, seat, wCount, detRng);
      scores = evalCandidates(candidates, worlds, true);
    } else {
      const w1Count = options?.maxWorlds ?? budget.pimcStage1;
      const worlds1 = sampleWeightedDeterminizations(state, seat, w1Count, detRng);
      const s1 = evalCandidates(candidates, worlds1, false);

      if (budget.pimcStage2 > 0 && candidates.length > 2) {
        const ranked = candidates
          .map((id, i) => ({ id, score: s1[i] }))
          .sort((a, b) => b.score - a.score)
          .slice(0, 3);
        const topIds = ranked.map((r) => r.id);
        const worlds2 = sampleWeightedDeterminizations(state, seat, budget.pimcStage2, detRng);
        const s2 = evalCandidates(topIds, worlds2, false);
        finalCands = topIds;
        scores = new Float64Array(topIds.length);
        for (let i = 0; i < topIds.length; i++) {
          const idx1 = candidates.indexOf(topIds[i]);
          scores[i] = s1[idx1] * 0.5 + s2[i] * 0.5;
        }
      } else {
        scores = s1;
      }
    }
  } catch {
    return heurId;
  }

  let bestIdx = 0;
  let bestScore = scores[0];
  for (let i = 1; i < finalCands.length; i++) {
    if (scores[i] > bestScore) {
      bestScore = scores[i];
      bestIdx = i;
    }
  }

  // Slight style tie-break: keep the bot's authentic personality play if within 0.04 EV
  const heurIdx = finalCands.indexOf(heurId);
  if (heurIdx >= 0 && bestScore - scores[heurIdx] <= 0.04) {
    return heurId;
  }

  const chosen = finalCands[bestIdx];
  return legal.some((c) => c.id === chosen) ? chosen : heurId;
}

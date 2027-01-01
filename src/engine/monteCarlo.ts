import { choosePlayCard, chooseUnderCard, makePersonality } from './ai';
import { createSeededRng, formatCardShort, MASTER_DECK } from './cards';
import {
  advanceAfterTrick,
  applyPlayCard,
  getLegalPlays,
} from './rules';
import type {
  Card,
  CardId,
  EffectiveSuit,
  GameState,
  MoveClassification,
  MoveReviewEntry,
  MoveReviewMcStats,
} from './types';

const ROLLOUT_PERSONALITY = makePersonality('balanced', 'hard');

function shuffleInPlace<T>(arr: T[], rng: () => number): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}

/**
 * Samples a valid imperfect-information determinization of hidden opponent hands
 * (plus hidden buried cards when viewer is not the Picker) respecting:
 * - Viewer's exact current hand
 * - All cards already played in completed and current tricks
 * - Exact remaining card count of every seat
 * - Observed opponent voids from prior tricks (soft-preferred on swap retry)
 */
export function sampleDeterminizedHands(
  state: GameState,
  viewerSeat: number,
  rng: () => number,
): { hands: Card[][]; buried: Card[]; partnerSeat: number | null; goingAlone: boolean; underCardId?: CardId } {
  const count = state.rules.playerCount;
  const knownIds = new Set<CardId>();
  const viewerHand = state.hands[viewerSeat] ?? [];
  for (const c of viewerHand) knownIds.add(c.id);

  const voidSuits: Set<EffectiveSuit>[] = Array.from(
    { length: count },
    () => new Set<EffectiveSuit>(),
  );
  const confirmedNotPartner = Array<boolean>(count).fill(false);
  if (state.pickerSeat !== null) confirmedNotPartner[state.pickerSeat] = true;
  if (state.crackedBySeat !== null) confirmedNotPartner[state.crackedBySeat] = true;

  let calledSuitLedBefore = false;
  for (let ti = 0; ti <= state.completedTricks.length; ti++) {
    const t = ti < state.completedTricks.length ? state.completedTricks[ti] : state.currentTrick;
    const lead = t.leadEffectiveSuit;
    let calledCardSeenInTrick = false;
    const isFirstCalledSuitTrick =
      state.calledCard !== null && !calledSuitLedBefore && lead === state.calledCard.suit;

    for (const pl of t.plays) {
      knownIds.add(pl.card.id);
      if (lead && pl.card.effectiveSuit !== lead) {
        voidSuits[pl.seat].add(lead);
      }
      if (isFirstCalledSuitTrick && !calledCardSeenInTrick) {
        if (pl.card.id === state.calledCard!.cardId) {
          calledCardSeenInTrick = true;
        } else if (pl.seat !== state.pickerSeat) {
          confirmedNotPartner[pl.seat] = true;
        }
      }
    }
    if (
      ti < state.completedTricks.length &&
      state.calledCard !== null &&
      !calledSuitLedBefore &&
      (lead === state.calledCard.suit || calledCardSeenInTrick)
    ) {
      calledSuitLedBefore = true;
    }
  }

  if (state.calledCard !== null) {
    for (let s = 0; s < count; s++) {
      if (voidSuits[s].has(state.calledCard.suit)) {
        confirmedNotPartner[s] = true;
      }
    }
    // Under Unknown / Card Under, Picker is guaranteed void in the called suit.
    if (state.calledCard.isUnknown && !state.calledSuitLed && state.pickerSeat !== null) {
      voidSuits[state.pickerSeat].add(state.calledCard.suit);
    }
  }

  const viewerKnowsBuried = viewerSeat === state.pickerSeat || state.phase === 'hand-over';
  if (viewerKnowsBuried) {
    for (const bc of state.buried) knownIds.add(bc.id);
  }

  const pool = MASTER_DECK.filter((c) => !knownIds.has(c.id));
  const targetCounts = state.hands.map((h) => h.length);
  const needBuried = viewerKnowsBuried ? 0 : state.buried.length;
  const isUnrevealedJD =
    state.rules.playerCount === 5 &&
    state.rules.partnerRule === 'jack-of-diamonds' &&
    !state.isLeaster &&
    !state.partnerRevealed &&
    viewerSeat !== state.pickerSeat &&
    viewerSeat !== state.partnerSeat;
  const partnerCardId =
    !state.isLeaster &&
    !state.partnerRevealed &&
    state.rules.playerCount === 5 &&
    (!state.goingAlone || isUnrevealedJD)
      ? (state.calledPartnerCardId ?? state.calledCard?.cardId ?? null)
      : null;

  // Attempt up to 6 shuffles respecting observed voids + forced called-card/hold-card constraints
  let bestHands: Card[][] = state.hands.map((h) => [...h]);
  let bestBuried: Card[] = [...state.buried];
  let bestViolations = Infinity;

  for (let attempt = 0; attempt < 6; attempt++) {
    const fixedAssignments: Card[][] = Array.from({ length: count }, () => []);
    const assignedIds = new Set<CardId>();

    // 1. Place unrevealed called/partner card strictly in an eligible non-Picker, non-cleared, non-buried seat
    //    (In J♦ mode, J♦ may belong to the Picker or be buried, so leave it free in the pool.)
    if (
      !isUnrevealedJD &&
      partnerCardId &&
      !knownIds.has(partnerCardId) &&
      viewerSeat !== state.partnerSeat
    ) {
      const partnerCard = pool.find((c) => c.id === partnerCardId);
      const eligibleSeats: number[] = [];
      for (let s = 0; s < count; s++) {
        if (
          s !== viewerSeat &&
          s !== state.pickerSeat &&
          !confirmedNotPartner[s] &&
          targetCounts[s] > 0 &&
          !(state.calledCard && voidSuits[s].has(state.calledCard.suit))
        ) {
          eligibleSeats.push(s);
        }
      }
      if (partnerCard && eligibleSeats.length > 0) {
        const chosenSeat = eligibleSeats[Math.floor(rng() * eligibleSeats.length)];
        fixedAssignments[chosenSeat].push(partnerCard);
        assignedIds.add(partnerCard.id);
      }
    }

    // 2. Preserve Picker's hold-card rule in Called Ace mode when called suit hasn't been led yet
    if (
      state.calledCard &&
      !state.calledCard.isUnknown &&
      !state.calledSuitLed &&
      state.pickerSeat !== null &&
      state.pickerSeat !== viewerSeat &&
      targetCounts[state.pickerSeat] - fixedAssignments[state.pickerSeat].length > 0
    ) {
      const pickerAlreadyPlayedCalledSuit =
        state.currentTrick.leadEffectiveSuit === state.calledCard.suit &&
        state.currentTrick.plays.some((p) => p.seat === state.pickerSeat);
      if (!pickerAlreadyPlayedCalledSuit) {
        const holdCandidates = pool.filter(
          (c) =>
            !assignedIds.has(c.id) &&
            c.id !== partnerCardId &&
            c.effectiveSuit === state.calledCard!.suit,
        );
        if (holdCandidates.length > 0) {
          const holdCard = holdCandidates[Math.floor(rng() * holdCandidates.length)];
          fixedAssignments[state.pickerSeat].push(holdCard);
          assignedIds.add(holdCard.id);
        }
      }
    }

    const remainingPool =
      assignedIds.size > 0 ? pool.filter((c) => !assignedIds.has(c.id)) : [...pool];
    shuffleInPlace(remainingPool, rng);

    let cursor = 0;
    const buried = viewerKnowsBuried
      ? [...state.buried]
      : remainingPool.slice(cursor, (cursor += needBuried));

    const hands: Card[][] = Array.from({ length: count }, (_, s) => {
      if (s === viewerSeat) return [...viewerHand];
      const need = targetCounts[s] - fixedAssignments[s].length;
      const drawn = remainingPool.slice(cursor, (cursor += need));
      return fixedAssignments[s].length > 0 ? [...fixedAssignments[s], ...drawn] : drawn;
    });

    const countVoidViolations = (): number => {
      let v = 0;
      for (let s = 0; s < count; s++) {
        if (s === viewerSeat || voidSuits[s].size === 0) continue;
        for (const c of hands[s]) {
          if (voidSuits[s].has(c.effectiveSuit)) v++;
        }
      }
      return v;
    };

    let violations = countVoidViolations();
    // Greedy swap repair pass for late tricks with multiple observed voids
    if (violations > 0) {
      const fixedCounts = fixedAssignments.map((arr) => arr.length);
      for (let iter = 0; iter < 16 && violations > 0; iter++) {
        let swapped = false;
        for (let s1 = 0; s1 < count && !swapped; s1++) {
          if (s1 === viewerSeat || voidSuits[s1].size === 0) continue;
          for (let i1 = fixedCounts[s1]; i1 < hands[s1].length && !swapped; i1++) {
            const c1 = hands[s1][i1];
            if (!voidSuits[s1].has(c1.effectiveSuit)) continue;

            // Try swapping with another opponent seat
            for (let s2 = 0; s2 < count && !swapped; s2++) {
              if (s2 === viewerSeat || s2 === s1) continue;
              for (let i2 = fixedCounts[s2]; i2 < hands[s2].length; i2++) {
                const c2 = hands[s2][i2];
                const beforePair = 1 + (voidSuits[s2].has(c2.effectiveSuit) ? 1 : 0);
                const afterPair =
                  (voidSuits[s1].has(c2.effectiveSuit) ? 1 : 0) +
                  (voidSuits[s2].has(c1.effectiveSuit) ? 1 : 0);
                if (afterPair < beforePair) {
                  hands[s1][i1] = c2;
                  hands[s2][i2] = c1;
                  violations -= beforePair - afterPair;
                  swapped = true;
                  break;
                }
              }
            }

            // Or swap with buried cards if hidden from viewer
            if (!swapped && !viewerKnowsBuried && buried.length > 0) {
              for (let bi = 0; bi < buried.length; bi++) {
                const cb = buried[bi];
                if (!voidSuits[s1].has(cb.effectiveSuit)) {
                  hands[s1][i1] = cb;
                  buried[bi] = c1;
                  violations -= 1;
                  swapped = true;
                  break;
                }
              }
            }
          }
        }
        if (!swapped) break;
      }
    }

    if (violations < bestViolations) {
      bestViolations = violations;
      bestHands = hands;
      bestBuried = buried;
      if (violations === 0) break;
    }
  }

  // Recompute secret partnerSeat and goingAlone consistently with the sampled deal
  let partnerSeat = state.partnerSeat;
  let goingAlone = state.goingAlone;
  if (isUnrevealedJD && partnerCardId) {
    const found = bestHands.findIndex((h) => h.some((c) => c.id === partnerCardId));
    if (found >= 0 && found !== state.pickerSeat) {
      partnerSeat = found;
      goingAlone = false;
    } else {
      partnerSeat = null;
      goingAlone = true;
    }
  } else if (partnerCardId && viewerSeat !== state.partnerSeat) {
    const found = bestHands.findIndex((h) => h.some((c) => c.id === partnerCardId));
    if (found >= 0 && found !== state.pickerSeat) {
      partnerSeat = found;
    }
  }

  let underCardId: CardId | undefined;
  if (
    state.calledCard?.isUnknown &&
    !state.calledSuitLed &&
    state.pickerSeat !== null &&
    state.pickerSeat !== viewerSeat &&
    bestHands[state.pickerSeat]?.length > 0
  ) {
    underCardId = chooseUnderCard(bestHands[state.pickerSeat]);
  }

  return {
    hands: bestHands,
    buried: bestBuried,
    partnerSeat,
    goingAlone,
    ...(underCardId ? { underCardId } : {}),
  };
}

function rolloutFromSeat(
  baseState: GameState,
  seat: number,
  cardId: CardId,
  rng: () => number,
): { delta: number; won: boolean } {
  let sim = applyPlayCard(baseState, seat, cardId);
  let guard = 0;
  while (sim.phase !== 'hand-over' && guard < 120) {
    guard++;
    if (sim.phase === 'trick-over') {
      sim = advanceAfterTrick(sim);
      continue;
    }
    const s = sim.turnSeat;
    const legal = getLegalPlays(sim, s);
    if (legal.length === 0) break;
    const nextId =
      legal.length === 1
        ? legal[0].id
        : choosePlayCard(sim, s, ROLLOUT_PERSONALITY, rng);
    sim = applyPlayCard(sim, s, nextId);
  }
  const delta = sim.lastHandResult?.seatDeltas[seat] ?? 0;
  return { delta, won: delta > 0 };
}

/**
 * Evaluates a human card play against Coach's heuristic recommendation using
 * paired determinized Monte Carlo rollouts on identical sampled hidden hands.
 */
export function evaluatePlayWithMonteCarlo(
  stateBefore: GameState,
  seat: number,
  playedCardId: CardId,
  bestCardId: CardId,
  options?: { rollouts?: number; seed?: number },
): MoveReviewMcStats | null {
  if (stateBefore.phase !== 'playing' || playedCardId === bestCardId) {
    return null;
  }
  const legal = getLegalPlays(stateBefore, seat);
  if (
    legal.length <= 1 ||
    !legal.some((c) => c.id === playedCardId) ||
    !legal.some((c) => c.id === bestCardId)
  ) {
    return null;
  }

  const rollouts = Math.max(8, Math.min(48, options?.rollouts ?? 24));
  const seed =
    options?.seed ??
    stateBefore.handNumber * 997 +
      stateBefore.currentTrick.number * 31 +
      seat * 7;
  const rng = createSeededRng(seed);

  let playedWins = 0;
  let bestWins = 0;
  let playedDeltaSum = 0;
  let bestDeltaSum = 0;

  for (let i = 0; i < rollouts; i++) {
    const det = sampleDeterminizedHands(stateBefore, seat, rng);
    const detState: GameState = {
      ...stateBefore,
      hands: det.hands,
      buried: det.buried,
      partnerSeat: det.partnerSeat,
      goingAlone: det.goingAlone,
      ...(det.underCardId && stateBefore.calledCard?.isUnknown
        ? { calledCard: { ...stateBefore.calledCard, underCardId: det.underCardId } }
        : {}),
    };
    const rPlayed = rolloutFromSeat(detState, seat, playedCardId, rng);
    const rBest = rolloutFromSeat(detState, seat, bestCardId, rng);
    if (rPlayed.won) playedWins++;
    if (rBest.won) bestWins++;
    playedDeltaSum += rPlayed.delta;
    bestDeltaSum += rBest.delta;
  }

  const playedWinPct = +((100 * playedWins) / rollouts).toFixed(1);
  const bestWinPct = +((100 * bestWins) / rollouts).toFixed(1);
  const playedAvgDelta = +(playedDeltaSum / rollouts).toFixed(2);
  const bestAvgDelta = +(bestDeltaSum / rollouts).toFixed(2);
  const evDiff = +(playedAvgDelta - bestAvgDelta).toFixed(2);

  return {
    rollouts,
    playedWinPct,
    bestWinPct,
    playedAvgDelta,
    bestAvgDelta,
    evDiff,
  };
}

export interface ReviewDecisionSnapshot {
  entryId: string;
  stateBefore: GameState;
  seat: number;
  playedCardId: CardId;
  bestCardId: CardId;
}

/**
 * Enriches completed-hand Coach Review entries with paired determinized Monte Carlo
 * rollouts (runs once at `hand-over`, zero impact on live trick-play speed).
 * Upgrades grades when MC proves the player's line matched or outperformed the heuristic!
 */
export function enrichHandReviewWithMonteCarlo(
  entries: readonly MoveReviewEntry[],
  snapshots: readonly ReviewDecisionSnapshot[],
  options?: { rollouts?: number },
): MoveReviewEntry[] {
  if (snapshots.length === 0 || entries.length === 0) {
    return [...entries];
  }
  const snapById = new Map<string, ReviewDecisionSnapshot>();
  for (const s of snapshots) snapById.set(s.entryId, s);

  return entries.map((entry) => {
    const snap = snapById.get(entry.id);
    if (!snap || entry.phase !== 'playing') return entry;

    const mc = evaluatePlayWithMonteCarlo(
      snap.stateBefore,
      snap.seat,
      snap.playedCardId,
      snap.bestCardId,
      { rollouts: options?.rollouts ?? 24 },
    );
    if (!mc) return entry;

    let classification: MoveClassification = entry.classification;
    let accuracyScore = entry.accuracyScore;
    let bestActionLabel = entry.bestActionLabel;
    let coachComment = entry.coachComment;
    let playContext = entry.playContext;
    let upgraded = false;

    const playedShort = formatCardShort(snap.playedCardId);
    const bestShort = formatCardShort(snap.bestCardId);

    if (
      entry.classification !== 'best' &&
      mc.evDiff >= 0.45 &&
      mc.playedWinPct >= mc.bestWinPct + 8
    ) {
      classification = 'best';
      accuracyScore = 100;
      bestActionLabel = entry.playerActionLabel;
      upgraded = true;
      if (playContext) {
        playContext = { ...playContext, bestCardId: snap.playedCardId };
      }
      coachComment = `Strong play—${playedShort} plays out better than ${bestShort} in this spot.`;
    } else if (entry.classification === 'good' && mc.evDiff >= 0.0) {
      classification = 'best';
      accuracyScore = 100;
      bestActionLabel = entry.playerActionLabel;
      upgraded = true;
      if (playContext) {
        const prevEquiv = playContext.equivalentBestCardIds ?? [];
        const equivalentBestCardIds = prevEquiv.includes(snap.playedCardId)
          ? prevEquiv
          : [...prevEquiv, snap.playedCardId];
        playContext = { ...playContext, equivalentBestCardIds };
      }
      coachComment =
        mc.evDiff >= 0.15
          ? `Strong play—${playedShort} holds up just as well as ${bestShort} in this spot.`
          : `Strong play—${playedShort} and ${bestShort} work equally well in this spot.`;
    } else if (entry.classification === 'mistake' && mc.evDiff >= 0.15) {
      classification = 'good';
      accuracyScore = 86;
      upgraded = true;
      coachComment = `Close call—${bestShort} is the textbook play, though ${playedShort} holds up well here too.`;
    } else if (entry.classification === 'blunder' && mc.evDiff >= 0.25) {
      classification = 'mistake';
      accuracyScore = 52;
      upgraded = true;
      coachComment = coachComment.replace(/^Blunder!\s*/, 'Suboptimal play—');
    }

    return {
      ...entry,
      classification,
      accuracyScore,
      bestActionLabel,
      coachComment,
      ...(playContext ? { playContext } : {}),
      mcStats: {
        ...mc,
        ...(upgraded ? { upgraded: true } : {}),
      },
    };
  });
}

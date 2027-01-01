import { evaluateHandStrength } from './ai';
import { comparePlayAgainstBest, getTrickWinningPlay } from './rules';
import {
  AIPersonality,
  Card,
  GameState,
} from './types';

import {
  commitHandToPlayerMemory,
  createEmptyPlayerMemory,
  type HandStyleObservation,
  type PlayerArchetype,
  type PlayerHandHighlight,
  type PlayerStyleMemory,
  sanitizePlayerStyleMemory,
} from './tableDefaults';

export {
  commitHandToPlayerMemory,
  createEmptyPlayerMemory,
  sanitizePlayerStyleMemory,
};
export type {
  HandStyleObservation,
  PlayerHandHighlight,
  PlayerStyleMemory,
};

interface DetectedArchetype {
  id: PlayerArchetype;
  label: string;
  confidence: number; // 0..100
  detail: string;
}

export interface PlayerAdaptationSummary {
  primary: PlayerArchetype;
  archetypes: DetectedArchetype[];
  summaryLine: string;
  botAdjustments: string[];
  /** Suggested personality deltas for an adaptive bot (at strength = 1.0) */
  deltas: {
    riskAppetite: number;
    goAloneTendency: number;
    schmearAggression: number;
    trumpAggression: number;
  };
}

export function createEmptyHandObservation(seat: number): HandStyleObservation {
  return {
    seat,
    hadPickOpportunity: false,
    picked: false,
    evalScoreAtPick: null,
    queenCountAtPick: 0,
    trumpCountAtPick: 0,
    failAceCountAtPick: 0,
    passedStrongHand: false,
    hadCrackOpportunity: false,
    cracked: false,
    schmearPlays: 0,
    earlyTrumpLeads: 0,
    buriedPoints: 0,
    buriedTrumpCount: 0,
  };
}

/**
 * Threshold for flagging a passed hand as a classic Wisconsin "Mauer" (sandbagging a strong hand).
 */
export function isStrongMauerHand(
  hand: readonly Card[],
  playerCount: 3 | 5,
): { isMauer: boolean; score: number; queenCount: number; trumpCount: number; failAceCount: number } {
  const ev = evaluateHandStrength(hand, playerCount);
  const threshold = playerCount === 3 ? 64 : 58;
  const isMauer =
    ev.score >= threshold ||
    (playerCount === 5 && ev.queenCount >= 2 && ev.trumpCount >= 3) ||
    (playerCount === 5 && ev.trumpCount >= 4 && ev.failAceCount >= 1);
  return {
    isMauer,
    score: ev.score,
    queenCount: ev.queenCount,
    trumpCount: ev.trumpCount,
    failAceCount: ev.failAceCount,
  };
}

/**
 * Records a live decision made by the tracked human seat into the in-progress hand observation.
 */
export function recordPickDecisionObservation(
  obs: HandStyleObservation,
  stateBefore: GameState,
  picked: boolean,
): HandStyleObservation {
  const hand = stateBefore.hands[obs.seat] ?? [];
  const check = isStrongMauerHand(hand, stateBefore.rules.playerCount);
  return {
    ...obs,
    hadPickOpportunity: true,
    picked,
    evalScoreAtPick: check.score,
    queenCountAtPick: check.queenCount,
    trumpCountAtPick: check.trumpCount,
    failAceCountAtPick: check.failAceCount,
    passedStrongHand: !picked && check.isMauer,
  };
}

export function recordBuryObservation(
  obs: HandStyleObservation,
  buriedCards: readonly Card[],
): HandStyleObservation {
  let pts = 0;
  let trumps = 0;
  for (const c of buriedCards) {
    pts += c.points;
    if (c.isTrump) trumps++;
  }
  return {
    ...obs,
    buriedPoints: pts,
    buriedTrumpCount: trumps,
  };
}

export function recordCrackObservation(
  obs: HandStyleObservation,
  cracked: boolean,
): HandStyleObservation {
  return {
    ...obs,
    hadCrackOpportunity: true,
    cracked,
  };
}

export function recordPlayObservation(
  obs: HandStyleObservation,
  stateBefore: GameState,
  playedCard: Card,
): HandStyleObservation {
  const trick = stateBefore.currentTrick;
  let schmearPlays = obs.schmearPlays;
  let earlyTrumpLeads = obs.earlyTrumpLeads;

  const isPickerUnderCard =
    !stateBefore.goingAlone &&
    !stateBefore.isLeaster &&
    stateBefore.calledCard?.isUnknown === true &&
    !stateBefore.calledSuitLed &&
    obs.seat === stateBefore.pickerSeat &&
    playedCard.id === stateBefore.calledCard.underCardId;

  if (trick.plays.length === 0 && playedCard.isTrump && !isPickerUnderCard && trick.number <= 2) {
    earlyTrumpLeads++;
  }

  // Schmearing: throwing a fail 10/A into a trick where a confirmed ally is currently winning
  if (trick.plays.length > 0 && !playedCard.isTrump && playedCard.points >= 10 && !stateBefore.isLeaster) {
    const picker = stateBefore.pickerSeat;
    const partner = stateBefore.partnerSeat;
    const isPickerSide =
      obs.seat === picker || (!stateBefore.goingAlone && obs.seat === partner);
    const winningPlay = getTrickWinningPlay(trick);
    const playedBeats =
      winningPlay && trick.leadEffectiveSuit
        ? comparePlayAgainstBest(playedCard, winningPlay, trick.leadEffectiveSuit) > 0
        : false;
    const winnerIsPickerSide =
      winningPlay !== null &&
      !winningPlay.isCardUnder &&
      (winningPlay.seat === picker ||
        (!stateBefore.goingAlone && stateBefore.partnerRevealed && winningPlay.seat === partner));
    if (
      winningPlay &&
      !winningPlay.isCardUnder &&
      !playedBeats &&
      winningPlay.seat !== obs.seat &&
      ((isPickerSide && winnerIsPickerSide) || (!isPickerSide && !winnerIsPickerSide && stateBefore.partnerRevealed))
    ) {
      schmearPlays++;
    }
  }

  if (schmearPlays === obs.schmearPlays && earlyTrumpLeads === obs.earlyTrumpLeads) {
    return obs;
  }
  return { ...obs, schmearPlays, earlyTrumpLeads };
}

/**
 * Analyzes tracked memory to classify player archetypes and compute bot adaptation deltas.
 */
export function analyzePlayerStyle(memory: PlayerStyleMemory): PlayerAdaptationSummary {
  const archetypes: DetectedArchetype[] = [];
  const botAdjustments: string[] = [];
  let dRisk = 0;
  let dAlone = 0;
  let dSchmear = 0;
  let dTrump = 0;

  const h = Math.max(1, memory.handsObserved);
  const pickOpp = memory.pickOpportunities;
  const pickRate = pickOpp > 0 ? memory.picks / pickOpp : 0.25;
  const mauerTotal = memory.mauerWinsAsPartner + memory.mauerWinsAsDefender + memory.mauerLosses;
  const mauerSuccess = memory.mauerWinsAsPartner + memory.mauerWinsAsDefender;

  // 1. Mauerer detection (fast trigger! 1 mauer partner win or 2 strong passes already alerts sharp bots!)
  if (memory.mauerWinsAsPartner >= 1 || memory.passStrongCount >= 2 || mauerTotal >= 2) {
    const conf = Math.min(
      100,
      Math.round(
        memory.mauerWinsAsPartner * 35 +
          memory.mauerWinsAsDefender * 20 +
          memory.passStrongCount * 18,
      ),
    );
    const detail =
      memory.mauerWinsAsPartner > 0
        ? `${memory.mauerWinsAsPartner} partner steal${memory.mauerWinsAsPartner === 1 ? '' : 's'} after passing strong hands`
        : `Passed ${memory.passStrongCount} strong hand${memory.passStrongCount === 1 ? '' : 's'} (${mauerSuccess}/${mauerTotal} won)`;
    archetypes.push({ id: 'mauerer', label: 'Mauerer', confidence: conf, detail });
    dRisk -= 10;
    dAlone -= 14;
    dSchmear -= 10;
    botAdjustments.push('Respecting lurking strength behind your passes (fewer risky solos & blind schmears)');
  }

  // 2. Loose / Aggressive Picker
  if (pickOpp >= 4 && (pickRate >= 0.42 || memory.thinPicks >= 2)) {
    const conf = Math.min(100, Math.round(pickRate * 110 + memory.thinPicks * 12));
    archetypes.push({
      id: 'loose-picker',
      label: 'Loose Picker',
      confidence: conf,
      detail: `Picks ${Math.round(pickRate * 100)}% (${memory.thinPicks} thin pick${memory.thinPicks === 1 ? '' : 's'})`,
    });
    dRisk += 10;
    dTrump += 8;
    botAdjustments.push('Cracking thinner picks & attacking trump earlier');
  } else if (pickOpp >= 6 && pickRate <= 0.14 && mauerTotal === 0) {
    const conf = Math.min(100, Math.round((0.35 - pickRate) * 280));
    archetypes.push({
      id: 'rock',
      label: 'Tight Rock',
      confidence: conf,
      detail: `Picks only ${Math.round(pickRate * 100)}% of opportunities`,
    });
    dRisk -= 12;
    dSchmear -= 8;
    botAdjustments.push('Backing off marginal cracks when you pick');
  }

  // 3. Solo Daredevil
  if (memory.aloneCalls >= 2 && memory.picks >= 3 && memory.aloneCalls / Math.max(1, memory.picks) >= 0.35) {
    const conf = Math.min(100, Math.round((memory.aloneCalls / Math.max(1, memory.picks)) * 120));
    archetypes.push({
      id: 'solo-daredevil',
      label: 'Solo Daredevil',
      confidence: conf,
      detail: `${memory.aloneWins}/${memory.aloneCalls} solos won`,
    });
    dTrump += 6;
    dRisk += 6;
    botAdjustments.push('Holding trump control to counter your 1 vs. 4 bids');
  }

  // 4. Trigger-Happy Cracker
  if (memory.cracks >= 2 && memory.crackOpportunities >= 3 && memory.cracks / memory.crackOpportunities >= 0.35) {
    const conf = Math.min(100, Math.round((memory.cracks / memory.crackOpportunities) * 140));
    archetypes.push({
      id: 'cracker',
      label: 'Cracker',
      confidence: conf,
      detail: `Cracked ${memory.cracks}/${memory.crackOpportunities} chances`,
    });
    dRisk -= 6;
    botAdjustments.push('Picking tighter ahead of you to dodge double-stake traps');
  }

  // 5. Heavy Schmearer
  if (memory.handsObserved >= 3 && memory.schmearPlays / h >= 0.38) {
    const conf = Math.min(100, Math.round((memory.schmearPlays / h) * 120));
    archetypes.push({
      id: 'schmearer',
      label: 'Schmear Artist',
      confidence: conf,
      detail: `${memory.schmearPlays} big 10/Ace feeds across ${memory.handsObserved} hands`,
    });
    dTrump += 8;
    botAdjustments.push('Leading trump to draw out your big fail pointers');
  }

  // 6. Trump Bleeder
  if (memory.handsObserved >= 3 && memory.earlyTrumpLeads / h >= 0.45) {
    const conf = Math.min(100, Math.round((memory.earlyTrumpLeads / h) * 110));
    archetypes.push({
      id: 'trump-bleeder',
      label: 'Trump Bleeder',
      confidence: conf,
      detail: `${memory.earlyTrumpLeads} early trump leads`,
    });
    dTrump += 6;
    botAdjustments.push('Contesting tempo tightly with high Queens');
  }

  archetypes.sort((a, b) => b.confidence - a.confidence);
  const primary: PlayerArchetype = archetypes[0]?.id ?? 'balanced';

  let summaryLine: string;
  if (memory.handsObserved === 0) {
    summaryLine = 'No hands recorded yet—bots are scouting your style.';
  } else if (primary === 'balanced') {
    summaryLine = `After ${memory.handsObserved} hand${memory.handsObserved === 1 ? '' : 's'}, bots read you as balanced and disciplined.`;
  } else {
    const top = archetypes[0];
    summaryLine = `Bots read you as a ${top.label} (${top.detail}).`;
  }

  return {
    primary,
    archetypes,
    summaryLine,
    botAdjustments,
    deltas: {
      riskAppetite: Math.max(-24, Math.min(24, dRisk)),
      goAloneTendency: Math.max(-24, Math.min(24, dAlone)),
      schmearAggression: Math.max(-20, Math.min(20, dSchmear)),
      trumpAggression: Math.max(-20, Math.min(20, dTrump)),
    },
  };
}

function clampExpertTrait(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(v)));
}

/**
 * Adapts an online expert bot's personality dynamically for the current decision and
 * phase based on each human player's server-saved behavioral profile (`PlayerStyleMemory`).
 * Always keeps `difficulty: 'hard'` and clamps traits within expert-safe bounds.
 */
export function adaptOnlineBotPersonality(
  base: AIPersonality,
  state: GameState,
  botSeat: number,
  humanMemoriesBySeat: Readonly<Record<number, PlayerStyleMemory | undefined>>,
): AIPersonality {
  const expertBase: AIPersonality = { ...base, difficulty: 'hard' };
  const playerCount = state.rules.playerCount;
  const phase = state.phase;

  // Gather human seats that actually have recorded behavioral history
  const observedSeats: { seat: number; memory: PlayerStyleMemory }[] = [];
  for (let s = 0; s < playerCount; s++) {
    const p = state.players[s];
    if (!p || !p.isHuman) continue;
    const mem = humanMemoriesBySeat[s];
    if (mem && mem.handsObserved > 0) {
      observedSeats.push({ seat: s, memory: mem });
    }
  }
  if (observedSeats.length === 0) return expertBase;

  // Determine phase- and role-aware target weights for each observed human seat
  const getSeatWeight = (seat: number): number => {
    if (phase === 'cracking') {
      if (state.pickerSeat !== null && state.pickerSeat === seat) {
        return 1.0;
      }
      // If the picker is an observed human, crack decisions focus strictly on that picker
      if (
        state.pickerSeat !== null &&
        observedSeats.some((o) => o.seat === state.pickerSeat)
      ) {
        return 0;
      }
      return 1.0;
    }

    if (phase === 'picking') {
      if (state.passedSeats.includes(seat)) return 1.6;
      const actsAfter =
        ((seat - state.dealerSeat - 1 + playerCount) % playerCount) >
        ((botSeat - state.dealerSeat - 1 + playerCount) % playerCount);
      return actsAfter ? 1.2 : 0.8;
    }

    if (phase === 'burying' || phase === 'calling') {
      return state.passedSeats.includes(seat) ? 1.4 : 1.0;
    }

    // playing / trick-over / hand-over
    if (state.isLeaster) return 1.0;
    const botIsPickerSide =
      botSeat === state.pickerSeat ||
      (!state.goingAlone && botSeat === state.partnerSeat);
    const seatIsPicker = seat === state.pickerSeat;
    const seatIsRevealedPartner =
      !state.goingAlone && state.partnerRevealed && seat === state.partnerSeat;
    const seatIsKnownPickerSide = seatIsPicker || seatIsRevealedPartner;

    if (botIsPickerSide) {
      // Weight human defenders much higher than a human co-ally
      return seatIsKnownPickerSide ? 0.3 : 1.5;
    }
    // Bot is a defender: weight human picker / revealed partner highest
    return seatIsKnownPickerSide ? 1.8 : 0.4;
  };

  let totalWeight = 0;
  let wRisk = 0;
  let wAlone = 0;
  let wSchmear = 0;
  let wTrump = 0;

  for (const { seat, memory } of observedSeats) {
    const weight = getSeatWeight(seat);
    if (weight <= 0) continue;

    const { archetypes, deltas } = analyzePlayerStyle(memory);
    const hasImmediateMauer =
      memory.mauerWinsAsPartner >= 1 || memory.passStrongCount >= 2;
    const hasMauerArchetype = archetypes.some((a) => a.id === 'mauerer');
    const confidence =
      hasImmediateMauer && hasMauerArchetype
        ? 1.0
        : Math.min(1.0, memory.handsObserved / 5);

    const effectiveWeight = weight * confidence;
    if (effectiveWeight <= 0) continue;

    totalWeight += effectiveWeight;
    wRisk += deltas.riskAppetite * effectiveWeight;
    wAlone += deltas.goAloneTendency * effectiveWeight;
    wSchmear += deltas.schmearAggression * effectiveWeight;
    wTrump += deltas.trumpAggression * effectiveWeight;
  }

  if (totalWeight <= 0) return expertBase;

  const avgRisk = wRisk / totalWeight;
  const avgAlone = wAlone / totalWeight;
  const avgSchmear = wSchmear / totalWeight;
  const avgTrump = wTrump / totalWeight;

  return {
    ...expertBase,
    difficulty: 'hard',
    riskAppetite: clampExpertTrait(expertBase.riskAppetite + avgRisk, 28, 86),
    goAloneTendency: clampExpertTrait(expertBase.goAloneTendency + avgAlone, 18, 82),
    schmearAggression: clampExpertTrait(expertBase.schmearAggression + avgSchmear, 35, 86),
    trumpAggression: clampExpertTrait(expertBase.trumpAggression + avgTrump, 38, 88),
  };
}

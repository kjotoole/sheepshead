import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  advanceAfterTrick,
  applyBury,
  applyCallDecision,
  applyCrackDecision,
  applyPickDecision,
  applyPlayCard,
  compareCardsInTrick,
  DEFAULT_HOUSE_RULES,
  getCallableOptions,
  getLegalPlays,
  getLegalUnderCards,
  getTrickWinningPlay,
  startNewHand,
} = require('../.test-dist/engine/rules.js');
const {
  analyzeFirstCalledSuitTrick,
  chooseBury,
  chooseCallOption,
  choosePlayCard,
  decideCrack,
  decidePick,
  evaluateHandStrength,
  getKnownVoidThreatSeats,
  getPlayedCardKnowledge,
  isBossFailCard,
  makePersonality,
} = require('../.test-dist/engine/ai.js');
const { createSeededRng } = require('../.test-dist/engine/cards.js');

const ARGS = new Set(process.argv.slice(2));
const MODE_TABLES = ARGS.has('--tables');
const MODE_AB = ARGS.has('--ab');
const MODE_TOURNAMENT = ARGS.has('--tournament');
const MODE_CARD_UNDER = ARGS.has('--card-under');
const RUN_ALL = !MODE_TABLES && !MODE_AB && !MODE_TOURNAMENT && !MODE_CARD_UNDER;

function makeBotRoster(defs) {
  return defs.map((d, seat) => ({
    seat,
    id: `mc-${d.id}-${seat}`,
    name: d.name,
    isHuman: false,
    seatType: 'bot',
    botId: d.id,
    avatar: '★',
    personality: d.personality,
  }));
}

function playHand(rules, players, rng, hooks = null) {
  let state = startNewHand({
    players,
    rules,
    dealerSeat: 0,
    handNumber: 1,
    scores: Array(rules.playerCount).fill(0),
    doublerMultiplier: 1,
    rng,
  });

  const pickRecords = [];
  const crackRecords = [];
  let soloRecord = null;
  const playStats = players.map(() => ({
    pickOpps: 0,
    picks: 0,
    earlyPickOpps: 0,
    earlyPicks: 0,
    aloneCalls: 0,
    defCrackOpps: 0,
    defCracks: 0,
    earlyTrumpLeads: 0,
    schmears: 0,
    partnerWins: 0,
    partnerHands: 0,
  }));

  let guard = 0;
  while (state.phase !== 'hand-over') {
    guard++;
    if (guard > 250) throw new Error('Infinite loop in MC simulation');
    const s = state.turnSeat;
    const p = players[s].personality;

    if (state.phase === 'picking') {
      const handEval = evaluateHandStrength(state.hands[s], rules.playerCount);
      const willPick = hooks?.decidePick
        ? hooks.decidePick(state, s, p, rng, handEval)
        : decidePick(state, s, p, rng);
      playStats[s].pickOpps++;
      if (state.passedSeats.length <= 1) playStats[s].earlyPickOpps++;
      if (willPick) {
        playStats[s].picks++;
        if (state.passedSeats.length <= 1) playStats[s].earlyPicks++;
      }
      pickRecords.push({
        seat: s,
        score: handEval.score + Math.round(state.passedSeats.length * 2.2),
        picked: willPick,
        queenCount: handEval.queenCount,
        trumpCount: handEval.trumpCount,
      });
      state = applyPickDecision(state, s, willPick);
    } else if (state.phase === 'burying') {
      const pair = hooks?.chooseBury
        ? hooks.chooseBury(state, s, p, rng)
        : chooseBury(state, s, p, rng);
      state = applyBury(state, s, pair);
    } else if (state.phase === 'calling') {
      const opt = hooks?.chooseCallOption
        ? hooks.chooseCallOption(state, s, p)
        : chooseCallOption(state, s, p);
      if (opt.type === 'alone') playStats[s].aloneCalls++;
      const ev = evaluateHandStrength(state.hands[s], rules.playerCount);
      const options = getCallableOptions(state.hands[s], state.rules, state.buried);
      const canCallPartner = options.some((o) => o.type !== 'alone');
      if (canCallPartner) {
        soloRecord = {
          seat: s,
          wentAlone: opt.type === 'alone',
          queenCount: ev.queenCount,
          trumpCount: ev.trumpCount,
        };
      }
      state = applyCallDecision(state, s, opt);
    } else if (state.phase === 'cracking') {
      const isRecrack = s === state.pickerSeat;
      const isSecretPartner = !state.goingAlone && s === state.partnerSeat;
      const willCrack = hooks?.decideCrack
        ? hooks.decideCrack(state, s, p)
        : decideCrack(state, s, p);
      if (!isRecrack && !isSecretPartner) {
        playStats[s].defCrackOpps++;
        if (willCrack) playStats[s].defCracks++;
      }
      if (!isSecretPartner) {
        const ev = evaluateHandStrength(state.hands[s], rules.playerCount);
        crackRecords.push({
          seat: s,
          isRecrack,
          cracked: willCrack,
          queenCount: ev.queenCount,
          trumpCount: ev.trumpCount,
          hasQC: state.hands[s].some((c) => c.id === 'Q-clubs'),
        });
      }
      state = applyCrackDecision(state, s, willCrack);
    } else if (state.phase === 'playing') {
      const cardId = hooks?.choosePlayCard
        ? hooks.choosePlayCard(state, s, p, rng)
        : choosePlayCard(state, s, p, rng);
      const card = state.hands[s].find((c) => c.id === cardId);
      if (state.currentTrick.plays.length === 0 && card?.isTrump && state.currentTrick.number <= 2) {
        playStats[s].earlyTrumpLeads++;
      }
      if (
        state.currentTrick.plays.length > 0 &&
        card &&
        !card.isTrump &&
        card.points >= 10 &&
        !state.isLeaster
      ) {
        const best = getTrickWinningPlay(state.currentTrick);
        if (best && state.currentTrick.leadEffectiveSuit) {
          const beats = compareCardsInTrick(card, best.card, state.currentTrick.leadEffectiveSuit) > 0;
          if (!beats) playStats[s].schmears++;
        }
      }
      state = applyPlayCard(state, s, cardId);
    } else if (state.phase === 'trick-over') {
      state = advanceAfterTrick(state);
    }
  }

  const res = state.lastHandResult;
  if (!state.isLeaster && !res.isDoublerRedeal && !state.goingAlone && state.partnerSeat !== null) {
    playStats[state.partnerSeat].partnerHands++;
    if (res.pickerWon) playStats[state.partnerSeat].partnerWins++;
  }

  return { state, res, pickRecords, crackRecords, soloRecord, playStats };
}

// ---------- Candidate Hook Factories for Paired A/B Testing ----------
function makePartnerStepUpPlay(baseFn) {
  return (state, seat, personality, rng) => {
    // Only on Trick 1 in 5P when we are the secret partner, Picker led low trump (<= 8),
    // partner not revealed, threats remain behind, and we hold Q♣ or Q♠
    if (
      state.rules.playerCount === 5 &&
      !state.isLeaster &&
      !state.goingAlone &&
      !state.partnerRevealed &&
      seat === state.partnerSeat &&
      state.completedTricks.length === 0 &&
      state.currentTrick.plays.length > 0 &&
      state.currentTrick.leadSeat === state.pickerSeat &&
      state.currentTrick.leadEffectiveSuit === 'trump' &&
      state.currentTrick.plays.length < 4
    ) {
      const best = getTrickWinningPlay(state.currentTrick);
      if (best && best.seat === state.pickerSeat && best.card.isTrump && best.card.trumpOrder <= 8) {
        const legal = getLegalPlays(state, seat);
        const topQ = legal.find((c) => c.id === 'Q-clubs' || c.id === 'Q-spades');
        if (topQ) return topQ.id;
      }
    }
    return baseFn(state, seat, personality, rng);
  };
}

function makeDefenderVoidAwareLead(baseFn) {
  return (state, seat, personality, rng) => {
    if (
      !state.isLeaster &&
      state.currentTrick.plays.length === 0 &&
      seat !== state.pickerSeat &&
      (state.goingAlone || seat !== state.partnerSeat) &&
      state.pickerSeat !== null
    ) {
      const pickerVoids = new Set();
      for (const t of state.completedTricks) {
        if (!t.leadEffectiveSuit || t.leadEffectiveSuit === 'trump') continue;
        for (const pl of t.plays) {
          if (pl.seat === state.pickerSeat && pl.card.effectiveSuit !== t.leadEffectiveSuit) {
            pickerVoids.add(t.leadEffectiveSuit);
          }
        }
      }
      if (pickerVoids.size > 0) {
        const legal = getLegalPlays(state, seat);
        const safeFails = legal
          .filter((c) => !c.isTrump && !pickerVoids.has(c.effectiveSuit))
          .sort((a, b) => a.points - b.points || a.failOrder - b.failOrder);
        // Only override when default would lead a non-Ace fail into Picker's void
        const chosen = baseFn(state, seat, personality, rng);
        const chosenCard = legal.find((c) => c.id === chosen);
        if (
          chosenCard &&
          !chosenCard.isTrump &&
          chosenCard.rank !== 'A' &&
          pickerVoids.has(chosenCard.effectiveSuit) &&
          safeFails.length > 0 &&
          safeFails[0].points <= chosenCard.points
        ) {
          return safeFails[0].id;
        }
      }
    }
    return baseFn(state, seat, personality, rng);
  };
}

function makeForcedTrumpBury(mode) {
  return (state, seat, personality, rng) => {
    const hand = state.hands[seat];
    const failCount = hand.filter((c) => !c.isTrump).length;
    if (failCount >= 2) return chooseBury(state, seat, personality, rng);
    // Forced to bury at least one trump: test preferring high-point diamonds vs keeping trump order
    const base = chooseBury(state, seat, personality, rng);
    if (mode === 'keep-order') return base;
    const trumps = hand.filter((c) => c.isTrump);
    const fails = hand.filter((c) => !c.isTrump);
    const diamonds = trumps.filter((c) => c.suit === 'diamonds').sort((a, b) => b.points - a.points || a.trumpOrder - b.trumpOrder);
    if (diamonds.length === 0) return base;
    if (fails.length === 1) {
      // Pair highest-point diamond (A♦/10♦) with fail card
      if (diamonds[0].points >= 10) return [fails[0].id, diamonds[0].id];
    } else if (diamonds.length >= 2 && diamonds[0].points >= 10 && diamonds[1].points >= 10) {
      return [diamonds[0].id, diamonds[1].id];
    }
    return base;
  };
}

function makeImprovedLeasterPlay(baseFn) {
  return (state, seat, personality, rng) => {
    if (!state.isLeaster) return baseFn(state, seat, personality, rng);
    const legal = getLegalPlays(state, seat);
    if (legal.length <= 1) return legal[0].id;
    const trick = state.currentTrick;
    const myTricks = state.trickCounts[seat];
    const totalTricks = state.rules.playerCount === 5 ? 6 : 10;
    const isFinalTrick = trick.number === totalTricks;
    if (trick.plays.length > 0 && trick.leadEffectiveSuit) {
      const best = getTrickWinningPlay(trick);
      const losers = legal.filter((c) => compareCardsInTrick(c, best.card, trick.leadEffectiveSuit) <= 0);
      const winners = legal.filter((c) => compareCardsInTrick(c, best.card, trick.leadEffectiveSuit) > 0);
      // Avoid winning final trick (which takes blind!) if we already have >= 1 trick
      if (isFinalTrick && myTricks > 0 && losers.length > 0) {
        return losers.sort((a, b) => b.points - a.points || b.trumpOrder - a.trumpOrder)[0].id;
      }
      // On losing trick, shed high-point card first, then highest trump (prevents future forced wins)
      if (losers.length > 0 && (myTricks > 0 || trick.points > 4)) {
        return losers.sort((a, b) => b.points - a.points || b.trumpOrder - a.trumpOrder)[0].id;
      }
      // If we have 0 tricks on final trick and blind is small, win cheaply only if safe
      if (isFinalTrick && myTricks === 0 && winners.length > 0) {
        return winners.sort((a, b) => a.points - b.points || a.trumpOrder - b.trumpOrder)[0].id;
      }
    }
    return baseFn(state, seat, personality, rng);
  };
}

function makeEndgamePointAwarePlay(baseFn) {
  return (state, seat, personality, rng) => {
    if (
      state.isLeaster ||
      state.pickerSeat === null ||
      state.completedTricks.length < (state.rules.playerCount === 5 ? 4 : 7)
    ) {
      return baseFn(state, seat, personality, rng);
    }
    const trick = state.currentTrick;
    if (trick.plays.length === 0 || !trick.leadEffectiveSuit) return baseFn(state, seat, personality, rng);
    const isPickerSide = seat === state.pickerSeat || (!state.goingAlone && seat === state.partnerSeat);
    const knownPickerPts =
      (state.trickPoints[state.pickerSeat] ?? 0) +
      (!state.goingAlone && state.partnerSeat !== null && (state.partnerRevealed || seat === state.partnerSeat)
        ? (state.trickPoints[state.partnerSeat] ?? 0)
        : 0) +
      (seat === state.pickerSeat ? state.buried.reduce((s, c) => s + c.points, 0) : 0);

    // If we're Picker side on late trick and winning this trick locks 61+, take with strongest card!
    const best = getTrickWinningPlay(trick);
    if (!best) return baseFn(state, seat, personality, rng);
    const legal = getLegalPlays(state, seat);
    const winners = legal.filter((c) => compareCardsInTrick(c, best.card, trick.leadEffectiveSuit) > 0);
    const isEnemyWinning =
      isPickerSide
        ? best.seat !== state.pickerSeat && (state.goingAlone || !state.partnerRevealed || best.seat !== state.partnerSeat)
        : best.seat === state.pickerSeat || (!state.goingAlone && state.partnerRevealed && best.seat === state.partnerSeat);
    if (isPickerSide && isEnemyWinning && winners.length > 0) {
      const topWin = winners.sort((a, b) => (b.isTrump ? b.trumpOrder + 10 : b.failOrder) - (a.isTrump ? a.trumpOrder + 10 : a.failOrder))[0];
      if (knownPickerPts < 61 && knownPickerPts + trick.points + topWin.points >= 61) {
        return topWin.id;
      }
    }
    return baseFn(state, seat, personality, rng);
  };
}

function runPairedAB({ label, numHands, rules, testHooks, testSeatMode = 'single' }) {
  const basePlayers = Array.from({ length: rules.playerCount }, (_, seat) => ({
    seat,
    id: `base-${seat}`,
    name: `P${seat}`,
    isHuman: false,
    seatType: 'bot',
    avatar: 'B',
    personality: makePersonality('balanced', 'hard'),
  }));

  let deltaSum = 0;
  let deltaSqSum = 0;
  let winsBase = 0;
  let winsTest = 0;
  let diffs = 0;

  for (let h = 0; h < numHands; h++) {
    const seed = 700000 + h * 7919;
    const seatToTest = testSeatMode === 'single' ? h % rules.playerCount : -1;

    const rBase = playHand(rules, basePlayers, createSeededRng(seed), null);
    const wrappedHooks = {
      choosePlayCard: testHooks.choosePlayCard
        ? (st, s, p, rng) =>
            seatToTest === -1 || s === seatToTest
              ? testHooks.choosePlayCard(st, s, p, rng)
              : choosePlayCard(st, s, p, rng)
        : undefined,
      chooseBury: testHooks.chooseBury
        ? (st, s, p, rng) =>
            seatToTest === -1 || s === seatToTest
              ? testHooks.chooseBury(st, s, p, rng)
              : chooseBury(st, s, p, rng)
        : undefined,
    };
    const rTest = playHand(rules, basePlayers, createSeededRng(seed), wrappedHooks);

    const scoreBase = seatToTest >= 0 ? rBase.res.seatDeltas[seatToTest] : rBase.res.seatDeltas[0];
    const scoreTest = seatToTest >= 0 ? rTest.res.seatDeltas[seatToTest] : rTest.res.seatDeltas[0];
    const d = scoreTest - scoreBase;
    if (d !== 0) diffs++;
    if (d > 0) winsTest++;
    if (d < 0) winsBase++;
    deltaSum += d;
    deltaSqSum += d * d;
  }

  const mean = deltaSum / numHands;
  const variance = Math.max(0, deltaSqSum / numHands - mean * mean);
  const se = Math.sqrt(variance / numHands);
  const z = se > 0 ? mean / se : 0;
  console.log(
    `${label.padEnd(40)} | ΔEV/hand: ${(mean >= 0 ? '+' : '') + mean.toFixed(4)} (SE ${se.toFixed(4)}, z=${z.toFixed(2)}) | diffs=${diffs} (W:${winsTest}/L:${winsBase})`,
  );
  return { label, mean, se, z, diffs, winsTest, winsBase };
}

function makeCalledSuitCheapestTrump(baseFn) {
  return (state, seat, personality, rng) => {
    const info = analyzeFirstCalledSuitTrick(state, seat);
    if (info && info.pickerSideCannotTrumpBehind && !info.trumpAlreadyPlayed) {
      const legal = getLegalPlays(state, seat);
      const trumps = legal
        .filter((c) => c.isTrump)
        .sort((a, b) => a.trumpOrder - b.trumpOrder);
      if (trumps.length > 0) return trumps[0].id;
    }
    return baseFn(state, seat, personality, rng);
  };
}

function makeGeneralLastSeatDiamondBank(baseFn) {
  return (state, seat, personality, rng) => {
    const trick = state.currentTrick;
    if (
      !state.isLeaster &&
      trick.plays.length === state.rules.playerCount - 1 &&
      trick.leadEffectiveSuit &&
      trick.leadEffectiveSuit !== 'trump'
    ) {
      const best = getTrickWinningPlay(trick);
      if (best && !best.card.isTrump) {
        const chosenId = baseFn(state, seat, personality, rng);
        const legal = getLegalPlays(state, seat);
        const chosen = legal.find((c) => c.id === chosenId);
        if (chosen && chosen.isTrump) {
          const diamondPointers = legal
            .filter((c) => c.isTrump && c.suit === 'diamonds' && c.points >= 4)
            .sort((a, b) => b.points - a.points || a.trumpOrder - b.trumpOrder);
          if (diamondPointers.length > 0) return diamondPointers[0].id;
        }
        return chosenId;
      }
    }
    return baseFn(state, seat, personality, rng);
  };
}

function makeOldZeroEnemyTrumpAceOnlyLead(baseFn) {
  return (state, seat, personality, rng) => {
    if (
      !state.isLeaster &&
      state.currentTrick.plays.length === 0 &&
      personality.difficulty === 'hard'
    ) {
      const k = getPlayedCardKnowledge(state, seat, 'hard');
      if (k.enemyTrumpsRemaining === 0) {
        const legal = getLegalPlays(state, seat);
        const chosenId = baseFn(state, seat, personality, rng);
        const chosen = legal.find((c) => c.id === chosenId);
        // Old behavior didn't cash promoted boss 10/K when 0 enemy trumps left
        if (chosen && !chosen.isTrump && chosen.rank !== 'A' && isBossFailCard(chosen, k.knownOutIds, state.hands[seat])) {
          const nonBoss = legal.find((c) => c.id !== chosenId && !isBossFailCard(c, k.knownOutIds, state.hands[seat]));
          if (nonBoss) return nonBoss.id;
        }
        return chosenId;
      }
    }
    return baseFn(state, seat, personality, rng);
  };
}

function makeOldUnsafeAceWhenNoTrumpLead(baseFn) {
  return (state, seat, personality, rng) => {
    if (!state.isLeaster && state.currentTrick.plays.length === 0) {
      const legal = getLegalPlays(state, seat);
      const hasTrump = legal.some((c) => c.isTrump);
      const failAces = legal.filter((c) => !c.isTrump && c.rank === 'A');
      if (!hasTrump && failAces.length > 0 && legal.some((c) => !c.isTrump && c.points === 0)) {
        const k = getPlayedCardKnowledge(state, seat, 'hard');
        if (k.enemyTrumpsRemaining > 0) {
          const unsafeAce = failAces.find(
            (a) => getKnownVoidThreatSeats(state, seat, a.effectiveSuit, k, false).length > 0,
          );
          if (unsafeAce) return unsafeAce.id;
        }
      }
    }
    return baseFn(state, seat, personality, rng);
  };
}

function runABSuite() {
  console.log('\n=== Paired-Deal Monte Carlo A/B AI Optimization (20,000 hands each) ===\n');
  const rules5 = { ...DEFAULT_HOUSE_RULES, playerCount: 5, allowCracking: true };
  const rules3 = { ...DEFAULT_HOUSE_RULES, playerCount: 3, allowCracking: true };
  const rules5Leaster = { ...DEFAULT_HOUSE_RULES, playerCount: 5, allPassRule: 'leasters', allowCracking: true };

  runPairedAB({
    label: '5P Old non-boss lead vs cash boss 10/K',
    numHands: 20000,
    rules: rules5,
    testHooks: { choosePlayCard: makeOldZeroEnemyTrumpAceOnlyLead(choosePlayCard) },
  });
  runPairedAB({
    label: '5P Old unsafe Ace lead vs low fail',
    numHands: 20000,
    rules: rules5,
    testHooks: { choosePlayCard: makeOldUnsafeAceWhenNoTrumpLead(choosePlayCard) },
  });
  runPairedAB({
    label: '5P Called-suit cheapest vs A♦/10♦/K♦',
    numHands: 20000,
    rules: rules5,
    testHooks: { choosePlayCard: makeCalledSuitCheapestTrump(choosePlayCard) },
  });
  runPairedAB({
    label: '5P General last-seat diamond bank',
    numHands: 20000,
    rules: rules5,
    testHooks: { choosePlayCard: makeGeneralLastSeatDiamondBank(choosePlayCard) },
  });

  runPairedAB({
    label: '5P Partner step-up Q♣/Q♠ on T1 low lead',
    numHands: 20000,
    rules: rules5,
    testHooks: { choosePlayCard: makePartnerStepUpPlay(choosePlayCard) },
  });
  runPairedAB({
    label: '5P Defender void-aware fail lead',
    numHands: 20000,
    rules: rules5,
    testHooks: { choosePlayCard: makeDefenderVoidAwareLead(choosePlayCard) },
  });
  runPairedAB({
    label: '5P Forced trump bury high-pt diamonds',
    numHands: 20000,
    rules: rules5,
    testHooks: { chooseBury: makeForcedTrumpBury('high-pt') },
  });
  runPairedAB({
    label: '5P Improved Leaster play (final trick)',
    numHands: 20000,
    rules: rules5Leaster,
    testHooks: { choosePlayCard: makeImprovedLeasterPlay(choosePlayCard) },
  });
  runPairedAB({
    label: '5P Endgame 61+ point-aware clinch',
    numHands: 20000,
    rules: rules5,
    testHooks: { choosePlayCard: makeEndgamePointAwarePlay(choosePlayCard) },
  });
  runPairedAB({
    label: '3P Forced trump bury high-pt diamonds',
    numHands: 20000,
    rules: rules3,
    testHooks: { chooseBury: makeForcedTrumpBury('high-pt') },
  });
  runPairedAB({
    label: '3P Endgame 61+ point-aware clinch',
    numHands: 20000,
    rules: rules3,
    testHooks: { choosePlayCard: makeEndgamePointAwarePlay(choosePlayCard) },
  });
}

function runSevenBotTournament(numHands = 35000) {
  console.log(`\n=== 7-Bot Play-Style Calibration Tournament (${numHands.toLocaleString()} hands, 5P Called Ace + Crack) ===\n`);
  const defs = [
    { id: 'karl', name: 'Karl', style: 'Balanced', personality: { preset: 'balanced', difficulty: 'hard', riskAppetite: 52, goAloneTendency: 38, schmearAggression: 58, trumpAggression: 58, earlyPassTightness: 0 } },
    { id: 'tim', name: 'Tim', style: 'Aggressive', personality: { preset: 'aggressive', difficulty: 'hard', riskAppetite: 68, goAloneTendency: 58, schmearAggression: 64, trumpAggression: 66, earlyPassTightness: 0 } },
    { id: 'otto', name: 'Otto', style: 'Mauerer', personality: { preset: 'mauerer', difficulty: 'hard', riskAppetite: 44, goAloneTendency: 30, schmearAggression: 52, trumpAggression: 54, earlyPassTightness: 11 } },
    { id: 'greta', name: 'Greta', style: 'Trump Enforcer', personality: { preset: 'trump-enforcer', difficulty: 'hard', riskAppetite: 56, goAloneTendency: 42, schmearAggression: 56, trumpAggression: 76, earlyPassTightness: 0 } },
    { id: 'klara', name: 'Klara', style: 'Schmear Artist', personality: { preset: 'schmear-artist', difficulty: 'hard', riskAppetite: 50, goAloneTendency: 34, schmearAggression: 76, trumpAggression: 54, earlyPassTightness: 0 } },
    { id: 'loren', name: 'Loren', style: 'Partner-First', personality: { preset: 'partner-first', difficulty: 'hard', riskAppetite: 48, goAloneTendency: 18, schmearAggression: 60, trumpAggression: 56, earlyPassTightness: 2 } },
    { id: 'heidi', name: 'Heidi', style: 'Sharp Cracker', personality: { preset: 'sharp-cracker', difficulty: 'hard', riskAppetite: 62, goAloneTendency: 36, schmearAggression: 56, trumpAggression: 62, earlyPassTightness: 4 } },
  ];

  const stats = defs.map((d) => ({
    ...d,
    hands: 0,
    totalDelta: 0,
    picks: 0,
    pickOpps: 0,
    earlyPicks: 0,
    earlyPickOpps: 0,
    aloneCalls: 0,
    defCracks: 0,
    defCrackOpps: 0,
    earlyTrumpLeads: 0,
    schmears: 0,
    partnerHands: 0,
    partnerWins: 0,
  }));

  const rules = { ...DEFAULT_HOUSE_RULES, playerCount: 5, allowCracking: true };
  for (let h = 0; h < numHands; h++) {
    // Rotate 5-seat subsets evenly across all 7 bots
    const seatDefs = [];
    for (let s = 0; s < 5; s++) {
      seatDefs.push(defs[(h * 3 + s) % defs.length]);
    }
    const players = makeBotRoster(seatDefs);
    const r = playHand(rules, players, createSeededRng(1000000 + h * 104729));
    if (r.res.isDoublerRedeal) continue;
    for (let s = 0; s < 5; s++) {
      const idx = defs.findIndex((d) => d.id === seatDefs[s].id);
      const st = stats[idx];
      const ps = r.playStats[s];
      st.hands++;
      st.totalDelta += r.res.seatDeltas[s];
      st.picks += ps.picks;
      st.pickOpps += ps.pickOpps;
      st.earlyPicks += ps.earlyPicks;
      st.earlyPickOpps += ps.earlyPickOpps;
      st.aloneCalls += ps.aloneCalls;
      st.defCracks += ps.defCracks;
      st.defCrackOpps += ps.defCrackOpps;
      st.earlyTrumpLeads += ps.earlyTrumpLeads;
      st.schmears += ps.schmears;
      st.partnerHands += ps.partnerHands;
      st.partnerWins += ps.partnerWins;
    }
  }

  console.log('Bot     | Style          | EV/100h | Pick% | EarlyP% | Alone/P | Crack% | T1-2 Tr | Schm/h | PartWin%');
  console.log('--------+----------------+---------+-------+---------+---------+--------+---------+--------+---------');
  for (const st of stats) {
    const ev100 = ((st.totalDelta / Math.max(1, st.hands)) * 100).toFixed(1);
    const pickPct = ((100 * st.picks) / Math.max(1, st.pickOpps)).toFixed(1);
    const earlyPct = ((100 * st.earlyPicks) / Math.max(1, st.earlyPickOpps)).toFixed(1);
    const alonePct = ((100 * st.aloneCalls) / Math.max(1, st.picks)).toFixed(1);
    const crackPct = ((100 * st.defCracks) / Math.max(1, st.defCrackOpps)).toFixed(1);
    const trumpRate = (st.earlyTrumpLeads / Math.max(1, st.hands)).toFixed(2);
    const schmRate = (st.schmears / Math.max(1, st.hands)).toFixed(2);
    const partWin = ((100 * st.partnerWins) / Math.max(1, st.partnerHands)).toFixed(1);
    console.log(
      `${st.name.padEnd(7)} | ${st.style.padEnd(14)} | ${(Number(ev100) >= 0 ? '+' : '') + ev100.padStart(6)} | ${pickPct.padStart(4)}% | ${earlyPct.padStart(6)}% | ${alonePct.padStart(6)}% | ${crackPct.padStart(5)}% | ${trumpRate.padStart(7)} | ${schmRate.padStart(6)} | ${partWin.padStart(7)}%`,
    );
  }
}

function runEmpiricalTables(numHands = 30000) {
  console.log(`\n=== Generating Empirical Monte Carlo Calibration Tables (${numHands.toLocaleString()} hands per mode) ===\n`);

  const players5 = makeBotRoster(
    Array.from({ length: 5 }, (_, i) => ({
      id: `p${i}`,
      name: `P${i}`,
      personality: makePersonality('balanced', 'hard'),
    })),
  );
  const players3 = players5.slice(0, 3);

  function collectPickTable(rules, count, seedBase) {
    const buckets = new Map();
    const soloBuckets = new Map();
    const crackBuckets = new Map();
    const recrackBuckets = new Map();

    const addBucket = (map, key, won, delta) => {
      let b = map.get(key);
      if (!b) {
        b = { n: 0, wins: 0, delta: 0 };
        map.set(key, b);
      }
      b.n++;
      if (won) b.wins++;
      b.delta += delta;
    };

    const pickPlayers = count === 5 ? players5 : players3;
    for (let h = 0; h < numHands; h++) {
      const r = playHand(rules, pickPlayers, createSeededRng(seedBase + h * 4999));
      if (r.res.isDoublerRedeal || r.res.isLeaster) continue;

      if (r.state.pickerSeat !== null) {
        const pSeat = r.state.pickerSeat;
        const rec = r.pickRecords.find((x) => x.seat === pSeat);
        if (rec) {
          const bucket = Math.floor(rec.score / 10) * 10;
          addBucket(buckets, bucket, r.res.pickerWon, r.res.seatDeltas[pSeat]);
        }
        if (r.soloRecord) {
          const key = `${Math.min(3, r.soloRecord.queenCount)}Q_${Math.min(6, r.soloRecord.trumpCount)}T_${r.soloRecord.wentAlone ? 'alone' : 'partner'}`;
          addBucket(soloBuckets, key, r.res.pickerWon, r.res.seatDeltas[pSeat]);
        }
      }
      for (const cr of r.crackRecords) {
        if (!cr.cracked) continue;
        const key = `${Math.min(3, cr.queenCount)}Q_${Math.min(6, cr.trumpCount)}T`;
        const isPickerSide = cr.seat === r.state.pickerSeat || (!r.state.goingAlone && cr.seat === r.state.partnerSeat);
        const won = isPickerSide ? r.res.pickerWon : !r.res.pickerWon;
        addBucket(cr.isRecrack ? recrackBuckets : crackBuckets, key, won, r.res.seatDeltas[cr.seat]);
      }
    }

    const fmt = (map) =>
      Object.fromEntries(
        Array.from(map.entries())
          .filter(([, b]) => b.n >= 25)
          .sort(([a], [b]) => String(a).localeCompare(String(b)))
          .map(([k, b]) => [
            k,
            {
              samples: b.n,
              winPct: +(100 * (b.wins / b.n)).toFixed(1),
              avgDelta: +(b.delta / b.n).toFixed(2),
            },
          ]),
      );

    return {
      pick: fmt(buckets),
      solo: fmt(soloBuckets),
      crack: fmt(crackBuckets),
      recrack: fmt(recrackBuckets),
    };
  }

  const t5CA = collectPickTable({ ...DEFAULT_HOUSE_RULES, playerCount: 5, partnerRule: 'called-ace', allowCracking: true }, 5, 2000000);
  const t5JD = collectPickTable({ ...DEFAULT_HOUSE_RULES, playerCount: 5, partnerRule: 'jack-of-diamonds', allowCracking: true }, 5, 3000000);
  const t3P = collectPickTable({ ...DEFAULT_HOUSE_RULES, playerCount: 3, allowCracking: true }, 3, 4000000);

  console.log(JSON.stringify({ t5CalledAce: t5CA, t5JackDiamonds: t5JD, t3Player: t3P }, null, 2));
}

function runCardUnderSuite(targetHands = 5000) {
  console.log(`\n=== Monte Carlo Card Under Strategy Study (target ${targetHands.toLocaleString()} trigger hands) ===\n`);
  const rules = {
    ...DEFAULT_HOUSE_RULES,
    playerCount: 5,
    partnerRule: 'called-ace',
    allowCallTen: true,
    allowUnknown: true,
    allowCracking: false,
  };
  const players = makeBotRoster(
    Array.from({ length: 5 }, (_, i) => ({
      id: `cu-${i}`,
      name: `P${i}`,
      personality: makePersonality('balanced', 'hard'),
    })),
  );

  // Collect exact post-bury Card Under states where Picker faces an Unknown call decision
  const triggerStates = [];
  let dealt = 0;
  while (triggerStates.length < targetHands && dealt < 600000) {
    dealt++;
    const seed = 9000000 + dealt * 7919;
    const rng = createSeededRng(seed);
    let state = startNewHand({
      players,
      rules,
      dealerSeat: dealt % 5,
      handNumber: 1,
      scores: [0, 0, 0, 0, 0],
      doublerMultiplier: 1,
      rng,
    });
    let guard = 0;
    while (state.phase === 'picking' || state.phase === 'burying') {
      guard++;
      if (guard > 30) break;
      const s = state.turnSeat;
      const p = players[s].personality;
      if (state.phase === 'picking') {
        state = applyPickDecision(state, s, decidePick(state, s, p, rng));
      } else {
        state = applyBury(state, s, chooseBury(state, s, p, rng));
      }
    }
    if (state.phase !== 'calling') continue;
    const opts = getCallableOptions(state.hands[state.turnSeat], state.rules, state.buried);
    const unknownOpts = opts.filter((o) => o.type === 'call' && o.isUnknown);
    if (unknownOpts.length > 0) {
      triggerStates.push({ state, seed, unknownOpts, pickerSeat: state.turnSeat });
    }
  }

  console.log(
    `Found ${triggerStates.length.toLocaleString()} Card Under trigger hands out of ${dealt.toLocaleString()} dealt (${((100 * triggerStates.length) / dealt).toFixed(2)}%).\n`,
  );

  function finishFromState(startState, seed, chooseCallFn, choosePlayFn) {
    let state = startState;
    const rng = createSeededRng(seed + 100003);
    const pickerSeat = state.pickerSeat;
    let guard = 0;
    while (state.phase !== 'hand-over') {
      guard++;
      if (guard > 200) throw new Error('Infinite loop in Card Under MC');
      if (state.phase === 'calling') {
        const opt = chooseCallFn(state, pickerSeat, players[pickerSeat].personality);
        state = applyCallDecision(state, pickerSeat, opt);
      } else if (state.phase === 'cracking') {
        const s = state.turnSeat;
        state = applyCrackDecision(state, s, decideCrack(state, s, players[s].personality));
      } else if (state.phase === 'playing') {
        const s = state.turnSeat;
        const cardId = choosePlayFn
          ? choosePlayFn(state, s, players[s].personality, rng)
          : choosePlayCard(state, s, players[s].personality, rng);
        state = applyPlayCard(state, s, cardId);
      } else if (state.phase === 'trick-over') {
        state = advanceAfterTrick(state);
      } else {
        throw new Error(`Unexpected phase: ${state.phase}`);
      }
    }
    return {
      pickerWon: Boolean(state.lastHandResult?.pickerWon),
      pickerDelta: state.lastHandResult?.seatDeltas[pickerSeat] ?? 0,
    };
  }

  function summarizePaired(label, samples, fnA, fnB, playFnA = null, playFnB = null) {
    let sumDiff = 0;
    let sumDiffSq = 0;
    let sumA = 0;
    let sumB = 0;
    let winsA = 0;
    let winsB = 0;
    for (const item of samples) {
      const a = finishFromState(item.state, item.seed, fnA, playFnA);
      const b = finishFromState(item.state, item.seed, fnB, playFnB);
      const diff = b.pickerDelta - a.pickerDelta;
      sumDiff += diff;
      sumDiffSq += diff * diff;
      sumA += a.pickerDelta;
      sumB += b.pickerDelta;
      if (a.pickerWon) winsA++;
      if (b.pickerWon) winsB++;
    }
    const n = samples.length;
    if (n === 0) {
      console.log(`${label}: 0 samples`);
      return;
    }
    const meanDiff = sumDiff / n;
    const variance = Math.max(0, sumDiffSq / n - meanDiff * meanDiff);
    const se = Math.sqrt(variance / n);
    const z = se > 0 ? meanDiff / se : 0;
    console.log(
      `${label.padEnd(46)} | n=${String(n).padStart(5)} | A:${(sumA / n).toFixed(3)} (${((100 * winsA) / n).toFixed(1)}%) | B:${(sumB / n).toFixed(3)} (${((100 * winsB) / n).toFixed(1)}%) | Δ=${(meanDiff >= 0 ? '+' : '') + meanDiff.toFixed(4)} ± ${se.toFixed(4)} (z=${z.toFixed(2)})`,
    );
  }

  // Helpers for under-card selection
  const pickCheapest = (hand) => {
    const fails = getLegalUnderCards(hand).toSorted(
      (a, b) => a.points - b.points || a.failOrder - b.failOrder,
    );
    return fails[0].id;
  };
  const pickHighestPts = (hand) => {
    const fails = getLegalUnderCards(hand).toSorted(
      (a, b) => b.points - a.points || b.failOrder - a.failOrder,
    );
    return fails[0].id;
  };
  const pickCheapestVoidTie = (hand) => {
    const fails = getLegalUnderCards(hand);
    const counts = new Map();
    for (const c of fails) counts.set(c.effectiveSuit, (counts.get(c.effectiveSuit) ?? 0) + 1);
    const sorted = fails.toSorted((a, b) => {
      if (a.points !== b.points) return a.points - b.points;
      const ca = counts.get(a.effectiveSuit) ?? 9;
      const cb = counts.get(b.effectiveSuit) ?? 9;
      const va = ca === 1 ? 0 : 1;
      const vb = cb === 1 ? 0 : 1;
      if (va !== vb) return va - vb;
      return a.failOrder - b.failOrder;
    });
    return sorted[0].id;
  };
  const pickVoidKingOverZero = (hand) => {
    const fails = getLegalUnderCards(hand);
    const counts = new Map();
    for (const c of fails) counts.set(c.effectiveSuit, (counts.get(c.effectiveSuit) ?? 0) + 1);
    // Prefer creating a void with a non-point or K (<= 4 pts) before non-void 0-pt card
    const sorted = fails.toSorted((a, b) => {
      const sa = a.points === 11 ? 100 : a.points === 10 ? 50 : ((counts.get(a.effectiveSuit) === 1 ? -5 : 0) + a.points);
      const sb = b.points === 11 ? 100 : b.points === 10 ? 50 : ((counts.get(b.effectiveSuit) === 1 ? -5 : 0) + b.points);
      return sa - sb || a.failOrder - b.failOrder;
    });
    return sorted[0].id;
  };

  const makeCallWithUnder = (underFn, suitFn = null) => (state, seat) => {
    const opts = getCallableOptions(state.hands[seat], state.rules, state.buried).filter(
      (o) => o.type === 'call' && o.isUnknown,
    );
    const chosen = suitFn ? suitFn(state, seat, opts) : opts[0];
    return { ...chosen, underCardId: underFn(state.hands[seat]) };
  };

  // Helper: pick suit with fewest buried cards in that suit (most opponent cards -> safer Ace)
  const pickSuitFewestBuried = (state, _seat, opts) => {
    return opts.toSorted((a, b) => {
      const ba = state.buried.filter((c) => c.effectiveSuit === a.suit).length;
      const bb = state.buried.filter((c) => c.effectiveSuit === b.suit).length;
      return ba - bb;
    })[0];
  };
  const pickSuitMostBuried = (state, _seat, opts) => {
    return opts.toSorted((a, b) => {
      const ba = state.buried.filter((c) => c.effectiveSuit === a.suit).length;
      const bb = state.buried.filter((c) => c.effectiveSuit === b.suit).length;
      return bb - ba;
    })[0];
  };
  // Helper: pick suit preferring the suit matching the under card's buried Ace (if any)? Or fewest high buried points
  const pickSuitFewestBuriedPts = (state, _seat, opts) => {
    return opts.toSorted((a, b) => {
      const pa = state.buried.filter((c) => c.effectiveSuit === a.suit).reduce((s, c) => s + c.points, 0);
      const pb = state.buried.filter((c) => c.effectiveSuit === b.suit).reduce((s, c) => s + c.points, 0);
      return pa - pb;
    })[0];
  };

  // 1. Under-card selection
  const multiFail = triggerStates.filter(
    (t) => getLegalUnderCards(t.state.hands[t.pickerSeat]).length >= 2,
  );
  const diffChoiceVoidTie = multiFail.filter((t) => {
    const h = t.state.hands[t.pickerSeat];
    return pickCheapest(h) !== pickCheapestVoidTie(h);
  });
  const diffChoiceVoidK = multiFail.filter((t) => {
    const h = t.state.hands[t.pickerSeat];
    return pickCheapest(h) !== pickVoidKingOverZero(h);
  });
  const diffPointsChoice = multiFail.filter((t) => {
    const h = t.state.hands[t.pickerSeat];
    return pickCheapest(h) !== pickHighestPts(h);
  });

  console.log('--- 1. Under-Card Selection (Picker EV in chips) ---');
  summarizePaired(
    'Highest pts vs Cheapest fail (sanity check)',
    diffPointsChoice,
    makeCallWithUnder(pickHighestPts),
    makeCallWithUnder(pickCheapest),
  );
  summarizePaired(
    'Cheapest vs Cheapest+VoidTie (diff only)',
    diffChoiceVoidTie,
    makeCallWithUnder(pickCheapest),
    makeCallWithUnder(pickCheapestVoidTie),
  );
  summarizePaired(
    'Cheapest vs VoidKing<=4 (diff only)',
    diffChoiceVoidK,
    makeCallWithUnder(pickCheapest),
    makeCallWithUnder(pickVoidKingOverZero),
  );
  const pickAvoidAceVsCheapest = (hand) => {
    const fails = getLegalUnderCards(hand);
    const sorted = fails.toSorted((a, b) => a.points - b.points || a.failOrder - b.failOrder);
    return sorted[0].id;
  };
  const pickAceOverLow = (hand) => {
    const fails = getLegalUnderCards(hand);
    const ace = fails.find((c) => c.rank === 'A');
    return ace ? ace.id : pickCheapest(hand);
  };
  const hasAceAndOther = multiFail.filter((t) => {
    const fails = getLegalUnderCards(t.state.hands[t.pickerSeat]);
    return fails.some((c) => c.rank === 'A') && fails.some((c) => c.rank !== 'A');
  });
  summarizePaired(
    'Ace under vs Cheapest fail',
    hasAceAndOther,
    makeCallWithUnder(pickAceOverLow),
    makeCallWithUnder(pickAvoidAceVsCheapest),
  );

  // Compare keeping an Ace vs putting a 10 under when holding ONLY Ace + 10
  const onlyAceAndTen = multiFail.filter((t) => {
    const fails = getLegalUnderCards(t.state.hands[t.pickerSeat]);
    return fails.length === 2 && fails.some((c) => c.rank === 'A') && fails.some((c) => c.rank === '10');
  });
  if (onlyAceAndTen.length > 0) {
    summarizePaired(
      'Only A+10: A under vs 10 under',
      onlyAceAndTen,
      makeCallWithUnder(pickAceOverLow),
      makeCallWithUnder(pickCheapest),
    );
  }

  // Compare void-creation with King vs keeping King with another card (e.g. K vs 10)
  const kingVsTen = multiFail.filter((t) => {
    const fails = getLegalUnderCards(t.state.hands[t.pickerSeat]);
    const hasK = fails.some((c) => c.rank === 'K');
    const has10 = fails.some((c) => c.rank === '10');
    const hasLow = fails.some((c) => c.points === 0);
    return hasK && has10 && !hasLow;
  });
  if (kingVsTen.length > 0) {
    summarizePaired(
      'K+10 (no 0-pt): 10 under vs K under',
      kingVsTen,
      makeCallWithUnder(pickHighestPts),
      makeCallWithUnder(pickCheapest),
    );
  }

  // Compare putting 0-pt of non-ace suit (e.g. voiding) vs 0-pt of ace-held suit
  const twoZeroDiffAce = multiFail.filter((t) => {
    const h = t.state.hands[t.pickerSeat];
    const fails = getLegalUnderCards(h);
    const hasOtherZero = fails.filter((c) => c.points === 0);
    if (hasOtherZero.length < 2) return false;
    const suits = new Set(hasOtherZero.map((c) => c.effectiveSuit));
    return suits.size >= 2;
  });
  if (twoZeroDiffAce.length > 0) {
    const pickVoidingZero = (hand) => {
      const fails = getLegalUnderCards(hand);
      const counts = new Map();
      for (const c of fails) counts.set(c.effectiveSuit, (counts.get(c.effectiveSuit) ?? 0) + 1);
      return fails
        .filter((c) => c.points === 0)
        .toSorted((a, b) => (counts.get(a.effectiveSuit) ?? 9) - (counts.get(b.effectiveSuit) ?? 9))[0].id;
    };
    const pickNonVoidingZero = (hand) => {
      const fails = getLegalUnderCards(hand);
      const counts = new Map();
      for (const c of fails) counts.set(c.effectiveSuit, (counts.get(c.effectiveSuit) ?? 0) + 1);
      return fails
        .filter((c) => c.points === 0)
        .toSorted((a, b) => (counts.get(b.effectiveSuit) ?? 9) - (counts.get(a.effectiveSuit) ?? 9))[0].id;
    };
    const diffVoid0 = twoZeroDiffAce.filter((t) => {
      const h = t.state.hands[t.pickerSeat];
      return pickVoidingZero(h) !== pickNonVoidingZero(h);
    });
    summarizePaired(
      '0-pt keep-suit vs 0-pt void-suit',
      diffVoid0,
      makeCallWithUnder(pickNonVoidingZero),
      makeCallWithUnder(pickVoidingZero),
    );
  }

  // 1b. Specific check: when holding 2+ fail cards in same suit (e.g. A+K or A+10), K/10 vs 0-pt in another suit?
  // Wait - since Card Under is ONLY triggered when Picker holds NO callable Ace, every fail suit in Picker's hand
  // has its Ace either in Picker's hand or in Picker's bury!
  const aceInHandVsBuried = multiFail.filter((t) => {
    const h = t.state.hands[t.pickerSeat];
    const fails = getLegalUnderCards(h);
    const hasAceHandSuit = (c) => h.some((x) => x.effectiveSuit === c.effectiveSuit && x.rank === 'A');
    const zeros = fails.filter((c) => c.points === 0);
    return zeros.some(hasAceHandSuit) && zeros.some((c) => !hasAceHandSuit(c));
  });
  if (aceInHandVsBuried.length > 0) {
    const pick0AceBuried = (hand) =>
      getLegalUnderCards(hand)
        .filter((c) => c.points === 0)
        .find((c) => !hand.some((x) => x.effectiveSuit === c.effectiveSuit && x.rank === 'A')).id;
    const pick0AceInHand = (hand) =>
      getLegalUnderCards(hand)
        .filter((c) => c.points === 0)
        .find((c) => hand.some((x) => x.effectiveSuit === c.effectiveSuit && x.rank === 'A')).id;
    summarizePaired(
      '0-pt (Ace in hand) vs 0-pt (Ace buried)',
      aceInHandVsBuried,
      makeCallWithUnder(pick0AceInHand),
      makeCallWithUnder(pick0AceBuried),
    );
  }

  // 2. Unknown Ace suit selection when void in >= 2 suits
  const multiVoid = triggerStates.filter((t) => t.unknownOpts.length >= 2);
  const diffBuriedCount = multiVoid.filter((t) => {
    const a = pickSuitFewestBuried(t.state, t.pickerSeat, t.unknownOpts);
    const b = pickSuitMostBuried(t.state, t.pickerSeat, t.unknownOpts);
    return a.suit !== b.suit;
  });
  console.log('\n--- 2. Unknown Ace Suit Selection (when void in 2+ fail suits) ---');
  summarizePaired(
    'Most buried in suit vs Fewest buried in suit',
    diffBuriedCount,
    makeCallWithUnder(pickCheapest, pickSuitMostBuried),
    makeCallWithUnder(pickCheapest, pickSuitFewestBuried),
  );
  summarizePaired(
    'First void suit vs Fewest buried in suit',
    diffBuriedCount,
    makeCallWithUnder(pickCheapest),
    makeCallWithUnder(pickCheapest, pickSuitFewestBuried),
  );
  summarizePaired(
    'First void suit vs Fewest buried pts in suit',
    multiVoid,
    makeCallWithUnder(pickCheapest),
    makeCallWithUnder(pickCheapest, pickSuitFewestBuriedPts),
  );

  // 3. Leading Card Under strategy
  console.log('\n--- 3. Leading Card Under Strategy ---');
  const leadDefault = (state, seat, personality, rng) =>
    choosePlayCard(state, seat, personality, rng);
  const leadUnderTrick1 = (state, seat, personality, rng) => {
    if (
      state.completedTricks.length === 0 &&
      state.currentTrick.plays.length === 0 &&
      seat === state.pickerSeat &&
      state.calledCard?.isUnknown &&
      !state.calledSuitLed &&
      state.calledCard.underCardId
    ) {
      return state.calledCard.underCardId;
    }
    return choosePlayCard(state, seat, personality, rng);
  };
  const leadUnderWeakTrump = (state, seat, personality, rng) => {
    if (
      state.currentTrick.plays.length === 0 &&
      seat === state.pickerSeat &&
      state.calledCard?.isUnknown &&
      !state.calledSuitLed &&
      state.calledCard.underCardId
    ) {
      const trumps = state.hands[seat].filter((c) => c.isTrump);
      if (trumps.length <= 3) {
        return state.calledCard.underCardId;
      }
    }
    return choosePlayCard(state, seat, personality, rng);
  };
  const leadUnderAnyLead = (state, seat, personality, rng) => {
    if (
      state.currentTrick.plays.length === 0 &&
      seat === state.pickerSeat &&
      state.calledCard?.isUnknown &&
      !state.calledSuitLed &&
      state.calledCard.underCardId
    ) {
      return state.calledCard.underCardId;
    }
    return choosePlayCard(state, seat, personality, rng);
  };
  const leadUnderNeverEarly = (state, seat, personality, rng) => {
    // Only lead under card when no trumps/fail aces remain
    if (
      state.currentTrick.plays.length === 0 &&
      seat === state.pickerSeat &&
      state.calledCard?.isUnknown &&
      !state.calledSuitLed &&
      state.calledCard.underCardId
    ) {
      const legal = getLegalPlays(state, seat);
      const others = legal.filter((c) => c.id !== state.calledCard.underCardId);
      if (others.some((c) => c.isTrump)) {
        const bestTrump = others.filter((c) => c.isTrump).toSorted((a, b) => b.trumpOrder - a.trumpOrder)[0];
        return bestTrump.id;
      }
    }
    return choosePlayCard(state, seat, personality, rng);
  };

  const pickerLeadsT1 = triggerStates.filter((t) => (t.state.dealerSeat + 1) % 5 === t.pickerSeat);
  summarizePaired(
    'Default lead vs Always lead Under on T1',
    pickerLeadsT1,
    makeCallWithUnder(pickCheapest, pickSuitFewestBuried),
    makeCallWithUnder(pickCheapest, pickSuitFewestBuried),
    leadDefault,
    leadUnderTrick1,
  );
  summarizePaired(
    'Default lead vs Always lead Under on any lead',
    triggerStates,
    makeCallWithUnder(pickCheapest, pickSuitFewestBuried),
    makeCallWithUnder(pickCheapest, pickSuitFewestBuried),
    leadDefault,
    leadUnderAnyLead,
  );
  summarizePaired(
    'Default lead vs Lead Under if <=3 trumps',
    triggerStates,
    makeCallWithUnder(pickCheapest, pickSuitFewestBuried),
    makeCallWithUnder(pickCheapest, pickSuitFewestBuried),
    leadDefault,
    leadUnderWeakTrump,
  );
  summarizePaired(
    'Default lead vs Hold Under while holding trump',
    triggerStates,
    makeCallWithUnder(pickCheapest, pickSuitFewestBuried),
    makeCallWithUnder(pickCheapest, pickSuitFewestBuried),
    leadDefault,
    leadUnderNeverEarly,
  );

  // 4. Calling Unknown vs Going Alone by hand strength bucket
  console.log('\n--- 4. Unknown Partner vs Go It Alone by Hand Strength ---');
  const buckets = new Map();
  for (const item of triggerStates) {
    const h = item.state.hands[item.pickerSeat];
    const m = evaluateHandStrength(h, 5);
    const key = `${Math.min(3, m.queenCount)}Q_${Math.min(5, m.trumpCount)}T`;
    let b = buckets.get(key);
    if (!b) {
      b = { n: 0, unkDelta: 0, unkWins: 0, aloneDelta: 0, aloneWins: 0 };
      buckets.set(key, b);
    }
    const unkRes = finishFromState(
      item.state,
      item.seed,
      makeCallWithUnder(pickCheapest, pickSuitFewestBuried),
    );
    const aloneRes = finishFromState(item.state, item.seed, () => ({
      type: 'alone',
      label: 'Go It Alone',
      description: '',
    }));
    b.n++;
    b.unkDelta += unkRes.pickerDelta;
    if (unkRes.pickerWon) b.unkWins++;
    b.aloneDelta += aloneRes.pickerDelta;
    if (aloneRes.pickerWon) b.aloneWins++;
  }
  for (const [key, b] of Array.from(buckets.entries()).sort()) {
    if (b.n < 20) continue;
    const unkEV = b.unkDelta / b.n;
    const aloneEV = b.aloneDelta / b.n;
    const better = aloneEV > unkEV ? 'ALONE' : 'UNKNOWN';
    console.log(
      `${key.padEnd(8)} | n=${String(b.n).padStart(4)} | Unknown: ${unkEV.toFixed(2).padStart(5)} (${((100 * b.unkWins) / b.n).toFixed(1)}%) | Alone: ${aloneEV.toFixed(2).padStart(5)} (${((100 * b.aloneWins) / b.n).toFixed(1)}%) | Better: ${better}`,
    );
  }
}

if (MODE_AB || RUN_ALL) runABSuite();
if (MODE_TOURNAMENT || RUN_ALL) runSevenBotTournament(35000);
if (MODE_TABLES || RUN_ALL) runEmpiricalTables(25000);
if (MODE_CARD_UNDER || RUN_ALL) runCardUnderSuite(5000);

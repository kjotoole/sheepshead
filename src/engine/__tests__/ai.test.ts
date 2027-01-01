import assert from 'node:assert/strict';
import test from 'node:test';
import {
  analyzeFirstCalledSuitTrick,
  assessAllyTrickSafety,
  chooseBury,
  chooseCallOption,
  choosePlayCard,
  createDefaultPlayers,
  decideBlitz,
  decideCrack,
  decidePick,
  getPlayedCardKnowledge,
  isBossTrump,
  makePersonality,
} from '../ai';
import { getStrategicAdvice } from '../advisor';
import { createSeededRng, getCard } from '../cards';
import { buildTrickReviewSnapshot, evaluateHumanDecision } from '../coachReview';
import {
  advanceAfterTrick,
  applyBury,
  applyCallDecision,
  applyCrackDecision,
  applyPickDecision,
  applyPlayCard,
  DEFAULT_HOUSE_RULES,
  getCallableOptions,
  startNewHand,
} from '../rules';
import { CardId, GameState } from '../types';

test('Aggressive personality picks marginal hands and goes alone more often than Mauerer personality', () => {
  const players = createDefaultPlayers(5, 'hard');
  const aggressive = makePersonality('aggressive', 'hard');
  const mauerer = makePersonality('mauerer', 'hard');

  let aggPicks = 0;
  let mauerPicks = 0;
  let aggAlone = 0;
  let mauerAlone = 0;

  for (let seed = 1; seed <= 80; seed++) {
    const state = startNewHand({
      players,
      rules: DEFAULT_HOUSE_RULES,
      rng: createSeededRng(seed * 17),
    });
    const seat = state.turnSeat;
    if (decidePick(state, seat, aggressive, () => 0.5)) aggPicks++;
    if (decidePick(state, seat, mauerer, () => 0.5)) mauerPicks++;

    // Also compare go-alone tendency on picked hands
    const picked = applyPickDecision(state, seat, true);
    const mBury = chooseBury(picked, seat, aggressive, () => 0.5);
    const mAfterBury = applyBury(picked, seat, mBury);
    if (chooseCallOption(mAfterBury, seat, aggressive).type === 'alone') aggAlone++;

    const rBury = chooseBury(picked, seat, mauerer, () => 0.5);
    const rAfterBury = applyBury(picked, seat, rBury);
    if (chooseCallOption(rAfterBury, seat, mauerer).type === 'alone') mauerAlone++;
  }

  assert.ok(
    aggPicks > mauerPicks,
    `Expected Aggressive (${aggPicks}) to pick more than Mauerer (${mauerPicks})`,
  );
  assert.ok(
    aggAlone >= mauerAlone && (aggAlone > 0 || mauerAlone === 0),
    `Expected Aggressive (${aggAlone}) to go alone at least as often as Mauerer (${mauerAlone})`,
  );
});

test('AI can play 25 full 5-player and 3-player hands to completion without illegal moves', () => {
  for (const playerCount of [5, 3] as const) {
    const players = createDefaultPlayers(playerCount, 'hard');
    const rules = {
      ...DEFAULT_HOUSE_RULES,
      playerCount,
      allowCracking: playerCount === 3,
    };

    for (let handIdx = 0; handIdx < 25; handIdx++) {
      const rng = createSeededRng(500 + handIdx * 31 + playerCount);
      let state = startNewHand({
        players,
        rules,
        dealerSeat: handIdx % playerCount,
        rng,
      });

      let guard = 0;
      while (state.phase !== 'hand-over') {
        guard++;
        assert.ok(guard < 200, 'Infinite loop guard triggered');
        const seat = state.turnSeat;
        const persona = players[seat].personality;

        if (state.phase === 'picking') {
          state = applyPickDecision(state, seat, decidePick(state, seat, persona, rng));
        } else if (state.phase === 'burying') {
          state = applyBury(state, seat, chooseBury(state, seat, persona, rng));
        } else if (state.phase === 'calling') {
          state = applyCallDecision(state, seat, chooseCallOption(state, seat, persona));
        } else if (state.phase === 'cracking') {
          state = applyCrackDecision(state, seat, decideCrack(state, seat, persona));
        } else if (state.phase === 'playing') {
          state = applyPlayCard(state, seat, choosePlayCard(state, seat, persona, rng));
        } else if (state.phase === 'trick-over') {
          state = advanceAfterTrick(state);
        }
      }

      const res = state.lastHandResult;
      assert.ok(res);
      assert.equal(
        res.seatDeltas.reduce((a, b) => a + b, 0),
        0,
      );
    }
  }
});

test('Advisor provides valid recommendations across pick, bury, call, and play phases', () => {
  const players = createDefaultPlayers(5, 'medium');
  const hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'Q-hearts', 'J-clubs', '10-hearts', '7-spades'],
    ['A-spades', '8-spades', 'K-spades', '7-clubs', '8-clubs', '9-clubs'],
    ['A-hearts', 'K-hearts', '9-hearts', '8-hearts', '7-hearts', 'A-clubs'],
    ['Q-diamonds', 'J-spades', '10-diamonds', 'K-diamonds', '9-diamonds', '10-clubs'],
    ['J-hearts', 'J-diamonds', 'A-diamonds', '8-diamonds', 'K-clubs', '9-spades'],
  ];
  const blind: CardId[] = ['7-diamonds', '10-spades'];

  let state = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4, // seat 0 acts first
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });

  const pickTip = getStrategicAdvice(state, 0);
  assert.ok(pickTip && pickTip.recommendedAction?.type === 'pick');

  state = applyPickDecision(state, 0, true);
  const buryTip = getStrategicAdvice(state, 0);
  assert.ok(buryTip && buryTip.recommendedAction?.type === 'bury');
  state = applyBury(state, 0, buryTip.recommendedAction.cardIds);

  const callTip = getStrategicAdvice(state, 0);
  assert.ok(callTip && callTip.recommendedAction?.type === 'call');
  state = applyCallDecision(state, 0, callTip.recommendedAction.option);

  const playTip = getStrategicAdvice(state, 0);
  assert.ok(playTip && playTip.recommendedAction?.type === 'play');
});

test('Balanced AI keeps Go-Alone rate realistic and never calls a buried Ace', () => {
  const players = createDefaultPlayers(5, 'hard');
  const balanced = makePersonality('balanced', 'hard');
  let picks = 0;
  let alones = 0;
  let buriedSelfCalls = 0;

  for (let seed = 1; seed <= 200; seed++) {
    const state = startNewHand({
      players,
      rules: DEFAULT_HOUSE_RULES,
      rng: createSeededRng(seed * 97),
    });
    const seat = state.turnSeat;
    if (!decidePick(state, seat, balanced, () => 0.5)) continue;
    picks++;
    const picked = applyPickDecision(state, seat, true);
    const buryPair = chooseBury(picked, seat, balanced, () => 0.5);
    const afterBury = applyBury(picked, seat, buryPair);
    const callOpt = chooseCallOption(afterBury, seat, balanced);
    if (callOpt.type === 'alone') alones++;
    if (callOpt.type === 'call' && afterBury.buried.some((c) => c.id === callOpt.cardId)) {
      buriedSelfCalls++;
    }
  }

  assert.equal(buriedSelfCalls, 0);
  assert.ok(picks > 0);
  assert.ok(alones / picks <= 0.22, `Balanced alone rate too high: ${alones}/${picks}`);
});

test('Hard defender does not schmear a 10 onto an unrevealed player trick-1 lead', () => {
  const players = createDefaultPlayers(5, 'hard');
  const hands: CardId[][] = [
    ['Q-spades', 'J-clubs', 'A-diamonds', '10-diamonds', '7-hearts', '8-clubs'],
    ['Q-clubs', 'K-diamonds', '9-diamonds', '7-spades', '8-spades', '9-clubs'],
    ['10-hearts', '8-hearts', '9-hearts', '7-clubs', 'K-clubs', '10-clubs'], // seat 2 has no trump!
    ['Q-hearts', 'J-spades', 'A-hearts', 'A-spades', 'K-spades', '9-spades'],
    ['Q-diamonds', 'J-hearts', 'J-diamonds', '8-diamonds', 'A-clubs', 'K-hearts'],
  ];
  const blind: CardId[] = ['7-diamonds', '10-spades'];

  const callHearts = {
    type: 'call' as const,
    suit: 'hearts' as const,
    rank: 'A' as const,
    cardId: 'A-hearts' as const,
    label: 'Call A♥',
    description: 'Partner holds A♥',
  };
  // Seat 1 (unrevealed defender, could be secret partner!) leads Q♣
  let state2 = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 0, // seat 1 leads first!
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  state2 = applyPickDecision(state2, 1, false);
  state2 = applyPickDecision(state2, 2, false);
  state2 = applyPickDecision(state2, 3, false);
  state2 = applyPickDecision(state2, 4, false);
  state2 = applyPickDecision(state2, 0, true);
  state2 = applyBury(state2, 0, ['7-diamonds', '10-spades']);
  state2 = applyCallDecision(state2, 0, callHearts);
  state2 = applyPlayCard(state2, 1, 'Q-clubs');

  // Seat 2 (unrevealed defender, void in trump) must duck with a 0-point card, NOT schmear 10♥ or 10♣
  const playId = choosePlayCard(state2, 2, players[2].personality, () => 0.5);
  assert.equal(getCard(playId).points, 0, `Expected 0-pt duck, got ${playId}`);
});

function setup5pCustomHand(
  hands: CardId[][],
  blind: CardId[],
  dealerSeat: number,
  pickerSeat: number,
  bury: [CardId, CardId],
  callSelector: (options: ReturnType<typeof getCallableOptions>) => ReturnType<typeof getCallableOptions>[number],
) {
  const players = createDefaultPlayers(5, 'hard');
  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowCracking: false },
    dealerSeat,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  while (state.phase === 'picking') {
    const s = state.turnSeat;
    state = applyPickDecision(state, s, s === pickerSeat);
  }
  state = applyBury(state, pickerSeat, bury);
  const options = getCallableOptions(state.hands[pickerSeat], state.rules, state.buried);
  state = applyCallDecision(state, pickerSeat, callSelector(options));
  return { players, state };
}

test('Defender holds 10 when ally leads fail Ace and solo Picker still acts behind (following suit)', () => {
  const hands: CardId[][] = [
    ['A-spades', 'K-diamonds', '9-diamonds', '8-clubs', '7-clubs', '9-hearts'], // seat 0 (lead)
    ['7-spades', 'K-spades', 'J-diamonds', '8-diamonds', '9-clubs', '8-hearts'], // seat 1 (2nd)
    ['10-spades', '8-spades', '9-spades', '7-hearts', 'K-hearts', 'K-clubs'], // seat 2 (3rd)
    ['Q-clubs', 'Q-spades', 'Q-hearts', 'Q-diamonds', 'J-clubs', 'J-spades'], // seat 3 (4th, solo picker)
    ['J-hearts', 'A-diamonds', '10-diamonds', '7-diamonds', 'A-hearts', '10-hearts'], // seat 4 (5th)
  ];
  const blind: CardId[] = ['A-clubs', '10-clubs'];
  const { players, state: initial } = setup5pCustomHand(
    hands,
    blind,
    4,
    3,
    ['A-clubs', '10-clubs'],
    (opts) => opts.find((o) => o.type === 'alone')!,
  );

  let state = applyPlayCard(initial, 0, 'A-spades');
  state = applyPlayCard(state, 1, '7-spades');

  const safety = assessAllyTrickSafety(state, 2, players[2].personality);
  assert.ok(safety);
  assert.equal(safety.safeWin, false);
  assert.equal(safety.canSchmearFail, false);
  assert.equal(safety.blockReason, 'solo-picker-behind');

  const choice = choosePlayCard(state, 2, players[2].personality, () => 0.5);
  assert.equal(getCard(choice).points, 0, `Expected 0-pt fail card, got ${choice}`);

  const advice = getStrategicAdvice(state, 2);
  assert.ok(advice && advice.recommendedAction?.type === 'play');
  assert.equal(getCard(advice.recommendedAction.cardId).points, 0);
  assert.equal(advice.tacticTag, 'Hold Schmear');
  assert.ok(/solo Picker/i.test(advice.detail), advice.detail);
  assert.ok(/void.*trump/i.test(advice.detail), advice.detail);

  const goodReview = evaluateHumanDecision(state, {
    type: 'play-card',
    seat: 2,
    cardId: advice.recommendedAction.cardId,
  });
  assert.equal(goodReview?.classification, 'best');

  const schmearReview = evaluateHumanDecision(state, {
    type: 'play-card',
    seat: 2,
    cardId: '10-spades',
  });
  assert.equal(schmearReview?.classification, 'mistake');
});

test('Defender void in led suit holds off-suit 10 when solo Picker acts behind', () => {
  const hands: CardId[][] = [
    ['A-spades', 'K-diamonds', '9-diamonds', '8-clubs', '7-clubs', '9-hearts'], // seat 0 (lead)
    ['7-spades', 'K-spades', '8-spades', '8-diamonds', '9-clubs', '9-spades'], // seat 1 (2nd)
    ['10-hearts', '8-hearts', 'J-diamonds', '7-hearts', 'K-hearts', 'K-clubs'], // seat 2 (3rd, void in spades)
    ['Q-clubs', 'Q-spades', 'Q-hearts', 'Q-diamonds', 'J-clubs', 'J-spades'], // seat 3 (4th, solo picker)
    ['J-hearts', 'A-diamonds', '10-diamonds', '7-diamonds', 'A-hearts', '10-spades'], // seat 4 (5th)
  ];
  const blind: CardId[] = ['A-clubs', '10-clubs'];
  const { players, state: initial } = setup5pCustomHand(
    hands,
    blind,
    4,
    3,
    ['A-clubs', '10-clubs'],
    (opts) => opts.find((o) => o.type === 'alone')!,
  );

  let state = applyPlayCard(initial, 0, 'A-spades');
  state = applyPlayCard(state, 1, '7-spades');

  const choice = choosePlayCard(state, 2, players[2].personality, () => 0.5);
  assert.equal(getCard(choice).points, 0, `Expected 0-pt card, got ${choice}`);

  const advice = getStrategicAdvice(state, 2);
  assert.ok(advice && advice.recommendedAction?.type === 'play');
  assert.equal(getCard(advice.recommendedAction.cardId).points, 0);
  assert.equal(advice.tacticTag, 'Hold Schmear');
});

test('Defender schmears 10 onto ally fail Ace once solo Picker has already played and lost', () => {
  const hands: CardId[][] = [
    ['A-spades', 'K-diamonds', '9-diamonds', '8-clubs', '7-clubs', '9-hearts'], // seat 0 (lead)
    ['Q-clubs', 'Q-spades', 'Q-hearts', 'Q-diamonds', 'J-clubs', '9-spades'], // seat 1 (2nd, solo picker)
    ['10-spades', '8-spades', '7-spades', '7-hearts', 'K-hearts', 'K-clubs'], // seat 2 (3rd)
    ['J-spades', 'J-diamonds', '8-diamonds', '9-clubs', '8-hearts', 'K-spades'], // seat 3 (4th)
    ['J-hearts', 'A-diamonds', '10-diamonds', '7-diamonds', 'A-hearts', '10-hearts'], // seat 4 (5th)
  ];
  const blind: CardId[] = ['A-clubs', '10-clubs'];
  const { players, state: initial } = setup5pCustomHand(
    hands,
    blind,
    4,
    1,
    ['A-clubs', '10-clubs'],
    (opts) => opts.find((o) => o.type === 'alone')!,
  );

  let state = applyPlayCard(initial, 0, 'A-spades');
  state = applyPlayCard(state, 1, '9-spades');

  const safety = assessAllyTrickSafety(state, 2, players[2].personality);
  assert.ok(safety);
  assert.equal(safety.safeWin, true);
  assert.equal(safety.canSchmearFail, true);

  const choice = choosePlayCard(state, 2, players[2].personality, () => 0.5);
  assert.equal(choice, '10-spades');

  const advice = getStrategicAdvice(state, 2);
  assert.ok(advice && advice.recommendedAction?.type === 'play');
  assert.equal(advice.recommendedAction.cardId, '10-spades');
  assert.equal(advice.tacticTag, 'Schmear');
});

test('Defender schmears 10 when ally leads unbeatable Q♣ even with solo Picker behind', () => {
  const hands: CardId[][] = [
    ['Q-clubs', 'K-diamonds', '9-diamonds', '8-clubs', '7-clubs', '9-hearts'], // seat 0 (lead Q♣)
    ['7-diamonds', 'K-spades', '8-spades', '8-diamonds', '9-clubs', '8-hearts'], // seat 1 (2nd)
    ['10-hearts', '7-hearts', 'K-hearts', 'K-clubs', '10-spades', '9-spades'], // seat 2 (3rd, void in trump)
    ['Q-spades', 'Q-hearts', 'Q-diamonds', 'J-clubs', 'J-spades', 'J-diamonds'], // seat 3 (4th, solo picker)
    ['J-hearts', 'A-diamonds', '10-diamonds', 'A-spades', '7-spades', 'A-hearts'], // seat 4 (5th)
  ];
  const blind: CardId[] = ['A-clubs', '10-clubs'];
  const { players, state: initial } = setup5pCustomHand(
    hands,
    blind,
    4,
    3,
    ['A-clubs', '10-clubs'],
    (opts) => opts.find((o) => o.type === 'alone')!,
  );

  let state = applyPlayCard(initial, 0, 'Q-clubs');
  state = applyPlayCard(state, 1, '7-diamonds');

  const safety = assessAllyTrickSafety(state, 2, players[2].personality);
  assert.ok(safety);
  assert.equal(safety.safeWin, true);
  assert.equal(safety.canSchmearFail, true);

  const choice = choosePlayCard(state, 2, players[2].personality, () => 0.5);
  assert.equal(getCard(choice).points, 10);

  const advice = getStrategicAdvice(state, 2);
  assert.ok(advice && advice.recommendedAction?.type === 'play');
  assert.equal(advice.tacticTag, 'Schmear');
});

test('Defender schmears 10 onto ally fail Ace when all 14 trumps are accounted for', () => {
  const all14Trumps: CardId[] = [
    'Q-clubs', 'Q-spades', 'Q-hearts', 'Q-diamonds',
    'J-clubs', 'J-spades', 'J-hearts', 'J-diamonds',
    'A-diamonds', '10-diamonds', 'K-diamonds', '9-diamonds', '8-diamonds', '7-diamonds',
  ];
  const baseHands: CardId[][] = [
    ['A-spades', '8-clubs', '7-clubs', '9-hearts', 'K-diamonds', '9-diamonds'],
    ['7-spades', 'K-spades', '9-clubs', '8-hearts', '8-diamonds', '7-diamonds'],
    ['10-spades', '8-spades', '7-hearts', 'K-clubs', 'A-diamonds', '10-diamonds'],
    ['Q-clubs', 'Q-spades', 'Q-hearts', 'Q-diamonds', 'J-clubs', 'J-spades'],
    ['J-hearts', 'J-diamonds', '9-spades', 'K-hearts', 'A-hearts', '10-hearts'],
  ];
  const { players, state: initial } = setup5pCustomHand(
    baseHands,
    ['A-clubs', '10-clubs'],
    4,
    3,
    ['A-clubs', '10-clubs'],
    (opts) => opts.find((o) => o.type === 'alone')!,
  );

  // Simulate 3 completed tricks where 12 trumps were played and seat 2 holds A♦ & 10♦ (all 14 accounted!)
  const remainingTrumpsInPrior = all14Trumps.filter((id) => id !== 'A-diamonds' && id !== '10-diamonds');
  const stateAllTrumpsOut = {
    ...initial,
    hands: [
      (['A-spades', '8-clubs', '7-clubs'] as CardId[]).map(getCard),
      (['7-spades', 'K-spades', '9-clubs'] as CardId[]).map(getCard),
      (['10-spades', '8-spades', 'A-diamonds', '10-diamonds'] as CardId[]).map(getCard),
      (['9-spades', 'K-hearts', 'A-hearts'] as CardId[]).map(getCard),
      (['10-hearts', '7-hearts', 'K-hearts'] as CardId[]).map(getCard),
    ],
    completedTricks: [
      {
        number: 1,
        leadSeat: 0,
        leadEffectiveSuit: 'trump' as const,
        plays: remainingTrumpsInPrior.slice(0, 5).map((id, i) => ({ seat: i, card: getCard(id) })),
        winnerSeat: 3,
        points: 10,
      },
      {
        number: 2,
        leadSeat: 3,
        leadEffectiveSuit: 'trump' as const,
        plays: remainingTrumpsInPrior.slice(5, 10).map((id, i) => ({ seat: i, card: getCard(id) })),
        winnerSeat: 3,
        points: 10,
      },
      {
        number: 3,
        leadSeat: 3,
        leadEffectiveSuit: 'clubs' as const,
        plays: [
          { seat: 3, card: getCard(remainingTrumpsInPrior[10]) },
          { seat: 4, card: getCard(remainingTrumpsInPrior[11]) },
          { seat: 0, card: getCard('9-hearts') },
          { seat: 1, card: getCard('8-hearts') },
          { seat: 2, card: getCard('K-clubs') },
        ],
        winnerSeat: 3,
        points: 6,
      },
    ],
    turnSeat: 0,
    currentTrick: {
      number: 4,
      leadSeat: 0,
      leadEffectiveSuit: null,
      plays: [],
      winnerSeat: null,
      points: 0,
    },
  };

  let s = applyPlayCard(stateAllTrumpsOut, 0, 'A-spades');
  s = applyPlayCard(s, 1, '7-spades');

  const safety = assessAllyTrickSafety(s, 2, players[2].personality);
  assert.ok(safety);
  assert.equal(safety.safeWin, true);

  const choice = choosePlayCard(s, 2, players[2].personality, () => 0.5);
  assert.equal(choice, '10-spades');

  const advice = getStrategicAdvice(s, 2);
  assert.equal(advice?.tacticTag, 'Schmear');
});

test('5P revealed partner game: Defender holds 10 on non-called fail Ace with Picker behind', () => {
  const hands: CardId[][] = [
    ['A-clubs', 'K-diamonds', '9-diamonds', '8-spades', '7-spades', '9-hearts'], // seat 0 (lead A♣)
    ['9-clubs', '7-clubs', 'J-diamonds', '8-diamonds', 'K-spades', '8-hearts'], // seat 1 (2nd)
    ['10-clubs', '8-clubs', '9-spades', '7-diamonds', 'K-hearts', '10-spades'], // seat 2 (3rd)
    ['Q-clubs', 'Q-spades', 'Q-hearts', 'Q-diamonds', 'J-clubs', '7-hearts'], // seat 3 (4th, picker with 7♥ hold)
    ['J-hearts', 'A-diamonds', '10-diamonds', 'J-spades', 'A-hearts', '10-hearts'], // seat 4 (5th, partner with A♥)
  ];
  const blind: CardId[] = ['A-spades', 'K-clubs'];
  const { players, state: initial } = setup5pCustomHand(
    hands,
    blind,
    4,
    3,
    ['A-spades', 'K-clubs'],
    (opts) => opts.find((o) => o.type === 'call' && o.cardId === 'A-hearts')!,
  );

  // Reveal partner before trick 2 (or simulate trick 2 after A♥ was already led)
  let state = {
    ...initial,
    partnerRevealed: true,
    calledSuitLed: true,
  };
  state = applyPlayCard(state, 0, 'A-clubs');
  state = applyPlayCard(state, 1, '9-clubs');

  const safety = assessAllyTrickSafety(state, 2, players[2].personality);
  assert.ok(safety);
  assert.equal(safety.canSchmearFail, false);
  assert.equal(safety.blockReason, 'picker-behind');

  const choice = choosePlayCard(state, 2, players[2].personality, () => 0.5);
  assert.equal(choice, '8-clubs');

  const advice = getStrategicAdvice(state, 2);
  assert.ok(advice && advice.recommendedAction?.type === 'play');
  assert.equal(advice.recommendedAction.cardId, '8-clubs');
  assert.equal(advice.tacticTag, 'Hold Schmear');
  assert.ok(/Picker hasn't played yet/i.test(advice.detail), advice.detail);
});

test('3P Sheepshead: Defender holds 10 onto ally fail Ace when Picker acts behind', () => {
  const players = createDefaultPlayers(3, 'hard');
  const hands: CardId[][] = [
    ['A-spades', '7-clubs', '8-clubs', '9-clubs', 'K-clubs', '7-hearts', '8-hearts', '9-hearts', 'K-hearts', '9-diamonds'], // seat 0 (lead)
    ['10-spades', '8-spades', '9-spades', '7-spades', 'K-spades', '10-hearts', 'A-hearts', '8-diamonds', '7-diamonds', 'K-diamonds'], // seat 1 (2nd)
    ['Q-clubs', 'Q-spades', 'Q-hearts', 'Q-diamonds', 'J-clubs', 'J-spades', 'J-hearts', 'J-diamonds', 'A-diamonds', '10-diamonds'], // seat 2 (3rd, picker)
  ];
  const blind: CardId[] = ['A-clubs', '10-clubs'];
  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, playerCount: 3, allowCracking: false },
    dealerSeat: 2, // seat 0 acts first
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  state = applyPickDecision(state, 0, false);
  state = applyPickDecision(state, 1, false);
  state = applyPickDecision(state, 2, true);
  state = applyBury(state, 2, ['A-clubs', '10-clubs']);

  state = applyPlayCard(state, 0, 'A-spades');

  const safety = assessAllyTrickSafety(state, 1, players[1].personality);
  assert.ok(safety);
  assert.equal(safety.soloPickerBehind, true);
  assert.equal(safety.canSchmearFail, false);

  const choice = choosePlayCard(state, 1, players[1].personality, () => 0.5);
  assert.equal(getCard(choice).points, 0, `Expected 0-pt card in 3P, got ${choice}`);

  const advice = getStrategicAdvice(state, 1);
  assert.equal(advice?.tacticTag, 'Hold Schmear');
});

test('Ally leads Q♠ with Q♣ unseen and solo Picker behind: holds 10 and warns about higher trump', () => {
  const hands: CardId[][] = [
    ['Q-spades', 'K-diamonds', '9-diamonds', '8-clubs', '7-clubs', '9-hearts'], // seat 0 (lead Q♠)
    ['7-diamonds', 'K-spades', '8-spades', '8-diamonds', '9-clubs', '8-hearts'], // seat 1 (2nd)
    ['10-hearts', '7-hearts', 'K-hearts', 'K-clubs', '10-spades', '9-spades'], // seat 2 (3rd, void in trump)
    ['Q-clubs', 'Q-hearts', 'Q-diamonds', 'J-clubs', 'J-spades', 'J-diamonds'], // seat 3 (4th, solo picker holds Q♣)
    ['J-hearts', 'A-diamonds', '10-diamonds', 'A-spades', '7-spades', 'A-hearts'], // seat 4 (5th)
  ];
  const blind: CardId[] = ['A-clubs', '10-clubs'];
  const { players, state: initial } = setup5pCustomHand(
    hands,
    blind,
    4,
    3,
    ['A-clubs', '10-clubs'],
    (opts) => opts.find((o) => o.type === 'alone')!,
  );

  let state = applyPlayCard(initial, 0, 'Q-spades');
  state = applyPlayCard(state, 1, '7-diamonds');

  const safety = assessAllyTrickSafety(state, 2, players[2].personality);
  assert.ok(safety);
  assert.equal(safety.canSchmearFail, false);
  assert.equal(safety.blockReason, 'solo-picker-behind');

  const choice = choosePlayCard(state, 2, players[2].personality, () => 0.5);
  assert.equal(getCard(choice).points, 0, `Expected 0-pt card, got ${choice}`);

  const advice = getStrategicAdvice(state, 2);
  assert.ok(advice && advice.recommendedAction?.type === 'play');
  assert.equal(getCard(advice.recommendedAction.cardId).points, 0);
  assert.equal(advice.tacticTag, 'Hold Schmear');
  assert.ok(/higher trump/i.test(advice.detail), advice.detail);
  assert.ok(!/void in/i.test(advice.detail), advice.detail);
});

test('Double on the Bump tightens AI picking rate and adds coach warning', () => {
  const players = createDefaultPlayers(5, 'hard');
  const balanced = makePersonality('balanced', 'hard');
  let picksStandard = 0;
  let picksBump = 0;

  for (let seed = 1; seed <= 200; seed++) {
    const stdState = startNewHand({
      players,
      rules: { ...DEFAULT_HOUSE_RULES, doubleOnTheBump: false },
      dealerSeat: 4,
      rng: createSeededRng(seed),
    });
    const bumpState = {
      ...stdState,
      rules: { ...stdState.rules, doubleOnTheBump: true },
    };
    if (decidePick(stdState, 0, balanced, () => 0.5)) picksStandard++;
    if (decidePick(bumpState, 0, balanced, () => 0.5)) picksBump++;
  }

  assert.ok(
    picksBump < picksStandard,
    `Expected fewer picks with Double on the Bump (${picksBump} vs ${picksStandard})`,
  );

  const sampleBump = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, doubleOnTheBump: true },
    dealerSeat: 4,
    rng: createSeededRng(42),
  });
  const advice = getStrategicAdvice(sampleBump, 0);
  assert.ok(advice);
  assert.ok(/Double on the Bump/i.test(advice.detail), advice.detail);
  assert.ok(advice.badges?.some((b) => b.label === 'Double on Bump'));
});

test('Simulation-calibrated chooseBury and chooseLeadCard (5P safe points vs 3P Ace protection + guaranteed-void lead guard)', () => {
  const players5 = createDefaultPlayers(5, 'hard');
  const balanced5 = makePersonality('balanced', 'hard');

  // 1. 5P screenshot hand: Bury A♣ & 10♣ (21 safe pts) beats burying 10♣ & 8♣ (10 pts)
  let s5 = startNewHand({
    players: players5,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4,
    customDeal: {
      hands: [
        (['Q-spades', 'J-spades', 'A-diamonds', '9-diamonds', '7-diamonds', '8-clubs'] as CardId[]).map(getCard),
        (['Q-clubs', 'Q-hearts', 'Q-diamonds', 'J-clubs', 'J-hearts', 'J-diamonds'] as CardId[]).map(getCard),
        (['10-diamonds', 'K-diamonds', '8-diamonds', '7-diamonds', 'K-clubs', '9-clubs'] as CardId[]).map(getCard),
        (['A-spades', '10-spades', 'K-spades', '9-spades', '8-spades', '7-spades'] as CardId[]).map(getCard),
        (['A-hearts', '10-hearts', 'K-hearts', '9-hearts', '8-hearts', '7-hearts'] as CardId[]).map(getCard),
      ],
      blind: (['A-clubs', '10-clubs'] as CardId[]).map(getCard),
    },
  });
  s5 = applyPickDecision(s5, 0, true);
  assert.deepEqual(
    new Set(chooseBury(s5, 0, balanced5, () => 0.5)),
    new Set(['A-clubs', '10-clubs']),
  );

  // 2. 5P still avoids throwing away its only callable partner suit for a blind Ace bury
  let s5Callable = startNewHand({
    players: players5,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4,
    customDeal: {
      hands: [
        (['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '10-spades', 'K-spades'] as CardId[]).map(getCard),
        (['Q-hearts', 'Q-diamonds', 'J-spades', 'J-hearts', 'J-diamonds', '10-diamonds'] as CardId[]).map(getCard),
        (['K-diamonds', '9-diamonds', '8-diamonds', '7-diamonds', 'A-spades', '9-spades'] as CardId[]).map(getCard),
        (['8-spades', '7-spades', 'A-hearts', '10-hearts', 'K-hearts', '9-hearts'] as CardId[]).map(getCard),
        (['8-hearts', '7-hearts', '10-clubs', 'K-clubs', '9-clubs', '8-clubs'] as CardId[]).map(getCard),
      ],
      blind: (['A-clubs', '7-clubs'] as CardId[]).map(getCard),
    },
  });
  s5Callable = applyPickDecision(s5Callable, 0, true);
  // Voiding Spades (10♠ & K♠) + keeping clean 7♣? Wait: holds A♣ so Clubs isn't callable —
  // Burying 10♠ & K♠ preserves NO partner suit? Wait: Clubs has A♣, so Spades is the callable suit.
  // So burying A♣ & 10♠ would kill Spades too? No, K♠ stays. Test voiding vs preserving:
  // Specifically: keeping K♠ (no A♠) keeps Spades callable (35+32 saved vs 52.5 = no forced solo!).
  const callBury = chooseBury(s5Callable, 0, balanced5, () => 0.5);
  assert.ok(
    callBury.includes('A-clubs') && callBury.includes('10-spades'),
    `Expected burying A♣ & 10♠ to preserve K♠ as callable hold, got ${callBury.join(', ')}`,
  );

  // 3. 3P Sheepshead still protects a fail Ace when low cards remain in that suit
  const players3 = createDefaultPlayers(3, 'hard');
  const balanced3 = makePersonality('balanced', 'hard');
  let s3 = startNewHand({
    players: players3,
    rules: { ...DEFAULT_HOUSE_RULES, playerCount: 3, allowCracking: false },
    dealerSeat: 2,
    customDeal: {
      hands: [
        (['Q-clubs', 'Q-spades', 'J-clubs', 'J-spades', 'A-diamonds', '10-diamonds', 'K-diamonds', 'A-clubs', '10-clubs', '8-clubs'] as CardId[]).map(getCard),
        (['Q-hearts', 'Q-diamonds', 'J-hearts', 'J-diamonds', '9-diamonds', '8-diamonds', 'A-spades', '10-spades', 'K-spades', '9-spades'] as CardId[]).map(getCard),
        (['7-diamonds', '8-spades', '7-spades', 'A-hearts', '10-hearts', 'K-hearts', '9-hearts', '8-hearts', '7-hearts', 'K-clubs'] as CardId[]).map(getCard),
      ],
      blind: (['9-clubs', '7-clubs'] as CardId[]).map(getCard),
    },
  });
  s3 = applyPickDecision(s3, 0, true);
  const bury3 = chooseBury(s3, 0, balanced3, () => 0.5);
  assert.ok(!bury3.includes('A-clubs'), `3P should keep A♣ when club losers remain, got ${bury3.join(', ')}`);
  assert.ok(bury3.includes('10-clubs'), `3P should bury 10♣, got ${bury3.join(', ')}`);

  // 4. chooseLeadCard skips leading fail A♣ when fewer than 4 clubs remain unseen in 5P solo
  let leadRiskState = applyBury(s5, 0, ['10-clubs', '8-clubs']);
  leadRiskState = applyCallDecision(
    leadRiskState,
    0,
    getCallableOptions(leadRiskState.hands[0], leadRiskState.rules, leadRiskState.buried)[0],
  );
  assert.equal(choosePlayCard(leadRiskState, 0, balanced5, () => 0.5), 'Q-spades');

  // 5. On Trick 1 in 5P with unrevealed partner, Picker leads low trump even while holding a safe fail Ace
  let t1PickerState = startNewHand({
    players: players5,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4,
    customDeal: {
      hands: [
        (['Q-clubs', 'J-spades', 'A-diamonds', '7-diamonds', 'A-spades', '7-clubs'] as CardId[]).map(getCard),
        (['Q-spades', 'Q-hearts', 'Q-diamonds', 'J-clubs', 'J-hearts', 'J-diamonds'] as CardId[]).map(getCard),
        (['10-diamonds', 'K-diamonds', '9-diamonds', '8-diamonds', 'A-clubs', '10-clubs'] as CardId[]).map(getCard),
        (['10-spades', 'K-spades', '9-spades', '8-spades', '7-spades', 'K-clubs'] as CardId[]).map(getCard),
        (['A-hearts', '10-hearts', 'K-hearts', '9-hearts', '8-hearts', '7-hearts'] as CardId[]).map(getCard),
      ],
      blind: (['9-clubs', '8-clubs'] as CardId[]).map(getCard),
    },
  });
  t1PickerState = applyPickDecision(t1PickerState, 0, true);
  t1PickerState = applyBury(t1PickerState, 0, ['9-clubs', '8-clubs']);
  const callClubs = getCallableOptions(t1PickerState.hands[0], t1PickerState.rules, t1PickerState.buried).find(
    (o) => o.type === 'call' && o.suit === 'clubs',
  )!;
  t1PickerState = applyCallDecision(t1PickerState, 0, callClubs);
  assert.equal(choosePlayCard(t1PickerState, 0, balanced5, () => 0.5), '7-diamonds');
});

test('Screenshot regression: Called A♥ Trick 1 — void Defender guarantees win with A♦', () => {
  const players = createDefaultPlayers(5, 'hard').map((p, idx) => ({
    ...p,
    name: ['You', 'Danny', 'Greta', 'Klara', 'Otto'][idx],
  }));
  // Clockwise order from dealer 2 (Klara at 3 leads): 3=Klara (7♥) -> 4=Otto (K♥) -> 0=You (void ♥) -> 1=Danny (Picker) -> 2=Greta (Partner w/ A♥)
  const hands: CardId[][] = [
    ['A-diamonds', '9-diamonds', 'K-clubs', '9-clubs', '7-clubs', '7-spades'], // You (0, void ♥)
    ['Q-clubs', 'J-hearts', '10-diamonds', '8-diamonds', '9-spades', '8-hearts'], // Danny (1, Picker, 8♥ hold)
    ['A-hearts', '9-hearts', 'Q-diamonds', 'J-diamonds', '10-spades', 'A-spades'], // Greta (2, Partner)
    ['7-hearts', 'Q-spades', 'K-spades', '8-spades', '8-clubs', '7-diamonds'], // Klara (3, Lead)
    ['K-hearts', 'Q-hearts', 'J-clubs', 'J-spades', '10-clubs', 'K-diamonds'], // Otto (4, follows K♥)
  ];
  const blind: CardId[] = ['A-clubs', '10-hearts'];

  const { state: initial } = setup5pCustomHand(
    hands,
    blind,
    2, // Klara (3) leads Trick 1
    1, // Danny (1) picks
    ['A-clubs', '10-hearts'],
    (opts) => opts.find((o) => o.type === 'call' && o.cardId === 'A-hearts')!,
  );
  // Rename seats to match screenshot
  const namedState = { ...initial, players };
  let state = applyPlayCard(namedState, 3, '7-hearts');
  state = applyPlayCard(state, 4, 'K-hearts');
  assert.equal(state.turnSeat, 0);

  const calledInfo = analyzeFirstCalledSuitTrick(state, 0);
  assert.ok(calledInfo);
  assert.equal(calledInfo.pickerSideCannotTrumpBehind, true);
  assert.equal(calledInfo.calledCardPendingBehind, true);
  assert.equal(calledInfo.trumpAlreadyPlayed, false);
  assert.equal(calledInfo.guaranteedTrickPoints, 15); // K♥(4) + A♥(11)

  // AI chooses A♦ (banks vulnerable 11-pt diamond into guaranteed trick!)
  assert.equal(choosePlayCard(state, 0, players[0].personality, () => 0.5), 'A-diamonds');

  // Advisor recommends A♦ with explicit forced called-card explanation
  const advice = getStrategicAdvice(state, 0);
  assert.ok(advice && advice.recommendedAction?.type === 'play');
  assert.equal(advice.recommendedAction.cardId, 'A-diamonds');
  assert.equal(advice.tacticTag, 'Trump Called Ace');
  assert.ok(advice.detail.includes('A♥'), advice.detail);
  assert.ok(advice.detail.includes('neither the Picker nor Partner can trump'), advice.detail);

  // Coach Review grades A♦ best, 9♦ good, 7♣ mistake
  const revAceD = evaluateHumanDecision(state, { type: 'play-card', seat: 0, cardId: 'A-diamonds' });
  const rev9D = evaluateHumanDecision(state, { type: 'play-card', seat: 0, cardId: '9-diamonds' });
  const rev7C = evaluateHumanDecision(state, { type: 'play-card', seat: 0, cardId: '7-clubs' });
  assert.equal(revAceD?.classification, 'best');
  assert.equal(revAceD?.accuracyScore, 100);
  assert.equal(rev9D?.classification, 'good');
  assert.equal(rev7C?.classification, 'mistake');
  assert.ok(rev7C?.coachComment.includes('A♥'), rev7C?.coachComment);

  // Variant hand holding Q♣ alongside A♦: burning Q♣ is graded mistake (overkill)
  const variantState = {
    ...state,
    hands: state.hands.map((h, i) =>
      i === 0 ? [getCard('Q-clubs'), ...h.filter((c) => c.id !== '7-spades')] : h,
    ),
  };
  const revQC = evaluateHumanDecision(variantState, { type: 'play-card', seat: 0, cardId: 'Q-clubs' });
  assert.equal(revQC?.classification, 'mistake');
  assert.ok(revQC?.coachComment.includes('Overkill'), revQC?.coachComment);
});

test('First lead of called suit: Defender following ducks 10♥, schmears on ally trump; Picker 4th-seat schmears', () => {
  // 1. Defender following ♥ holding 10♥, 7♥ with A♥ pending behind -> must duck 7♥; 10♥ is blunder
  // Clockwise from dealer 2: 3=Klara (9♥) -> 4=Otto (K♥) -> 0=You -> 1=Danny (Picker) -> 2=Greta (Partner w/ A♥)
  const followHands: CardId[][] = [
    ['10-hearts', '7-hearts', 'K-clubs', '9-clubs', '7-clubs', '7-spades'], // You (0, follows ♥)
    ['Q-clubs', 'J-hearts', '10-diamonds', '8-diamonds', '9-spades', '8-hearts'], // Danny (1, Picker)
    ['A-hearts', '9-diamonds', 'Q-diamonds', 'J-diamonds', '10-spades', 'A-spades'], // Greta (2, Partner)
    ['9-hearts', 'Q-spades', 'K-spades', '8-spades', '8-clubs', '7-diamonds'], // Klara (3, Lead)
    ['K-hearts', 'Q-hearts', 'J-clubs', 'J-spades', '10-clubs', 'K-diamonds'], // Otto (4)
  ];
  const { players, state: followInit } = setup5pCustomHand(
    followHands,
    ['A-clubs', 'A-diamonds'],
    2,
    1,
    ['A-clubs', 'A-diamonds'],
    (opts) => opts.find((o) => o.type === 'call' && o.cardId === 'A-hearts')!,
  );
  let fState = applyPlayCard(followInit, 3, '9-hearts');
  fState = applyPlayCard(fState, 4, 'K-hearts');
  assert.equal(fState.turnSeat, 0);

  assert.equal(choosePlayCard(fState, 0, players[0].personality, () => 0.5), '7-hearts');
  const fAdvice = getStrategicAdvice(fState, 0);
  assert.equal(fAdvice?.tacticTag, 'Duck Called Ace');
  assert.equal(
    evaluateHumanDecision(fState, { type: 'play-card', seat: 0, cardId: '10-hearts' })?.classification,
    'blunder',
  );

  // 2. When another Defender (seat 4) already trumped the first called-suit lead -> Defender schmears 10♥!
  let trumpedState = applyPlayCard(followInit, 3, '9-hearts');
  // Give seat 4 a void in hearts with K-diamonds to trump
  trumpedState = {
    ...trumpedState,
    hands: trumpedState.hands.map((h, i) =>
      i === 4 ? h.filter((c) => c.id !== 'K-hearts').concat(getCard('9-clubs')) : h,
    ),
  };
  trumpedState = applyPlayCard(trumpedState, 4, 'K-diamonds');
  assert.equal(trumpedState.turnSeat, 0);
  const safety = assessAllyTrickSafety(trumpedState, 0, players[0].personality);
  assert.ok(safety);
  assert.equal(safety.safeWin, true);
  assert.equal(safety.canSchmearFail, true);
  assert.equal(choosePlayCard(trumpedState, 0, players[0].personality, () => 0.5), '10-hearts');

  // 3. Call-10: void Defender trumping with A♦ is guaranteed win
  const call10Hands: CardId[][] = [
    ['A-diamonds', '9-diamonds', 'K-clubs', '9-clubs', '7-clubs', '7-spades'], // seat 0 (void ♥)
    ['Q-clubs', 'A-clubs', 'A-spades', 'A-hearts', 'K-hearts', '8-hearts'], // seat 1 (Picker, holds all 3 Aces)
    ['10-hearts', 'J-hearts', 'Q-diamonds', 'J-diamonds', '10-spades', '10-diamonds'], // seat 2 (Partner w/ 10♥)
    ['7-hearts', 'Q-spades', 'K-spades', '8-spades', '8-clubs', '7-diamonds'], // seat 3 (Lead)
    ['9-hearts', 'Q-hearts', 'J-clubs', 'J-spades', '10-clubs', 'K-diamonds'], // seat 4
  ];
  const { state: c10Init } = setup5pCustomHand(
    call10Hands,
    ['8-diamonds', '9-spades'],
    2,
    1,
    ['8-diamonds', '9-spades'],
    (opts) => opts.find((o) => o.type === 'call' && o.cardId === '10-hearts')!,
  );
  let c10State = applyPlayCard(c10Init, 3, '7-hearts');
  c10State = applyPlayCard(c10State, 4, '9-hearts');
  assert.equal(c10State.turnSeat, 0);
  assert.equal(choosePlayCard(c10State, 0, players[0].personality, () => 0.5), 'A-diamonds');
  const c10Advice = getStrategicAdvice(c10State, 0);
  assert.equal(c10Advice?.tacticTag, 'Trump Called 10');

  // 4. Picker holding 10♥, 7♥ on first lead of called suit:
  // - 4th seat (only Partner behind) -> schmears 10♥
  // - 2nd seat (Defenders still act behind) -> ducks 7♥
  const pPartnerLastHands: CardId[][] = [
    ['10-hearts', '7-hearts', 'Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds'], // seat 0 (Picker)
    ['A-hearts', 'Q-diamonds', 'J-hearts', 'J-diamonds', '10-spades', '10-diamonds'], // seat 1 (Partner)
    ['8-hearts', 'K-clubs', '9-clubs', '7-clubs', 'K-spades', '9-spades'], // seat 2 (Lead)
    ['9-hearts', 'J-spades', 'Q-hearts', 'K-hearts', '8-clubs', '7-diamonds'], // seat 3
    ['9-diamonds', '8-diamonds', 'K-diamonds', '8-spades', '7-spades', 'A-spades'], // seat 4
  ];
  const { state: pLastInit } = setup5pCustomHand(
    pPartnerLastHands,
    ['A-clubs', '10-clubs'],
    1,
    0,
    ['A-clubs', '10-clubs'],
    (opts) => opts.find((o) => o.type === 'call' && o.cardId === 'A-hearts')!,
  );
  // Give seat 4 a heart so no Defender trumps before Picker acts:
  let pLastState: GameState = {
    ...pLastInit,
    hands: pLastInit.hands.map((h, i) => {
      if (i === 4) return (['K-hearts', '9-diamonds', '8-diamonds', 'K-diamonds', '8-spades', '7-spades'] as CardId[]).map(getCard);
      if (i === 3) return (['9-hearts', 'J-spades', 'Q-hearts', 'A-spades', '8-clubs', '7-diamonds'] as CardId[]).map(getCard);
      return h;
    }),
  };
  pLastState = applyPlayCard(pLastState, 2, '8-hearts');
  pLastState = applyPlayCard(pLastState, 3, '9-hearts');
  pLastState = applyPlayCard(pLastState, 4, 'K-hearts');
  // Now seat 0 (Picker) is 4th to act with ONLY Partner (seat 1) holding A♥ behind!
  assert.equal(choosePlayCard(pLastState, 0, players[0].personality, () => 0.5), '10-hearts');

  // Seat 0 acting 2nd (with Defenders 3 & 4 still behind) -> ducks 7♥!
  let pEarly: GameState = {
    ...pLastInit,
    hands: pLastInit.hands.map((h, i) => {
      if (i === 4) return (['K-hearts', '9-diamonds', '8-diamonds', 'K-diamonds', '8-spades', '7-spades'] as CardId[]).map(getCard);
      if (i === 3) return (['9-hearts', 'J-spades', 'Q-hearts', 'A-spades', '8-clubs', '7-diamonds'] as CardId[]).map(getCard);
      return h;
    }),
    turnSeat: 4,
    currentTrick: { number: 1, leadSeat: 4, leadEffectiveSuit: null, plays: [], winnerSeat: null, points: 0 },
  };
  pEarly = applyPlayCard(pEarly, 4, 'K-hearts');
  assert.equal(choosePlayCard(pEarly, 0, players[0].personality, () => 0.5), '7-hearts');
});

test('Played-card awareness: boss 10, void-aware Ace lead, isBossTrump with hand, trump-void threats, and exact review comments', () => {
  const players = createDefaultPlayers(5, 'hard').map((p, idx) => ({
    ...p,
    name: ['You', 'Danny', 'Greta', 'Klara', 'Otto'][idx],
  }));

  // 1. isBossTrump respects both knownOutIds AND cards held in hand (Q♣ + Q♠ -> Q♠ is boss!)
  assert.equal(isBossTrump(getCard('Q-spades'), new Set(), [getCard('Q-clubs'), getCard('Q-spades')]), true);
  assert.equal(isBossTrump(getCard('Q-spades'), new Set(['Q-clubs']), [getCard('Q-spades')]), true);
  assert.equal(isBossTrump(getCard('Q-spades'), new Set(), [getCard('Q-spades')]), false);

  // 2. Promoted boss 10♣ (with A♣ already played & all 14 trumps out):
  //    - AI leads 10♣ when on lead; Advisor tags 'Cash Boss' and NEVER says 'bleeds opponents' or 'risks getting trumped'
  //    - Overtaking ally's 8♣ with boss 10♣ is advised as 'Win Trick' (not 'Schmear')
  const all14Trumps: CardId[] = [
    'Q-clubs', 'Q-spades', 'Q-hearts', 'Q-diamonds',
    'J-clubs', 'J-spades', 'J-hearts', 'J-diamonds',
    'A-diamonds', '10-diamonds', 'K-diamonds', '9-diamonds', '8-diamonds', '7-diamonds',
  ];
  const baseInit: GameState = {
    ...startNewHand({
      players,
      rules: { ...DEFAULT_HOUSE_RULES, allowCracking: false },
      dealerSeat: 4,
    }),
    phase: 'playing',
  };
  const bossTenLeadState: GameState = {
    ...baseInit,
    pickerSeat: 1,
    partnerSeat: 2,
    partnerRevealed: true,
    calledSuitLed: true,
    calledCard: null,
    calledPartnerCardId: null,
    buried: [getCard('A-hearts'), getCard('K-hearts')],
    hands: [
      (['10-clubs', '7-spades'] as CardId[]).map(getCard), // You (0, Defender)
      (['9-clubs', '8-spades'] as CardId[]).map(getCard), // Danny (1, Picker)
      (['K-clubs', '9-spades'] as CardId[]).map(getCard), // Greta (2, Partner)
      (['8-clubs', '7-hearts'] as CardId[]).map(getCard), // Klara (3, Defender)
      (['7-clubs', '8-hearts'] as CardId[]).map(getCard), // Otto (4, Defender)
    ],
    completedTricks: [
      {
        number: 1,
        leadSeat: 0,
        leadEffectiveSuit: 'trump',
        plays: all14Trumps.slice(0, 5).map((id, i) => ({ seat: i, card: getCard(id) })),
        winnerSeat: 0,
        points: 10,
      },
      {
        number: 2,
        leadSeat: 0,
        leadEffectiveSuit: 'trump',
        plays: all14Trumps.slice(5, 10).map((id, i) => ({ seat: i, card: getCard(id) })),
        winnerSeat: 0,
        points: 10,
      },
      {
        number: 3,
        leadSeat: 0,
        leadEffectiveSuit: 'trump',
        plays: [
          ...all14Trumps.slice(10, 14).map((id, i) => ({ seat: i, card: getCard(id) })),
          { seat: 4, card: getCard('A-clubs') },
        ],
        winnerSeat: 0,
        points: 25,
      },
    ],
    turnSeat: 0,
    currentTrick: { number: 4, leadSeat: 0, leadEffectiveSuit: null, plays: [], winnerSeat: null, points: 0 },
  };
  const bossKnowledge = getPlayedCardKnowledge(bossTenLeadState, 0);
  assert.equal(bossKnowledge.enemyTrumpsRemaining, 0);
  assert.equal(choosePlayCard(bossTenLeadState, 0, players[0].personality, () => 0.5), '10-clubs');
  const bossAdvice = getStrategicAdvice(bossTenLeadState, 0);
  assert.equal(bossAdvice?.tacticTag, 'Cash Boss');
  assert.ok(bossAdvice?.detail.includes('A♣'), bossAdvice?.detail);
  assert.ok(bossAdvice?.detail.includes('all opposing trumps already out'), bossAdvice?.detail);
  const lead7sRev = evaluateHumanDecision(bossTenLeadState, { type: 'play-card', seat: 0, cardId: '7-spades' });
  assert.ok(lead7sRev?.coachComment.includes('A♣'), lead7sRev?.coachComment);
  assert.ok(lead7sRev?.coachComment.includes('all opposing trumps already out'), lead7sRev?.coachComment);

  // Overtaking ally Klara's 8♣ with promoted boss 10♣ -> 'Win Trick' (not 'Schmear') when opponent Danny acts behind
  const overtakeBossState: GameState = {
    ...bossTenLeadState,
    hands: [
      (['10-clubs', '7-clubs'] as CardId[]).map(getCard), // You (0, Defender)
      (['9-clubs', '8-spades'] as CardId[]).map(getCard), // Danny (1, Picker behind!)
      (['K-clubs', '9-spades'] as CardId[]).map(getCard), // Greta (2, Partner behind!)
      (['8-clubs', '7-hearts'] as CardId[]).map(getCard), // Klara (3, ally led 8♣)
      (['A-spades', '8-hearts'] as CardId[]).map(getCard), // Otto (4, Defender)
    ],
    turnSeat: 0,
    currentTrick: {
      number: 4,
      leadSeat: 3,
      leadEffectiveSuit: 'clubs',
      plays: [
        { seat: 3, card: getCard('8-clubs') },
        { seat: 4, card: getCard('8-hearts') },
      ],
      winnerSeat: null,
      points: 0,
    },
  };
  const overtakeAdvice = getStrategicAdvice(overtakeBossState, 0);
  assert.equal(overtakeAdvice?.tacticTag, 'Win Trick');
  assert.ok(overtakeAdvice?.detail.includes('A♣'), overtakeAdvice?.detail);

  // 3. Void-aware Ace lead when trumps.length === 0:
  //    AI holding { A♣, 7♠ } when Picker (Danny) already showed void in Clubs leads 7♠, NOT A♣!
  const voidAceLeadState: GameState = {
    ...baseInit,
    pickerSeat: 1,
    partnerSeat: 2,
    partnerRevealed: true,
    calledSuitLed: true,
    calledCard: null,
    calledPartnerCardId: null,
    buried: [getCard('8-hearts'), getCard('9-hearts')],
    hands: [
      (['A-clubs', '7-spades'] as CardId[]).map(getCard), // You (0, Defender, 0 trumps)
      (['Q-clubs', '10-hearts'] as CardId[]).map(getCard), // Danny (1, Picker, void clubs)
      (['K-clubs', '8-spades'] as CardId[]).map(getCard), // Greta (2)
      (['9-clubs', '9-spades'] as CardId[]).map(getCard), // Klara (3)
      (['8-clubs', '10-spades'] as CardId[]).map(getCard), // Otto (4)
    ],
    completedTricks: [
      {
        number: 1,
        leadSeat: 3,
        leadEffectiveSuit: 'clubs',
        plays: [
          { seat: 3, card: getCard('7-clubs') },
          { seat: 4, card: getCard('10-clubs') },
          { seat: 0, card: getCard('Q-spades') },
          { seat: 1, card: getCard('7-diamonds') }, // Danny showed VOID in clubs!
          { seat: 2, card: getCard('8-diamonds') },
        ],
        winnerSeat: 0,
        points: 13,
      },
    ],
    turnSeat: 0,
    currentTrick: { number: 2, leadSeat: 0, leadEffectiveSuit: null, plays: [], winnerSeat: null, points: 0 },
  };
  assert.equal(choosePlayCard(voidAceLeadState, 0, players[0].personality, () => 0.5), '7-spades');
  const aceVoidRev = evaluateHumanDecision(voidAceLeadState, { type: 'play-card', seat: 0, cardId: 'A-clubs' });
  assert.ok(aceVoidRev?.coachComment.includes('Danny'), aceVoidRev?.coachComment);
  assert.ok(aceVoidRev?.coachComment.includes('void in ♣ Clubs'), aceVoidRev?.coachComment);

  // 4. Known trump void of threats behind (noThreatBehindHasTrump):
  //    Ally Klara leads A♠; Picker (Danny) already showed void in trump; only Danny acts behind -> safeWin = true!
  const noTrumpBehindState: GameState = {
    ...baseInit,
    pickerSeat: 1,
    partnerSeat: 2,
    partnerRevealed: true,
    calledSuitLed: true,
    calledCard: null,
    calledPartnerCardId: null,
    buried: [getCard('8-hearts'), getCard('9-hearts')],
    hands: [
      (['10-spades', '7-spades'] as CardId[]).map(getCard), // You (0, Defender)
      (['Q-clubs', '8-spades'] as CardId[]).map(getCard), // Danny (1, Picker behind, void trump!)
      (['9-spades', 'K-spades'] as CardId[]).map(getCard), // Greta (2, already played)
      (['A-spades', '7-clubs'] as CardId[]).map(getCard), // Klara (3, ally led A♠)
      (['8-clubs', '9-clubs'] as CardId[]).map(getCard), // Otto (4, already played)
    ],
    completedTricks: [
      {
        number: 1,
        leadSeat: 3,
        leadEffectiveSuit: 'trump',
        plays: [
          { seat: 3, card: getCard('Q-spades') },
          { seat: 4, card: getCard('7-diamonds') },
          { seat: 0, card: getCard('8-diamonds') },
          { seat: 1, card: getCard('7-hearts') }, // Danny showed VOID in trump!
          { seat: 2, card: getCard('9-diamonds') },
        ],
        winnerSeat: 3,
        points: 3,
      },
    ],
    turnSeat: 0,
    currentTrick: {
      number: 2,
      leadSeat: 2,
      leadEffectiveSuit: 'spades',
      plays: [
        { seat: 2, card: getCard('9-spades') },
        { seat: 3, card: getCard('A-spades') },
        { seat: 4, card: getCard('8-clubs') },
      ],
      winnerSeat: null,
      points: 11,
    },
  };
  const noTrumpSafety = assessAllyTrickSafety(noTrumpBehindState, 0, players[0].personality);
  assert.ok(noTrumpSafety);
  assert.equal(noTrumpSafety.safeWin, true);
  assert.equal(choosePlayCard(noTrumpBehindState, 0, players[0].personality, () => 0.5), '10-spades');
  const missedSchmearRev = evaluateHumanDecision(noTrumpBehindState, {
    type: 'play-card',
    seat: 0,
    cardId: '7-spades',
  });
  assert.ok(missedSchmearRev?.coachComment.includes('no opposing trumps left behind'), missedSchmearRev?.coachComment);

  // 5. Last-seat guaranteed diamond banking: Coach Review grades 9♦ vs A♦ as 'good' (88)
  //    and NEVER says "higher trumps behind you"!
  const lastSeatBankState: GameState = {
    ...baseInit,
    pickerSeat: 1,
    partnerSeat: 2,
    partnerRevealed: true,
    calledSuitLed: true,
    calledCard: null,
    calledPartnerCardId: null,
    hands: [
      (['A-diamonds', '9-diamonds'] as CardId[]).map(getCard), // You (0, last to act)
      (['7-spades', '8-spades'] as CardId[]).map(getCard),
      (['9-spades', 'K-spades'] as CardId[]).map(getCard),
      (['10-spades', 'A-spades'] as CardId[]).map(getCard),
      (['7-clubs', '8-clubs'] as CardId[]).map(getCard),
    ],
    turnSeat: 0,
    currentTrick: {
      number: 3,
      leadSeat: 1,
      leadEffectiveSuit: 'spades',
      plays: [
        { seat: 1, card: getCard('7-spades') },
        { seat: 2, card: getCard('A-spades') },
        { seat: 3, card: getCard('10-spades') },
        { seat: 4, card: getCard('7-clubs') },
      ],
      winnerSeat: null,
      points: 21,
    },
  };
  assert.equal(choosePlayCard(lastSeatBankState, 0, players[0].personality, () => 0.5), 'A-diamonds');
  const bankAdvice = getStrategicAdvice(lastSeatBankState, 0);
  assert.equal(bankAdvice?.tacticTag, 'Bank Diamond');
  const bankRev = evaluateHumanDecision(lastSeatBankState, { type: 'play-card', seat: 0, cardId: '9-diamonds' });
  assert.equal(bankRev?.classification, 'good');
  assert.equal(bankRev?.accuracyScore, 88);
  assert.ok(bankRev?.coachComment.includes('last to act'), bankRev?.coachComment);
  assert.ok(!/higher trumps behind you/i.test(bankRev?.coachComment ?? ''), bankRev?.coachComment);

  // 6. Unsafe ally schmear surfaces exact played-card void evidence (Klara already void in ♣ Clubs)
  const riskySchmearState: GameState = {
    ...baseInit,
    pickerSeat: 1,
    partnerSeat: 2,
    partnerRevealed: true,
    calledSuitLed: true,
    calledCard: null,
    calledPartnerCardId: null,
    hands: [
      (['10-clubs', '7-clubs'] as CardId[]).map(getCard), // You (0, Defender)
      (['Q-clubs', '8-spades'] as CardId[]).map(getCard), // Danny (1, Picker behind, void clubs!)
      (['9-clubs', 'K-spades'] as CardId[]).map(getCard), // Greta (2, Partner)
      (['A-clubs', '7-hearts'] as CardId[]).map(getCard), // Klara (3, ally winning w/ A♣)
      (['8-clubs', '9-hearts'] as CardId[]).map(getCard), // Otto (4, Defender)
    ],
    completedTricks: [
      {
        number: 1,
        leadSeat: 3,
        leadEffectiveSuit: 'clubs',
        plays: [
          { seat: 3, card: getCard('K-clubs') },
          { seat: 4, card: getCard('9-spades') },
          { seat: 0, card: getCard('7-spades') },
          { seat: 1, card: getCard('7-diamonds') }, // Danny showed VOID in clubs!
          { seat: 2, card: getCard('8-diamonds') },
        ],
        winnerSeat: 1,
        points: 4,
      },
    ],
    turnSeat: 0,
    currentTrick: {
      number: 2,
      leadSeat: 3,
      leadEffectiveSuit: 'clubs',
      plays: [
        { seat: 3, card: getCard('A-clubs') },
        { seat: 4, card: getCard('8-clubs') },
      ],
      winnerSeat: null,
      points: 11,
    },
  };
  const riskyRev = evaluateHumanDecision(riskySchmearState, {
    type: 'play-card',
    seat: 0,
    cardId: '10-clubs',
  });
  assert.equal(riskyRev?.classification, 'mistake');
  assert.ok(riskyRev?.coachComment.includes('Danny'), riskyRev?.coachComment);
  assert.ok(riskyRev?.coachComment.includes('void in ♣ Clubs'), riskyRev?.coachComment);
});

test('AI respects fail-only Card Under, prefers fewest-buried void suit, goes alone on 3Q+5T Unknown-only, and Coach Review marks Card Under accurately', () => {
  const players = createDefaultPlayers(5, 'hard');
  const hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '10-diamonds', 'A-spades'], // seat 0 (Picker, void in clubs & hearts)
    ['A-clubs', '9-clubs', '7-clubs', '8-clubs', '9-spades', '10-spades'], // seat 1 (Partner)
    ['K-spades', '8-spades', '7-spades', 'K-hearts', '8-hearts', '7-diamonds'],
    ['Q-hearts', 'J-spades', 'K-diamonds', '9-diamonds', 'A-hearts', '9-hearts'],
    ['Q-diamonds', 'J-hearts', 'J-diamonds', '8-diamonds', '10-hearts', 'K-clubs'],
  ];
  const blind: CardId[] = ['7-hearts', '10-clubs'];

  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowUnknown: true, allowCracking: false },
    dealerSeat: 4, // seat 0 leads Trick 1
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  state = applyPickDecision(state, 0, true);
  state = applyBury(state, 0, ['7-hearts', '10-clubs']);
  const callUnknownClubs = getCallableOptions(state.hands[0], state.rules, state.buried).find(
    (o) => o.type === 'call' && o.cardId === 'A-clubs' && o.isUnknown,
  );
  assert.ok(callUnknownClubs && callUnknownClubs.type === 'call');
  state = applyCallDecision(state, 0, {
    ...callUnknownClubs,
    underCardId: 'A-spades', // legal fail card!
  });

  // On Trick 1, AI Picker with Q♣/Q♠/J♣/A♦/10♦ + A♠(Card Under) bleeds trump instead of leading Card Under
  const led = choosePlayCard(state, 0, players[0].personality, () => 0.5);
  assert.notEqual(led, 'A-spades', 'AI must not lead Card Under A♠ early on Trick 1');

  // If the human Picker leads Card Under A♠, snapshot marks isCardUnder=true and not wasWinningBeforePlayer
  let underLeadState = applyPlayCard(state, 0, 'A-spades');
  const partnerAdvice = getStrategicAdvice(underLeadState, 1);
  assert.ok(partnerAdvice && partnerAdvice.recommendedAction?.type === 'play');
  assert.equal(partnerAdvice.recommendedAction.cardId, 'A-clubs');
  assert.ok(partnerAdvice.detail.includes('first lead of its suit'), partnerAdvice.detail);

  underLeadState = applyPlayCard(underLeadState, 1, 'A-clubs');
  underLeadState = applyPlayCard(underLeadState, 2, 'K-spades');
  underLeadState = applyPlayCard(underLeadState, 3, '9-hearts');
  underLeadState = applyPlayCard(underLeadState, 4, 'K-clubs');
  underLeadState = advanceAfterTrick(underLeadState);

  const snapshot = buildTrickReviewSnapshot(underLeadState, 1, null, 1);
  assert.ok(snapshot);
  assert.equal(snapshot.plays[0].isCardUnder, true);
  assert.equal(snapshot.plays[0].wasWinningBeforePlayer, false);
  assert.equal(snapshot.winnerSeat, 1);

  // Void-suit choice: when clubs has 1 buried card (10♣) and hearts has 0 buried cards, Hard AI calls A♥ (Unknown)
  const suitHands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '10-diamonds', 'A-spades'],
    ['A-clubs', '9-clubs', '7-clubs', '8-clubs', '9-spades', '10-spades'],
    ['K-spades', '8-spades', '7-spades', 'K-hearts', '8-hearts', '7-hearts'],
    ['Q-hearts', 'J-spades', 'K-diamonds', '9-diamonds', 'A-hearts', '9-hearts'],
    ['Q-diamonds', 'J-hearts', 'J-diamonds', '8-diamonds', '10-hearts', 'K-clubs'],
  ];
  const suitState = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowUnknown: true, allowCracking: false },
    dealerSeat: 4,
    customDeal: {
      hands: suitHands.map((h) => h.map(getCard)),
      blind: (['7-diamonds', '10-clubs'] as CardId[]).map(getCard),
    },
  });
  const pickedSuit = applyBury(applyPickDecision(suitState, 0, true), 0, ['7-diamonds', '10-clubs']);
  const suitCall = chooseCallOption(pickedSuit, 0, players[0].personality);
  assert.equal(suitCall.type, 'call');
  if (suitCall.type === 'call') {
    assert.equal(suitCall.cardId, 'A-hearts', 'Bot must prefer void suit with fewer buried cards');
    assert.equal(suitCall.isUnknown, true);
    assert.equal(suitCall.underCardId, 'A-spades');
  }

  // Monte Carlo (15k hands, z=15.93): 3Q+5T with only Unknown options goes Alone on Medium/Hard
  const q3t5Hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'Q-hearts', 'A-diamonds', '10-diamonds', 'A-spades'],
    ['A-clubs', '9-clubs', '7-clubs', '8-clubs', '9-spades', '10-spades'],
    ['K-spades', '8-spades', '7-spades', 'K-hearts', '8-hearts', '7-hearts'],
    ['Q-diamonds', 'J-spades', 'K-diamonds', '9-diamonds', 'A-hearts', '9-hearts'],
    ['J-clubs', 'J-hearts', 'J-diamonds', '8-diamonds', '10-hearts', 'K-clubs'],
  ];
  const q3t5State = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowUnknown: true, allowCracking: false },
    dealerSeat: 4,
    customDeal: {
      hands: q3t5Hands.map((h) => h.map(getCard)),
      blind: (['7-diamonds', '10-clubs'] as CardId[]).map(getCard),
    },
  });
  const pickedQ3T5 = applyBury(applyPickDecision(q3t5State, 0, true), 0, ['7-diamonds', '10-clubs']);
  assert.equal(chooseCallOption(pickedQ3T5, 0, players[0].personality).type, 'alone');
});

test('decideBlitz and getStrategicAdvice recommend Blitz on strong High/Low Queens hands', () => {
  const players = createDefaultPlayers(5, 'hard');
  const strongHighQ = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, blitzRule: 'both-queens' },
    dealerSeat: 4,
    customDeal: {
      hands: [
        (['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', 'A-clubs', '7-hearts'] as CardId[]).map(getCard),
        (['Q-hearts', 'Q-diamonds', 'J-spades', 'J-hearts', '9-spades', '8-hearts'] as CardId[]).map(getCard),
        (['J-diamonds', '10-diamonds', 'K-diamonds', '9-diamonds', '8-diamonds', '7-diamonds'] as CardId[]).map(getCard),
        (['10-clubs', 'K-clubs', '9-clubs', '8-clubs', '7-clubs', 'A-spades'] as CardId[]).map(getCard),
        (['10-spades', 'K-spades', '8-spades', '7-spades', 'A-hearts', '10-hearts'] as CardId[]).map(getCard),
      ],
      blind: (['K-hearts', '9-hearts'] as CardId[]).map(getCard),
    },
  });
  assert.equal(decideBlitz(strongHighQ, 0, players[0].personality), 'high-queens');
  const advice = getStrategicAdvice(strongHighQ, 0);
  assert.equal(advice?.recommendedAction?.type, 'pick');
  assert.equal(
    advice?.recommendedAction?.type === 'pick' ? advice.recommendedAction.blitz : undefined,
    'high-queens',
  );
  assert.ok(/Blitz/.test(advice?.headline ?? ''));
  assert.ok(/Q♣ Q♠/.test(advice?.headline ?? ''));

  // Low Queens with strong support -> 'low-queens'
  const afterPass0 = applyPickDecision(strongHighQ, 0, false);
  assert.equal(decideBlitz(afterPass0, 1, players[1].personality), 'low-queens');

  // With blitzRule 'none' -> undefined
  const noBlitzState = { ...strongHighQ, rules: { ...strongHighQ.rules, blitzRule: 'none' as const } };
  assert.equal(decideBlitz(noBlitzState, 0, players[0].personality), undefined);
});

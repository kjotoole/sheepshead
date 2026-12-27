import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assessAllyTrickSafety,
  chooseBury,
  chooseCallOption,
  choosePlayCard,
  createDefaultPlayers,
  decideCrack,
  decidePick,
  makePersonality,
} from '../ai';
import { getStrategicAdvice } from '../advisor';
import { createSeededRng, getCard } from '../cards';
import { evaluateHumanDecision } from '../coachReview';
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
import { CardId } from '../types';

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

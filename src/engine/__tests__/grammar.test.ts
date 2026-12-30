import assert from 'node:assert/strict';
import test from 'node:test';
import { getStrategicAdvice } from '../advisor';
import {
  chooseBury,
  chooseCallOption,
  choosePlayCard,
  createDefaultPlayers,
  decideCrack,
  decidePick,
} from '../ai';
import { createSeededRng, getCard } from '../cards';
import { evaluateHumanDecision } from '../coachReview';
import {
  conjugate,
  formatContractStatusAction,
  formatHandDealtLog,
  formatNameList,
  formatSubjectVerb,
  isSecondPerson,
  objectName,
  pluralize,
  possessiveName,
  subjectName,
  verbForCount,
} from '../grammar';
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
import { CardId, HouseRules } from '../types';

test('grammar helpers handle second-person You, third-person names, possessives, and plurals', () => {
  assert.equal(isSecondPerson('You'), true);
  assert.equal(isSecondPerson(' you '), true);
  assert.equal(isSecondPerson('Fritz'), false);
  assert.equal(isSecondPerson(undefined), false);

  assert.equal(subjectName('you'), 'You');
  assert.equal(subjectName('Fritz'), 'Fritz');
  assert.equal(subjectName('  '), 'Player');

  assert.equal(objectName('You'), 'you');
  assert.equal(objectName('Fritz'), 'Fritz');
  assert.equal(objectName(null, 'player'), 'player');

  assert.equal(possessiveName('You'), 'Your');
  assert.equal(possessiveName('You', false), 'your');
  assert.equal(possessiveName('Fritz'), "Fritz's");
  assert.equal(possessiveName('Chris'), "Chris'");

  assert.equal(conjugate('You', 'win', 'wins'), 'win');
  assert.equal(conjugate('Fritz', 'win', 'wins'), 'wins');
  assert.equal(formatSubjectVerb('You', 'win', 'wins'), 'You win');
  assert.equal(formatSubjectVerb('Fritz', 'win', 'wins'), 'Fritz wins');

  assert.equal(pluralize(0, 'trick'), '0 tricks');
  assert.equal(pluralize(1, 'trick'), '1 trick');
  assert.equal(pluralize(2, 'pt'), '2 pts');
  assert.equal(pluralize(1, 'pt'), '1 pt');

  assert.equal(verbForCount(0, 'is', 'are'), 'are');
  assert.equal(verbForCount(1, 'is', 'are'), 'is');
  assert.equal(verbForCount(4, 'is', 'are'), 'are');
  assert.equal(verbForCount(1, 'goes', 'go'), 'goes');
  assert.equal(verbForCount(2, 'goes', 'go'), 'go');

  assert.equal(formatNameList(['You'], 'object'), 'you');
  assert.equal(formatNameList(['You', 'Fritz'], 'object'), 'you and Fritz');
  assert.equal(formatNameList(['You', 'Fritz', 'Klara'], 'object'), 'you, Fritz, and Klara');

  assert.equal(
    formatHandDealtLog(3, 'Fritz', 'You'),
    'Hand #3: Fritz dealt. You act first.',
  );
  assert.equal(
    formatHandDealtLog(4, 'You', 'Klara', 2),
    'Hand #4 (2x Doubler!): You dealt. Klara acts first.',
  );

  assert.equal(formatContractStatusAction('You', 'alone'), "You're Going Alone");
  assert.equal(formatContractStatusAction('Fritz', 'alone'), 'Fritz Is Going Alone');
  assert.equal(formatContractStatusAction('You', 'burying'), "You're Burying 2 Cards");
  assert.equal(formatContractStatusAction('Fritz', 'calling'), 'Fritz Is Calling a Partner');
  assert.equal(formatContractStatusAction('You', 'picked'), 'You Picked');
});

test('rules.ts produces grammatically correct logs and score reasons for You and named bots', () => {
  const players = createDefaultPlayers(5, 'medium');
  players[1] = { ...players[1], name: 'Fritz' };

  const hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '7-hearts', '8-spades'],
    ['A-hearts', '9-hearts', '7-clubs', '8-clubs', '9-spades', '10-spades'],
    ['K-hearts', '10-hearts', 'K-clubs', '9-clubs', 'A-spades', 'K-spades'],
    ['Q-hearts', 'J-spades', '10-diamonds', 'K-diamonds', '8-hearts', 'A-clubs'],
    ['Q-diamonds', 'J-hearts', 'J-diamonds', '9-diamonds', '8-diamonds', '10-clubs'],
  ];
  const blind: CardId[] = ['7-diamonds', '7-spades'];

  // Hand where Fritz (seat 1) deals and Tim (seat 2) acts first
  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowCracking: true },
    dealerSeat: 1,
    handNumber: 3,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  assert.equal(state.actionLog[0].text, 'Hand #3: Fritz dealt. Tim acts first.');

  // Seat 2 (Tim) passes -> third-person
  state = applyPickDecision(state, 2, false);
  assert.equal(state.actionLog[state.actionLog.length - 1].text, 'Tim passes.');

  // Hand where Fritz (seat 4) deals and You (seat 0) act first
  const playersWithFritzAt4 = players.map((p, idx) =>
    idx === 4 ? { ...p, name: 'Fritz' } : p,
  );
  const fritzDealsToYou = startNewHand({
    players: playersWithFritzAt4,
    rules: { ...DEFAULT_HOUSE_RULES, allowCracking: true },
    dealerSeat: 4,
    handNumber: 3,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  assert.equal(fritzDealsToYou.actionLog[0].text, 'Hand #3: Fritz dealt. You act first.');

  // Force seat 0 ("You") to act via fresh hand with dealerSeat 4 (Fritz at seat 1)
  state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowCracking: true },
    dealerSeat: 4,
    handNumber: 3,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  assert.equal(state.actionLog[0].text, 'Hand #3: Klara dealt. You act first.');

  state = applyPickDecision(state, 0, true);
  assert.equal(state.actionLog[state.actionLog.length - 1].text, 'You pick up the blind!');

  state = applyBury(state, 0, ['7-diamonds', '7-spades']);
  assert.equal(state.actionLog[state.actionLog.length - 1].text, 'You bury 2 cards.');

  const callHearts = getCallableOptions(state.hands[0], state.rules, state.buried).find(
    (o) => o.type === 'call' && o.cardId === 'A-hearts',
  )!;
  state = applyCallDecision(state, 0, callHearts);
  assert.equal(state.actionLog[state.actionLog.length - 1].text, 'You call A♥ (Hearts).');

  // Fritz (seat 1, secret partner) cannot crack; seat 2 (defender) cracks, seat 0 ("You") recracks
  let partnerCrackThrew = false;
  try {
    applyCrackDecision(state, 1, true);
  } catch (err) {
    partnerCrackThrew = /Secret partner cannot crack/.test(String(err));
  }
  assert.equal(partnerCrackThrew, true);
  state = applyCrackDecision(state, 1, false);
  state = applyCrackDecision(state, 2, true);
  assert.equal(state.actionLog[state.actionLog.length - 1].text, `${state.players[2].name} CRACKS! Stakes doubled!`);
  state = applyCrackDecision(state, 0, true);
  assert.equal(state.actionLog[state.actionLog.length - 1].text, 'You RECRACK! Stakes are 4x!');

  // Play trick 1 where You lead Q♣ and win
  state = applyPlayCard(state, 0, 'Q-clubs');
  state = applyPlayCard(state, 1, '9-hearts');
  state = applyPlayCard(state, 2, 'K-hearts');
  state = applyPlayCard(state, 3, 'K-diamonds');
  state = applyPlayCard(state, 4, '8-diamonds');
  const trickLog = state.actionLog[state.actionLog.length - 1].text;
  assert.ok(/^Trick 1: You win with Q♣ \(\+\d+ pts?\)\.$/.test(trickLog), trickLog);
  state = advanceAfterTrick(state);

  // Trick 2: You lead 7♥ and Fritz must play A♥, revealing as Picker's partner
  state = applyPlayCard(state, 0, '7-hearts');
  state = applyPlayCard(state, 1, 'A-hearts');
  assert.ok(
    state.actionLog.some(
      (entry) => entry.text === "Fritz plays A♥ — revealed as the Picker's partner!",
    ),
  );

  // Finish remaining 5 tricks and check score reasons use lowercase "you" after "by"
  while (state.phase !== 'hand-over') {
    if (state.phase === 'trick-over') {
      state = advanceAfterTrick(state);
    } else {
      const s = state.turnSeat;
      const p = players[s].personality;
      state = applyPlayCard(state, s, choosePlayCard(state, s, p, createSeededRng(7)));
    }
  }
  assert.ok(state.lastHandResult);
  assert.ok(state.lastHandResult.reasons.includes(`Cracked by ${state.players[2].name} (2x)`));
  assert.ok(state.lastHandResult.reasons.includes('Recracked by you (2x)'));
});

test('50 simulated hands never emit awkward You grammar or nested parentheses in logs/reasons', () => {
  const players = createDefaultPlayers(5, 'medium');
  const rules: HouseRules = {
    ...DEFAULT_HOUSE_RULES,
    allowCracking: true,
    allPassRule: 'leasters',
  };

  const forbiddenPatterns: RegExp[] = [
    /\bYou (wins|picks|passes|buries|calls|plays|is|accepts|CRACKS|RECRACKS|to act|to lead)\b/,
    /\bdealt by You\b/,
    /\bwent to You\b/,
    /\bCracked by You\b/,
    /\bRecracked by You\b/,
    /\bLeaster tied between .*You\b/,
    /\(\+\d+ pts? \(\+\d+ blind pts?\)\)/,
  ];

  for (let h = 0; h < 50; h++) {
    const rng = createSeededRng(4200 + h * 131);
    let state = startNewHand({
      players,
      rules,
      dealerSeat: h % 5,
      handNumber: h + 1,
      rng,
    });

    while (state.phase !== 'hand-over') {
      const s = state.turnSeat;
      const p = players[s].personality;
      if (state.phase === 'picking') {
        state = applyPickDecision(state, s, decidePick(state, s, p, rng));
      } else if (state.phase === 'burying') {
        state = applyBury(state, s, chooseBury(state, s, p, rng));
      } else if (state.phase === 'calling') {
        state = applyCallDecision(state, s, chooseCallOption(state, s, p));
      } else if (state.phase === 'cracking') {
        state = applyCrackDecision(state, s, decideCrack(state, s, p));
      } else if (state.phase === 'playing') {
        state = applyPlayCard(state, s, choosePlayCard(state, s, p, rng));
      } else if (state.phase === 'trick-over') {
        state = advanceAfterTrick(state);
      }
    }

    for (const entry of state.actionLog) {
      for (const pattern of forbiddenPatterns) {
        assert.ok(
          !pattern.test(entry.text),
          `Forbidden grammar in log "${entry.text}" (matched ${pattern})`,
        );
      }
    }
    for (const reason of state.lastHandResult?.reasons ?? []) {
      for (const pattern of forbiddenPatterns) {
        assert.ok(
          !pattern.test(reason),
          `Forbidden grammar in reason "${reason}" (matched ${pattern})`,
        );
      }
    }
  }
});

test('advisor Call-10 copy, 0-point trick win copy, and coachReview negative ptsLoss guard', () => {
  const players = createDefaultPlayers(5, 'hard');
  // Seat 0 holds all 3 fail Aces, no 10s, and low fail cards to force Call-10
  const hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'A-clubs', 'A-spades', 'A-hearts', '7-clubs'],
    ['10-clubs', '9-clubs', '8-clubs', 'J-clubs', '7-spades', '8-spades'],
    ['10-spades', '9-spades', 'K-spades', 'Q-hearts', '7-hearts', '8-hearts'],
    ['10-hearts', '9-hearts', 'K-hearts', 'Q-diamonds', 'J-spades', '9-diamonds'],
    ['J-hearts', 'J-diamonds', 'A-diamonds', '10-diamonds', 'K-diamonds', '8-diamonds'],
  ];
  const blind: CardId[] = ['K-clubs', '7-diamonds'];

  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowCallTen: true },
    dealerSeat: 4,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  state = applyPickDecision(state, 0, true);
  state = applyBury(state, 0, ['K-clubs', '7-diamonds']);

  const callAdvice = getStrategicAdvice(state, 0);
  assert.ok(callAdvice);
  if (callAdvice.recommendedAction?.type === 'call') {
    const opt = callAdvice.recommendedAction.option;
    assert.equal(opt.type, 'call');
    if (opt.type === 'call') {
      assert.equal(opt.rank, '10');
    }
    assert.ok(callAdvice.detail.includes('strong fail 10'));
    assert.ok(!callAdvice.detail.includes('strong fail Ace'));
  }

  // Test Coach Review burying trump when ptsLoss <= 0 (burying 0-pt 7-diamonds & Q-clubs vs 0-pt K-clubs?)
  // Burying Q-clubs + K-clubs gives 7 pts while optimal bury K-clubs + 7-diamonds gives 4 pts (ptsLoss < 0!)
  const trumpBuryReview = evaluateHumanDecision(state, {
    type: 'bury',
    seat: 0,
    cardIds: ['A-clubs', '7-diamonds'],
  });
  assert.ok(trumpBuryReview);
  assert.ok(!trumpBuryReview.coachComment.includes('left -'));

  // Test 0-point trick win advice copy (seat 1 plays 7-spades, seat 2 wins with 9-spades -> 0 pts)
  const callTenOpt = getCallableOptions(state.hands[0], state.rules, state.buried).find(
    (o) => o.type === 'call',
  )!;
  let playState = applyCallDecision(state, 0, callTenOpt);
  playState = {
    ...playState,
    turnSeat: 1,
    currentTrick: {
      number: 1,
      leadSeat: 1,
      leadEffectiveSuit: 'spades',
      plays: [{ seat: 1, card: getCard('7-spades') }],
      winnerSeat: null,
      points: 0,
    },
  };
  const winZeroAdvice = getStrategicAdvice(playState, 2);
  if (winZeroAdvice?.tacticTag === 'Win Trick') {
    assert.ok(!winZeroAdvice.detail.includes('capture 0 points'));
  }
});

test('coachReview ducking advice calls out risked points, threats behind, and is/are agreement', () => {
  const players = createDefaultPlayers(5, 'hard');
  const hands: CardId[][] = [
    ['Q-spades', 'Q-hearts', 'Q-diamonds', '10-diamonds', '9-spades'],
    ['J-clubs', 'A-hearts', '8-hearts', '7-hearts', '10-spades'],
    ['K-hearts', '9-hearts', 'J-hearts', '8-spades', '7-spades'],
    ['A-diamonds', 'J-spades', 'K-spades', '9-clubs', '8-clubs'],
    ['J-diamonds', 'A-clubs', '10-clubs', 'K-clubs', '7-clubs'],
  ];
  const base = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES },
    dealerSeat: 4,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: (['7-diamonds', '8-diamonds'] as CardId[]).map(getCard),
    },
  });
  const state: typeof base = {
    ...base,
    phase: 'playing',
    pickerSeat: 0,
    partnerSeat: 1,
    goingAlone: false,
    partnerRevealed: false,
    calledCard: { cardId: 'A-clubs', suit: 'clubs', rank: 'A' },
    calledSuitLed: true,
    turnSeat: 0,
    currentTrick: {
      number: 2,
      leadSeat: 2,
      leadEffectiveSuit: 'hearts',
      plays: [
        { seat: 2, card: getCard('K-hearts') },
        { seat: 3, card: getCard('9-hearts') },
      ],
      winnerSeat: null,
      points: 4,
    },
    completedTricks: [
      {
        number: 1,
        leadSeat: 0,
        leadEffectiveSuit: 'clubs',
        plays: [
          { seat: 0, card: getCard('Q-clubs') },
          { seat: 1, card: getCard('10-clubs') },
          { seat: 2, card: getCard('J-clubs') },
          { seat: 3, card: getCard('9-clubs') },
          { seat: 4, card: getCard('7-clubs') },
        ],
        winnerSeat: 0,
        points: 15,
      },
    ],
  };

  // Verify the coach's recommendation on this state and assert the explanation copy directly
  const advice = getStrategicAdvice(state, 0);
  assert.ok(advice?.recommendedAction);
  assert.deepEqual(advice.recommendedAction, { type: 'play', cardId: '9-spades' });
  const review = evaluateHumanDecision(state, {
    type: 'play-card',
    seat: 0,
    cardId: '10-diamonds',
  });
  assert.ok(review);
  assert.ok(/4 pts are on the table/.test(review.coachComment), review.coachComment);
  assert.ok(!review.coachComment.includes('4 pts is on the table'), review.coachComment);
  assert.ok(
    /risks 10 pts of your own with opponents still behind you/.test(review.coachComment),
    review.coachComment,
  );
  assert.ok(
    /protects 10♦ for a trick you control/.test(review.coachComment),
    review.coachComment,
  );
  assert.ok(!review.coachComment.includes('winning a small one'), review.coachComment);
});

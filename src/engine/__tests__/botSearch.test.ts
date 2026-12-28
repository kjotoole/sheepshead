import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultPlayers, makePersonality } from '../ai';
import {
  CARD_ID_TO_IDX,
  chooseBotBury,
  chooseBotCallOption,
  chooseBotCrack,
  chooseBotPick,
  chooseBotPlayCard,
  getLegalMask,
  IDX_TO_CARD_ID,
  solveDoubleDummy,
} from '../botSearch';
import { createSeededRng, getCard } from '../cards';
import {
  CFR_CRACK_EV,
  CFR_PICK_EV,
  CFR_SOLO_EV,
  lookupCfrCrack,
  lookupCfrPick,
  lookupCfrSolo,
} from '../cfrTables';
import {
  advanceAfterTrick,
  applyBury,
  applyCallDecision,
  applyCrackDecision,
  applyPickDecision,
  applyPlayCard,
  DEFAULT_HOUSE_RULES,
  getLegalPlays,
  startNewHand,
} from '../rules';
import type { Card, CardId, EffectiveSuit } from '../types';

const SUIT_TO_IDX: Record<EffectiveSuit, number> = {
  trump: 0,
  clubs: 1,
  spades: 2,
  hearts: 3,
};

function cardsToMask(cards: readonly Card[]): number {
  let m = 0;
  for (const c of cards) m |= 1 << CARD_ID_TO_IDX[c.id];
  return m;
}

function maskToIds(mask: number): CardId[] {
  const out: CardId[] = [];
  for (let i = 0; i < 32; i++) {
    if ((mask & (1 << i)) !== 0) out.push(IDX_TO_CARD_ID[i]);
  }
  return out;
}

test('getLegalMask matches getLegalPlays bit-for-bit across 5P CA, J♦, Unknown, 3P & Leasters', () => {
  const configs = [
    { ...DEFAULT_HOUSE_RULES, playerCount: 5 as const, partnerRule: 'called-ace' as const, allowCallTen: true, allowUnknown: true, allowCracking: true },
    { ...DEFAULT_HOUSE_RULES, playerCount: 5 as const, partnerRule: 'jack-of-diamonds' as const, allowCracking: true },
    { ...DEFAULT_HOUSE_RULES, playerCount: 3 as const, allowCracking: true },
  ];

  const rng = createSeededRng(777);
  let checkedStates = 0;

  for (const rules of configs) {
    const players = createDefaultPlayers(rules.playerCount, 'hard');
    const pers = makePersonality('balanced', 'hard');

    for (let h = 0; h < 25; h++) {
      let state = startNewHand({
        players,
        rules,
        dealerSeat: h % rules.playerCount,
        handNumber: h + 1,
        rng,
      });

      while (state.phase !== 'hand-over') {
        const s = state.turnSeat;
        if (state.phase === 'picking') {
          state = applyPickDecision(state, s, chooseBotPick(state, s, pers, rng));
        } else if (state.phase === 'burying') {
          state = applyBury(state, s, chooseBotBury(state, s, pers, rng, { profile: 'fast' }));
        } else if (state.phase === 'calling') {
          state = applyCallDecision(state, s, chooseBotCallOption(state, s, pers, rng, { profile: 'fast' }));
        } else if (state.phase === 'cracking') {
          state = applyCrackDecision(state, s, chooseBotCrack(state, s, pers, rng));
        } else if (state.phase === 'playing') {
          const refLegal = getLegalPlays(state, s).map((c) => c.id).sort();
          const called = !state.goingAlone && !state.isLeaster ? state.calledCard : null;
          const isLeading = state.currentTrick.plays.length === 0;
          const leadSuit =
            !isLeading && state.currentTrick.leadEffectiveSuit
              ? SUIT_TO_IDX[state.currentTrick.leadEffectiveSuit]
              : -1;
          const mask = getLegalMask(
            cardsToMask(state.hands[s]),
            s,
            leadSuit,
            isLeading,
            called ? SUIT_TO_IDX[called.suit] : -1,
            called ? CARD_ID_TO_IDX[called.cardId] : -1,
            state.calledSuitLed,
            Boolean(called?.isUnknown),
            called?.isUnknown && called.underCardId ? CARD_ID_TO_IDX[called.underCardId] : -1,
            state.pickerSeat ?? -1,
            state.partnerSeat ?? -1,
            state.goingAlone,
            state.isLeaster,
          );
          const bitLegal = maskToIds(mask).sort();
          assert.deepEqual(
            bitLegal,
            refLegal,
            `Mismatch in mode=${rules.playerCount}p/${rules.partnerRule} hand=${h} trick=${state.currentTrick.number} seat=${s}`,
          );
          checkedStates++;
          const playId = refLegal[Math.floor(rng() * refLegal.length)];
          state = applyPlayCard(state, s, playId);
        } else if (state.phase === 'trick-over') {
          state = advanceAfterTrick(state);
        }
      }
    }
  }

  assert.ok(checkedStates > 1000, `Expected >1000 checked states, got ${checkedStates}`);
});

test('CFR+ tables are populated, bounded, and monotonic', () => {
  assert.ok(Object.keys(CFR_PICK_EV).length > 50);
  assert.ok(Object.keys(CFR_SOLO_EV).length > 10);
  assert.ok(Object.keys(CFR_CRACK_EV).length > 10);

  for (const [, tuple] of Object.entries(CFR_PICK_EV)) {
    const [prob, , samples] = tuple;
    assert.ok(prob >= 0 && prob <= 1, `Invalid pick prob ${prob}`);
    assert.ok(samples > 0);
  }
  for (const [, tuple] of Object.entries(CFR_SOLO_EV)) {
    const [prob, , samples] = tuple;
    assert.ok(prob >= 0 && prob <= 1, `Invalid solo prob ${prob}`);
    assert.ok(samples > 0);
  }
  for (const [, tuple] of Object.entries(CFR_CRACK_EV)) {
    const [prob, , samples] = tuple;
    assert.ok(prob >= 0 && prob <= 1, `Invalid crack prob ${prob}`);
    assert.ok(samples > 0);
  }

  // Strong hands should have higher pick EV than weak hands in 5P Called Ace
  const weakPick = lookupCfrPick('5p-ca', 0, 35);
  const strongPick = lookupCfrPick('5p-ca', 0, 80);
  assert.ok(weakPick && strongPick);
  assert.ok(strongPick.evDiff > weakPick.evDiff);

  // Monster solo hand (3Q + Q♣ + 5T) should be better alone than weak 2Q+4T
  const strongSolo = lookupCfrSolo('5p-ca', 3, true, 5);
  const weakSolo = lookupCfrSolo('5p-ca', 2, false, 4);
  if (strongSolo && weakSolo) {
    assert.ok(strongSolo.evDiff > weakSolo.evDiff);
  }

  // Strong crack hand (3Q + 5T) should be better than borderline (2Q + 4T)
  const strongCrack = lookupCfrCrack('5p-ca', false, 3, true, 5);
  const weakCrack = lookupCfrCrack('5p-ca', false, 2, false, 4);
  if (strongCrack && weakCrack) {
    assert.ok(strongCrack.evDiff > weakCrack.evDiff);
  }
});

test('solveDoubleDummy solves a 2-trick endgame accurately and returns a legal card', () => {
  const players = createDefaultPlayers(5, 'hard');
  const baseState = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, playerCount: 5, allowCracking: false },
    dealerSeat: 4,
    rng: createSeededRng(42),
  });

  // Construct a clean 2-trick endgame where Picker (seat 0) leads to clinch 61+
  const endgame = {
    ...baseState,
    phase: 'playing' as const,
    pickerSeat: 0,
    partnerSeat: 1,
    partnerRevealed: true,
    goingAlone: false,
    isLeaster: false,
    calledSuitLed: true,
    buried: [getCard('A-clubs'), getCard('10-clubs')], // 21 pts
    hands: [
      [getCard('Q-clubs'), getCard('7-hearts')],
      [getCard('A-diamonds'), getCard('8-hearts')],
      [getCard('Q-spades'), getCard('10-spades')],
      [getCard('Q-hearts'), getCard('K-spades')],
      [getCard('Q-diamonds'), getCard('9-spades')],
    ],
    trickPoints: [20, 14, 20, 10, 0], // Picker side = 21 + 20 + 14 = 55 pts (needs 6+ more to win!)
    trickCounts: [2, 1, 1, 0, 0],
    turnSeat: 0,
    currentTrick: {
      number: 5,
      leadSeat: 0,
      leadEffectiveSuit: null,
      plays: [],
      winnerSeat: null,
      points: 0,
    },
  };

  const res = solveDoubleDummy(endgame, 0, { nodeLimit: 5000 });
  assert.ok(res.exact);
  assert.equal(res.bestCardId, 'Q-clubs', 'Leading Q♣ captures the 10♦/Q points to win >= 61');
});

test('chooseBotPlayCard is strictly imperfect-information (swapping hidden opponent cards cannot change choice)', () => {
  const players = createDefaultPlayers(5, 'hard');
  const rng = createSeededRng(999);
  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, playerCount: 5, allowCracking: false },
    dealerSeat: 4,
    rng,
  });

  state = applyPickDecision(state, 0, true);
  state = applyBury(state, 0, [state.hands[0][6].id, state.hands[0][7].id]);
  if (state.phase === 'calling') {
    state = applyCallDecision(state, 0, chooseBotCallOption(state, 0, players[0].personality, rng, { profile: 'fast' }));
  }

  // Advance to trick 2, seat 0 to play
  let s = state;
  while (s.phase === 'playing' && s.currentTrick.plays.length < 2) {
    const leg = getLegalPlays(s, s.turnSeat);
    s = applyPlayCard(s, s.turnSeat, leg[0].id);
  }

  const viewer = s.turnSeat;
  const otherA = (viewer + 1) % 5;
  const otherB = (viewer + 2) % 5;
  const swappedHands = s.hands.map((h) => [...h]);
  const tmp = swappedHands[otherA][0];
  swappedHands[otherA][0] = swappedHands[otherB][0];
  swappedHands[otherB][0] = tmp;

  const swappedState = { ...s, hands: swappedHands };
  const pick1 = chooseBotPlayCard(s, viewer, players[viewer].personality, undefined, { profile: 'fast' });
  const pick2 = chooseBotPlayCard(swappedState, viewer, players[viewer].personality, undefined, { profile: 'fast' });
  assert.equal(pick1, pick2, 'Bot decision must never depend on hidden opponent cards');
});

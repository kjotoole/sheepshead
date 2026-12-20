import assert from 'node:assert/strict';
import test from 'node:test';
import { choosePlayCard, decideCrack, makePersonality } from '../ai';
import {
  countEventQuotes,
  countUniqueBankQuotes,
  ExtendedBanterEvent,
  getBankBanterLine,
} from '../banterBank';
import { BOT_CATALOG, getBotBanterLine, getBotById } from '../bots';
import { getCard } from '../cards';
import {
  adaptPersonalityToPlayer,
  analyzePlayerStyle,
  commitHandToPlayerMemory,
  createEmptyHandObservation,
  createEmptyPlayerMemory,
  isStrongMauerHand,
  recordPickDecisionObservation,
  sanitizePlayerStyleMemory,
} from '../playerMemory';
import { DEFAULT_HOUSE_RULES, startNewHand } from '../rules';
import { validatePersistedSettings } from '../settingsValidation';
import { GameState } from '../types';

test('banter bank generates 7,000+ unique, clean, simulation-grounded quotes', () => {
  const total = countUniqueBankQuotes();
  assert.ok(total >= 7000, `Expected >= 7,000 unique quotes, got ${total}`);

  const events: ExtendedBanterEvent[] = [
    'greeting',
    'pick',
    'pass',
    'alone',
    'crack',
    'reveal',
    'winTrick',
    'winHand',
    'loseHand',
    'schmear',
    'mauerCallout',
    'styleCallout',
    'strategyTip',
  ];

  for (const ev of events) {
    assert.ok(countEventQuotes(ev) >= 350, `Expected >= 350 quotes for ${ev}`);
    const seen = new Set<string>();
    for (let i = 0; i < 60; i++) {
      const line = getBankBanterLine(ev, i, { tier: 'bar', archetype: 'mauerer' });
      assert.ok(line.length >= 12, `Quote too short: "${line}"`);
      assert.ok(!line.includes('{') && !line.includes('}'), `Unfilled token in: "${line}"`);
      assert.ok(!line.includes('  '), `Double space in: "${line}"`);
      assert.ok(!line.includes('— '), `Space after em-dash in: "${line}"`);
      seen.add(line);
    }
    assert.ok(seen.size >= 40, `Expected high diversity for ${ev}, got ${seen.size}/60`);
  }

  const mauerLine = getBankBanterLine('mauerCallout', 0, {
    highlight: 'mauer-partner-win',
  });
  assert.ok(/mauer|sandbag/i.test(mauerLine), `Expected mauer/sandbag callout, got: "${mauerLine}"`);
});

test('Liesl adaptive bot is registered in BOT_CATALOG with unique avatar and banter', () => {
  const liesl = getBotById('liesl');
  assert.ok(liesl);
  assert.equal(liesl.isAdaptive, true);
  assert.equal(liesl.avatarId, 'bot-liesl');
  assert.ok(BOT_CATALOG.length === 11);

  const line = getBotBanterLine(
    {
      seat: 1,
      name: liesl.name,
      isHuman: false,
      avatar: liesl.legacySymbol,
      botId: liesl.id,
      personality: liesl.personality,
    },
    'mauerCallout',
    0,
    { archetype: 'mauerer', highlight: 'mauer-partner-win' },
  );
  assert.ok(line && line.length > 10);
});

test('playerMemory detects Mauerer partner wins and adapts bot personalities appropriately', () => {
  const mauerHand = [
    getCard('Q-clubs'),
    getCard('Q-spades'),
    getCard('J-hearts'),
    getCard('A-diamonds'),
    getCard('A-clubs'),
    getCard('7-hearts'),
  ];
  const check = isStrongMauerHand(mauerHand, 5);
  assert.equal(check.isMauer, true);

  const players = Array.from({ length: 5 }, (_, seat) => ({
    seat,
    name: seat === 0 ? 'You' : `Bot-${seat}`,
    isHuman: seat === 0,
    avatar: '★',
    personality: makePersonality('balanced', 'hard'),
  }));
  const stateBefore = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4,
    handNumber: 1,
    scores: [0, 0, 0, 0, 0],
  });
  stateBefore.hands[0] = mauerHand;

  let obs = createEmptyHandObservation(0);
  obs = recordPickDecisionObservation(obs, stateBefore, false);
  assert.equal(obs.passedStrongHand, true);

  const endState: GameState = {
    ...stateBefore,
    phase: 'hand-over',
    pickerSeat: 2,
    partnerSeat: 0,
    goingAlone: false,
    partnerRevealed: true,
    lastHandResult: {
      isLeaster: false,
      isDoublerRedeal: false,
      pickerWon: true,
      pickerPoints: 72,
      defenderPoints: 48,
      buryPoints: 14,
      pickerTricks: 4,
      defenderTricks: 2,
      multiplier: 1,
      reasons: ['Picker side won'],
      seatDeltas: [1, -1, 2, -1, -1],
      leasterWinnerSeats: [],
      leasterSeatPoints: [],
      leasterSeatTricks: [],
    },
  };

  const { next, highlight } = commitHandToPlayerMemory(createEmptyPlayerMemory(), obs, endState);
  assert.equal(highlight, 'mauer-partner-win');
  assert.equal(next.mauerWinsAsPartner, 1);
  assert.equal(next.passStrongCount, 1);

  const analysis = analyzePlayerStyle(next);
  assert.equal(analysis.primary, 'mauerer');
  assert.ok(analysis.deltas.riskAppetite < 0);
  assert.ok(analysis.deltas.goAloneTendency < 0);

  const base = makePersonality('balanced', 'hard');
  const adaptive = adaptPersonalityToPlayer(base, next, { isAdaptive: true });
  const regularHard = adaptPersonalityToPlayer(base, next, { isAdaptive: false });
  const regularEasy = adaptPersonalityToPlayer(
    makePersonality('balanced', 'easy'),
    next,
    { isAdaptive: false },
  );

  // Adaptive bot adjusts strongest against Mauerer
  assert.ok(adaptive.goAloneTendency < regularHard.goAloneTendency);
  assert.ok(regularHard.goAloneTendency <= base.goAloneTendency);
  assert.ok(adaptive.riskAppetite <= regularHard.riskAppetite);
  assert.ok(Math.abs(adaptive.goAloneTendency - base.goAloneTendency) > Math.abs(regularEasy.goAloneTendency - base.goAloneTendency));
});

test('sanitizePlayerStyleMemory and validatePersistedSettings harden tampered memory', () => {
  const clean = sanitizePlayerStyleMemory({
    handsObserved: -5,
    mauerWinsAsPartner: 3.9,
    passStrongCount: 'bad',
    lastHandHighlight: 'not-real',
    cracks: Infinity,
  });
  assert.equal(clean.handsObserved, 0);
  assert.equal(clean.mauerWinsAsPartner, 3);
  assert.equal(clean.passStrongCount, 0);
  assert.equal(clean.lastHandHighlight, null);
  assert.equal(clean.cracks, 0);

  const validated = validatePersistedSettings({
    playerMemory: { handsObserved: 12, mauerWinsAsPartner: 2, lastHandHighlight: 'mauer-partner-win' },
  });
  assert.ok(validated);
  assert.equal(validated.playerMemory.handsObserved, 12);
  assert.equal(validated.playerMemory.mauerWinsAsPartner, 2);
  assert.equal(validated.playerMemory.lastHandHighlight, 'mauer-partner-win');
});

test('simulation-calibrated crack/recrack and opening low-trump picker lead hold', () => {
  const players = Array.from({ length: 5 }, (_, seat) => ({
    seat,
    name: `P-${seat}`,
    isHuman: false,
    avatar: 'B',
    personality: makePersonality('balanced', 'hard'),
  }));
  const base = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowCracking: true },
    dealerSeat: 4,
    handNumber: 1,
    scores: [0, 0, 0, 0, 0],
  });

  // Defender with 2Q + 4T should crack; Picker with 2Q + 4T (no Q♣) should NOT recrack
  const twoQFourT = [
    getCard('Q-spades'),
    getCard('Q-hearts'),
    getCard('J-clubs'),
    getCard('8-diamonds'),
    getCard('9-clubs'),
    getCard('7-hearts'),
  ];
  const defCrackState: GameState = {
    ...base,
    phase: 'cracking',
    pickerSeat: 0,
    partnerSeat: 2,
    hands: base.hands.map((h, i) => (i === 1 ? twoQFourT : h)),
  };
  assert.equal(decideCrack(defCrackState, 1, makePersonality('balanced', 'hard')), true);

  const recrackState: GameState = {
    ...defCrackState,
    crackedBySeat: 1,
    hands: base.hands.map((h, i) => (i === 0 ? twoQFourT : h)),
  };
  assert.equal(decideCrack(recrackState, 0, makePersonality('balanced', 'hard')), false);

  // Picker opening lead on Trick 1 with unrevealed partner leads LOW trump (7♦) instead of Q♣
  const pickerLeadState: GameState = {
    ...base,
    phase: 'playing',
    turnSeat: 0,
    pickerSeat: 0,
    partnerSeat: 2,
    partnerRevealed: false,
    goingAlone: false,
    calledCard: { suit: 'clubs', rank: 'A', cardId: 'A-clubs' },
    calledPartnerCardId: 'A-clubs',
    hands: base.hands.map((h, i) =>
      i === 0
        ? [
            getCard('Q-clubs'),
            getCard('Q-spades'),
            getCard('J-hearts'),
            getCard('7-diamonds'),
            getCard('9-clubs'),
            getCard('8-spades'),
          ]
        : h,
    ),
  };
  assert.equal(choosePlayCard(pickerLeadState, 0, makePersonality('balanced', 'hard')), '7-diamonds');
});

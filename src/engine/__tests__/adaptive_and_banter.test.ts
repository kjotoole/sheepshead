import assert from 'node:assert/strict';
import test from 'node:test';
import { choosePlayCard, decideCrack, makePersonality } from '../ai';
import {
  countEventQuotes,
  countUniqueBankQuotes,
  ExtendedBanterEvent,
  getBankBanterLine,
} from '../banterBank';
import {
  BOT_CATALOG,
  createOnlineExpertPlayer,
  getBotBanterLine,
  getBotById,
  getOnlineExpertBotProfiles,
  pickOnlineExpertBot,
} from '../bots';
import { getCard } from '../cards';
import {
  adaptOnlineBotPersonality,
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

test('online expert bot lineup uses hard adaptive profiles with subtle bounded variation', () => {
  const experts = getOnlineExpertBotProfiles();
  assert.equal(experts.length, 5);
  const risks = new Set<number>();
  for (const bot of experts) {
    assert.equal(bot.isAdaptive, true);
    assert.equal(bot.personality.difficulty, 'hard');
    assert.ok(bot.rating >= 2100);
    risks.add(bot.personality.riskAppetite);
  }
  assert.ok(risks.size >= 4, 'Expected distinct aggression variation across expert online bots');

  const usedIds = new Set<string>();
  const usedNames = new Set<string>();
  const picked = [];
  for (let seat = 0; seat < 4; seat++) {
    const bot = pickOnlineExpertBot(seat, usedIds, usedNames, 'ROOM123456');
    usedIds.add(bot.id);
    usedNames.add(bot.name.toLowerCase());
    const cfg = createOnlineExpertPlayer(seat, bot, 'ROOM123456');
    assert.equal(cfg.personality.difficulty, 'hard');
    assert.ok(cfg.personality.riskAppetite >= 36 && cfg.personality.riskAppetite <= 78);
    assert.ok(cfg.personality.goAloneTendency >= 26 && cfg.personality.goAloneTendency <= 72);
    assert.ok(cfg.personality.schmearAggression >= 42 && cfg.personality.schmearAggression <= 80);
    assert.ok(cfg.personality.trumpAggression >= 44 && cfg.personality.trumpAggression <= 80);
    picked.push(cfg);
  }
  assert.equal(new Set(picked.map((p) => p.botId)).size, 4);
});

test('adaptOnlineBotPersonality targets the specific human opponent per phase and stays hard', () => {
  const players = [
    { seat: 0, name: 'MauerAlice', isHuman: true, avatar: 'H', personality: makePersonality('balanced', 'medium') },
    { seat: 1, name: 'LooseBob', isHuman: true, avatar: 'H', personality: makePersonality('balanced', 'medium') },
    { seat: 2, name: 'Bot2', isHuman: false, avatar: 'B', personality: makePersonality('balanced', 'hard') },
    { seat: 3, name: 'Bot3', isHuman: false, avatar: 'B', personality: makePersonality('balanced', 'hard') },
    { seat: 4, name: 'Bot4', isHuman: false, avatar: 'B', personality: makePersonality('balanced', 'hard') },
  ];
  const baseState = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowCracking: true },
    dealerSeat: 4,
    handNumber: 1,
    scores: [0, 0, 0, 0, 0],
  });

  const mauerMemory = {
    ...createEmptyPlayerMemory(),
    handsObserved: 8,
    passStrongCount: 3,
    mauerWinsAsPartner: 2,
  };
  const looseMemory = {
    ...createEmptyPlayerMemory(),
    handsObserved: 8,
    pickOpportunities: 8,
    picks: 6,
    thinPicks: 4,
  };

  const memories = { 0: mauerMemory, 1: looseMemory };
  const botBase = { ...makePersonality('balanced', 'hard'), riskAppetite: 52, goAloneTendency: 42, schmearAggression: 60, trumpAggression: 60 };

  // During cracking against MauerAlice (seat 0), bot tightens risk/alone/schmear
  const crackVsMauer = adaptOnlineBotPersonality(
    botBase,
    { ...baseState, phase: 'cracking', pickerSeat: 0 },
    2,
    memories,
  );
  // During cracking against LooseBob (seat 1), bot raises risk/trump to punish thin picks
  const crackVsLoose = adaptOnlineBotPersonality(
    botBase,
    { ...baseState, phase: 'cracking', pickerSeat: 1 },
    2,
    memories,
  );
  assert.equal(crackVsMauer.difficulty, 'hard');
  assert.equal(crackVsLoose.difficulty, 'hard');
  assert.ok(crackVsMauer.riskAppetite < botBase.riskAppetite);
  assert.ok(crackVsLoose.riskAppetite > botBase.riskAppetite);
  assert.ok(crackVsLoose.riskAppetite > crackVsMauer.riskAppetite);
  assert.ok(crackVsLoose.trumpAggression > crackVsMauer.trumpAggression);

  // During picking when MauerAlice already passed, bot respects lurking strength
  const pickAfterMauerPass = adaptOnlineBotPersonality(
    botBase,
    { ...baseState, phase: 'picking', passedSeats: [0] },
    2,
    memories,
  );
  assert.ok(pickAfterMauerPass.riskAppetite <= botBase.riskAppetite);
  assert.ok(pickAfterMauerPass.goAloneTendency < botBase.goAloneTendency);
});

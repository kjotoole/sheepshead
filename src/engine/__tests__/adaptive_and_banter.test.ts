import assert from 'node:assert/strict';
import test from 'node:test';
import { choosePlayCard, decideCrack, makePersonality } from '../ai';
import { BotBanterEvent, detectBanterCandidate } from '../banter';
import { countUniqueBankQuotes, getBankBanterLine } from '../banterBank';
import {
  BANTER_GAP_MS,
  createInitialBanterQueue,
  dismissActiveBanter,
  enqueueBanter,
  getBanterDurationMs,
  getBanterMinReadableMs,
  getNextBanterTickDelayMs,
  tickBanterQueue,
} from '../banterQueue';
import {
  BOT_CATALOG,
  createOnlineExpertPlayer,
  getBotBanterLine,
  getOnlineExpertBotProfiles,
  pickOnlineExpertBot,
  resolveBotDisplayName,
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

test('banter bank generates clean, concise, context-aware quotes without ratings or adaptive copy', () => {
  assert.ok(countUniqueBankQuotes() >= 60);

  const events: BotBanterEvent[] = [
    'greeting',
    'pick',
    'pass',
    'alone',
    'crack',
    'recrack',
    'reveal',
    'winTrick',
    'leasterOuch',
    'winHand',
    'loseHand',
    'schmear',
    'mauerCallout',
  ];

  for (const ev of events) {
    for (let i = 0; i < 12; i++) {
      const line = getBankBanterLine(ev, i, {
        style: BOT_CATALOG[i % BOT_CATALOG.length].playStyleId,
        context: {
          playerCount: 5,
          partnerRule: 'called-ace',
          speakerRole: i % 2 === 0 ? 'picker' : 'defender',
          schmearCardPoints: i % 2 === 0 ? 10 : 11,
        },
      });
      assert.ok(line.length >= 12 && line.length <= 95, `Quote length out of range: "${line}"`);
      assert.ok(!/adaptive|mirroring|rating|supper club|backyard|garage|basement/i.test(line), `Disallowed term in: "${line}"`);
      assert.ok(!line.includes('{') && !line.includes('}'), `Unfilled token in: "${line}"`);
    }
  }

  // 3P quotes never mention partner or 5-player
  for (let i = 0; i < 15; i++) {
    const pick3 = getBankBanterLine('pick', i, {
      style: BOT_CATALOG[i % BOT_CATALOG.length].playStyleId,
      context: { playerCount: 3, speakerRole: 'picker' },
    });
    assert.ok(!/partner|5-player|four/i.test(pick3), `3P pick quote wrong: "${pick3}"`);
  }

  // Defender winTrick never says "61" as if Picker side ("our side" / "closer to 61")
  for (let i = 0; i < 15; i++) {
    const defWin = getBankBanterLine('winTrick', i, {
      style: 'trump-enforcer',
      context: { speakerRole: 'defender' },
    });
    assert.ok(!/closer to 61|our side/i.test(defWin), `Defender winTrick wrong: "${defWin}"`);
  }

  // Reveal in J♦ mode never mentions "Ace"
  for (let i = 0; i < 10; i++) {
    const revJ = getBankBanterLine('reveal', i, {
      style: 'partner-first',
      context: { partnerRule: 'jack-of-diamonds', calledCardRank: 'J' },
    });
    assert.ok(!/ace/i.test(revJ), `J-diamond reveal mentioned Ace: "${revJ}"`);
  }

  // Reveal in Call-10 mode never mentions "Ace"
  for (let i = 0; i < 10; i++) {
    const rev10 = getBankBanterLine('reveal', i, {
      context: { partnerRule: 'called-ace', calledCardRank: '10' },
    });
    assert.ok(!/ace/i.test(rev10), `Call-10 reveal mentioned Ace: "${rev10}"`);
  }
});

test('detectBanterCandidate enforces recrack vs crack, confirmed-ally schmear, and Leaster rules', () => {
  const players = BOT_CATALOG.slice(0, 5).map((b, seat) => ({
    seat,
    name: b.name,
    isHuman: seat === 0,
    avatar: b.legacySymbol,
    botId: b.id,
    personality: b.personality,
  }));
  const base = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowCracking: true },
    dealerSeat: 4,
    handNumber: 1,
    scores: [0, 0, 0, 0, 0],
  });

  // Defender crack vs Picker recrack
  const defCrack = detectBanterCandidate(
    { ...base, phase: 'cracking', pickerSeat: 1, turnSeat: 2 },
    { ...base, phase: 'cracking', pickerSeat: 1, crackedBySeat: 2, turnSeat: 1 },
    { type: 'crack', seat: 2, crack: true },
  );
  assert.equal(defCrack?.event, 'crack');
  assert.equal(defCrack?.context.speakerRole, 'defender');

  const pickerRecrack = detectBanterCandidate(
    { ...base, phase: 'cracking', pickerSeat: 1, crackedBySeat: 2, turnSeat: 1 },
    { ...base, phase: 'playing', pickerSeat: 1, crackedBySeat: 2, recracked: true, turnSeat: 0 },
    { type: 'crack', seat: 1, crack: true },
  );
  assert.equal(pickerRecrack?.event, 'recrack');
  assert.equal(pickerRecrack?.context.speakerRole, 'picker');

  // Playing a 10 under an ENEMY's Q♣ must NOT trigger schmear
  const enemyTrickBefore: GameState = {
    ...base,
    phase: 'playing',
    pickerSeat: 1,
    partnerSeat: 3,
    partnerRevealed: true,
    currentTrick: {
      number: 1,
      leadSeat: 1,
      leadEffectiveSuit: 'trump',
      plays: [{ seat: 1, card: getCard('Q-clubs') }],
      winnerSeat: null,
      points: 3,
    },
  };
  const noEnemySchmear = detectBanterCandidate(
    enemyTrickBefore,
    { ...enemyTrickBefore, currentTrick: { ...enemyTrickBefore.currentTrick, plays: [...enemyTrickBefore.currentTrick.plays, { seat: 2, card: getCard('10-hearts') }], points: 13 } },
    { type: 'play-card', seat: 2, cardId: '10-hearts' },
  );
  assert.equal(noEnemySchmear, null);

  // Playing a 10 under a CONFIRMED ALLY's Q♣ DOES trigger schmear
  const allyTrickBefore: GameState = {
    ...enemyTrickBefore,
    partnerSeat: 2,
    partnerRevealed: true,
  };
  const realSchmear = detectBanterCandidate(
    allyTrickBefore,
    { ...allyTrickBefore, currentTrick: { ...allyTrickBefore.currentTrick, plays: [...allyTrickBefore.currentTrick.plays, { seat: 2, card: getCard('10-hearts') }], points: 13 } },
    { type: 'play-card', seat: 2, cardId: '10-hearts' },
  );
  assert.equal(realSchmear?.event, 'schmear');
  assert.equal(realSchmear?.context.schmearCardPoints, 10);

  // Winning a heavy trick in a Leaster emits leasterOuch, NEVER winTrick
  const leasterBefore: GameState = {
    ...base,
    phase: 'playing',
    isLeaster: true,
    currentTrick: {
      number: 2,
      leadSeat: 1,
      leadEffectiveSuit: 'hearts',
      plays: [
        { seat: 1, card: getCard('A-hearts') },
        { seat: 2, card: getCard('10-hearts') },
      ],
      winnerSeat: null,
      points: 21,
    },
  };
  const leasterAfter: GameState = {
    ...leasterBefore,
    phase: 'trick-over',
    currentTrick: { ...leasterBefore.currentTrick, winnerSeat: 1, points: 21 },
  };
  const leasterBanter = detectBanterCandidate(
    leasterBefore,
    leasterAfter,
    { type: 'play-card', seat: 3, cardId: '7-hearts' },
  );
  assert.equal(leasterBanter?.event, 'leasterOuch');
});

test('banterQueue guarantees minReadableMs before replacement, prioritizes, and drops stale quotes', () => {
  const baseState = {
    handNumber: 1,
    phase: 'picking' as const,
    currentTrick: { number: 1 },
  };

  let q = createInitialBanterQueue();
  q = enqueueBanter(q, {
    seat: 1,
    event: 'pick',
    text: 'Stepping in! Let’s chase 61.',
    handNumber: 1,
    trickNumber: 1,
    phase: 'picking',
  });
  assert.ok(q.active);
  const firstId = q.active.id;
  const minRead = getBanterMinReadableMs(q.active.text);
  assert.ok(minRead >= 2200);
  assert.ok(getBanterDurationMs(q.active.text) > minRead);

  // Higher-priority crack arrives while pick quote has only been shown 500ms -> MUST NOT overwrite!
  q = tickBanterQueue(q, 500, baseState);
  q = enqueueBanter(q, {
    seat: 2,
    event: 'crack',
    text: 'Crack! Double stakes—show us 61.',
    handNumber: 1,
    trickNumber: 1,
    phase: 'cracking',
  });
  assert.equal(q.active?.id, firstId, 'Active quote must stay readable until minReadableMs');
  assert.equal(q.pending?.event, 'crack');

  // Lower-priority winTrick arrives -> crack remains in 1-slot pending buffer
  q = enqueueBanter(q, {
    seat: 3,
    event: 'winTrick',
    text: 'Scooped!',
    handNumber: 1,
    trickNumber: 1,
    phase: 'trick-over',
  });
  assert.equal(q.pending?.event, 'crack');

  // Advance to minReadableMs -> clears active into short breathing gap
  q = tickBanterQueue(q, minRead - 500, baseState);
  assert.equal(q.active, null);
  assert.equal(q.gapRemainingMs, BANTER_GAP_MS);
  assert.equal(q.pending?.event, 'crack');
  assert.equal(getNextBanterTickDelayMs(q), BANTER_GAP_MS);

  // Advance past gap -> crack promotes cleanly
  q = tickBanterQueue(q, BANTER_GAP_MS, baseState);
  assert.equal(q.active?.event, 'crack');
  assert.equal(q.pending, null);

  // Stale pending quote dropped when hand advances
  q = enqueueBanter(q, {
    seat: 1,
    event: 'winTrick',
    text: 'Old trick win',
    handNumber: 1,
    trickNumber: 1,
    phase: 'trick-over',
  });
  q = tickBanterQueue(q, 100, { handNumber: 2, phase: 'picking', currentTrick: { number: 1 } });
  assert.equal(q.pending, null);

  // Manual dismiss clears active cleanly
  q = dismissActiveBanter(q);
  assert.equal(q.active, null);
});

test('unified 7-bot catalog serves both solo and online play at hard difficulty', () => {
  assert.equal(BOT_CATALOG.length, 7);
  const experts = getOnlineExpertBotProfiles();
  assert.equal(experts.length, 7);
  const risks = new Set<number>();
  for (const bot of experts) {
    assert.equal(bot.personality.difficulty, 'hard');
    risks.add(bot.personality.riskAppetite);
    const line = getBotBanterLine(
      {
        seat: 1,
        name: bot.name,
        isHuman: false,
        avatar: bot.legacySymbol,
        botId: bot.id,
        personality: bot.personality,
      },
      'greeting',
      0,
      { playerCount: 5 },
    );
    assert.ok(line && line.length > 8);
  }
  assert.ok(risks.size >= 6);

  const usedIds = new Set<string>();
  const usedNames = new Set<string>();
  for (let seat = 0; seat < 4; seat++) {
    const bot = pickOnlineExpertBot(seat, usedIds, usedNames, 'ROOM123456');
    const displayName = resolveBotDisplayName(bot, usedNames);
    usedIds.add(bot.id);
    usedNames.add(displayName.toLowerCase());
    const cfg = createOnlineExpertPlayer(seat, bot, 'ROOM123456');
    assert.equal(cfg.personality.difficulty, 'hard');
    assert.equal(cfg.playStyleLabel, bot.playstyleLabel);
  }
  assert.equal(usedNames.size, 4);
});

test('legacy playerMemory and sanitizePlayerStyleMemory remain valid for server compatibility', () => {
  const mauerHand = [
    getCard('Q-clubs'),
    getCard('Q-spades'),
    getCard('J-hearts'),
    getCard('A-diamonds'),
    getCard('A-clubs'),
    getCard('7-hearts'),
  ];
  assert.equal(isStrongMauerHand(mauerHand, 5).isMauer, true);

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
  assert.equal(analyzePlayerStyle(next).primary, 'mauerer');

  const adapted = adaptPersonalityToPlayer(makePersonality('balanced', 'hard'), next, { isAdaptive: true });
  assert.ok(adapted.goAloneTendency < makePersonality('balanced', 'hard').goAloneTendency);

  const onlineAdapted = adaptOnlineBotPersonality(
    makePersonality('balanced', 'hard'),
    { ...stateBefore, phase: 'cracking', pickerSeat: 0 },
    2,
    { 0: next },
  );
  assert.equal(onlineAdapted.difficulty, 'hard');

  const clean = sanitizePlayerStyleMemory({ handsObserved: -5, mauerWinsAsPartner: 3.9, lastHandHighlight: 'nope' });
  assert.equal(clean.handsObserved, 0);
  assert.equal(clean.mauerWinsAsPartner, 3);
  assert.equal(clean.lastHandHighlight, null);

  const validated = validatePersistedSettings({
    playerMemory: { handsObserved: 12, mauerWinsAsPartner: 2, lastHandHighlight: 'mauer-partner-win' },
  });
  assert.ok(validated);
  assert.equal(validated.playerMemory.handsObserved, 12);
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

test('detectBanterCandidate emits alone (not reveal/partner) when bot Picker reveals silent J♦ solo', () => {
  const players = Array.from({ length: 5 }, (_, seat) => ({
    seat,
    name: seat === 0 ? 'You' : `Bot ${seat}`,
    isHuman: seat === 0,
    avatar: '',
    personality: makePersonality('balanced', 'hard'),
  }));
  const before: GameState = {
    handNumber: 1,
    dealerSeat: 4,
    doublerMultiplier: 1,
    rules: {
      playerCount: 5,
      partnerRule: 'jack-of-diamonds',
      allPassRule: 'leasters',
      allowCracking: false,
      allowCallTen: true,
      allowUnknown: false,
      schneiderBonus: true,
      noTrickerBonus: true,
      doubleOnTheBump: false,
    },
    players,
    hands: [
      [getCard('7-hearts')],
      [getCard('J-diamonds')],
      [getCard('8-hearts')],
      [getCard('9-hearts')],
      [getCard('K-hearts')],
    ],
    blind: [],
    buried: [getCard('7-diamonds'), getCard('10-hearts')],
    phase: 'playing',
    turnSeat: 1,
    passedSeats: [],
    pickerSeat: 1,
    partnerSeat: null,
    partnerRevealed: false,
    goingAlone: true,
    isLeaster: false,
    calledCard: null,
    calledPartnerCardId: 'J-diamonds',
    calledSuitLed: false,
    crackingQueue: [],
    crackedBySeat: null,
    recracked: false,
    currentTrick: {
      number: 1,
      leadSeat: 1,
      leadEffectiveSuit: null,
      plays: [],
      winnerSeat: null,
      points: 0,
    },
    completedTricks: [],
    trickPoints: [0, 0, 0, 0, 0],
    trickCounts: [0, 0, 0, 0, 0],
    scores: [0, 0, 0, 0, 0],
    lastHandResult: null,
    actionLog: [],
  };
  const next: GameState = {
    ...before,
    partnerRevealed: true,
  };
  const candidate = detectBanterCandidate(before, next, {
    type: 'play-card',
    seat: 1,
    cardId: 'J-diamonds',
  });
  assert.ok(candidate);
  assert.equal(candidate.seat, 1);
  assert.equal(candidate.event, 'alone');
  assert.equal(candidate.context.speakerRole, 'picker');
  assert.equal(candidate.context.isForcedAlone, true);
  assert.equal(candidate.context.isGoingAlonePublic, true);
  assert.equal(candidate.context.partnerRule, 'jack-of-diamonds');
  const line = getBotBanterLine(players[1], candidate.event, 0, candidate.context);
  assert.ok(line);
  assert.ok(/J♦|Jack of Diamonds/i.test(line), `Expected J♦ solo line, got: "${line}"`);
  assert.ok(!/called|callable/i.test(line), `J♦ solo line mentioned called: "${line}"`);
});

test('banter enforces rule-option fidelity and zero table talk across all 7 bots and seeds', () => {
  const events: BotBanterEvent[] = [
    'greeting',
    'pick',
    'pass',
    'alone',
    'reveal',
    'winTrick',
    'schmear',
    'crack',
    'recrack',
    'winHand',
    'loseHand',
  ];

  const makePlayer = (botIndex: number, seat = 1) => {
    const bot = BOT_CATALOG[botIndex];
    return {
      seat,
      name: bot.name,
      isHuman: false,
      avatar: bot.legacySymbol,
      botId: bot.id,
      personality: bot.personality,
    };
  };

  for (let b = 0; b < BOT_CATALOG.length; b++) {
    const player = makePlayer(b);
    for (let seed = 0; seed <= 40; seed++) {
      // jack-of-diamonds mode: never mention called / callable
      for (const ev of events) {
        const line = getBotBanterLine(player, ev, seed, {
          playerCount: 5,
          partnerRule: 'jack-of-diamonds',
          allowCracking: true,
          speakerRole: ev === 'reveal' ? 'partner' : 'neutral',
          calledCardRank: ev === 'reveal' ? 'J' : undefined,
        });
        assert.ok(line);
        assert.ok(
          !/\bcalled\b|\bcallable\b/i.test(line),
          `J♦ mode leaked called copy for ${player.name} (${ev}, seed=${seed}): "${line}"`,
        );
      }

      // called-ace mode: greeting never mentions Jack of Diamonds / J♦; reveal matches exact rank
      const caGreeting = getBotBanterLine(player, 'greeting', seed, {
        playerCount: 5,
        partnerRule: 'called-ace',
        allowCracking: true,
      });
      assert.ok(caGreeting);
      assert.ok(
        !/Jack of Diamonds|J♦/i.test(caGreeting),
        `Called-Ace greeting mentioned J♦ for ${player.name}: "${caGreeting}"`,
      );

      const revAce = getBotBanterLine(player, 'reveal', seed, {
        playerCount: 5,
        partnerRule: 'called-ace',
        calledCardRank: 'A',
        speakerRole: 'partner',
      });
      assert.ok(revAce);
      assert.ok(!/\b10\b|Jack/i.test(revAce), `Ace reveal leaked wrong rank: "${revAce}"`);

      const revTen = getBotBanterLine(player, 'reveal', seed, {
        playerCount: 5,
        partnerRule: 'called-ace',
        calledCardRank: '10',
        speakerRole: 'partner',
      });
      assert.ok(revTen);
      assert.ok(!/\bAce\b|Jack/i.test(revTen), `10 reveal leaked wrong rank: "${revTen}"`);

      // allowCracking: false -> greeting never mentions crack
      const noCrackGreeting = getBotBanterLine(player, 'greeting', seed, {
        playerCount: 5,
        partnerRule: 'called-ace',
        allowCracking: false,
      });
      assert.ok(noCrackGreeting);
      assert.ok(
        !/\bcrack/i.test(noCrackGreeting),
        `allowCracking:false greeting mentioned crack for ${player.name}: "${noCrackGreeting}"`,
      );

      // playerCount: 3 -> never mention partner, team up, teamwork, called, J♦, 1 vs. 4, or four
      for (const ev of events) {
        if (ev === 'reveal' || ev === 'alone') continue;
        const line3 = getBotBanterLine(player, ev, seed, {
          playerCount: 3,
          allowCracking: true,
          speakerRole: ev === 'pick' || ev === 'recrack' ? 'picker' : 'defender',
        });
        assert.ok(line3);
        assert.ok(
          !/partner|team up|teamwork|\bcalled\b|Jack of Diamonds|J♦|1 vs\. 4|\bfour\b/i.test(line3),
          `3P quote leaked 5P/partner copy for ${player.name} (${ev}, seed=${seed}): "${line3}"`,
        );
      }

      // No table talk / hidden-card secrecy on pass, pick, crack
      for (const ev of ['pass', 'pick', 'crack'] as const) {
        const line = getBotBanterLine(player, ev, seed, {
          playerCount: 5,
          partnerRule: 'called-ace',
          allowCracking: true,
          speakerRole: ev === 'pick' ? 'picker' : 'neutral',
        });
        assert.ok(line);
        assert.ok(
          !/Queen|lumber|\bdefense\b|\bdefender\b|\bpartner\b/i.test(line),
          `Hidden-card or role leak on ${ev} for ${player.name} (seed=${seed}): "${line}"`,
        );
      }

      // sharp-cracker (Heidi) winning trick as picker / partner / neutral never says Defense
      for (const role of ['picker', 'partner', 'neutral'] as const) {
        const winLine = getBotBanterLine(player, 'winTrick', seed, {
          playerCount: 5,
          partnerRule: 'called-ace',
          speakerRole: role,
        });
        assert.ok(winLine);
        assert.ok(
          !/\bdefense\b|\bdefensive\b/i.test(winLine),
          `Non-defender winTrick leaked defense for ${player.name} (role=${role}): "${winLine}"`,
        );
      }
    }
  }
});

test('detectBanterCandidate enforces pre-reveal vs post-reveal role secrecy and schmear gating', () => {
  const players = BOT_CATALOG.slice(0, 5).map((b, seat) => ({
    seat,
    name: b.name,
    isHuman: seat === 0,
    avatar: b.legacySymbol,
    botId: b.id,
    personality: b.personality,
  }));
  const base = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowCracking: true },
    dealerSeat: 4,
    handNumber: 1,
    scores: [0, 0, 0, 0, 0],
  });

  // 5P pre-reveal: secret Partner winning 15+ pt trick -> neutral
  const preRevealBase: GameState = {
    ...base,
    phase: 'playing',
    pickerSeat: 1,
    partnerSeat: 2,
    partnerRevealed: false,
    goingAlone: false,
    crackedBySeat: 3,
    currentTrick: {
      number: 1,
      leadSeat: 2,
      leadEffectiveSuit: 'hearts',
      plays: [
        { seat: 2, card: getCard('Q-clubs') },
        { seat: 3, card: getCard('A-hearts') },
        { seat: 4, card: getCard('10-hearts') },
      ],
      winnerSeat: null,
      points: 24,
    },
  };
  const partnerWinPre = detectBanterCandidate(
    preRevealBase,
    {
      ...preRevealBase,
      phase: 'trick-over',
      currentTrick: { ...preRevealBase.currentTrick, winnerSeat: 2, points: 24 },
    },
    { type: 'play-card', seat: 1, cardId: '7-hearts' },
  );
  assert.equal(partnerWinPre?.event, 'winTrick');
  assert.equal(partnerWinPre?.context.speakerRole, 'neutral');
  for (let seed = 0; seed < 30; seed++) {
    const line = getBotBanterLine(players[2], 'winTrick', seed, partnerWinPre?.context);
    assert.ok(line);
    assert.ok(
      !/61|our side|\bours\b|our way|partner|defense|defensive|Picker/i.test(line),
      `Pre-reveal partner winTrick leaked role: "${line}"`,
    );
  }

  // 5P pre-reveal: unrevealed Defender (even crackedBySeat!) winning 15+ pt trick -> neutral
  const crackerWinPre = detectBanterCandidate(
    preRevealBase,
    {
      ...preRevealBase,
      phase: 'trick-over',
      currentTrick: { ...preRevealBase.currentTrick, winnerSeat: 3, points: 24 },
    },
    { type: 'play-card', seat: 1, cardId: '7-hearts' },
  );
  assert.equal(crackerWinPre?.event, 'winTrick');
  assert.equal(crackerWinPre?.context.speakerRole, 'neutral');
  for (let seed = 0; seed < 30; seed++) {
    const line = getBotBanterLine(players[3], 'winTrick', seed, crackerWinPre?.context);
    assert.ok(line);
    assert.ok(
      !/defense|defensive|Picker|61|partner|our side/i.test(line),
      `Pre-reveal defender/cracker winTrick leaked role: "${line}"`,
    );
  }

  // 5P pre-reveal: secret Partner schmearing 10 onto Picker's Q♣ -> null
  const secretPartnerSchmearBefore: GameState = {
    ...preRevealBase,
    currentTrick: {
      number: 1,
      leadSeat: 1,
      leadEffectiveSuit: 'trump',
      plays: [{ seat: 1, card: getCard('Q-clubs') }],
      winnerSeat: null,
      points: 3,
    },
  };
  const noPartnerSchmear = detectBanterCandidate(
    secretPartnerSchmearBefore,
    {
      ...secretPartnerSchmearBefore,
      currentTrick: {
        ...secretPartnerSchmearBefore.currentTrick,
        plays: [
          ...secretPartnerSchmearBefore.currentTrick.plays,
          { seat: 2, card: getCard('10-hearts') },
        ],
        points: 13,
      },
    },
    { type: 'play-card', seat: 2, cardId: '10-hearts' },
  );
  assert.equal(noPartnerSchmear, null);

  // 5P pre-reveal: unrevealed Defender schmearing 10 onto Cracker's Q♣ -> null
  const preRevealCrackerSchmearBefore: GameState = {
    ...preRevealBase,
    currentTrick: {
      number: 1,
      leadSeat: 3,
      leadEffectiveSuit: 'trump',
      plays: [{ seat: 3, card: getCard('Q-clubs') }],
      winnerSeat: null,
      points: 3,
    },
  };
  const noCrackerSchmear = detectBanterCandidate(
    preRevealCrackerSchmearBefore,
    {
      ...preRevealCrackerSchmearBefore,
      currentTrick: {
        ...preRevealCrackerSchmearBefore.currentTrick,
        plays: [
          ...preRevealCrackerSchmearBefore.currentTrick.plays,
          { seat: 4, card: getCard('10-hearts') },
        ],
        points: 13,
      },
    },
    { type: 'play-card', seat: 4, cardId: '10-hearts' },
  );
  assert.equal(noCrackerSchmear, null);

  // 5P silent J♦ solo before reveal: Picker winning 15+ pt trick -> speakerRole: 'picker', no solo/J♦ leak
  const silentSoloBefore: GameState = {
    ...base,
    rules: { ...DEFAULT_HOUSE_RULES, partnerRule: 'jack-of-diamonds' },
    phase: 'playing',
    pickerSeat: 1,
    partnerSeat: null,
    goingAlone: true,
    partnerRevealed: false,
    currentTrick: {
      number: 1,
      leadSeat: 1,
      leadEffectiveSuit: 'hearts',
      plays: [
        { seat: 1, card: getCard('Q-clubs') },
        { seat: 2, card: getCard('A-hearts') },
        { seat: 3, card: getCard('10-hearts') },
      ],
      winnerSeat: null,
      points: 24,
    },
  };
  const soloPickerWin = detectBanterCandidate(
    silentSoloBefore,
    {
      ...silentSoloBefore,
      phase: 'trick-over',
      currentTrick: { ...silentSoloBefore.currentTrick, winnerSeat: 1, points: 24 },
    },
    { type: 'play-card', seat: 4, cardId: '7-hearts' },
  );
  assert.equal(soloPickerWin?.event, 'winTrick');
  assert.equal(soloPickerWin?.context.speakerRole, 'picker');
  for (let seed = 0; seed < 30; seed++) {
    const line = getBotBanterLine(players[1], 'winTrick', seed, soloPickerWin?.context);
    assert.ok(line);
    assert.ok(
      !/our side|\bours\b|solo|alone|J♦|Jack/i.test(line),
      `Silent J♦ solo picker winTrick leaked info: "${line}"`,
    );
  }

  // 5P AFTER partnerRevealed: partner -> 'partner', defender -> 'defender', both confirmed-ally schmears fire
  const revealedBase: GameState = {
    ...preRevealBase,
    partnerRevealed: true,
  };
  const partnerWinPost = detectBanterCandidate(
    revealedBase,
    {
      ...revealedBase,
      phase: 'trick-over',
      currentTrick: { ...revealedBase.currentTrick, winnerSeat: 2, points: 24 },
    },
    { type: 'play-card', seat: 1, cardId: '7-hearts' },
  );
  assert.equal(partnerWinPost?.context.speakerRole, 'partner');

  const defenderWinPost = detectBanterCandidate(
    revealedBase,
    {
      ...revealedBase,
      phase: 'trick-over',
      currentTrick: { ...revealedBase.currentTrick, winnerSeat: 3, points: 24 },
    },
    { type: 'play-card', seat: 1, cardId: '7-hearts' },
  );
  assert.equal(defenderWinPost?.context.speakerRole, 'defender');

  const revealedDefSchmearBefore: GameState = {
    ...revealedBase,
    currentTrick: {
      number: 2,
      leadSeat: 3,
      leadEffectiveSuit: 'trump',
      plays: [{ seat: 3, card: getCard('Q-clubs') }],
      winnerSeat: null,
      points: 3,
    },
  };
  const defSchmearPost = detectBanterCandidate(
    revealedDefSchmearBefore,
    {
      ...revealedDefSchmearBefore,
      currentTrick: {
        ...revealedDefSchmearBefore.currentTrick,
        plays: [
          ...revealedDefSchmearBefore.currentTrick.plays,
          { seat: 4, card: getCard('A-hearts') },
        ],
        points: 14,
      },
    },
    { type: 'play-card', seat: 4, cardId: 'A-hearts' },
  );
  assert.equal(defSchmearPost?.event, 'schmear');
  assert.equal(defSchmearPost?.context.schmearCardPoints, 11);

  // 3P: defender winning emits 'defender' and defender-to-defender schmear fires
  const base3p = startNewHand({
    players: players.slice(0, 3),
    rules: { ...DEFAULT_HOUSE_RULES, playerCount: 3 },
    dealerSeat: 2,
    handNumber: 1,
    scores: [0, 0, 0],
  });
  const state3p: GameState = {
    ...base3p,
    phase: 'playing',
    pickerSeat: 0,
    partnerSeat: null,
    goingAlone: true,
    partnerRevealed: true,
    currentTrick: {
      number: 1,
      leadSeat: 1,
      leadEffectiveSuit: 'trump',
      plays: [{ seat: 1, card: getCard('Q-clubs') }],
      winnerSeat: null,
      points: 3,
    },
  };
  const def3pSchmear = detectBanterCandidate(
    state3p,
    {
      ...state3p,
      currentTrick: {
        ...state3p.currentTrick,
        plays: [...state3p.currentTrick.plays, { seat: 2, card: getCard('10-hearts') }],
        points: 13,
      },
    },
    { type: 'play-card', seat: 2, cardId: '10-hearts' },
  );
  assert.equal(def3pSchmear?.event, 'schmear');
  const def3pWin = detectBanterCandidate(
    state3p,
    {
      ...state3p,
      phase: 'trick-over',
      currentTrick: { ...state3p.currentTrick, winnerSeat: 1, points: 18 },
    },
    { type: 'play-card', seat: 2, cardId: '7-hearts' },
  );
  assert.equal(def3pWin?.event, 'winTrick');
  assert.equal(def3pWin?.context.speakerRole, 'defender');
});

test('banterQueue isBanterEventStale covers hand changes, phases, and trick lag', async () => {
  const { isBanterEventStale } = await import('../banterQueue');
  const mkState = (handNumber: number, phase: GameState['phase'], trickNumber: number) =>
    ({
      handNumber,
      phase,
      currentTrick: { number: trickNumber },
    }) as unknown as GameState;

  // Hand changes drop non-mauerCallout, keep mauerCallout
  assert.equal(isBanterEventStale({ event: 'greeting', handNumber: 1, trickNumber: 1, phase: 'picking' }, mkState(2, 'picking', 1)), true);
  assert.equal(isBanterEventStale({ event: 'mauerCallout', handNumber: 1, trickNumber: 6, phase: 'hand-over' }, mkState(2, 'picking', 1)), false);
  // Phase staleness
  assert.equal(isBanterEventStale({ event: 'greeting', handNumber: 1, trickNumber: 1, phase: 'picking' }, mkState(1, 'playing', 1)), true);
  assert.equal(isBanterEventStale({ event: 'pick', handNumber: 1, trickNumber: 1, phase: 'picking' }, mkState(1, 'playing', 1)), true);
  assert.equal(isBanterEventStale({ event: 'pass', handNumber: 1, trickNumber: 1, phase: 'picking' }, mkState(1, 'calling', 1)), false);
  // Trick lag staleness
  assert.equal(isBanterEventStale({ event: 'schmear', handNumber: 1, trickNumber: 1, phase: 'playing' }, mkState(1, 'playing', 2)), false);
  assert.equal(isBanterEventStale({ event: 'schmear', handNumber: 1, trickNumber: 1, phase: 'playing' }, mkState(1, 'playing', 3)), true);
  assert.equal(isBanterEventStale({ event: 'winTrick', handNumber: 1, trickNumber: 1, phase: 'playing' }, mkState(1, 'playing', 3)), true);
  assert.equal(isBanterEventStale({ event: 'leasterOuch', handNumber: 1, trickNumber: 1, phase: 'playing' }, mkState(1, 'playing', 3)), true);
  // hand-over keeps winHand/loseHand/mauerCallout and drops others
  assert.equal(isBanterEventStale({ event: 'winHand', handNumber: 1, trickNumber: 6, phase: 'hand-over' }, mkState(1, 'hand-over', 6)), false);
  assert.equal(isBanterEventStale({ event: 'loseHand', handNumber: 1, trickNumber: 6, phase: 'hand-over' }, mkState(1, 'hand-over', 6)), false);
  assert.equal(isBanterEventStale({ event: 'schmear', handNumber: 1, trickNumber: 6, phase: 'playing' }, mkState(1, 'hand-over', 6)), true);

  // Queue drops stale pending quote & handles gap delay
  let q = createInitialBanterQueue();
  q = enqueueBanter(q, { seat: 1, event: 'greeting', text: 'Good luck!', handNumber: 1, trickNumber: 1, phase: 'picking' });
  q = enqueueBanter(q, { seat: 2, event: 'pick', text: 'Picking!', handNumber: 1, trickNumber: 1, phase: 'picking' });
  const afterDrop = tickBanterQueue(q, 100, mkState(1, 'playing', 1));
  assert.equal(afterDrop.pending, null);
  assert.ok(afterDrop.active);

  const dismissed = dismissActiveBanter(afterDrop);
  assert.equal(dismissed.active, null);
  assert.equal(dismissed.gapRemainingMs, 0);
  assert.equal(getNextBanterTickDelayMs(dismissed), null);
});

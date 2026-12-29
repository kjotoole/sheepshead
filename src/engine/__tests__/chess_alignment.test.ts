import assert from 'node:assert/strict';
import test from 'node:test';
import { getEquivalentLegalPlays, getStrategicAdvice } from '../advisor';
import { choosePlayCard, createDefaultPlayers, evaluateHandStrength } from '../ai';
import {
  BOT_CATALOG,
  createPlayerFromBot,
  getBotBanterLine,
  getPlayerAvatarId,
  getPlayerPlayStyleLabel,
  normalizePlayerConfig,
} from '../bots';
import { getCard, getSuitColors, createSeededRng, SUIT_COLORS, SUIT_COLORS_2 } from '../cards';
import {
  buildTrickReviewSnapshot,
  evaluateHumanDecision,
  summarizeHandReview,
} from '../coachReview';
import { LocalMatchTransport } from '../matchController';
import { createPlayerView, dispatchGameAction, getPlayerHandSlots } from '../protocol';
import {
  advanceAfterTrick,
  applyBury,
  applyCallDecision,
  applyPickDecision,
  applyPlayCard,
  DEFAULT_HOUSE_RULES,
  getCallableOptions,
  getLegalPlays,
  startNewHand,
} from '../rules';
import { CardId, MoveReviewEntry } from '../types';

test('Bot catalog has unique ids/avatars, ordered tiers, banter, and valid defaults', () => {
  const ids = new Set(BOT_CATALOG.map((b) => b.id));
  const avatars = new Set(BOT_CATALOG.map((b) => b.avatarId));
  assert.equal(ids.size, BOT_CATALOG.length);
  assert.equal(avatars.size, BOT_CATALOG.length);

  for (const bot of BOT_CATALOG) {
    assert.equal(bot.personality.difficulty, 'hard');
    assert.ok(bot.playstyleLabel.length > 0);
    const p = createPlayerFromBot(1, bot);
    assert.equal(p.botId, bot.id);
    assert.equal(getPlayerAvatarId(p), bot.avatarId);
    assert.equal(getPlayerPlayStyleLabel(p), bot.playstyleLabel);
    assert.equal(p.personality.difficulty, 'hard');
    assert.ok(getBotBanterLine(p, 'greeting', 0));
    assert.ok(getBotBanterLine(p, 'winTrick', 1));
  }

  const defaults = createDefaultPlayers(5, 'hard');
  assert.deepEqual(
    defaults.map((p) => p.name),
    ['You', 'Karl', 'Tim', 'Otto', 'Klara'],
  );
  assert.equal(defaults[0].seatType, 'local-human');
  assert.equal(defaults[1].seatType, 'bot');

  // Legacy PlayerConfig normalization keeps backward compatibility & upgrades default legacy names
  const legacy = normalizePlayerConfig({
    seat: 2,
    name: 'Clara',
    isHuman: false,
    avatar: '♥',
    personality: defaults[2].personality,
  });
  assert.equal(legacy.name, 'Klara');
  assert.equal(legacy.botId, 'klara');
  assert.equal(legacy.avatarId, 'bot-klara');
  assert.equal(legacy.personality.difficulty, 'hard');

  const legacyKarl = normalizePlayerConfig({
    seat: 1,
    name: 'Magnus',
    isHuman: false,
    botId: 'magnus',
    avatar: '♦',
    avatarId: 'bot-magnus' as never,
    personality: defaults[1].personality,
  });
  assert.equal(legacyKarl.name, 'Karl');
  assert.equal(legacyKarl.botId, 'karl');
  assert.equal(legacyKarl.avatarId, 'bot-karl');
  assert.equal(legacyKarl.personality.difficulty, 'hard');

  const legacyLiesl = normalizePlayerConfig({
    seat: 1,
    name: 'Liesl',
    isHuman: false,
    botId: 'liesl',
    avatar: '♥',
    avatarId: 'bot-liesl',
    personality: defaults[1].personality,
  });
  assert.equal(legacyLiesl.name, 'Karl');
  assert.equal(legacyLiesl.botId, 'karl');
  assert.equal(legacyLiesl.personality.difficulty, 'hard');

  const customBotName = normalizePlayerConfig({
    seat: 1,
    name: 'Uncle Bob',
    isHuman: false,
    botId: 'magnus',
    avatar: '♦',
    personality: defaults[1].personality,
  });
  assert.equal(customBotName.name, 'Karl');
  assert.equal(customBotName.botId, 'karl');
  assert.equal(customBotName.avatarId, 'bot-karl');
});

test('Coach review classifies optimal plays, queen bury blunders, and enemy 10 schmears', () => {
  const players = createDefaultPlayers(5, 'hard');
  const hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '10-spades', 'K-spades'], // seat 0
    ['Q-hearts', 'J-spades', 'A-hearts', '8-hearts', '7-hearts', '9-clubs'],
    ['Q-diamonds', 'J-hearts', 'A-clubs', 'K-clubs', '8-clubs', '9-spades'],
    ['J-diamonds', '10-diamonds', 'K-diamonds', '10-hearts', 'K-hearts', '7-clubs'],
    ['9-diamonds', '8-diamonds', 'A-spades', '8-spades', '10-clubs', '9-hearts'],
  ];
  const blind: CardId[] = ['7-diamonds', '7-spades'];

  let state = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4, // seat 0 acts first
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });

  // Picking a monster hand should be 'best'
  const pickReview = evaluateHumanDecision(state, { type: 'pick', seat: 0, pick: true });
  assert.ok(pickReview);
  assert.equal(pickReview.classification, 'best');

  state = applyPickDecision(state, 0, true);

  // Burying Q-clubs when fail cards exist must be flagged as a blunder
  const queenBuryReview = evaluateHumanDecision(state, {
    type: 'bury',
    seat: 0,
    cardIds: ['Q-clubs', '7-spades'],
  });
  assert.ok(queenBuryReview);
  assert.equal(queenBuryReview.classification, 'blunder');

  // Burying 10-spades & K-spades banks 14 safe points -> best
  const goodBuryReview = evaluateHumanDecision(state, {
    type: 'bury',
    seat: 0,
    cardIds: ['10-spades', 'K-spades'],
  });
  assert.ok(goodBuryReview);
  assert.equal(goodBuryReview.classification, 'best');

  state = applyBury(state, 0, ['10-spades', 'K-spades']);
  const callOpt = getCallableOptions(state.hands[0], state.rules, state.buried)[0];
  state = applyCallDecision(state, 0, callOpt);

  // Leading Q-clubs is recommended (Trump Lead) -> best
  const playReview = evaluateHumanDecision(state, {
    type: 'play-card',
    seat: 0,
    cardId: getLegalPlays(state, 0)[0].id,
  });
  assert.ok(playReview);

  const summary = summarizeHandReview(0, [pickReview, queenBuryReview, goodBuryReview, playReview]);
  assert.deepEqual(Object.keys(summary.counts).sort(), ['best', 'blunder', 'good', 'mistake']);
  assert.equal(summary.counts.blunder, 1);
  assert.equal(summary.entries.length, 4);
  assert.ok(summary.accuracy > 0 && summary.accuracy < 100);
});

test('Coach review flags feeding a 10 onto an opposing trick as a blunder', () => {
  const players = createDefaultPlayers(5, 'hard');
  const hands: CardId[][] = [
    ['Q-spades', 'J-clubs', 'A-diamonds', '10-diamonds', '7-hearts', '8-clubs'],
    ['Q-clubs', 'K-diamonds', '9-diamonds', '7-spades', '8-spades', '9-clubs'],
    ['10-hearts', '8-hearts', '9-hearts', '7-clubs', 'K-clubs', '10-clubs'], // seat 2 void in trump!
    ['Q-hearts', 'J-spades', 'A-hearts', 'A-spades', 'K-spades', '9-spades'],
    ['Q-diamonds', 'J-hearts', 'J-diamonds', '8-diamonds', 'A-clubs', 'K-hearts'],
  ];
  const blind: CardId[] = ['7-diamonds', '10-spades'];

  let state = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 0, // seat 1 leads first
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  state = applyPickDecision(state, 1, false);
  state = applyPickDecision(state, 2, false);
  state = applyPickDecision(state, 3, false);
  state = applyPickDecision(state, 4, false);
  state = applyPickDecision(state, 0, true);
  state = applyBury(state, 0, ['7-diamonds', '10-spades']);
  const callHearts = getCallableOptions(state.hands[0], state.rules, state.buried).find(
    (o) => o.type === 'call' && o.cardId === 'A-hearts',
  )!;
  state = applyCallDecision(state, 0, callHearts);

  // Seat 1 leads Q-clubs -> Seat 2 (void in trump) sloughing 10-hearts onto enemy/unknown lead is blunder
  // Make Seat 0 (Picker!) lead Q-clubs so Seat 2 knows enemy is winning
  const statePickerLead = {
    ...state,
    turnSeat: 0,
    currentTrick: {
      number: 1,
      leadSeat: 0,
      leadEffectiveSuit: null,
      plays: [],
      winnerSeat: null,
      points: 0,
    },
  };
  let s = applyPlayCard(statePickerLead, 0, 'Q-spades');
  s = applyPlayCard(s, 1, '9-diamonds');
  const blunderRev = evaluateHumanDecision(s, {
    type: 'play-card',
    seat: 2,
    cardId: '10-hearts',
  });
  assert.ok(blunderRev);
  assert.equal(blunderRev.classification, 'blunder');
});

test('PlayerGameView enforces clockwise seating and hidden partner/bury visibility', () => {
  const players = createDefaultPlayers(5, 'medium');
  let state = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4,
    rng: createSeededRng(1234),
  });

  state = applyPickDecision(state, 0, true);
  const hand0 = state.hands[0];
  state = applyBury(state, 0, [hand0[hand0.length - 1].id, hand0[hand0.length - 2].id]);
  const callOpt = getCallableOptions(state.hands[0], state.rules, state.buried).find(
    (o) => o.type === 'call',
  )!;
  state = applyCallDecision(state, 0, callOpt);

  const view2 = createPlayerView(state, 2);
  assert.deepEqual(view2.opponentSeats, [3, 4, 0, 1]);
  assert.equal(view2.canSeeBuried, false);
  assert.equal(view2.canSeePartner, state.partnerSeat === 2);

  const view0 = createPlayerView(state, 0);
  assert.deepEqual(view0.opponentSeats, [1, 2, 3, 4]);
  assert.equal(view0.canSeeBuried, true);
});

test('LocalMatchTransport runs solo-bots with full zero-sum dispatchGameAction', () => {
  const players = createDefaultPlayers(3, 'medium');
  const transport = new LocalMatchTransport(
    {
      mode: 'solo-bots',
      players,
      rules: { ...DEFAULT_HOUSE_RULES, playerCount: 3 },
      localSeats: [0],
    },
    2, // dealer seat 2 -> seat 0 acts first
  );

  assert.equal(transport.capabilities.supportsCoachLive, true);
  assert.equal(transport.capabilities.supportsAutoSim, true);
  assert.equal(transport.getViewerSeat(), 0);

  // Seat 0 passes -> turn passes to Seat 1 (bot)
  transport.dispatch({ type: 'pick', seat: 0, pick: false });
  assert.equal(transport.getState().turnSeat, 1);

  // Finish hand via dispatchGameAction
  let s = transport.getState();
  s = dispatchGameAction(s, { type: 'pick', seat: 1, pick: true });
  s = dispatchGameAction(s, {
    type: 'bury',
    seat: 1,
    cardIds: [s.hands[1][0].id, s.hands[1][1].id],
  });
  while (s.phase !== 'hand-over') {
    if (s.phase === 'trick-over') {
      s = dispatchGameAction(s, { type: 'advance-trick' });
    } else if (s.phase === 'playing') {
      const legal = getLegalPlays(s, s.turnSeat);
      s = dispatchGameAction(s, {
        type: 'play-card',
        seat: s.turnSeat,
        cardId: legal[0].id,
      });
    }
  }
  assert.ok(s.lastHandResult);
  assert.equal(
    s.lastHandResult.seatDeltas.reduce((a, b) => a + b, 0),
    0,
  );
  transport.dispose();
});

test('getSuitColors defaults to 4-color and switches cleanly to 2-color classic', () => {
  const fourColor = getSuitColors();
  assert.equal(fourColor, SUIT_COLORS);
  assert.equal(fourColor.clubs.primary, '#15803D');
  assert.equal(fourColor.diamonds.primary, '#2563EB');

  const twoColor = getSuitColors('2-color');
  assert.equal(twoColor, SUIT_COLORS_2);
  assert.equal(twoColor.clubs.primary, twoColor.spades.primary);
  assert.equal(twoColor.diamonds.primary, twoColor.hearts.primary);
});

test('evaluateHandStrength and picking advice format suit symbols cleanly without zero-clutter', () => {
  const handIds: CardId[] = [
    'Q-clubs',
    'Q-spades',
    'A-diamonds',
    'A-hearts',
    '10-clubs',
    '7-clubs',
  ];
  const hand = handIds.map(getCard);
  const evalRes = evaluateHandStrength(hand, 5);

  assert.equal(evalRes.summary, '3 trump: Q♣ Q♠ A♦ · A♥ · void in ♠ Spades');
  assert.deepEqual(evalRes.diamonds, ['A-diamonds']);
  assert.ok(!evalRes.summary.includes('0J'));
  assert.ok(!evalRes.summary.includes('0 fail'));

  const otherHands: CardId[][] = [
    ['9-clubs', '8-clubs', 'K-clubs', '9-spades', '8-spades', '7-spades'],
    ['Q-hearts', 'J-clubs', 'K-hearts', '9-hearts', '8-hearts', '7-hearts'],
    ['Q-diamonds', 'J-spades', '10-diamonds', 'K-diamonds', 'A-spades', '10-spades'],
    ['J-hearts', 'J-diamonds', '9-diamonds', '8-diamonds', 'A-clubs', 'K-spades'],
  ];
  const blindIds: CardId[] = ['7-diamonds', '10-hearts'];
  const players = createDefaultPlayers(5, 'medium');
  const state = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4,
    customDeal: {
      hands: [hand, ...otherHands.map((h) => h.map(getCard))],
      blind: blindIds.map(getCard),
    },
  });

  const advice = getStrategicAdvice(state, 0);
  assert.ok(advice);
  assert.ok(advice.badges && advice.badges.length >= 4);
  assert.ok(advice.badges.some((b) => b.label === 'Q♣' && b.tone === 'clubs'));
  assert.ok(advice.badges.some((b) => b.label === 'A♦' && b.tone === 'diamonds'));
  assert.ok(!advice.badges.some((b) => b.label === '1♦'));
  assert.ok(advice.badges.some((b) => b.label === 'Void ♠ Spades' && b.tone === 'spades'));
});

test('evaluateHandStrength and picking advice show actual diamond ranks instead of count♦', () => {
  const players = createDefaultPlayers(5, 'medium');

  const singleDiamondHandIds: CardId[] = [
    '9-diamonds',
    '8-clubs',
    'K-spades',
    '8-spades',
    '10-hearts',
    'K-hearts',
  ];
  const singleDiamondHand = singleDiamondHandIds.map(getCard);
  const singleEval = evaluateHandStrength(singleDiamondHand, 5);
  assert.deepEqual(singleEval.diamonds, ['9-diamonds']);
  assert.equal(singleEval.summary, '1 trump: 9♦');

  const singleState = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4,
    customDeal: {
      hands: [
        singleDiamondHand,
        (['Q-clubs', 'J-clubs', 'A-clubs', '10-clubs', 'K-clubs', '9-clubs'] as CardId[]).map(getCard),
        (['7-clubs', 'Q-spades', 'J-spades', 'A-spades', '10-spades', '9-spades'] as CardId[]).map(getCard),
        (['7-spades', 'Q-hearts', 'J-hearts', 'A-hearts', '9-hearts', '8-hearts'] as CardId[]).map(getCard),
        (['7-hearts', 'Q-diamonds', 'J-diamonds', 'A-diamonds', '10-diamonds', 'K-diamonds'] as CardId[]).map(getCard),
      ],
      blind: (['8-diamonds', '7-diamonds'] as CardId[]).map(getCard),
    },
  });

  const singleAdvice = getStrategicAdvice(singleState, 0);
  assert.ok(singleAdvice);
  assert.ok(singleAdvice.detail.includes('1 trump: 9♦'));
  assert.ok(!singleAdvice.detail.includes('1♦'));
  assert.ok(singleAdvice.badges?.some((b) => b.label === '9♦' && b.tone === 'diamonds'));
  assert.ok(!singleAdvice.badges?.some((b) => b.label === '1♦'));

  const multiDiamondHandIds: CardId[] = [
    '7-diamonds',
    'A-diamonds',
    '9-diamonds',
    '8-clubs',
    'K-spades',
    '10-hearts',
  ];
  const multiDiamondHand = multiDiamondHandIds.map(getCard);
  const multiEval = evaluateHandStrength(multiDiamondHand, 5);
  assert.deepEqual(multiEval.diamonds, ['A-diamonds', '9-diamonds', '7-diamonds']);
  assert.equal(multiEval.summary, '3 trump: A♦ 9♦ 7♦');

  const multiState = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4,
    customDeal: {
      hands: [
        multiDiamondHand,
        (['Q-clubs', 'J-clubs', 'A-clubs', '10-clubs', 'K-clubs', '9-clubs'] as CardId[]).map(getCard),
        (['7-clubs', 'Q-spades', 'J-spades', 'A-spades', '10-spades', '9-spades'] as CardId[]).map(getCard),
        (['8-spades', '7-spades', 'Q-hearts', 'J-hearts', 'A-hearts', 'K-hearts'] as CardId[]).map(getCard),
        (['9-hearts', '8-hearts', '7-hearts', 'Q-diamonds', 'J-diamonds', '10-diamonds'] as CardId[]).map(getCard),
      ],
      blind: (['K-diamonds', '8-diamonds'] as CardId[]).map(getCard),
    },
  });

  const multiAdvice = getStrategicAdvice(multiState, 0);
  assert.ok(multiAdvice);
  assert.ok(multiAdvice.badges?.some((b) => b.label === 'A♦' && b.tone === 'diamonds'));
  assert.ok(multiAdvice.badges?.some((b) => b.label === '9♦' && b.tone === 'diamonds'));
  assert.ok(multiAdvice.badges?.some((b) => b.label === '7♦' && b.tone === 'diamonds'));
  assert.ok(!multiAdvice.badges?.some((b) => b.label === '3♦'));
});

test('Unified 7-bot play-style roster has all hard bots with distinct personalities and no ranking/tier copy', () => {
  assert.equal(BOT_CATALOG.length, 7);
  const styles = new Set(BOT_CATALOG.map((b) => b.playStyleId));
  assert.deepEqual(
    styles,
    new Set([
      'balanced',
      'aggressive',
      'mauerer',
      'trump-enforcer',
      'schmear-artist',
      'partner-first',
      'sharp-cracker',
    ]),
  );

  for (const bot of BOT_CATALOG) {
    assert.equal(bot.personality.difficulty, 'hard');
    assert.ok(bot.fullName.trim().length > 0, `Missing fullName for ${bot.id}`);
    assert.ok(!/grandmaster|adaptive|rating/i.test(bot.bio), `Unexpected copy in ${bot.id} bio: ${bot.bio}`);
    assert.ok(
      !/grandmaster|adaptive|rating/i.test(bot.playstyleLabel),
      `Unexpected copy in ${bot.id} playstyleLabel`,
    );
  }

  const expectedFullNames = new Map(BOT_CATALOG.map((b) => [b.name, b.fullName]));
  assert.equal(expectedFullNames.get('Karl'), 'Karl der Große');
  assert.equal(expectedFullNames.get('Tim'), 'Tim Bechwar');
  assert.equal(expectedFullNames.get('Otto'), 'Otto Krueger');
  assert.equal(expectedFullNames.get('Greta'), 'Greta Bauer');
  assert.equal(expectedFullNames.get('Klara'), 'Klara Hoffmann');
  assert.equal(expectedFullNames.get('Loren'), 'Loren Bonlender');
  assert.equal(expectedFullNames.get('Heidi'), 'Heidi Schneider');
});

test('getPlayerHandSlots keeps card slot positions stable as cards are played through hand-over', () => {
  const players = createDefaultPlayers(5, 'medium');
  const rng = createSeededRng(2026);
  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowCracking: false },
    dealerSeat: 4,
    rng,
  });

  // Pick seat 0, bury 2 cards, and call / go alone
  state = applyPickDecision(state, 0, true);
  state = applyBury(state, 0, [state.hands[0][6].id, state.hands[0][7].id]);
  const callOpts = getCallableOptions(state.hands[0], state.rules, state.buried);
  state = applyCallDecision(state, 0, callOpts[0]);

  const initialSlots = getPlayerHandSlots(state, 0);
  const expectedOrder = state.hands[0].map((c) => c.id);
  assert.equal(initialSlots.length, 6);
  assert.deepEqual(
    initialSlots.map((s) => s.card.id),
    expectedOrder,
  );
  assert.ok(initialSlots.every((s) => !s.played));

  // Play a middle card on seat 0's turn and verify slot order is preserved
  const firstPlayId = getLegalPlays(state, 0)[Math.min(2, getLegalPlays(state, 0).length - 1)].id;
  state = applyPlayCard(state, 0, firstPlayId);
  const midTrickSlots = getPlayerHandSlots(state, 0);
  assert.deepEqual(
    midTrickSlots.map((s) => s.card.id),
    expectedOrder,
  );
  assert.deepEqual(
    midTrickSlots.map((s) => s.played),
    expectedOrder.map((id) => id === firstPlayId),
  );

  // Finish the entire hand and verify all 6 slots remain in place marked played
  while (state.phase !== 'hand-over') {
    if (state.phase === 'trick-over') {
      state = dispatchGameAction(state, { type: 'advance-trick' });
    } else {
      const seat = state.turnSeat;
      const legal = getLegalPlays(state, seat);
      state = applyPlayCard(state, seat, legal[0].id);
    }
  }

  assert.equal(state.hands[0].length, 0);
  const finalSlots = getPlayerHandSlots(state, 0);
  assert.deepEqual(
    finalSlots.map((s) => s.card.id),
    expectedOrder,
  );
  assert.ok(finalSlots.every((s) => s.played));
});

test('Touching trumps (J♣ and J♠) are graded as Best equivalents with disguise note and highlighted together', () => {
  const players = createDefaultPlayers(5, 'hard');
  // Seat 0 holds J♣, J♠, 7♦, A♠, 10♠, 7♣; picker is Seat 0
  const hands: CardId[][] = [
    ['J-clubs', 'J-spades', '7-diamonds', 'A-spades', '10-spades', '7-clubs'],
    ['Q-clubs', 'Q-spades', 'A-clubs', '8-clubs', '9-clubs', 'K-clubs'],
    ['Q-hearts', 'Q-diamonds', 'A-hearts', 'K-hearts', '9-hearts', '8-hearts'],
    ['J-hearts', 'J-diamonds', '10-diamonds', 'K-diamonds', '9-diamonds', '8-diamonds'],
    ['9-spades', '8-spades', '7-spades', '10-hearts', '7-hearts', '10-clubs'],
  ];
  const blind: CardId[] = ['A-diamonds', 'K-spades'];

  let state = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  state = applyPickDecision(state, 0, true);
  state = applyBury(state, 0, ['A-diamonds', 'K-spades']);
  const callOpt = getCallableOptions(state.hands[0], state.rules, state.buried).find(
    (o) => o.type === 'call' && o.suit === 'clubs',
  )!;
  state = applyCallDecision(state, 0, callOpt);

  // Set up Seat 0 following on a 9♦ lead with J♣ and J♠ both winning
  let playState = applyPlayCard(state, 0, '7-diamonds');
  playState = applyPlayCard(playState, 1, 'Q-clubs');
  playState = applyPlayCard(playState, 2, 'Q-hearts');
  playState = applyPlayCard(playState, 3, '9-diamonds');
  playState = applyPlayCard(playState, 4, '9-spades');
  playState = advanceAfterTrick(playState);
  // Trick 2: Seat 3 leads 8♦, Seat 4 plays 10♣, Seat 0 follows with [J♣, J♠]
  playState = {
    ...playState,
    turnSeat: 0,
    currentTrick: {
      number: 2,
      leadSeat: 3,
      leadEffectiveSuit: 'trump',
      plays: [
        { seat: 3, card: getCard('8-diamonds') },
        { seat: 4, card: getCard('10-clubs') },
      ],
      winnerSeat: null,
      points: 10,
    },
  };
  const advice = getStrategicAdvice(playState, 0);
  assert.ok(advice);
  assert.ok(advice.recommendedAction?.type === 'play');
  const recId = advice.recommendedAction.cardId;
  assert.ok(recId === 'J-clubs' || recId === 'J-spades', `Expected J♣ or J♠, got ${recId}`);

  const equivs = getEquivalentLegalPlays(playState, 0, getCard(recId));
  assert.deepEqual(
    new Set(equivs.map((c) => c.id)),
    new Set(['J-clubs', 'J-spades']),
  );
  assert.deepEqual(
    new Set(advice.highlightedCardIds),
    new Set(['J-clubs', 'J-spades']),
  );

  const otherId: CardId = recId === 'J-clubs' ? 'J-spades' : 'J-clubs';
  const otherReview = evaluateHumanDecision(playState, {
    type: 'play-card',
    seat: 0,
    cardId: otherId,
  });
  assert.ok(otherReview);
  assert.equal(otherReview.classification, 'best');
  assert.equal(otherReview.accuracyScore, 100);
  assert.equal(otherReview.bestActionLabel, otherReview.playerActionLabel);
  assert.deepEqual(
    new Set(otherReview.playContext?.equivalentBestCardIds),
    new Set(['J-clubs', 'J-spades']),
  );
  if (otherId === 'J-spades') {
    assert.ok(
      otherReview.coachComment.includes('equivalent') &&
        otherReview.coachComment.includes('disguise'),
      otherReview.coachComment,
    );
  }
});

test('Played intervening cards bridge card equivalence (Q♣ & Q♥ once Q♠ is out)', () => {
  const players = createDefaultPlayers(5, 'hard');
  const hands: CardId[][] = [
    ['Q-clubs', 'Q-hearts', '8-clubs', '9-clubs', '7-spades', '8-spades'],
    ['Q-spades', 'A-diamonds', 'K-diamonds', '9-diamonds', '8-diamonds', '7-diamonds'],
    ['Q-diamonds', 'J-clubs', 'J-spades', 'A-hearts', 'K-hearts', '9-hearts'],
    ['J-hearts', 'J-diamonds', '10-diamonds', 'A-clubs', '10-clubs', 'K-clubs'],
    ['10-spades', 'K-spades', '9-spades', '10-hearts', '8-hearts', '7-hearts'],
  ];
  const blind: CardId[] = ['7-clubs', 'A-spades'];

  let state = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  state = applyPickDecision(state, 0, true);
  state = applyBury(state, 0, ['7-clubs', 'A-spades']);
  const callOpt = getCallableOptions(state.hands[0], state.rules, state.buried).find(
    (o) => o.type === 'call' && o.suit === 'clubs',
  )!;
  state = applyCallDecision(state, 0, callOpt);

  // Before Q♠ is out: Seat 0 leads trump — Q♣ and Q♥ are NOT equivalent
  const beforeEquivs = getEquivalentLegalPlays(state, 0, getCard('Q-clubs'));
  assert.deepEqual(
    beforeEquivs.map((c) => c.id),
    ['Q-clubs'],
  );

  // Simulate Trick 1 where Q♠ was already played in completedTricks
  const stateAfterQS = {
    ...state,
    hands: state.hands.map((h, idx) =>
      idx === 1 ? h.filter((c) => c.id !== 'Q-spades') : h,
    ),
    completedTricks: [
      {
        number: 1,
        leadSeat: 1,
        leadEffectiveSuit: 'trump' as const,
        plays: [
          { seat: 1, card: getCard('Q-spades') },
          { seat: 2, card: getCard('J-spades') },
          { seat: 3, card: getCard('J-diamonds') },
          { seat: 4, card: getCard('7-hearts') },
          { seat: 0, card: getCard('8-spades') },
        ],
        winnerSeat: 1,
        points: 7,
      },
    ],
    currentTrick: {
      number: 2,
      leadSeat: 0,
      leadEffectiveSuit: null,
      plays: [],
      winnerSeat: null,
      points: 0,
    },
  };

  const afterEquivs = getEquivalentLegalPlays(stateAfterQS, 0, getCard('Q-clubs'));
  assert.deepEqual(
    new Set(afterEquivs.map((c) => c.id)),
    new Set(['Q-clubs', 'Q-hearts']),
  );

  const qhReview = evaluateHumanDecision(stateAfterQS, {
    type: 'play-card',
    seat: 0,
    cardId: 'Q-hearts',
  });
  assert.ok(qhReview);
  assert.equal(qhReview.classification, 'best');
  assert.equal(qhReview.accuracyScore, 100);
  assert.ok(qhReview.coachComment.includes('Q♠'), qhReview.coachComment);
});

test('Equivalence respects hidden partner reveal cards and point differences', () => {
  const players = createDefaultPlayers(5, 'hard');
  const hands: CardId[][] = [
    ['Q-diamonds', 'J-clubs', 'J-hearts', 'J-diamonds', 'A-clubs', '7-clubs'],
    ['Q-clubs', 'Q-spades', 'Q-hearts', 'J-spades', 'A-spades', 'K-spades'],
    ['A-diamonds', '10-diamonds', 'K-diamonds', '9-diamonds', '8-diamonds', '7-diamonds'],
    ['10-clubs', 'K-clubs', '9-clubs', '8-clubs', '10-spades', '9-spades'],
    ['A-hearts', '10-hearts', 'K-hearts', '9-hearts', '8-hearts', '7-hearts'],
  ];
  const blind: CardId[] = ['8-spades', '7-spades'];

  // Jack of Diamonds mode: seat 1 picks and holds J♦? No, seat 0 holds J♦!
  let jdState = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, partnerRule: 'jack-of-diamonds' },
    dealerSeat: 0,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  jdState = applyPickDecision(jdState, 1, true);
  jdState = applyBury(jdState, 1, ['8-spades', '7-spades']);
  if (jdState.phase === 'calling') {
    const jdOpts = getCallableOptions(jdState.hands[1], jdState.rules, jdState.buried);
    jdState = applyCallDecision(jdState, 1, jdOpts.find((o) => o.type !== 'alone') ?? jdOpts[0]);
  }
  // Seat 1 leads Q♣; J♠ is in Seat 1's hand? Move J♠ to completedTricks so J♥ and J♦ are touching
  jdState = {
    ...jdState,
    hands: jdState.hands.map((h, i) =>
      i === 1 ? h.filter((c) => c.id !== 'J-spades') : h,
    ),
    completedTricks: [
      {
        number: 1,
        leadSeat: 1,
        leadEffectiveSuit: 'trump',
        plays: [{ seat: 1, card: getCard('J-spades') }],
        winnerSeat: 1,
        points: 2,
      },
    ],
    turnSeat: 0,
    partnerRevealed: false,
    currentTrick: {
      number: 2,
      leadSeat: 1,
      leadEffectiveSuit: 'trump',
      plays: [{ seat: 1, card: getCard('Q-clubs') }],
      winnerSeat: null,
      points: 3,
    },
  };

  // While partner is NOT revealed, J♦ (calledPartnerCardId) must NOT be treated as equivalent to J♥
  // (J♣ is bridged to J♥ because J♠ is already out, while J♦ stays excluded)
  const hiddenEquivs = getEquivalentLegalPlays(jdState, 0, getCard('J-hearts'));
  assert.deepEqual(
    new Set(hiddenEquivs.map((c) => c.id)),
    new Set(['J-hearts', 'J-clubs']),
  );

  // Q♦ (3 pts) and J♣ (2 pts) have different point values -> NOT equivalent
  const pointDiffEquivs = getEquivalentLegalPlays(jdState, 0, getCard('Q-diamonds'));
  assert.deepEqual(
    pointDiffEquivs.map((c) => c.id),
    ['Q-diamonds'],
  );

  // Once partner IS revealed, J♥, J♣, and J♦ become equivalent (J♠ is out, same 2 pts, all lose to Q♣)
  const revealedState = { ...jdState, partnerRevealed: true };
  const revealedEquivs = getEquivalentLegalPlays(revealedState, 0, getCard('J-hearts'));
  assert.deepEqual(
    new Set(revealedEquivs.map((c) => c.id)),
    new Set(['J-hearts', 'J-clubs', 'J-diamonds']),
  );
});

test('Forced 10 shed does not say duck cheaply and confirmed enemy lead triggers winning over 10-dump', () => {
  const players = createDefaultPlayers(5, 'hard');
  // Seat 0 holds only [A♣, 10♣] in clubs (plus trumps) and Clubs is led by Seat 1 (Picker) with A♣?
  // Better: Seat 1 (Picker) leads Q♣ (trump) and Seat 2 holds only [A♦, 10♦] in trump!
  const hands: CardId[][] = [
    ['Q-spades', 'J-clubs', 'K-diamonds', '9-diamonds', '8-hearts', '7-hearts'],
    ['Q-clubs', 'Q-hearts', 'J-spades', '7-spades', '8-spades', '9-clubs'],
    ['A-diamonds', '10-diamonds', '9-hearts', '7-clubs', 'K-clubs', '8-clubs'],
    ['Q-diamonds', 'J-hearts', 'A-hearts', 'A-spades', 'K-spades', '9-spades'],
    ['J-diamonds', '8-diamonds', '10-hearts', 'K-hearts', '10-clubs', 'A-clubs'],
  ];
  const blind: CardId[] = ['7-diamonds', '10-spades'];

  let state = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 0,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  state = applyPickDecision(state, 1, true);
  state = applyBury(state, 1, ['7-diamonds', '10-spades']);
  const callOpt = getCallableOptions(state.hands[1], state.rules, state.buried).find(
    (o) => o.type === 'call' && o.suit === 'clubs',
  )!;
  state = applyCallDecision(state, 1, callOpt);
  // Seat 1 (Picker) leads Q♣ -> Seat 2 (Defender, holds only A♦ and 10♦ in trump) is forced to shed 10♦
  state = applyPlayCard(state, 1, 'Q-clubs');

  const advice = getStrategicAdvice(state, 2);
  assert.ok(advice);
  assert.ok(advice.recommendedAction?.type === 'play');
  assert.equal(advice.recommendedAction.cardId, '10-diamonds');
  assert.equal(advice.tacticTag, 'Forced Shed');
  assert.ok(!/duck cheaply|Duck Safely/i.test(advice.detail), advice.detail);

  const forcedTenReview = evaluateHumanDecision(state, {
    type: 'play-card',
    seat: 2,
    cardId: '10-diamonds',
  });
  assert.ok(forcedTenReview);
  assert.equal(forcedTenReview.classification, 'best');
  assert.ok(!/duck cheaply/i.test(forcedTenReview.coachComment), forcedTenReview.coachComment);

  // Also verify confirmed enemy lead does not voluntarily dump 10♦ when Q♣ can win:
  // Seat 0 holds [Q♣, 10♦], Seat 1 (Picker = confirmed enemy) leads J♣
  const enemyLeadState = {
    ...state,
    hands: state.hands.map((h, i) =>
      i === 0 ? [getCard('Q-clubs'), getCard('10-diamonds')] : h,
    ),
    turnSeat: 0,
    currentTrick: {
      number: 1,
      leadSeat: 1,
      leadEffectiveSuit: 'trump' as const,
      plays: [{ seat: 1, card: getCard('J-clubs') }],
      winnerSeat: null,
      points: 2,
    },
  };
  const choice = choosePlayCard(enemyLeadState, 0, players[0].personality, () => 0.5);
  assert.equal(choice, 'Q-clubs');
});

test('Play review captures playContext and buildTrickReviewSnapshot replays exact trick with fallback', () => {
  const players = createDefaultPlayers(5, 'hard');
  const rng = createSeededRng(777);
  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowCracking: false },
    dealerSeat: 4,
    rng,
  });

  const entries: MoveReviewEntry[] = [];
  while (state.phase !== 'hand-over') {
    if (state.phase === 'trick-over') {
      state = advanceAfterTrick(state);
      continue;
    }
    const seat = state.turnSeat;
    if (state.phase === 'picking') {
      const pick = seat === 0;
      const action = { type: 'pick' as const, seat, pick };
      if (seat === 0) {
        const rev = evaluateHumanDecision(state, action);
        if (rev) entries.push(rev);
      }
      state = applyPickDecision(state, seat, pick);
    } else if (state.phase === 'burying') {
      const cardIds: [CardId, CardId] = [state.hands[seat][6].id, state.hands[seat][7].id];
      const action = { type: 'bury' as const, seat, cardIds };
      if (seat === 0) {
        const rev = evaluateHumanDecision(state, action);
        if (rev) entries.push(rev);
      }
      state = applyBury(state, seat, cardIds);
    } else if (state.phase === 'calling') {
      const opt = getCallableOptions(state.hands[seat], state.rules, state.buried)[0];
      const action = { type: 'call' as const, seat, option: opt };
      if (seat === 0) {
        const rev = evaluateHumanDecision(state, action);
        if (rev) entries.push(rev);
      }
      state = applyCallDecision(state, seat, opt);
    } else if (state.phase === 'playing') {
      const cardId = choosePlayCard(state, seat, players[seat].personality, rng);
      const action = { type: 'play-card' as const, seat, cardId };
      if (seat === 0) {
        const rev = evaluateHumanDecision(state, action);
        if (rev) entries.push(rev);
      }
      state = applyPlayCard(state, seat, cardId);
    }
  }

  const trickEntries = entries.filter((e) => e.phase === 'playing');
  assert.equal(trickEntries.length, 6);
  for (const e of trickEntries) {
    assert.ok(e.playContext, `Expected playContext on trick ${e.trickNumber}`);
    assert.equal(e.playContext.handBeforeIds.length, 7 - e.trickNumber);
    assert.ok(e.playContext.legalPlayIds.includes(e.playContext.playedCardId));

    const snap = buildTrickReviewSnapshot(state, e.trickNumber, e, 0);
    assert.ok(snap);
    assert.equal(snap.trickNumber, e.trickNumber);
    assert.equal(snap.plays.length, 5);
    assert.equal(snap.playsBefore.length, e.playContext.playsBefore.length);
    assert.equal(snap.trickPointsBefore, e.playContext.trickPointsBefore);
    assert.ok(snap.handAtDecision && snap.handAtDecision.length === e.playContext.handBeforeIds.length);
    assert.equal(
      snap.handAtDecision.filter((c) => c.isPlayed).length,
      1,
    );

    // Legacy fallback when playContext is omitted
    const legacyEntry: MoveReviewEntry = { ...e, playContext: undefined };
    const legacySnap = buildTrickReviewSnapshot(state, e.trickNumber, legacyEntry, 0);
    assert.ok(legacySnap);
    assert.equal(legacySnap.playsBefore.length, e.playContext.playsBefore.length);
    assert.equal(legacySnap.trickPointsBefore, e.playContext.trickPointsBefore);
    assert.equal(legacySnap.handAtDecision, null);
  }
});

test('Burning a higher non-equivalent trump under Picker is flagged as a blunder (while equivalent Queens stay best)', () => {
  const players = createDefaultPlayers(5, 'hard');
  const hands: CardId[][] = [
    ['Q-hearts', '9-diamonds', 'A-spades', '10-spades', '8-spades', '7-spades'], // seat 0 (defender)
    ['Q-clubs', 'J-clubs', 'A-diamonds', '10-diamonds', '8-clubs', '9-clubs'], // seat 1 (picker)
    ['Q-diamonds', 'J-spades', 'J-hearts', '7-hearts', '8-hearts', '9-hearts'], // seat 2
    ['J-diamonds', '8-diamonds', '7-diamonds', 'K-hearts', '10-hearts', 'A-hearts'], // seat 3
    ['Q-spades', 'K-diamonds', 'K-clubs', '10-clubs', 'A-clubs', '9-spades'], // seat 4
  ];
  const blind: CardId[] = ['7-clubs', 'K-spades'];

  let state = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 0, // seat 1 acts first
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  state = applyPickDecision(state, 1, true);
  state = applyBury(state, 1, ['7-clubs', 'K-spades']);
  const callClubs = getCallableOptions(state.hands[1], state.rules, state.buried).find(
    (o) => o.type === 'call' && o.suit === 'clubs',
  )!;
  state = applyCallDecision(state, 1, callClubs);

  // Picker (seat 1) leads Q♣ (or Q♠); seat 0 holds Q♥ and 9♦ and burns Q♥
  const stateQClubsLead = applyPlayCard(state, 1, 'Q-clubs');
  const qhState = {
    ...stateQClubsLead,
    turnSeat: 0,
    currentTrick: {
      ...stateQClubsLead.currentTrick,
      plays: [{ seat: 1, card: getCard('Q-clubs') }],
    },
  };
  const qhUnderQClubs = evaluateHumanDecision(qhState, {
    type: 'play-card',
    seat: 0,
    cardId: 'Q-hearts',
  });
  assert.ok(qhUnderQClubs);
  assert.equal(qhUnderQClubs.classification, 'blunder');
  assert.ok(qhUnderQClubs.accuracyScore <= 15);
  assert.ok(qhUnderQClubs.coachComment.includes('Play 9♦'), qhUnderQClubs.coachComment);

  // Same when Picker leads Q♠
  const qhUnderQSpadesState = {
    ...state,
    hands: state.hands.map((h, i) =>
      i === 1 ? h.map((c) => (c.id === 'Q-clubs' ? getCard('Q-spades') : c)) : h,
    ),
    turnSeat: 0,
    currentTrick: {
      number: 1,
      leadSeat: 1,
      leadEffectiveSuit: 'trump' as const,
      plays: [{ seat: 1, card: getCard('Q-spades') }],
      winnerSeat: null,
      points: 3,
    },
  };
  const qhUnderQSpades = evaluateHumanDecision(qhUnderQSpadesState, {
    type: 'play-card',
    seat: 0,
    cardId: 'Q-hearts',
  });
  assert.ok(qhUnderQSpades);
  assert.equal(qhUnderQSpades.classification, 'blunder');

  // Burning J♣ over 9♦, J♣ over J♦ (with J♠/J♥ unseen), and non-equivalent 9♦ over 7♦ under Picker's Q♣ -> blunder
  const jcVs9dState = {
    ...qhState,
    hands: qhState.hands.map((h, i) =>
      i === 0 ? [getCard('J-clubs'), getCard('9-diamonds')] : h,
    ),
  };
  assert.equal(
    evaluateHumanDecision(jcVs9dState, { type: 'play-card', seat: 0, cardId: 'J-clubs' })
      ?.classification,
    'blunder',
  );

  const jcVsJdState = {
    ...qhState,
    hands: qhState.hands.map((h, i) =>
      i === 0 ? [getCard('J-clubs'), getCard('J-diamonds')] : h,
    ),
  };
  assert.equal(
    evaluateHumanDecision(jcVsJdState, { type: 'play-card', seat: 0, cardId: 'J-clubs' })
      ?.classification,
    'blunder',
  );

  const d9VsD7State = {
    ...qhState,
    hands: qhState.hands.map((h, i) =>
      i === 0 ? [getCard('9-diamonds'), getCard('7-diamonds')] : h,
    ),
  };
  assert.equal(
    evaluateHumanDecision(d9VsD7State, { type: 'play-card', seat: 0, cardId: '9-diamonds' })
      ?.classification,
    'blunder',
  );

  // Holding ONLY touching Q♠ and Q♥ under Picker's Q♣ -> playing either is still 'best' (100%)
  const touchingQueensState = {
    ...qhState,
    hands: qhState.hands.map((h, i) =>
      i === 0 ? [getCard('Q-spades'), getCard('Q-hearts')] : h,
    ),
  };
  const qsReview = evaluateHumanDecision(touchingQueensState, {
    type: 'play-card',
    seat: 0,
    cardId: 'Q-spades',
  });
  const qhEquivReview = evaluateHumanDecision(touchingQueensState, {
    type: 'play-card',
    seat: 0,
    cardId: 'Q-hearts',
  });
  assert.equal(qsReview?.classification, 'best');
  assert.equal(qsReview?.accuracyScore, 100);
  assert.equal(qhEquivReview?.classification, 'best');
  assert.equal(qhEquivReview?.accuracyScore, 100);

  // Holding Q♥ and J♦ under Picker's Q♣ -> Coach recommends J♦, playing Q♥ is blunder
  const qhVsJdState = {
    ...qhState,
    hands: qhState.hands.map((h, i) =>
      i === 0 ? [getCard('Q-hearts'), getCard('J-diamonds')] : h,
    ),
  };
  const jdAdvice = getStrategicAdvice(qhVsJdState, 0);
  assert.ok(jdAdvice?.recommendedAction?.type === 'play');
  assert.equal(jdAdvice.recommendedAction.cardId, 'J-diamonds');
  const qhOverJdReview = evaluateHumanDecision(qhVsJdState, {
    type: 'play-card',
    seat: 0,
    cardId: 'Q-hearts',
  });
  assert.equal(qhOverJdReview?.classification, 'blunder');

  // Holding K♦ and 9♦ under Picker's Q♣ -> Coach recommends 9♦, playing K♦ is blunder
  const kdVs9dState = {
    ...qhState,
    hands: qhState.hands.map((h, i) =>
      i === 0 ? [getCard('K-diamonds'), getCard('9-diamonds')] : h,
    ),
  };
  const d9Advice = getStrategicAdvice(kdVs9dState, 0);
  assert.ok(d9Advice?.recommendedAction?.type === 'play');
  assert.equal(d9Advice.recommendedAction.cardId, '9-diamonds');
  const kdOver9dReview = evaluateHumanDecision(kdVs9dState, {
    type: 'play-card',
    seat: 0,
    cardId: 'K-diamonds',
  });
  assert.equal(kdOver9dReview?.classification, 'blunder');

  // Under-trumping with a Queen when void in a fail suit -> blunder
  const underTrumpState = {
    ...state,
    hands: state.hands.map((h, i) =>
      i === 0 ? [getCard('Q-hearts'), getCard('7-spades')] : h,
    ),
    turnSeat: 0,
    currentTrick: {
      number: 1,
      leadSeat: 2,
      leadEffectiveSuit: 'clubs' as const,
      plays: [
        { seat: 2, card: getCard('9-clubs') },
        { seat: 1, card: getCard('Q-clubs') },
      ],
      winnerSeat: null,
      points: 3,
    },
  };
  const underTrumpReview = evaluateHumanDecision(underTrumpState, {
    type: 'play-card',
    seat: 0,
    cardId: 'Q-hearts',
  });
  assert.equal(underTrumpReview?.classification, 'blunder');

  // Overtaking an ally's Q♠ with Q♣ while holding 9♦ -> mistake (Queen overkill)
  const allyOverkillState = {
    ...state,
    hands: state.hands.map((h, i) =>
      i === 0 ? [getCard('Q-clubs'), getCard('9-diamonds')] : h,
    ),
    turnSeat: 0,
    partnerRevealed: true,
    currentTrick: {
      number: 1,
      leadSeat: 2,
      leadEffectiveSuit: 'trump' as const,
      plays: [
        { seat: 2, card: getCard('Q-spades') }, // defender ally (picker is seat 1, partner is seat 3)
      ],
      winnerSeat: null,
      points: 3,
    },
  };
  const overkillReview = evaluateHumanDecision(allyOverkillState, {
    type: 'play-card',
    seat: 0,
    cardId: 'Q-clubs',
  });
  assert.equal(overkillReview?.classification, 'mistake');
  assert.ok(overkillReview?.coachComment.includes('Overkill'), overkillReview?.coachComment);
  assert.ok(overkillReview?.coachComment.includes('Play 9♦'), overkillReview?.coachComment);
});

test('Coach review gives unambiguous explanations across burying, picking, calling, cracking, and play comparisons', () => {
  const players = createDefaultPlayers(5, 'hard');
  const forbiddenVague = /squeezes out maximum value|slightly sharper|was stronger here|or a key void|Coach preferred|Coach leaned/i;

  // 1. Screenshot bury scenario (calibrated): A♣ & 10♣ (21 pts) is best vs 10♣ & 8♣ (10 pts)
  const screenshotHands: CardId[][] = [
    ['Q-spades', 'J-spades', 'A-diamonds', '9-diamonds', '7-diamonds', '8-clubs'],
    ['Q-clubs', 'Q-hearts', 'Q-diamonds', 'J-clubs', 'J-hearts', 'J-diamonds'],
    ['10-diamonds', 'K-diamonds', '8-diamonds', '7-diamonds', 'K-clubs', '9-clubs'],
    ['A-spades', '10-spades', 'K-spades', '9-spades', '8-spades', '7-spades'],
    ['A-hearts', '10-hearts', 'K-hearts', '9-hearts', '8-hearts', '7-hearts'],
  ];
  let state = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4,
    customDeal: {
      hands: screenshotHands.map((h) => h.map(getCard)),
      blind: (['A-clubs', '10-clubs'] as CardId[]).map(getCard),
    },
  });
  state = applyPickDecision(state, 0, true);

  const aTenReview = evaluateHumanDecision(state, {
    type: 'bury',
    seat: 0,
    cardIds: ['A-clubs', '10-clubs'],
  });
  assert.ok(aTenReview);
  assert.equal(aTenReview.classification, 'best');
  assert.equal(aTenReview.bestActionLabel, 'Bury A♣ & 10♣');
  assert.ok(aTenReview.coachComment.includes('21 safe pts'), aTenReview.coachComment);

  const tenEightReview = evaluateHumanDecision(state, {
    type: 'bury',
    seat: 0,
    cardIds: ['10-clubs', '8-clubs'],
  });
  assert.ok(tenEightReview);
  assert.equal(tenEightReview.bestActionLabel, 'Bury A♣ & 10♣');
  assert.ok(!forbiddenVague.test(tenEightReview.coachComment), tenEightReview.coachComment);
  assert.ok(tenEightReview.coachComment.includes('10 pts vs. 21'), tenEightReview.coachComment);
  assert.ok(tenEightReview.coachComment.includes('A♣'), tenEightReview.coachComment);
  assert.ok(
    tenEightReview.coachComment.includes('3 ♣ cards left among 4 other players'),
    tenEightReview.coachComment,
  );

  // Burying A♣ & 8♣ leaves 10♣ as the highest club in play — must NOT call 10♣ "without the Ace"
  const aEightReview = evaluateHumanDecision(state, {
    type: 'bury',
    seat: 0,
    cardIds: ['A-clubs', '8-clubs'],
  });
  assert.ok(aEightReview);
  assert.ok(!forbiddenVague.test(aEightReview.coachComment), aEightReview.coachComment);
  assert.ok(aEightReview.coachComment.includes('now boss with A♣ buried'), aEightReview.coachComment);
  assert.ok(!aEightReview.coachComment.includes('without the Ace'), aEightReview.coachComment);

  // Leading A♣ when 10♣ & 8♣ are buried warns explicitly about the guaranteed void
  let leadState = applyBury(state, 0, ['10-clubs', '8-clubs']);
  leadState = applyCallDecision(
    leadState,
    0,
    getCallableOptions(leadState.hands[0], leadState.rules, leadState.buried)[0],
  );
  const leadAceReview = evaluateHumanDecision(leadState, {
    type: 'play-card',
    seat: 0,
    cardId: 'A-clubs',
  });
  assert.ok(leadAceReview);
  assert.equal(leadAceReview.bestActionLabel, 'Play Q♠');
  assert.ok(
    leadAceReview.coachComment.includes('3 ♣ cards left among 4 other players'),
    leadAceReview.coachComment,
  );

  // 2. Burying that leaves no callable partner suit (forcing Go It Alone) vs keeping a callable suit
  const callPreserveHands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '7-spades', '8-spades'],
    ['Q-hearts', 'Q-diamonds', 'J-spades', 'J-hearts', 'J-diamonds', '10-diamonds'],
    ['K-diamonds', '9-diamonds', '8-diamonds', '7-diamonds', 'A-clubs', '10-clubs'],
    ['A-spades', '10-spades', 'K-spades', '9-spades', 'A-hearts', 'K-hearts'],
    ['K-clubs', '9-clubs', '8-clubs', '7-clubs', '9-hearts', '8-hearts'],
  ];
  let callBuryState = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4,
    customDeal: {
      hands: callPreserveHands.map((h) => h.map(getCard)),
      blind: (['10-hearts', '7-hearts'] as CardId[]).map(getCard),
    },
  });
  callBuryState = applyPickDecision(callBuryState, 0, true);
  // Burying 7-spades & 8-spades voids spades and leaves hearts as callable,
  // while burying 10-hearts & 7-hearts voids hearts and leaves spades callable.
  // Burying 7-spades & 8-spades vs burying 10-hearts & 7-hearts: check explicit void/points explanation
  const missedTenBury = evaluateHumanDecision(callBuryState, {
    type: 'bury',
    seat: 0,
    cardIds: ['7-spades', '8-spades'],
  });
  assert.ok(missedTenBury);
  assert.ok(!forbiddenVague.test(missedTenBury.coachComment), missedTenBury.coachComment);
  assert.ok(
    missedTenBury.coachComment.includes('10♥') && missedTenBury.coachComment.includes('0 pts vs. 10'),
    missedTenBury.coachComment,
  );

  // 3. Picking close judgment call / mistake explains exact strengths & weaknesses
  const marginalPickState = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4,
    customDeal: {
      hands: [
        (['Q-clubs', 'J-diamonds', '9-diamonds', 'A-hearts', '8-clubs', '7-spades'] as CardId[]).map(getCard),
        (['Q-spades', 'J-clubs', 'A-diamonds', '10-diamonds', 'K-clubs', '9-clubs'] as CardId[]).map(getCard),
        (['Q-hearts', 'J-spades', 'K-diamonds', '8-diamonds', 'A-spades', '10-spades'] as CardId[]).map(getCard),
        (['Q-diamonds', 'J-hearts', '7-diamonds', '10-clubs', 'K-spades', '9-spades'] as CardId[]).map(getCard),
        (['A-clubs', '7-clubs', '8-spades', '10-hearts', 'K-hearts', '9-hearts'] as CardId[]).map(getCard),
      ],
      blind: (['8-hearts', '7-hearts'] as CardId[]).map(getCard),
    },
  });
  const passReview = evaluateHumanDecision(marginalPickState, {
    type: 'pick',
    seat: 0,
    pick: false,
  });
  assert.ok(passReview);
  assert.ok(!forbiddenVague.test(passReview.coachComment), passReview.coachComment);
  assert.ok(passReview.coachComment.includes('Q♣'), passReview.coachComment);

  // 4. Calling comparison contrasts hold-card counts and points risked
  const callCompHands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '7-clubs', 'K-spades'],
    ['Q-hearts', 'Q-diamonds', 'J-spades', 'J-hearts', 'J-diamonds', '10-diamonds'],
    ['K-diamonds', '9-diamonds', '8-diamonds', '7-diamonds', 'A-clubs', '10-clubs'],
    ['A-spades', '10-spades', '9-spades', '8-spades', '7-spades', '9-clubs'],
    ['A-hearts', '10-hearts', 'K-hearts', '9-hearts', '8-hearts', '7-hearts'],
  ];
  let callState = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4,
    customDeal: {
      hands: callCompHands.map((h) => h.map(getCard)),
      blind: (['8-clubs', '7-spades'] as CardId[]).map(getCard),
    },
  });
  callState = applyPickDecision(callState, 0, true);
  callState = applyBury(callState, 0, ['8-clubs', '7-spades']);
  const callOptions = getCallableOptions(callState.hands[0], callState.rules, callState.buried);
  const callSpades = callOptions.find((o) => o.type === 'call' && o.suit === 'spades')!;
  const callReview = evaluateHumanDecision(callState, {
    type: 'call',
    seat: 0,
    option: callSpades,
  });
  assert.ok(callReview);
  assert.ok(!forbiddenVague.test(callReview.coachComment), callReview.coachComment);
  assert.ok(callReview.coachComment.includes('K♠'), callReview.coachComment);

  // 5. Cracking mistake explains exact Queen/trump count vs threshold
  const crackState = {
    ...callState,
    phase: 'cracking' as const,
    turnSeat: 1,
    crackingQueue: [1, 2, 3, 4],
    hands: callState.hands.map((h, i) =>
      i === 1
        ? (['J-clubs', 'J-spades', '9-diamonds', 'A-clubs', '8-clubs', '7-clubs'] as CardId[]).map(getCard)
        : h,
    ),
  };
  const crackReview = evaluateHumanDecision(crackState, {
    type: 'crack',
    seat: 1,
    crack: true,
  });
  assert.ok(crackReview);
  assert.equal(crackReview.classification, 'mistake');
  assert.ok(!forbiddenVague.test(crackReview.coachComment), crackReview.coachComment);
  assert.ok(
    crackReview.coachComment.includes('0 Queens') && crackReview.coachComment.includes('3 trumps'),
    crackReview.coachComment,
  );

  // 6. Sweep 20 simulated hands of evaluateHumanDecision to verify zero vague fallback copy
  const rng = createSeededRng(90210);
  for (let h = 0; h < 20; h++) {
    let sim = startNewHand({
      players,
      rules: DEFAULT_HOUSE_RULES,
      dealerSeat: h % 5,
      rng,
    });
    while (sim.phase !== 'hand-over') {
      const seat = sim.turnSeat;
      if (sim.phase === 'trick-over') {
        sim = advanceAfterTrick(sim);
      } else if (sim.phase === 'picking') {
        const rev = evaluateHumanDecision(sim, { type: 'pick', seat, pick: true });
        assert.ok(rev && !forbiddenVague.test(rev.coachComment), rev?.coachComment);
        const revPass = evaluateHumanDecision(sim, { type: 'pick', seat, pick: false });
        assert.ok(revPass && !forbiddenVague.test(revPass.coachComment), revPass?.coachComment);
        sim = applyPickDecision(sim, seat, seat === 0);
      } else if (sim.phase === 'burying') {
        const hand = sim.hands[seat];
        const rev = evaluateHumanDecision(sim, {
          type: 'bury',
          seat,
          cardIds: [hand[0].id, hand[1].id],
        });
        assert.ok(rev && !forbiddenVague.test(rev.coachComment), rev?.coachComment);
        sim = applyBury(sim, seat, [hand[0].id, hand[1].id]);
      } else if (sim.phase === 'calling') {
        const opts = getCallableOptions(sim.hands[seat], sim.rules, sim.buried);
        for (const opt of opts) {
          const rev = evaluateHumanDecision(sim, { type: 'call', seat, option: opt });
          assert.ok(rev && !forbiddenVague.test(rev.coachComment), rev?.coachComment);
        }
        sim = applyCallDecision(sim, seat, opts[0]);
      } else if (sim.phase === 'cracking') {
        for (const crack of [true, false]) {
          const rev = evaluateHumanDecision(sim, { type: 'crack', seat, crack });
          assert.ok(rev && !forbiddenVague.test(rev.coachComment), rev?.coachComment);
        }
        sim = { ...sim, crackingQueue: sim.crackingQueue.slice(1), turnSeat: sim.crackingQueue[1] ?? sim.dealerSeat, phase: sim.crackingQueue.length > 1 ? 'cracking' : 'playing' };
      } else if (sim.phase === 'playing') {
        const legal = getLegalPlays(sim, seat);
        for (const card of legal) {
          const rev = evaluateHumanDecision(sim, { type: 'play-card', seat, cardId: card.id });
          assert.ok(rev && !forbiddenVague.test(rev.coachComment), rev?.coachComment);
        }
        sim = applyPlayCard(sim, seat, legal[0].id);
      }
    }
  }
});

test('Partner overtaking Picker low 8♦ with Q♣ uses Take Control copy instead of Conserve', () => {
  const players = createDefaultPlayers(5, 'hard').map((p, idx) => ({
    ...p,
    name: ['Heidi', 'Loren', 'You', 'Otto', 'Karl'][idx],
  }));
  const hands: CardId[][] = [
    ['9-diamonds', 'A-spades', '10-spades', 'K-spades', '8-spades', '7-spades'], // Heidi (0)
    ['Q-spades', '8-diamonds', 'J-clubs', 'J-spades', 'K-clubs', '7-clubs'], // Loren (1, Picker)
    ['Q-clubs', 'Q-hearts', 'J-diamonds', 'A-clubs', '8-clubs', '9-clubs'], // You (2, Partner)
    ['J-hearts', '10-clubs', 'A-hearts', '10-hearts', 'K-hearts', '9-hearts'], // Otto (3)
    ['Q-diamonds', '7-diamonds', 'K-diamonds', '8-hearts', '7-hearts', '9-spades'], // Karl (4)
  ];
  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, partnerRule: 'jack-of-diamonds', allowCracking: false },
    dealerSeat: 0, // Loren (1) leads Trick 1
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: (['10-diamonds', 'A-diamonds'] as CardId[]).map(getCard),
    },
  });
  state = applyPickDecision(state, 1, true);
  state = applyBury(state, 1, ['10-diamonds', 'A-diamonds']);
  state = applyPlayCard(state, 1, '8-diamonds');

  const advice = getStrategicAdvice(state, 2);
  assert.ok(advice);
  assert.ok(advice.recommendedAction?.type === 'play');
  assert.equal(advice.recommendedAction.cardId, 'Q-clubs');
  assert.equal(advice.tacticTag, 'Take Control');
  assert.ok(!/cheaply to conserve stronger cards/i.test(advice.detail), advice.detail);
  assert.ok(/take control/i.test(advice.detail), advice.detail);
});

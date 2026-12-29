import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultPlayers } from '../ai';
import { getCard } from '../cards';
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
import {
  analyzeSuspicionThroughTrick,
  getSuspicionBeforePlay,
  isSuspicionApplicable,
} from '../suspicion';
import { CardId, GameState } from '../types';

function makeScreenshotHand() {
  // Seats: 0=You, 1=Danny (Picker), 2=Klara (Partner, holds A♠ called or J♦), 3=Otto (Lead), 4=Greta
  const players = createDefaultPlayers(5, 'hard').map((p, idx) => ({
    ...p,
    name: ['You', 'Danny', 'Klara', 'Otto', 'Greta'][idx],
  }));
  const hands: CardId[][] = [
    ['7-hearts', '10-hearts', 'K-spades', '8-spades', '7-clubs', 'K-clubs'], // You (0)
    ['Q-clubs', 'J-hearts', 'A-diamonds', '10-diamonds', '9-clubs', '7-spades'], // Danny (1, Picker)
    ['Q-spades', 'A-clubs', 'A-spades', '8-clubs', '9-spades', 'K-diamonds'], // Klara (2, Partner)
    ['8-hearts', 'Q-hearts', 'J-clubs', 'J-spades', '10-clubs', 'K-hearts'], // Otto (3, Lead)
    ['9-hearts', 'Q-diamonds', 'J-diamonds', '9-diamonds', '8-diamonds', '7-diamonds'], // Greta (4)
  ];
  const blind: CardId[] = ['A-hearts', '10-spades'];

  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowCracking: true },
    dealerSeat: 2, // Otto (seat 3) leads first
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });

  // Otto(3), Greta(4), You(0) pass -> Danny(1) picks!
  state = applyPickDecision(state, 3, false);
  state = applyPickDecision(state, 4, false);
  state = applyPickDecision(state, 0, false);
  state = applyPickDecision(state, 1, true);
  state = applyBury(state, 1, ['A-hearts', '10-spades']);
  const callSpades = getCallableOptions(state.hands[1], state.rules, state.buried).find(
    (o) => o.type === 'call' && o.cardId === 'A-spades',
  )!;
  state = applyCallDecision(state, 1, callSpades);
  // Skip cracking
  while (state.phase === 'cracking') {
    state = applyCrackDecision(state, state.turnSeat, false);
  }
  return state;
}

test('Flags Klara schmearing A♣ off-suit to Danny (Picker) on Trick 1 as high suspicion', () => {
  let state = makeScreenshotHand();
  assert.equal(isSuspicionApplicable(state), true);
  assert.equal(state.partnerSeat, 2);
  assert.equal(state.partnerRevealed, false);

  // Trick 1 matching the screenshot: Otto 8♥, Greta 9♥, You 7♥, Danny J♥, Klara A♣
  state = applyPlayCard(state, 3, '8-hearts');
  state = applyPlayCard(state, 4, '9-hearts');
  const youReview = evaluateHumanDecision(state, {
    type: 'play-card',
    seat: 0,
    cardId: '7-hearts',
  });
  state = applyPlayCard(state, 0, '7-hearts');
  state = applyPlayCard(state, 1, 'J-hearts');
  state = applyPlayCard(state, 2, 'A-clubs');
  state = advanceAfterTrick(state);

  assert.equal(state.partnerRevealed, false);

  const analysis = analyzeSuspicionThroughTrick(state, 1);
  assert.ok(analysis);
  assert.equal(analysis.partnerUnrevealedAtStart, true);
  assert.equal(analysis.partnerRevealedInTrick, false);
  assert.equal(analysis.currentTrickTells.length, 1);

  const tell = analysis.currentTrickTells[0];
  assert.equal(tell.seat, 2);
  assert.equal(tell.playerName, 'Klara');
  assert.equal(tell.kind, 'schmear-big-offsuit-to-picker');
  assert.equal(tell.level, 'high');
  assert.equal(tell.polarity, 'suspicious');
  assert.equal(tell.isOffSuit, true);
  assert.equal(tell.isLastToAct, true);
  assert.equal(tell.points, 11);
  assert.ok(tell.reason.includes('Klara'));
  assert.ok(tell.reason.includes('A♣'));
  assert.ok(tell.reason.includes('Danny'));
  assert.ok(tell.reason.includes('J♥'));
  assert.ok(tell.reason.includes('suspicious'));
  assert.equal(analysis.afterBySeat[2].level, 'high');

  const snapshot = buildTrickReviewSnapshot(state, 1, youReview, 0);
  assert.ok(snapshot);
  assert.ok(snapshot.suspicion);
  const klaraPlay = snapshot.plays.find((p) => p.seat === 2)!;
  assert.equal(klaraPlay.timing, 'after');
  assert.equal(klaraPlay.suspicionTell?.level, 'high');
  assert.equal(klaraPlay.wasPartnerHiddenAtDecision, true);
});

test('Suspicion carries into Trick 2 and informs Coach Review when feeding a suspected partner', () => {
  let state = makeScreenshotHand();

  // Trick 1: Klara schmears A♣ (+11p) off-suit to Danny (Picker)
  state = applyPlayCard(state, 3, '8-hearts');
  state = applyPlayCard(state, 4, '9-hearts');
  state = applyPlayCard(state, 0, '7-hearts');
  state = applyPlayCard(state, 1, 'J-hearts');
  state = applyPlayCard(state, 2, 'A-clubs');
  state = advanceAfterTrick(state);

  // Trick 2: Danny leads Q♣, Klara takes? No, put Klara winning with Q♠ while You hold 10♥ & K♣
  state = {
    ...state,
    hands: state.hands.map((h, i) =>
      i === 0 ? [getCard('10-hearts'), getCard('K-clubs')] : h,
    ),
    turnSeat: 0,
    currentTrick: {
      number: 2,
      leadSeat: 2,
      leadEffectiveSuit: 'trump',
      plays: [
        { seat: 2, card: getCard('Q-spades') },
        { seat: 3, card: getCard('J-clubs') },
        { seat: 4, card: getCard('7-diamonds') },
      ],
      winnerSeat: null,
      points: 5,
    },
  };

  const beforeMap = getSuspicionBeforePlay(state);
  assert.ok(beforeMap);
  assert.equal(beforeMap[2].level, 'high');

  const feedReview = evaluateHumanDecision(state, {
    type: 'play-card',
    seat: 0,
    cardId: '10-hearts',
  });
  assert.ok(feedReview);
  assert.equal(feedReview.classification, 'blunder');
  assert.ok(feedReview.coachComment.includes('Klara'), feedReview.coachComment);
  assert.ok(feedReview.coachComment.includes('suspicious'), feedReview.coachComment);
  assert.ok(feedReview.coachComment.includes('Trick 1'), feedReview.coachComment);
});

test('Suspicion never peeks at state.partnerSeat (same tell fires on a real defender)', () => {
  let state = makeScreenshotHand();
  // Swap partnerSeat to Otto (seat 3) while Klara (seat 2) still throws A♣ off-suit to Danny!
  state = { ...state, partnerSeat: 3 };
  state = applyPlayCard(state, 3, '8-hearts');
  state = applyPlayCard(state, 4, '9-hearts');
  state = applyPlayCard(state, 0, '7-hearts');
  state = applyPlayCard(state, 1, 'J-hearts');
  state = applyPlayCard(state, 2, 'A-clubs');
  state = advanceAfterTrick(state);

  const analysis = analyzeSuspicionThroughTrick(state, 1);
  assert.ok(analysis);
  assert.equal(analysis.tellBySeatInTrick[2]?.level, 'high');
  assert.equal(analysis.tellBySeatInTrick[3], undefined);
});

test('Clears Defender on cracking, non-called lead in called suit, void in called suit, and overtaking Picker', () => {
  let state = makeScreenshotHand();
  // Seat 3 (Otto) cracks -> cleared immediately before Trick 1
  const crackedState = { ...state, crackedBySeat: 3 };
  const crackedMap = getSuspicionBeforePlay(crackedState);
  assert.ok(crackedMap);
  assert.equal(crackedMap[3].level, 'cleared');
  assert.equal(crackedMap[3].isCleared, true);

  // Otto leads 8♠ (non-called card of called suit A♠) -> cleared by rule!
  let s1 = {
    ...state,
    hands: state.hands.map((h, i) =>
      i === 3 ? [getCard('8-spades'), ...h.slice(0, 5)] : h,
    ),
  };
  s1 = applyPlayCard(s1, 3, '8-spades');
  // Greta (4) is void in spades and throws 8♦ -> cleared by void in called suit!
  s1 = applyPlayCard(s1, 4, '8-diamonds');
  const midMap = getSuspicionBeforePlay(s1);
  assert.ok(midMap);
  assert.equal(midMap[3].level, 'cleared');
  assert.equal(midMap[3].primaryTell?.kind, 'led-called-suit-non-card');
  assert.equal(midMap[4].level, 'cleared');
  assert.equal(midMap[4].primaryTell?.kind, 'void-called-suit');

  // Overtaking Picker's winning trump with Q♥ signals Defender (unlikely)
  let s2 = makeScreenshotHand();
  s2 = {
    ...s2,
    turnSeat: 1,
    currentTrick: {
      number: 1,
      leadSeat: 1,
      leadEffectiveSuit: null,
      plays: [],
      winnerSeat: null,
      points: 0,
    },
  };
  s2 = applyPlayCard(s2, 1, 'J-hearts');
  s2 = applyPlayCard(s2, 2, 'K-diamonds');
  s2 = applyPlayCard(s2, 3, 'Q-hearts');
  s2 = applyPlayCard(s2, 4, '9-diamonds');
  s2 = applyPlayCard(s2, 0, '7-hearts');
  s2 = advanceAfterTrick(s2);

  const overtakeAnalysis = analyzeSuspicionThroughTrick(s2, 1);
  assert.ok(overtakeAnalysis);
  assert.equal(overtakeAnalysis.tellBySeatInTrick[3]?.kind, 'overtook-picker-trump');
  assert.equal(overtakeAnalysis.tellBySeatInTrick[3]?.polarity, 'unlikely');
  assert.equal(overtakeAnalysis.afterBySeat[3].level, 'low');
});

test('Stops recording new tells once the partner card is revealed mid-trick', () => {
  let state = makeScreenshotHand();
  // Seat 1 (Danny, Picker) leads 7♠ (called suit) -> Klara (2) reveals A♠ immediately at #2!
  // Any subsequent big off-suit throws by Otto(3), Greta(4), or You(0) must NOT record suspicion tells.
  state = {
    ...state,
    hands: state.hands.map((h, i) => {
      if (i === 3) return [getCard('A-hearts'), getCard('Q-hearts'), getCard('J-clubs'), getCard('J-spades'), getCard('10-clubs'), getCard('K-hearts')];
      return h;
    }),
    turnSeat: 1,
    currentTrick: {
      number: 1,
      leadSeat: 1,
      leadEffectiveSuit: null,
      plays: [],
      winnerSeat: null,
      points: 0,
    },
  };
  state = applyPlayCard(state, 1, '7-spades');
  state = applyPlayCard(state, 2, 'A-spades'); // reveals partner!
  state = applyPlayCard(state, 3, 'A-hearts'); // off-suit 11p AFTER reveal -> ignored
  state = applyPlayCard(state, 4, '9-diamonds'); // void AFTER reveal -> ignored
  state = applyPlayCard(state, 0, '8-spades');
  state = advanceAfterTrick(state);

  assert.equal(state.partnerRevealed, true);
  const analysis = analyzeSuspicionThroughTrick(state, 1);
  assert.ok(analysis);
  assert.equal(analysis.partnerRevealedInTrick, true);
  assert.equal(analysis.currentTrickTells.length, 0);
  assert.equal(analysis.afterBySeat[2].level, 'revealed');
  assert.equal(analysis.afterBySeat[3].level, 'none');
});

test('Classifies off-suit King, on-suit 10, trump pointer, and cumulative escalation', () => {
  // 1) Off-suit King (moderate +30) on Trick 1 -> then off-suit A♣ (+75) on Trick 2 escalates to high!
  let state = makeScreenshotHand();
  state = {
    ...state,
    hands: state.hands.map((h, i) => {
      if (i === 2) return [getCard('K-clubs'), getCard('A-clubs'), getCard('A-spades'), getCard('7-clubs'), getCard('8-clubs'), getCard('9-spades')];
      if (i === 4) return [getCard('A-diamonds'), getCard('9-hearts'), getCard('Q-diamonds'), getCard('J-diamonds'), getCard('8-diamonds'), getCard('7-diamonds')];
      if (i === 1) return [getCard('Q-clubs'), getCard('J-hearts'), getCard('10-diamonds'), getCard('9-clubs'), getCard('7-spades'), getCard('K-diamonds')];
      if (i === 0) return [getCard('7-hearts'), getCard('10-hearts'), getCard('K-spades'), getCard('8-spades'), getCard('Q-spades'), getCard('9-diamonds')];
      return h;
    }),
  };

  // Trick 1: Danny winning with J♥; Klara throws off-suit K♣ (moderate +30)
  state = applyPlayCard(state, 3, '8-hearts');
  state = applyPlayCard(state, 4, '9-hearts');
  state = applyPlayCard(state, 0, '7-hearts');
  state = applyPlayCard(state, 1, 'J-hearts');
  state = applyPlayCard(state, 2, 'K-clubs');
  state = advanceAfterTrick(state);

  const t1 = analyzeSuspicionThroughTrick(state, 1)!;
  assert.equal(t1.tellBySeatInTrick[2]?.kind, 'schmear-king-offsuit-to-picker');
  assert.equal(t1.tellBySeatInTrick[2]?.level, 'moderate');
  assert.equal(t1.afterBySeat[2].level, 'moderate');

  // Trick 2: Danny leads Q♣ (trump); Klara void in trump drops A♣ (high +65 -> escalates!); Greta drops A♦ (high +55 on T2)
  state = applyPlayCard(state, 1, 'Q-clubs');
  state = applyPlayCard(state, 2, 'A-clubs');
  state = applyPlayCard(state, 3, 'J-clubs');
  state = applyPlayCard(state, 4, 'A-diamonds');
  state = applyPlayCard(state, 0, '9-diamonds');
  state = advanceAfterTrick(state);

  const t2 = analyzeSuspicionThroughTrick(state, 2)!;
  assert.equal(t2.priorBySeat[2].level, 'moderate');
  assert.equal(t2.tellBySeatInTrick[2]?.kind, 'schmear-big-offsuit-to-picker');
  assert.equal(t2.tellBySeatInTrick[2]?.level, 'high');
  assert.equal(t2.afterBySeat[2].level, 'high');
  assert.equal(t2.tellBySeatInTrick[4]?.kind, 'schmear-trump-pointer-to-picker');
  assert.equal(t2.tellBySeatInTrick[4]?.level, 'high');

  // 2) On-suit 10 fed under Picker's winning trump (moderate)
  let onSuit = makeScreenshotHand();
  onSuit = {
    ...onSuit,
    hands: onSuit.hands.map((h, i) => {
      if (i === 0) return [getCard('7-hearts'), getCard('K-spades'), getCard('8-spades'), getCard('7-clubs'), getCard('K-clubs'), getCard('9-spades')];
      if (i === 2) return [getCard('10-hearts'), getCard('Q-spades'), getCard('A-clubs'), getCard('A-spades'), getCard('8-clubs'), getCard('K-diamonds')];
      return h;
    }),
  };
  onSuit = applyPlayCard(onSuit, 3, '8-hearts');
  onSuit = applyPlayCard(onSuit, 4, '9-hearts');
  onSuit = applyPlayCard(onSuit, 0, '7-hearts');
  onSuit = applyPlayCard(onSuit, 1, 'J-hearts');
  onSuit = applyPlayCard(onSuit, 2, '10-hearts');
  onSuit = advanceAfterTrick(onSuit);

  const os = analyzeSuspicionThroughTrick(onSuit, 1)!;
  assert.equal(os.tellBySeatInTrick[2]?.kind, 'schmear-big-onsuit-to-picker');
  assert.equal(os.tellBySeatInTrick[2]?.level, 'moderate');
  assert.equal(os.tellBySeatInTrick[2]?.isOffSuit, false);
});

test('Returns null for non-applicable modes (3-player, going alone, leasters)', () => {
  // 3-player
  const players3 = createDefaultPlayers(3, 'medium');
  let s3 = startNewHand({
    players: players3,
    rules: { ...DEFAULT_HOUSE_RULES, playerCount: 3 },
    dealerSeat: 2,
  });
  s3 = applyPickDecision(s3, 0, true);
  s3 = applyBury(s3, 0, [s3.hands[0][0].id, s3.hands[0][1].id]);
  assert.equal(isSuspicionApplicable(s3), false);
  assert.equal(getSuspicionBeforePlay(s3), null);

  // Leaster
  const players5 = createDefaultPlayers(5, 'medium');
  let leaster = startNewHand({
    players: players5,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4,
  });
  for (let i = 0; i < 5; i++) {
    leaster = applyPickDecision(leaster, leaster.turnSeat, false);
  }
  assert.equal(isSuspicionApplicable(leaster), false);
  assert.equal(getSuspicionBeforePlay(leaster), null);
});

test('Eliminates remaining seat as likely partner when 2 others are likely Defenders (Defender view)', () => {
  // Base hand: 0=You (Defender), 1=Danny (Picker), 2=Klara (Partner), 3=Otto, 4=Greta
  let state = makeScreenshotHand();
  // Otto (3) cracks -> cleared Defender pre-play
  // Give seat 0 (You) a trump so You can legally follow Danny's J♥ lead
  state = {
    ...state,
    crackedBySeat: 3,
    hands: state.hands.map((h, i) =>
      i === 0 ? [getCard('7-diamonds'), ...h.filter((c) => c.id !== '7-hearts')] : h,
    ),
    turnSeat: 1,
    currentTrick: {
      number: 1,
      leadSeat: 1,
      leadEffectiveSuit: null,
      plays: [],
      winnerSeat: null,
      points: 0,
    },
  };
  // Trick 1: Danny leads J♥ (trump), Klara follows K♦ (harmless), Otto plays 8♥ (void in trump), Greta overtakes w/ Q♥, You follow 7♦
  state = {
    ...state,
    hands: state.hands.map((h, i) => {
      if (i === 4) return [getCard('Q-hearts'), getCard('Q-diamonds'), getCard('J-diamonds'), getCard('9-diamonds'), getCard('8-diamonds'), getCard('7-hearts')];
      if (i === 3) return [getCard('8-hearts'), getCard('K-hearts'), getCard('10-clubs'), getCard('7-clubs'), getCard('9-clubs'), getCard('8-clubs')];
      if (i === 2) return [getCard('K-diamonds'), getCard('Q-spades'), getCard('A-spades'), getCard('A-clubs'), getCard('9-spades'), getCard('8-spades')];
      if (i === 0) return [getCard('7-diamonds'), getCard('10-hearts'), getCard('K-spades'), getCard('K-clubs'), getCard('9-hearts'), getCard('J-clubs')];
      if (i === 1) return [getCard('Q-clubs'), getCard('J-hearts'), getCard('A-diamonds'), getCard('10-diamonds'), getCard('J-spades'), getCard('7-spades')];
      return h;
    }),
  };

  state = applyPlayCard(state, 1, 'J-hearts');
  state = applyPlayCard(state, 2, 'K-diamonds');
  state = applyPlayCard(state, 3, '8-hearts');
  state = applyPlayCard(state, 4, 'Q-hearts');
  state = applyPlayCard(state, 0, '7-diamonds');
  state = advanceAfterTrick(state);

  // From Defender You (seat 0): Otto cleared + Greta low => Klara is likely partner (moderate)
  const analysis = analyzeSuspicionThroughTrick(state, 1, 0)!;
  assert.ok(analysis);
  const elimTell = analysis.currentTrickTells.find(
    (t) => t.kind === 'eliminated-by-defenders',
  );
  assert.ok(elimTell, 'Expected eliminated-by-defenders tell in Trick 1');
  assert.equal(elimTell.seat, 2);
  assert.equal(elimTell.level, 'moderate');
  assert.equal(elimTell.polarity, 'suspicious');
  assert.ok(elimTell.shortLabel.includes('Otto'));
  assert.ok(elimTell.shortLabel.includes('Greta'));
  assert.ok(elimTell.reason.includes('Klara'));
  assert.equal(analysis.afterBySeat[2].level, 'moderate');
  // Must NOT pollute tellBySeatInTrick on Klara's harmless K♦ card
  assert.equal(analysis.tellBySeatInTrick[2], undefined);
  assert.equal(analysis.tellBySeatInTrick[4]?.kind, 'overtook-picker-trump');

  // Table/neutral view (no viewerSeat) or Picker view (seat 1): only 2 of 4 non-picker seats are defenders
  const neutralAnalysis = analyzeSuspicionThroughTrick(state, 1)!;
  assert.equal(
    neutralAnalysis.currentTrickTells.some((t) => t.kind === 'eliminated-by-defenders'),
    false,
  );
  assert.equal(neutralAnalysis.afterBySeat[2].level, 'none');

  // Coach Review on Trick 2 warns You when feeding Klara (flagged by elimination)
  const trick2State = {
    ...state,
    hands: state.hands.map((h, i) =>
      i === 0 ? [getCard('10-hearts'), getCard('K-clubs')] : h,
    ),
    turnSeat: 0,
    currentTrick: {
      number: 2,
      leadSeat: 2,
      leadEffectiveSuit: 'trump' as const,
      plays: [
        { seat: 2, card: getCard('Q-spades') },
        { seat: 3, card: getCard('K-hearts') },
        { seat: 4, card: getCard('9-diamonds') },
      ],
      winnerSeat: null,
      points: 7,
    },
  };

  const beforeMap = getSuspicionBeforePlay(trick2State, 0)!;
  assert.equal(beforeMap[2].level, 'moderate');
  assert.equal(beforeMap[2].primaryTell?.kind, 'eliminated-by-defenders');

  const feedReview = evaluateHumanDecision(trick2State, {
    type: 'play-card',
    seat: 0,
    cardId: '10-hearts',
  });
  assert.ok(feedReview);
  assert.equal(feedReview.classification, 'mistake');
  assert.ok(feedReview.coachComment.includes('Klara'), feedReview.coachComment);
  assert.ok(feedReview.coachComment.includes('by elimination'), feedReview.coachComment);

  // buildTrickReviewSnapshot passes actorSeat (0) and surfaces elimination in snapshot
  const snapshot = buildTrickReviewSnapshot(state, 1, null, 0)!;
  assert.ok(
    snapshot.suspicion?.currentTrickTells.some(
      (t) => t.kind === 'eliminated-by-defenders' && t.seat === 2,
    ),
  );
});

test('Elimination upgrades to high when both defenders are cleared, and warns as blunder', () => {
  let state = makeScreenshotHand();
  // Both Otto (3) and Greta (4) are cleared on Trick 1 before Klara acts:
  // Otto leads 8♠ (non-called spade) and Greta plays 8♦ (void in called suit).
  state = {
    ...state,
    crackedBySeat: 3,
    hands: state.hands.map((h, i) =>
      i === 3 ? [getCard('8-spades'), ...h.slice(0, 5)] : h,
    ),
    turnSeat: 3,
    currentTrick: {
      number: 1,
      leadSeat: 3,
      leadEffectiveSuit: null,
      plays: [],
      winnerSeat: null,
      points: 0,
    },
  };

  state = applyPlayCard(state, 3, '8-spades'); // Otto cleared (cracked + non-called lead)
  state = applyPlayCard(state, 4, '8-diamonds'); // Greta cleared (void in called suit)
  // Right before You (0) act on Trick 1, both Otto & Greta are cleared!
  const midMap = getSuspicionBeforePlay(state, 0)!;
  assert.equal(midMap[2].level, 'high');
  assert.equal(midMap[2].primaryTell?.kind, 'eliminated-by-defenders');
  assert.ok(midMap[2].primaryTell?.shortLabel.includes('cleared as Defenders'));

  // Now check Coach Review blunder when Klara is winning Trick 2 (e.g. a trump trick) while Otto & Greta were cleared on Trick 1
  const blunderState: typeof state = {
    ...state,
    completedTricks: [
      {
        number: 1,
        leadSeat: 3,
        leadEffectiveSuit: 'spades',
        // Synthetic Trick-2 fixture: omit Klara's play on Trick 1 so she stays un-cleared
        // (rules forbid playing a non-called spade before A♠ appears) and exercises Check A0.
        plays: [
          { seat: 3, card: getCard('8-spades') },
          { seat: 4, card: getCard('8-diamonds') },
          { seat: 0, card: getCard('K-spades') },
          { seat: 1, card: getCard('7-spades') },
        ],
        winnerSeat: 4,
        points: 4,
      },
    ],
    hands: state.hands.map((h, i) =>
      i === 0 ? [getCard('10-hearts'), getCard('7-clubs')] : h,
    ),
    turnSeat: 0,
    currentTrick: {
      number: 2,
      leadSeat: 2,
      leadEffectiveSuit: 'trump',
      plays: [
        { seat: 2, card: getCard('Q-spades') },
        { seat: 3, card: getCard('J-clubs') },
        { seat: 4, card: getCard('7-diamonds') },
      ],
      winnerSeat: null,
      points: 5,
    },
  };
  const review = evaluateHumanDecision(blunderState, {
    type: 'play-card',
    seat: 0,
    cardId: '10-hearts',
  });
  assert.ok(review);
  assert.equal(review.classification, 'blunder');
  assert.ok(review.coachComment.includes('by elimination'), review.coachComment);
  assert.ok(review.coachComment.includes('cleared as Defenders'), review.coachComment);
});

test('Elimination clears dynamically if a likely defender flips, and upgrades moderate → high', () => {
  let state = makeScreenshotHand();
  // Trick 1: Otto (3) cracks (cleared), Greta (4) overtakes Danny w/ Q♥ (low) => Klara (2) moderate elim on T1
  state = {
    ...state,
    crackedBySeat: 3,
    hands: state.hands.map((h, i) => {
      if (i === 4) return [getCard('Q-hearts'), getCard('A-hearts'), getCard('J-diamonds'), getCard('9-diamonds'), getCard('8-diamonds'), getCard('7-diamonds')];
      if (i === 3) return [getCard('8-hearts'), getCard('9-spades'), getCard('10-clubs'), getCard('K-hearts'), getCard('7-clubs'), getCard('8-clubs')];
      if (i === 1) return [getCard('Q-clubs'), getCard('J-hearts'), getCard('10-diamonds'), getCard('9-clubs'), getCard('7-spades'), getCard('K-diamonds')];
      if (i === 2) return [getCard('K-diamonds'), getCard('Q-spades'), getCard('A-spades'), getCard('J-clubs'), getCard('A-clubs'), getCard('8-spades')];
      if (i === 0) return [getCard('7-diamonds'), getCard('9-hearts'), getCard('K-spades'), getCard('J-spades'), getCard('K-clubs'), getCard('10-hearts')];
      return h;
    }),
    turnSeat: 1,
    currentTrick: {
      number: 1,
      leadSeat: 1,
      leadEffectiveSuit: null,
      plays: [],
      winnerSeat: null,
      points: 0,
    },
  };
  state = applyPlayCard(state, 1, 'J-hearts');
  state = applyPlayCard(state, 2, 'K-diamonds');
  state = applyPlayCard(state, 3, '8-hearts'); // Otto void in trump
  state = applyPlayCard(state, 4, 'Q-hearts'); // Greta overtakes Danny (low)
  state = applyPlayCard(state, 0, '7-diamonds');
  state = advanceAfterTrick(state);

  // Trick 2: Danny leads Q♣; Greta (void in trump!) throws off-suit A♥ (+65) -> Greta flips from -40 (low) to +25 (moderate)!
  let flippedState: typeof state = {
    ...state,
    hands: state.hands.map((h, i) =>
      i === 4 ? [getCard('A-hearts'), getCard('10-hearts'), getCard('7-hearts'), getCard('9-clubs'), getCard('8-clubs')] : h,
    ),
    turnSeat: 1,
    currentTrick: {
      number: 2,
      leadSeat: 1,
      leadEffectiveSuit: null,
      plays: [],
      winnerSeat: null,
      points: 0,
    },
  };
  flippedState = applyPlayCard(flippedState, 1, 'Q-clubs');
  flippedState = applyPlayCard(flippedState, 2, 'Q-spades');
  flippedState = applyPlayCard(flippedState, 3, 'K-hearts');
  flippedState = applyPlayCard(flippedState, 4, 'A-hearts');
  flippedState = applyPlayCard(flippedState, 0, 'J-spades');
  flippedState = advanceAfterTrick(flippedState);

  const t2Flipped = analyzeSuspicionThroughTrick(flippedState, 2, 0)!;
  assert.equal(t2Flipped.priorBySeat[2].level, 'moderate');
  assert.equal(t2Flipped.afterBySeat[4].level, 'moderate');
  assert.equal(t2Flipped.afterBySeat[2].level, 'none', 'Stale elimination must clear when Greta flips');

  // Upgrade path: Trick 2 Otto leads 9♠, Greta is void in spades (cleared) => upgrades Klara from moderate -> high!
  let upgradeState: typeof state = {
    ...state,
    turnSeat: 3,
    currentTrick: {
      number: 2,
      leadSeat: 3,
      leadEffectiveSuit: null,
      plays: [],
      winnerSeat: null,
      points: 0,
    },
  };
  upgradeState = applyPlayCard(upgradeState, 3, '9-spades');
  upgradeState = applyPlayCard(upgradeState, 4, '9-diamonds');
  const upgradedMap = getSuspicionBeforePlay(upgradeState, 0)!;
  assert.equal(upgradedMap[2].level, 'high');
  assert.equal(upgradedMap[2].primaryTell?.kind, 'eliminated-by-defenders');
  assert.equal(upgradedMap[2].primaryTell?.trickNumber, 2);
});

test('Partner viewer is not misled by 2 other defenders; 3 defenders point to the viewer', () => {
  let state = makeScreenshotHand();
  // Swap partnerSeat to You (seat 0)
  state = {
    ...state,
    partnerSeat: 0,
    crackedBySeat: 3, // Otto cleared
    hands: state.hands.map((h, i) => {
      if (i === 4) return [getCard('Q-hearts'), getCard('Q-diamonds'), getCard('J-diamonds'), getCard('9-diamonds'), getCard('8-diamonds'), getCard('7-diamonds')];
      if (i === 3) return [getCard('8-hearts'), getCard('K-hearts'), getCard('10-clubs'), getCard('7-clubs'), getCard('9-clubs'), getCard('8-clubs')];
      if (i === 2) return [getCard('K-diamonds'), getCard('Q-spades'), getCard('A-spades'), getCard('A-clubs'), getCard('9-spades'), getCard('8-spades')];
      if (i === 0) return [getCard('7-diamonds'), getCard('9-hearts'), getCard('K-spades'), getCard('J-clubs'), getCard('K-clubs'), getCard('10-hearts')];
      if (i === 1) return [getCard('Q-clubs'), getCard('J-hearts'), getCard('10-diamonds'), getCard('A-diamonds'), getCard('J-spades'), getCard('7-spades')];
      return h;
    }),
    turnSeat: 1,
    currentTrick: {
      number: 1,
      leadSeat: 1,
      leadEffectiveSuit: null,
      plays: [],
      winnerSeat: null,
      points: 0,
    },
  };
  // Trick 1: Danny leads J♥, Klara plays K♦, Otto plays 8♥ (void in trump), Greta overtakes w/ Q♥ (low), You follow 7♦
  state = applyPlayCard(state, 1, 'J-hearts');
  state = applyPlayCard(state, 2, 'K-diamonds');
  state = applyPlayCard(state, 3, '8-hearts');
  state = applyPlayCard(state, 4, 'Q-hearts');
  state = applyPlayCard(state, 0, '7-diamonds');
  state = advanceAfterTrick(state);

  // You ARE the partner -> 2 other defenders (Otto, Greta) must NOT flag Klara!
  const t1 = analyzeSuspicionThroughTrick(state, 1, 0)!;
  assert.equal(t1.afterBySeat[2].level, 'none');
  assert.equal(
    t1.currentTrickTells.some((t) => t.kind === 'eliminated-by-defenders'),
    false,
  );

  // Trick 2: Klara also overtakes Danny w/ Q♠ -> all 3 others (Klara, Otto, Greta) look like Defenders => points to You!
  state = {
    ...state,
    turnSeat: 1,
    currentTrick: {
      number: 2,
      leadSeat: 1,
      leadEffectiveSuit: null,
      plays: [],
      winnerSeat: null,
      points: 0,
    },
  };
  state = applyPlayCard(state, 1, '10-diamonds');
  state = applyPlayCard(state, 2, 'Q-spades');
  state = applyPlayCard(state, 3, 'K-hearts');
  state = applyPlayCard(state, 4, '9-diamonds');
  state = applyPlayCard(state, 0, 'J-clubs');
  state = advanceAfterTrick(state);

  const t2 = analyzeSuspicionThroughTrick(state, 2, 0)!;
  const selfElim = t2.currentTrickTells.find(
    (t) => t.kind === 'eliminated-by-defenders',
  );
  assert.ok(selfElim);
  assert.equal(selfElim.seat, 0);
  assert.ok(selfElim.reason.includes('you are the only remaining option'));
  assert.equal(t2.afterBySeat[0].level, 'moderate');
});

test('Direct high schmear stays primaryTell when elimination also applies to the same seat', () => {
  let state = makeScreenshotHand();
  state = {
    ...state,
    crackedBySeat: 3, // Otto cleared
    hands: state.hands.map((h, i) => {
      if (i === 4) return [getCard('Q-hearts'), getCard('Q-diamonds'), getCard('J-diamonds'), getCard('9-diamonds'), getCard('8-diamonds'), getCard('7-diamonds')];
      if (i === 3) return [getCard('8-hearts'), getCard('K-hearts'), getCard('10-clubs'), getCard('7-clubs'), getCard('9-clubs'), getCard('8-clubs')];
      if (i === 2) return [getCard('A-clubs'), getCard('A-spades'), getCard('9-spades'), getCard('8-spades'), getCard('K-spades'), getCard('7-spades')];
      if (i === 0) return [getCard('7-diamonds'), getCard('9-hearts'), getCard('J-clubs'), getCard('K-clubs'), getCard('10-hearts'), getCard('Q-spades')];
      if (i === 1) return [getCard('Q-clubs'), getCard('J-hearts'), getCard('10-diamonds'), getCard('A-diamonds'), getCard('J-spades'), getCard('K-diamonds')];
      return h;
    }),
    turnSeat: 1,
    currentTrick: {
      number: 1,
      leadSeat: 1,
      leadEffectiveSuit: null,
      plays: [],
      winnerSeat: null,
      points: 0,
    },
  };
  state = applyPlayCard(state, 1, 'J-hearts');
  state = applyPlayCard(state, 2, 'A-clubs'); // Klara void in trump -> schmears A♣ (+65 high)
  state = applyPlayCard(state, 3, '8-hearts'); // Otto void in trump
  state = applyPlayCard(state, 4, 'Q-hearts'); // Greta overtakes Danny (low) -> also eliminates Klara!
  state = applyPlayCard(state, 0, '7-diamonds');
  state = advanceAfterTrick(state);

  const t1 = analyzeSuspicionThroughTrick(state, 1, 0)!;
  assert.equal(t1.tellBySeatInTrick[2]?.kind, 'schmear-big-offsuit-to-picker');
  assert.ok(
    t1.currentTrickTells.some(
      (t) => t.kind === 'eliminated-by-defenders' && t.seat === 2,
    ),
  );
  assert.equal(t1.afterBySeat[2].level, 'high');
  assert.equal(t1.afterBySeat[2].primaryTell?.kind, 'schmear-big-offsuit-to-picker');
});

test('Clears Defender who follows the called suit with a non-called card before called card appears', () => {
  const players = createDefaultPlayers(5, 'hard').map((p, idx) => ({
    ...p,
    name: ['You', 'Danny', 'Klara', 'Otto', 'Greta'][idx],
  }));
  const hands: CardId[][] = [
    ['A-diamonds', '9-diamonds', 'K-clubs', '9-clubs', '7-clubs', '7-spades'], // You (0, void ♥)
    ['Q-clubs', 'J-hearts', '10-diamonds', '8-diamonds', '9-spades', '8-hearts'], // Danny (1, Picker)
    ['7-hearts', 'Q-spades', 'K-spades', '8-spades', '8-clubs', '7-diamonds'], // Klara (2, Lead)
    ['K-hearts', 'Q-hearts', 'J-clubs', 'J-spades', '10-clubs', 'K-diamonds'], // Otto (3, follows K♥)
    ['A-hearts', '9-hearts', 'Q-diamonds', 'J-diamonds', '10-spades', 'A-spades'], // Greta (4, Partner)
  ];
  const blind: CardId[] = ['A-clubs', '10-hearts'];

  let state = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 1, // Klara (2) leads Trick 1
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  state = applyPickDecision(state, 2, false);
  state = applyPickDecision(state, 3, false);
  state = applyPickDecision(state, 4, false);
  state = applyPickDecision(state, 0, false);
  state = applyPickDecision(state, 1, true);
  state = applyBury(state, 1, ['A-clubs', '10-hearts']);
  const callHearts = getCallableOptions(state.hands[1], state.rules, state.buried).find(
    (o) => o.type === 'call' && o.cardId === 'A-hearts',
  )!;
  state = applyCallDecision(state, 1, callHearts);

  state = applyPlayCard(state, 2, '7-hearts');
  state = applyPlayCard(state, 3, 'K-hearts');

  const beforeMap = getSuspicionBeforePlay(state, 0);
  assert.ok(beforeMap);
  assert.equal(beforeMap[2].isCleared, true);
  assert.equal(beforeMap[2].primaryTell?.kind, 'led-called-suit-non-card');
  assert.equal(beforeMap[3].isCleared, true);
  assert.equal(beforeMap[3].primaryTell?.kind, 'followed-called-suit-non-card');
  assert.equal(beforeMap[3].level, 'cleared');
  assert.ok(beforeMap[3].primaryTell?.shortLabel.includes('K♥'));
  assert.ok(beforeMap[3].primaryTell?.reason.includes('A♥'));
});

test('Leading a Card Under flips calledSuitLed using leadEffectiveSuit and never fires overtook-picker-trump', () => {
  const players = createDefaultPlayers(5, 'hard').map((p, idx) => ({
    ...p,
    name: ['You', 'Danny', 'Klara', 'Otto', 'Greta'][idx],
  }));
  const hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '10-diamonds', 'A-spades'], // You (0, Picker)
    ['K-spades', '8-spades', '7-spades', 'K-hearts', '8-hearts', '7-hearts'], // Danny (1, void clubs)
    ['Q-hearts', 'J-spades', 'K-diamonds', '9-diamonds', 'A-hearts', '9-hearts'], // Klara (2, void clubs, plays Q♥)
    ['A-clubs', '9-clubs', '7-clubs', '8-clubs', '9-spades', '10-spades'], // Otto (3, Partner w/ A♣)
    ['Q-diamonds', 'J-hearts', 'J-diamonds', '8-diamonds', '10-hearts', 'K-clubs'], // Greta (4)
  ];
  const blind: CardId[] = ['7-diamonds', '10-clubs'];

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
  state = applyBury(state, 0, ['7-diamonds', '10-clubs']);
  const callUnknownClubs = getCallableOptions(state.hands[0], state.rules, state.buried).find(
    (o) => o.type === 'call' && o.cardId === 'A-clubs' && o.isUnknown,
  );
  assert.ok(callUnknownClubs && callUnknownClubs.type === 'call');
  state = applyCallDecision(state, 0, {
    ...callUnknownClubs,
    underCardId: 'A-spades',
  });

  // Picker leads A♠ Card Under -> leadEffectiveSuit is 'clubs'!
  state = applyPlayCard(state, 0, 'A-spades');
  state = applyPlayCard(state, 1, 'K-spades'); // Danny void in clubs
  state = applyPlayCard(state, 2, 'Q-hearts'); // Klara trumps Q♥ over Card Under (must NOT fire overtook-picker-trump)
  const beforeOtto = getSuspicionBeforePlay(state, 0);
  assert.ok(beforeOtto);
  assert.equal(beforeOtto[1].primaryTell?.kind, 'void-called-suit');
  assert.notEqual(beforeOtto[2].primaryTell?.kind, 'overtook-picker-trump');
  assert.equal(beforeOtto[2].primaryTell?.kind, 'void-called-suit');

  state = applyPlayCard(state, 3, 'A-clubs');
  state = applyPlayCard(state, 4, 'K-clubs');
  state = advanceAfterTrick(state);
  assert.equal(state.calledSuitLed, true);

  const t1 = analyzeSuspicionThroughTrick(state, 1, 0)!;
  assert.equal(
    t1.currentTrickTells.some((t) => t.kind === 'overtook-picker-trump'),
    false,
  );
  assert.equal(t1.afterBySeat[3].isRevealed, true);
});

test('suspicion stays active during silent J♦ solo and keeps Picker level as picker on J♦ play', () => {
  const players = createDefaultPlayers(5, 'hard');
  const hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'Q-hearts', 'Q-diamonds', 'J-clubs', 'J-diamonds'], // You (0, Picker holding J♦)
    ['K-spades', '8-spades', '7-spades', 'K-hearts', '8-hearts', '7-hearts'],
    ['A-spades', 'J-spades', 'K-diamonds', '9-diamonds', 'A-hearts', '9-hearts'],
    ['A-clubs', '9-clubs', '7-clubs', '8-clubs', '9-spades', '10-spades'],
    ['J-hearts', '10-clubs', '10-diamonds', 'K-diamonds', '8-diamonds', 'A-diamonds'],
  ];
  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, partnerRule: 'jack-of-diamonds', allowCracking: false },
    dealerSeat: 4,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: (['7-diamonds', '10-hearts'] as CardId[]).map(getCard),
    },
  });
  state = applyPickDecision(state, 0, true);
  state = applyBury(state, 0, ['7-diamonds', '10-hearts']);
  assert.equal(state.goingAlone, true);
  assert.equal(isSuspicionApplicable(state), true);

  // Picker plays J♦ on trick 1 -> reveals solo, Picker stays level='picker' (not 'revealed')
  state = applyPlayCard(state, 0, 'J-diamonds');
  state = applyPlayCard(state, 1, '7-hearts');
  state = applyPlayCard(state, 2, '9-diamonds');
  state = applyPlayCard(state, 3, '7-clubs');
  state = applyPlayCard(state, 4, '8-diamonds');
  state = advanceAfterTrick(state);

  const t1 = analyzeSuspicionThroughTrick(state, 1, 1)!;
  assert.equal(t1.partnerRevealedInTrick, true);
  assert.equal(t1.afterBySeat[0].level, 'picker');
  assert.equal(t1.afterBySeat[0].isRevealed, false);
});

test('3-player mode hides suspicion for both Picker and Defender', () => {
  const players3 = createDefaultPlayers(3, 'hard');
  const hands3: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'Q-hearts', 'J-clubs', 'J-spades', 'A-diamonds', '10-diamonds', 'K-diamonds', '9-diamonds', '8-diamonds'],
    ['Q-diamonds', 'J-hearts', 'J-diamonds', '7-diamonds', 'A-clubs', '10-clubs', 'K-clubs', '9-clubs', '8-clubs', '7-clubs'],
    ['A-spades', '10-spades', 'K-spades', '9-spades', '8-spades', '7-spades', 'A-hearts', '10-hearts', 'K-hearts', '9-hearts'],
  ];
  let state = startNewHand({
    players: players3,
    rules: { ...DEFAULT_HOUSE_RULES, playerCount: 3, allowCracking: false },
    dealerSeat: 2,
    customDeal: {
      hands: hands3.map((h) => h.map(getCard)),
      blind: (['8-hearts', '7-hearts'] as CardId[]).map(getCard),
    },
  });
  state = applyPickDecision(state, 0, true);
  state = applyBury(state, 0, ['8-hearts', '7-hearts']);
  assert.equal(state.goingAlone, true);

  // Before play
  for (const viewer of [0, 1]) {
    assert.equal(isSuspicionApplicable(state, viewer), false);
    assert.equal(getSuspicionBeforePlay(state, viewer), null);
  }

  // Trick 1: Picker leads 8♦, Defender 1 overtakes with Q♦ (would be an overtake tell in 5P)
  state = applyPlayCard(state, 0, '8-diamonds');
  state = applyPlayCard(state, 1, 'Q-diamonds');
  state = applyPlayCard(state, 2, '7-spades');
  state = advanceAfterTrick(state);

  for (const viewer of [0, 1]) {
    assert.equal(isSuspicionApplicable(state, viewer), false);
    assert.equal(getSuspicionBeforePlay(state, viewer), null);
    assert.equal(analyzeSuspicionThroughTrick(state, 1, viewer), null);
    const snap = buildTrickReviewSnapshot(state, 1, null, viewer)!;
    assert.equal(snap.suspicion, null);
    assert.ok(snap.plays.every((p) => p.suspicionTell === null));
  }
});

test('5-player Called Ace voluntary go-alone hides suspicion for Picker and Defenders', () => {
  const players = createDefaultPlayers(5, 'hard').map((p, idx) => ({
    ...p,
    name: ['You', 'Danny', 'Klara', 'Otto', 'Greta'][idx],
  }));
  const hands: CardId[][] = [
    ['Q-spades', 'J-clubs', '8-diamonds', '7-diamonds', 'K-spades', '8-spades'], // You (0, Picker)
    ['Q-clubs', '9-clubs', '7-clubs', '8-clubs', '9-spades', '10-spades'], // Otto-like overtaker
    ['A-diamonds', '10-diamonds', 'K-diamonds', '9-diamonds', 'A-hearts', '9-hearts'],
    ['J-hearts', 'Q-hearts', 'A-clubs', '10-clubs', 'K-clubs', '7-spades'],
    ['Q-diamonds', 'J-spades', 'J-diamonds', 'A-spades', '10-hearts', 'K-hearts'],
  ];
  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, partnerRule: 'called-ace', allowCracking: false },
    dealerSeat: 4,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: (['8-hearts', '7-hearts'] as CardId[]).map(getCard),
    },
  });
  state = applyPickDecision(state, 0, true);
  state = applyBury(state, 0, ['K-spades', '8-spades']);
  const aloneOpt = getCallableOptions(state.hands[0], state.rules, state.buried).find(
    (o) => o.type === 'alone',
  )!;
  state = applyCallDecision(state, 0, aloneOpt);
  assert.equal(state.goingAlone, true);
  assert.equal(state.partnerRevealed, true);

  for (const viewer of [0, 1]) {
    assert.equal(isSuspicionApplicable(state, viewer), false);
    assert.equal(getSuspicionBeforePlay(state, viewer), null);
  }

  state = applyPlayCard(state, 0, '8-diamonds');
  state = applyPlayCard(state, 1, 'Q-clubs'); // overtakes Picker
  state = applyPlayCard(state, 2, 'A-diamonds');
  state = applyPlayCard(state, 3, 'J-hearts');
  state = applyPlayCard(state, 4, 'Q-diamonds');
  state = advanceAfterTrick(state);

  const handOverState = { ...state, phase: 'hand-over' as const };
  for (const s of [state, handOverState]) {
    for (const viewer of [0, 1]) {
      assert.equal(isSuspicionApplicable(s, viewer), false);
      assert.equal(getSuspicionBeforePlay(s, viewer), null);
      assert.equal(analyzeSuspicionThroughTrick(s, 1, viewer), null);
      const snap = buildTrickReviewSnapshot(s, 1, null, viewer)!;
      assert.equal(snap.suspicion, null);
      assert.ok(snap.plays.every((p) => p.suspicionTell === null));
    }
  }
});

test('5-player Called Ace own/buried card solo hides suspicion for Picker and Defenders', () => {
  let state = makeScreenshotHand();
  // Picker is seat 1 (Danny) in makeScreenshotHand(); simulate called own/buried Ace solo state
  state = {
    ...state,
    goingAlone: true,
    partnerSeat: null,
    partnerRevealed: true,
    calledCard: { suit: 'spades', rank: 'A', cardId: 'A-spades' },
    calledPartnerCardId: 'A-spades',
    turnSeat: 3,
    currentTrick: {
      number: 1,
      leadSeat: 3,
      leadEffectiveSuit: null,
      plays: [],
      winnerSeat: null,
      points: 0,
    },
  };

  state = applyPlayCard(state, 3, '8-hearts');
  state = applyPlayCard(state, 4, '9-hearts');
  state = applyPlayCard(state, 0, '7-hearts');
  state = applyPlayCard(state, 1, 'J-hearts');
  state = applyPlayCard(state, 2, 'A-clubs'); // off-suit 11p schmear
  state = advanceAfterTrick(state);

  for (const viewer of [1, 0]) {
    assert.equal(isSuspicionApplicable(state, viewer), false);
    assert.equal(getSuspicionBeforePlay(state, viewer), null);
    assert.equal(analyzeSuspicionThroughTrick(state, 1, viewer), null);
    const snap = buildTrickReviewSnapshot(state, 1, null, viewer)!;
    assert.equal(snap.suspicion, null);
    assert.ok(snap.plays.every((p) => p.suspicionTell === null));
  }
});

test('5-player J♦ holding J♦ solo: hides suspicion for Picker (mid-hand & hand-over) while keeping pre-reveal tells for Defenders', () => {
  // Mirrors the screenshot scenario: Heidi (1) leads A♦, Loren (2) plays J♥, You (3, Picker holding J♦) play Q♥, Otto (4) overtakes w/ Q♣, Karl (0) plays J♠
  const players = createDefaultPlayers(5, 'hard').map((p, idx) => ({
    ...p,
    name: ['Karl', 'Heidi', 'Loren', 'You', 'Otto'][idx],
  }));
  const hands: CardId[][] = [
    ['J-spades', '10-clubs', '10-diamonds', 'K-diamonds', 'Q-diamonds', 'A-clubs'], // Karl (0)
    ['A-diamonds', 'K-spades', '8-spades', '7-spades', 'K-hearts', '8-hearts'], // Heidi (1)
    ['J-hearts', 'A-spades', '9-diamonds', 'A-hearts', '9-hearts', '7-hearts'], // Loren (2)
    ['Q-hearts', 'Q-spades', 'J-clubs', '8-diamonds', '7-diamonds', 'J-diamonds'], // You (3, Picker holding J♦)
    ['Q-clubs', '9-clubs', '7-clubs', '8-clubs', '9-spades', '10-spades'], // Otto (4) - overtakes You w/ Q♣
  ];
  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, partnerRule: 'jack-of-diamonds', allowCracking: false },
    dealerSeat: 0, // Heidi (1) leads Trick 1
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: (['K-clubs', '10-hearts'] as CardId[]).map(getCard),
    },
  });
  for (const s of [1, 2]) {
    state = applyPickDecision(state, s, false);
  }
  state = applyPickDecision(state, 3, true);
  state = applyBury(state, 3, ['K-clubs', '10-hearts']);
  assert.equal(state.goingAlone, true);
  assert.equal(state.partnerRevealed, false);

  // Neutral call (no viewerSeat) remains true for J♦ Defenders/table perspective
  assert.equal(isSuspicionApplicable(state), true);
  // Picker knows they hold J♦ -> false / null
  assert.equal(isSuspicionApplicable(state, 3), false);
  assert.equal(getSuspicionBeforePlay(state, 3), null);
  // Defender does NOT know Picker is alone yet -> true
  assert.equal(isSuspicionApplicable(state, 1), true);

  // Trick 1: Heidi plays A♦, Loren plays J♥, You play Q♥ (winning), Otto overtakes w/ Q♣, Karl plays J♠
  state = applyPlayCard(state, 1, 'A-diamonds');
  state = applyPlayCard(state, 2, 'J-hearts');
  state = applyPlayCard(state, 3, 'Q-hearts');
  state = applyPlayCard(state, 4, 'Q-clubs');
  const beforeKarlState = state;
  // Mid-trick check before Karl plays
  assert.equal(getSuspicionBeforePlay(beforeKarlState, 3), null);
  assert.ok(getSuspicionBeforePlay(beforeKarlState, 1));
  state = applyPlayCard(state, 0, 'J-spades');
  state = advanceAfterTrick(state);

  // Trick 2: Picker (3) plays J♦ -> reveals solo to Defenders
  state = {
    ...state,
    turnSeat: 3,
    currentTrick: {
      number: 2,
      leadSeat: 3,
      leadEffectiveSuit: null,
      plays: [],
      winnerSeat: null,
      points: 0,
    },
  };
  state = applyPlayCard(state, 3, 'J-diamonds');
  state = applyPlayCard(state, 4, '7-clubs');
  state = applyPlayCard(state, 0, '10-diamonds');
  state = applyPlayCard(state, 1, '8-hearts');
  state = applyPlayCard(state, 2, '9-diamonds');
  state = advanceAfterTrick(state);

  const handOverState = { ...state, phase: 'hand-over' as const };
  for (const s of [state, handOverState]) {
    // Picker (seat 3): ZERO suspicion in both Trick 1 and Trick 2, mid-hand and hand-over
    assert.equal(isSuspicionApplicable(s, 3), false);
    assert.equal(getSuspicionBeforePlay(s, 3), null);
    assert.equal(analyzeSuspicionThroughTrick(s, 1, 3), null);
    assert.equal(analyzeSuspicionThroughTrick(s, 2, 3), null);
    for (const trickNum of [1, 2]) {
      const pickerSnap = buildTrickReviewSnapshot(s, trickNum, null, 3)!;
      assert.equal(pickerSnap.suspicion, null);
      assert.ok(pickerSnap.plays.every((p) => p.suspicionTell === null));
    }

    // Defender (seat 1): Trick 1 keeps pre-reveal overtake tell; Trick 2 is revealed at start -> no current tells
    assert.equal(isSuspicionApplicable(s, 1), true);
    const defT1 = analyzeSuspicionThroughTrick(s, 1, 1)!;
    assert.ok(defT1.currentTrickTells.some((t) => t.kind === 'overtook-picker-trump' && t.seat === 4));
    const defT2 = analyzeSuspicionThroughTrick(s, 2, 1)!;
    assert.equal(defT2.partnerRevealedInTrick, true);
    assert.equal(defT2.currentTrickTells.length, 0);
  }

  // Trick 3 after J♦ was revealed in Trick 2: Defender sees partnerUnrevealedAtStart === false
  let s3: GameState = {
    ...state,
    turnSeat: 3,
    currentTrick: {
      number: 3,
      leadSeat: 3,
      leadEffectiveSuit: null,
      plays: [],
      winnerSeat: null,
      points: 0,
    },
  };
  s3 = applyPlayCard(s3, 3, 'Q-spades');
  s3 = applyPlayCard(s3, 4, '8-clubs');
  s3 = applyPlayCard(s3, 0, 'Q-diamonds');
  s3 = applyPlayCard(s3, 1, 'K-hearts');
  s3 = applyPlayCard(s3, 2, 'A-hearts');
  s3 = advanceAfterTrick(s3);
  const defT3 = analyzeSuspicionThroughTrick(s3, 3, 1)!;
  assert.equal(defT3.partnerUnrevealedAtStart, false);
  assert.equal(defT3.currentTrickTells.length, 0);
});

test('5-player J♦ burying J♦ solo: hides suspicion for Picker at hand-over while keeping Defender tells', () => {
  const players = createDefaultPlayers(5, 'hard').map((p, idx) => ({
    ...p,
    name: ['Karl', 'Heidi', 'Loren', 'You', 'Otto'][idx],
  }));
  const hands: CardId[][] = [
    ['J-spades', '10-clubs', '10-diamonds', 'K-diamonds', 'Q-diamonds', 'A-clubs'], // Karl (0)
    ['A-diamonds', 'K-spades', '8-spades', '7-spades', 'K-hearts', '8-hearts'], // Heidi (1)
    ['J-hearts', '9-spades', '9-diamonds', 'A-hearts', '9-hearts', '7-hearts'], // Loren (2)
    ['Q-hearts', 'Q-spades', 'J-clubs', '8-diamonds', '7-diamonds', 'A-spades'], // You (3, Picker)
    ['Q-clubs', '9-clubs', '7-clubs', '8-clubs', '10-spades', 'K-clubs'], // Otto (4)
  ];
  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, partnerRule: 'jack-of-diamonds', allowCracking: false },
    dealerSeat: 0,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: (['J-diamonds', '10-hearts'] as CardId[]).map(getCard), // J♦ in blind, Picker buries it
    },
  });
  for (const s of [1, 2]) {
    state = applyPickDecision(state, s, false);
  }
  state = applyPickDecision(state, 3, true);
  state = applyBury(state, 3, ['J-diamonds', '10-hearts']);
  assert.equal(state.goingAlone, true);
  assert.equal(state.partnerRevealed, false);

  // Trick 1: Heidi leads A♦, Loren plays J♥, You play Q♥, Otto overtakes w/ Q♣, Karl plays J♠
  state = applyPlayCard(state, 1, 'A-diamonds');
  state = applyPlayCard(state, 2, 'J-hearts');
  state = applyPlayCard(state, 3, 'Q-hearts');
  state = applyPlayCard(state, 4, 'Q-clubs');
  state = applyPlayCard(state, 0, 'J-spades');
  state = advanceAfterTrick(state);

  const handOverState = { ...state, phase: 'hand-over' as const };
  // Picker (3) knows they buried J♦ -> null at both mid-hand and hand-over
  for (const s of [state, handOverState]) {
    assert.equal(isSuspicionApplicable(s, 3), false);
    assert.equal(getSuspicionBeforePlay(s, 3), null);
    assert.equal(analyzeSuspicionThroughTrick(s, 1, 3), null);
    const pickerSnap = buildTrickReviewSnapshot(s, 1, null, 3)!;
    assert.equal(pickerSnap.suspicion, null);
    assert.ok(pickerSnap.plays.every((p) => p.suspicionTell === null));

    // Defender (1) did NOT know Picker buried J♦ -> suspicion remains active with Otto's overtake tell
    assert.equal(isSuspicionApplicable(s, 1), true);
    const defSnap = buildTrickReviewSnapshot(s, 1, null, 1)!;
    assert.ok(defSnap.suspicion);
    assert.ok(
      defSnap.suspicion.currentTrickTells.some(
        (t) => t.kind === 'overtook-picker-trump' && t.seat === 4,
      ),
    );
  }
});

test('isSuspicionApplicable and getSuspicionBeforePlay guard individual rule flags', () => {
  const base = makeScreenshotHand();
  assert.equal(isSuspicionApplicable({ ...base, rules: { ...base.rules, playerCount: 3 } }), false);
  assert.equal(isSuspicionApplicable({ ...base, isLeaster: true }), false);
  assert.equal(isSuspicionApplicable({ ...base, pickerSeat: null }), false);
  assert.equal(getSuspicionBeforePlay({ ...base, partnerRevealed: true }, 0), null);
});

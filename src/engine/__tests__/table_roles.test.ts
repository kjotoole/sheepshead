import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultPlayers } from '../ai';
import { getCard } from '../cards';
import { sanitizeOnlineGameState } from '../online';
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
  canMarkSeatAsSuspect,
  canUsePartnerSuspects,
  formatSeatActOrderLabel,
  getPickingOrderCallout,
  getSeatActOrder,
  getSeatRoleIndicator,
  isSeatKnownNotPartner,
  togglePartnerSuspect,
} from '../tableRoles';
import { CardId, GameState } from '../types';

function makeCalledAcePlayingState(opts?: {
  pickerSeat?: number;
  partnerRule?: 'called-ace' | 'jack-of-diamonds';
  goingAlone?: boolean;
}) {
  const players = createDefaultPlayers(5, 'medium');
  const pickerSeat = opts?.pickerSeat ?? 0;
  const partnerRule = opts?.partnerRule ?? 'called-ace';

  // Deterministic deal where seat 2 holds A-hearts and J-diamonds
  const hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '7-hearts', '8-clubs'],
    ['Q-hearts', 'J-spades', '10-clubs', 'K-clubs', '9-clubs', '7-clubs'],
    ['Q-diamonds', 'J-diamonds', 'A-hearts', '10-hearts', 'K-hearts', '9-hearts'],
    ['J-hearts', '10-diamonds', 'K-diamonds', 'A-spades', '10-spades', 'K-spades'],
    ['9-diamonds', '8-diamonds', '9-spades', '8-spades', '7-spades', '8-hearts'],
  ];
  const blind: CardId[] = ['7-diamonds', 'A-clubs'];

  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, partnerRule },
    dealerSeat: 4,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });

  for (let i = 0; i < pickerSeat; i++) {
    state = applyPickDecision(state, state.turnSeat, false);
  }
  state = applyPickDecision(state, pickerSeat, true);
  state = applyBury(state, pickerSeat, ['7-diamonds', 'A-clubs']);

  if (state.phase === 'calling') {
    const options = getCallableOptions(state.hands[pickerSeat], state.rules, state.buried);
    if (opts?.goingAlone) {
      const alone = options.find((o) => o.type === 'alone')!;
      state = applyCallDecision(state, pickerSeat, alone);
    } else {
      const callOpt = options.find((o) => o.type === 'call') ?? options[0];
      state = applyCallDecision(state, pickerSeat, callOpt);
    }
  }

  return state;
}

test('getSeatRoleIndicator resolves picker during partner and going-alone play, and null in picking/leaster', () => {
  const players = createDefaultPlayers(5, 'medium');
  const pickingState = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4,
  });

  assert.equal(getSeatRoleIndicator(pickingState, 0, 0), null);
  assert.equal(getSeatRoleIndicator(pickingState, 0, 1), null);
  assert.equal(canUsePartnerSuspects(pickingState, 0), false);

  // All pass -> Leaster
  let leasterState = pickingState;
  for (let i = 0; i < 5; i++) {
    leasterState = applyPickDecision(leasterState, leasterState.turnSeat, false);
  }
  assert.equal(leasterState.isLeaster, true);
  assert.equal(getSeatRoleIndicator(leasterState, 0, 0), null);
  assert.equal(canUsePartnerSuspects(leasterState, 0), false);

  // 5-player partner hand
  const partnerHand = makeCalledAcePlayingState({ pickerSeat: 0, goingAlone: false });
  assert.equal(getSeatRoleIndicator(partnerHand, 0, 0), 'picker');
  assert.equal(getSeatRoleIndicator(partnerHand, 1, 0), 'picker');

  // 5-player going alone
  const aloneHand = makeCalledAcePlayingState({ pickerSeat: 0, goingAlone: true });
  assert.equal(getSeatRoleIndicator(aloneHand, 1, 0), 'picker');
  assert.equal(getSeatRoleIndicator(aloneHand, 1, 2), null);
  assert.equal(canUsePartnerSuspects(aloneHand, 1), false);

  // 3-player mode
  const players3 = createDefaultPlayers(3, 'medium');
  let state3 = startNewHand({
    players: players3,
    rules: { ...DEFAULT_HOUSE_RULES, playerCount: 3 },
    dealerSeat: 2,
  });
  state3 = applyPickDecision(state3, 0, true);
  state3 = applyBury(state3, 0, [state3.hands[0][0].id, state3.hands[0][1].id]);
  assert.equal(getSeatRoleIndicator(state3, 1, 0), 'picker');
  assert.equal(getSeatRoleIndicator(state3, 1, 2), null);
  assert.equal(canUsePartnerSuspects(state3, 1), false);
});

test('partner indicator protects secret partner identity before reveal and shows after reveal', () => {
  const state = makeCalledAcePlayingState({ pickerSeat: 0, partnerRule: 'called-ace' });
  const partnerSeat = state.partnerSeat!;
  assert.equal(partnerSeat, 2);
  assert.equal(state.partnerRevealed, false);

  // Non-partner viewers (picker seat 0 and defender seat 1) cannot see the secret partner before reveal
  assert.equal(getSeatRoleIndicator(state, 0, partnerSeat), null);
  assert.equal(getSeatRoleIndicator(state, 1, partnerSeat), null);

  // The secret partner knows they are the partner
  assert.equal(getSeatRoleIndicator(state, partnerSeat, partnerSeat), 'partner');

  // Reveal the partner by leading/playing the called card or revealing state
  const revealedState = { ...state, partnerRevealed: true };
  assert.equal(getSeatRoleIndicator(revealedState, 0, partnerSeat), 'partner');
  assert.equal(getSeatRoleIndicator(revealedState, 1, partnerSeat), 'partner');
  assert.equal(canUsePartnerSuspects(revealedState, 0), false);
  assert.equal(canUsePartnerSuspects(revealedState, 1), false);

  // Hand-over also shows partner to everyone
  const handOverState = { ...state, phase: 'hand-over' as const };
  assert.equal(getSeatRoleIndicator(handOverState, 1, partnerSeat), 'partner');
});

test('partner suspect marking works in Called Ace and J♦ modes and enforces constraints', () => {
  const calledAceState = makeCalledAcePlayingState({ pickerSeat: 0, partnerRule: 'called-ace' });
  const partnerSeat = calledAceState.partnerSeat!; // seat 2

  // Picker (seat 0) and other defender (seat 1) can mark suspects
  assert.equal(canUsePartnerSuspects(calledAceState, 0), true);
  assert.equal(canUsePartnerSuspects(calledAceState, 1), true);

  // Secret partner (seat 2) already knows, so suspect marking is disabled for them
  assert.equal(canUsePartnerSuspects(calledAceState, partnerSeat), false);
  assert.equal(canMarkSeatAsSuspect(calledAceState, partnerSeat, 1), false);

  // Cannot mark self or picker
  assert.equal(canMarkSeatAsSuspect(calledAceState, 1, 1), false);
  assert.equal(canMarkSeatAsSuspect(calledAceState, 1, 0), false);
  assert.equal(canMarkSeatAsSuspect(calledAceState, 0, 0), false);

  // Can mark eligible opponents (including multiple suspects)
  assert.equal(canMarkSeatAsSuspect(calledAceState, 0, 2), true);
  assert.equal(canMarkSeatAsSuspect(calledAceState, 0, 3), true);

  let suspects = togglePartnerSuspect([], calledAceState, 0, 2);
  assert.deepEqual(suspects, [2]);
  suspects = togglePartnerSuspect(suspects, calledAceState, 0, 3);
  assert.deepEqual(suspects, [2, 3]);

  // Invalid target is ignored
  const unchanged = togglePartnerSuspect(suspects, calledAceState, 0, 0);
  assert.deepEqual(unchanged, [2, 3]);

  // Before reveal, marked seats resolve to 'suspect'
  assert.equal(getSeatRoleIndicator(calledAceState, 0, 2, suspects), 'suspect');
  assert.equal(getSeatRoleIndicator(calledAceState, 0, 3, suspects), 'suspect');
  assert.equal(getSeatRoleIndicator(calledAceState, 0, 4, suspects), null);

  // Toggling off removes suspect mark
  suspects = togglePartnerSuspect(suspects, calledAceState, 0, 2);
  assert.deepEqual(suspects, [3]);
  assert.equal(getSeatRoleIndicator(calledAceState, 0, 2, suspects), null);

  // Once partner is revealed, true partner shows 'partner' and false suspects clear to null
  const afterReveal = { ...calledAceState, partnerRevealed: true };
  assert.equal(getSeatRoleIndicator(afterReveal, 0, 2, [2, 3]), 'partner');
  assert.equal(getSeatRoleIndicator(afterReveal, 0, 3, [2, 3]), null);

  // Jack of Diamonds mode also supports partner suspect marking before reveal
  const jdState = makeCalledAcePlayingState({ pickerSeat: 0, partnerRule: 'jack-of-diamonds' });
  assert.equal(jdState.partnerSeat, 2);
  assert.equal(jdState.partnerRevealed, false);
  assert.equal(canUsePartnerSuspects(jdState, 0), true);
  assert.equal(canMarkSeatAsSuspect(jdState, 0, 2), true);
  assert.equal(getSeatRoleIndicator(jdState, 0, 2, [2]), 'suspect');

  // Playing the called Ace in trick play reveals partner and transitions indicator from suspect -> partner
  let playState = applyPlayCard(calledAceState, 0, '7-hearts');
  playState = applyPlayCard(playState, 1, 'Q-hearts');
  assert.equal(getSeatRoleIndicator(playState, 0, 2, [2]), 'suspect');
  playState = applyPlayCard(playState, 2, 'A-hearts');
  assert.equal(playState.partnerRevealed, true);
  assert.equal(getSeatRoleIndicator(playState, 0, 2, [2]), 'partner');
  assert.equal(canUsePartnerSuspects(playState, 0), false);
});

test('canUsePartnerSuspects stays open for defenders during silent J♦ solo before reveal', () => {
  const silentJDSolo: GameState = {
    ...makeCalledAcePlayingState({ pickerSeat: 0, partnerRule: 'jack-of-diamonds' }),
    goingAlone: true,
    partnerSeat: null,
    partnerRevealed: false,
    calledCard: null,
    calledPartnerCardId: 'J-diamonds',
  };
  assert.equal(canUsePartnerSuspects(silentJDSolo, 0), false); // Picker knows they are alone
  assert.equal(canUsePartnerSuspects(silentJDSolo, 1), true); // Defender does not know yet
  assert.equal(canMarkSeatAsSuspect(silentJDSolo, 1, 2), true);
  assert.equal(canMarkSeatAsSuspect(silentJDSolo, 1, 0), false); // Cannot mark picker

  const revealed = { ...silentJDSolo, partnerRevealed: true };
  assert.equal(canUsePartnerSuspects(revealed, 1), false);
});

test('isSeatKnownNotPartner handles invalid seats, leasters, and picker bounds', () => {
  const players = createDefaultPlayers(5, 'medium');
  const pickingState = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4,
  });
  assert.equal(isSeatKnownNotPartner(pickingState, -1), true);
  assert.equal(isSeatKnownNotPartner(pickingState, 5), true);
  assert.equal(isSeatKnownNotPartner(pickingState, 0), true); // pickerSeat is null

  let leaster = pickingState;
  for (let i = 0; i < 5; i++) {
    leaster = applyPickDecision(leaster, leaster.turnSeat, false);
  }
  assert.equal(isSeatKnownNotPartner(leaster, 1), true);

  const active = makeCalledAcePlayingState({ pickerSeat: 0 });
  assert.equal(isSeatKnownNotPartner(active, -1), true);
  assert.equal(isSeatKnownNotPartner(active, 5), true);
  assert.equal(isSeatKnownNotPartner(active, 0), true); // picker
  assert.equal(isSeatKnownNotPartner(active, 1), false);
  assert.equal(isSeatKnownNotPartner(active, 2), false);
  assert.equal(isSeatKnownNotPartner(active, 3), false);
  assert.equal(isSeatKnownNotPartner(active, 4), false);
});

test('cracker cannot be marked as suspect in Called Ace or J♦ modes and stale suspect is pruned', () => {
  for (const partnerRule of ['called-ace', 'jack-of-diamonds'] as const) {
    const players = createDefaultPlayers(5, 'medium');
    const hands: CardId[][] = [
      ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '7-hearts', '8-clubs'],
      ['Q-hearts', 'J-spades', '10-clubs', 'K-clubs', '9-clubs', '7-clubs'],
      ['Q-diamonds', 'J-diamonds', 'A-hearts', '10-hearts', 'K-hearts', '9-hearts'],
      ['J-hearts', '10-diamonds', 'K-diamonds', 'A-spades', '10-spades', 'K-spades'],
      ['9-diamonds', '8-diamonds', '9-spades', '8-spades', '7-spades', '8-hearts'],
    ];
    let state = startNewHand({
      players,
      rules: { ...DEFAULT_HOUSE_RULES, partnerRule, allowCracking: true },
      dealerSeat: 4,
      customDeal: {
        hands: hands.map((h) => h.map(getCard)),
        blind: (['7-diamonds', 'A-clubs'] as CardId[]).map(getCard),
      },
    });
    state = applyPickDecision(state, 0, true);
    state = applyBury(state, 0, ['7-diamonds', 'A-clubs']);
    if (state.phase === 'calling') {
      const opt = getCallableOptions(state.hands[0], state.rules, state.buried).find(
        (o) => o.type === 'call',
      )!;
      state = applyCallDecision(state, 0, opt);
    }
    assert.equal(state.phase, 'cracking');

    // Before crack, seat 1 can be marked
    assert.equal(isSeatKnownNotPartner(state, 1), false);
    assert.equal(canMarkSeatAsSuspect(state, 0, 1), true);
    assert.equal(getSeatRoleIndicator(state, 0, 1, [1]), 'suspect');

    // Seat 1 cracks
    state = applyCrackDecision(state, 1, true);
    assert.equal(state.phase, 'cracking');
    assert.equal(state.crackedBySeat, 1);

    // During cracking: seat 1 is cleared; seats 2, 3, 4 remain markable
    assert.equal(isSeatKnownNotPartner(state, 1), true);
    assert.equal(canMarkSeatAsSuspect(state, 0, 1), false);
    assert.equal(canMarkSeatAsSuspect(state, 3, 1), false);
    assert.equal(getSeatRoleIndicator(state, 0, 1, [1, 2]), null);
    assert.equal(getSeatRoleIndicator(state, 0, 2, [1, 2]), 'suspect');
    assert.equal(canMarkSeatAsSuspect(state, 0, 2), true);
    assert.equal(canMarkSeatAsSuspect(state, 0, 3), true);
    assert.equal(canMarkSeatAsSuspect(state, 0, 4), true);

    // Toggling another seat prunes the stale cracked seat
    const pruned = togglePartnerSuspect([1, 2], state, 0, 3);
    assert.deepEqual(pruned, [2, 3]);
    // Attempting to toggle the cracked seat also prunes it
    assert.deepEqual(togglePartnerSuspect([1, 2], state, 0, 1), [2]);

    // Still cleared once play begins
    state = applyCrackDecision(state, 0, false);
    assert.equal(state.phase, 'playing');
    assert.equal(isSeatKnownNotPartner(state, 1), true);
    assert.equal(canMarkSeatAsSuspect(state, 0, 1), false);
    assert.equal(canMarkSeatAsSuspect(state, 0, 2), true);

    // Identical on sanitized online state (no hidden partner info)
    const sanitizedPicker = sanitizeOnlineGameState(state, 0) as unknown as GameState;
    const sanitizedDef = sanitizeOnlineGameState(state, 3) as unknown as GameState;
    assert.equal(isSeatKnownNotPartner(sanitizedPicker, 1), true);
    assert.equal(canMarkSeatAsSuspect(sanitizedPicker, 0, 1), false);
    assert.equal(canMarkSeatAsSuspect(sanitizedPicker, 0, 2), true);
    assert.equal(canMarkSeatAsSuspect(sanitizedDef, 3, 1), false);
    assert.equal(canMarkSeatAsSuspect(sanitizedDef, 3, 2), true);
  }
});

test('Called Ace / Called 10 keeps Suspect? available on first called-suit lead, follow, and void until partner reveal', () => {
  const players = createDefaultPlayers(5, 'medium');
  // Picker seat 0 holds 7-hearts (called suit hold) and calls A-hearts (held by seat 3).
  // Seat 1 holds 8-hearts, seat 2 holds 9-hearts.
  const sloughHands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '7-hearts', 'A-spades'],
    ['Q-hearts', 'J-spades', '10-clubs', 'K-clubs', '8-hearts', '9-clubs'],
    ['Q-diamonds', 'J-diamonds', '9-hearts', '10-hearts', 'K-hearts', '7-clubs'],
    ['J-hearts', '10-diamonds', 'K-diamonds', 'A-hearts', '10-spades', 'K-spades'],
    ['9-diamonds', '8-diamonds', '9-spades', '8-spades', '7-spades', '8-clubs'],
  ];
  let sloughState = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4,
    customDeal: {
      hands: sloughHands.map((h) => h.map(getCard)),
      blind: (['7-diamonds', 'A-clubs'] as CardId[]).map(getCard),
    },
  });
  sloughState = applyPickDecision(sloughState, 0, true);
  sloughState = applyBury(sloughState, 0, ['7-diamonds', 'A-clubs']);
  const sloughHeartsOpt = getCallableOptions(
    sloughState.hands[0],
    sloughState.rules,
    sloughState.buried,
  ).find((o) => o.type === 'call' && o.suit === 'hearts')!;
  sloughState = applyCallDecision(sloughState, 0, sloughHeartsOpt);

  // Trick 1: Picker leads A-spades; seat 1 sloughs 8-hearts -> still eligible.
  sloughState = applyPlayCard(sloughState, 0, 'A-spades');
  sloughState = applyPlayCard(sloughState, 1, '8-hearts');
  assert.equal(isSeatKnownNotPartner(sloughState, 1), false);
  assert.equal(canMarkSeatAsSuspect(sloughState, 0, 1), true);
  sloughState = applyPlayCard(sloughState, 2, '7-clubs');
  sloughState = applyPlayCard(sloughState, 3, '10-spades');
  sloughState = applyPlayCard(sloughState, 4, '7-spades');
  sloughState = advanceAfterTrick(sloughState);
  assert.equal(isSeatKnownNotPartner(sloughState, 1), false);

  // Trick 2: Seat 0 leads 7-hearts (first lead of called suit).
  // Seat 1 is void in hearts (plays 9-clubs), seat 2 follows with 9-hearts (not A-hearts).
  // Suspect? MUST remain available for both until partner is revealed.
  sloughState = applyPlayCard(sloughState, 0, '7-hearts');
  sloughState = applyPlayCard(sloughState, 1, '9-clubs');
  assert.equal(isSeatKnownNotPartner(sloughState, 1), false);
  assert.equal(canMarkSeatAsSuspect(sloughState, 0, 1), true);
  assert.equal(getSeatRoleIndicator(sloughState, 0, 1, [1, 2]), 'suspect');

  sloughState = applyPlayCard(sloughState, 2, '9-hearts');
  assert.equal(isSeatKnownNotPartner(sloughState, 2), false);
  assert.equal(canMarkSeatAsSuspect(sloughState, 0, 2), true);
  assert.equal(canMarkSeatAsSuspect(sloughState, 0, 3), true);
  assert.equal(canMarkSeatAsSuspect(sloughState, 0, 4), true);

  // Identical on sanitized online state
  const sanitized = sanitizeOnlineGameState(sloughState, 0) as unknown as GameState;
  assert.equal(isSeatKnownNotPartner(sanitized, 1), false);
  assert.equal(isSeatKnownNotPartner(sanitized, 2), false);
  assert.equal(isSeatKnownNotPartner(sanitized, 3), false);

  // Playing A-hearts reveals partner and disables Suspect? for all seats
  sloughState = applyPlayCard(sloughState, 3, 'A-hearts');
  assert.equal(sloughState.partnerRevealed, true);
  assert.equal(canUsePartnerSuspects(sloughState, 0), false);
  assert.equal(canMarkSeatAsSuspect(sloughState, 0, 1), false);

  // Leading a non-called card of the called suit also keeps Suspect? available before reveal
  const leadHands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '7-hearts', '8-clubs'],
    ['Q-hearts', 'J-spades', '10-clubs', 'K-clubs', '8-hearts', '7-clubs'],
    ['Q-diamonds', 'J-diamonds', '9-hearts', '10-hearts', 'K-hearts', '9-clubs'],
    ['J-hearts', '10-diamonds', 'K-diamonds', 'A-hearts', '10-spades', 'K-spades'],
    ['9-diamonds', '8-diamonds', '9-spades', '8-spades', '7-spades', 'A-spades'],
  ];
  let leadState = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 0, // seat 1 leads first!
    customDeal: {
      hands: leadHands.map((h) => h.map(getCard)),
      blind: (['7-diamonds', 'A-clubs'] as CardId[]).map(getCard),
    },
  });
  leadState = applyPickDecision(leadState, 1, false);
  leadState = applyPickDecision(leadState, 2, false);
  leadState = applyPickDecision(leadState, 3, false);
  leadState = applyPickDecision(leadState, 4, false);
  leadState = applyPickDecision(leadState, 0, true);
  leadState = applyBury(leadState, 0, ['7-diamonds', 'A-clubs']);
  const leadOpt = getCallableOptions(leadState.hands[0], leadState.rules, leadState.buried).find(
    (o) => o.type === 'call' && o.suit === 'hearts',
  )!;
  leadState = applyCallDecision(leadState, 0, leadOpt);

  leadState = applyPlayCard(leadState, 1, '8-hearts');
  assert.equal(isSeatKnownNotPartner(leadState, 1), false);
  assert.equal(canMarkSeatAsSuspect(leadState, 0, 1), true);
  leadState = applyPlayCard(leadState, 2, '9-hearts');
  assert.equal(isSeatKnownNotPartner(leadState, 2), false);
  assert.equal(canMarkSeatAsSuspect(leadState, 0, 2), true);

  // Completed trick without reveal keeps Suspect? available
  const completedUnrevealed: GameState = {
    ...leadState,
    calledSuitLed: true,
    completedTricks: [
      {
        ...leadState.currentTrick,
        winnerSeat: 1,
        points: 0,
      },
    ],
    currentTrick: {
      number: 2,
      leadSeat: 1,
      leadEffectiveSuit: null,
      plays: [],
      winnerSeat: null,
      points: 0,
    },
  };
  assert.equal(isSeatKnownNotPartner(completedUnrevealed, 1), false);
  assert.equal(isSeatKnownNotPartner(completedUnrevealed, 2), false);
  assert.equal(canMarkSeatAsSuspect(completedUnrevealed, 0, 1), true);
  assert.equal(canMarkSeatAsSuspect(completedUnrevealed, 0, 2), true);
});

test('Unknown (Card Under) lead keeps Suspect? available for non-cracking opponents until partner reveal', () => {
  const players = createDefaultPlayers(5, 'medium');
  const hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '8-clubs', 'A-spades'],
    ['Q-hearts', 'J-spades', '10-clubs', 'K-clubs', '8-hearts', '7-clubs'],
    ['Q-diamonds', 'J-diamonds', '9-hearts', '10-hearts', 'K-hearts', '9-clubs'],
    ['J-hearts', '10-diamonds', 'K-diamonds', 'A-hearts', '10-spades', 'K-spades'],
    ['9-diamonds', '8-diamonds', '9-spades', '8-spades', '7-spades', '7-hearts'],
  ];
  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowUnknown: true },
    dealerSeat: 4,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: (['7-diamonds', 'A-clubs'] as CardId[]).map(getCard),
    },
  });
  state = applyPickDecision(state, 0, true);
  state = applyBury(state, 0, ['7-diamonds', 'A-clubs']);
  const unknownOpt = getCallableOptions(state.hands[0], state.rules, state.buried).find(
    (o): o is Extract<typeof o, { type: 'call' }> =>
      o.type === 'call' && Boolean(o.isUnknown) && o.suit === 'hearts',
  )!;
  assert.ok(unknownOpt);
  const unknownWithUnder = { ...unknownOpt, underCardId: '8-clubs' as CardId };
  state = applyCallDecision(state, 0, unknownWithUnder);

  state = applyPlayCard(state, 0, unknownWithUnder.underCardId);
  assert.equal(state.currentTrick.leadEffectiveSuit, 'hearts');
  assert.equal(state.currentTrick.plays[0].isCardUnder, true);

  state = applyPlayCard(state, 1, '8-hearts');
  assert.equal(isSeatKnownNotPartner(state, 1), false);
  assert.equal(canMarkSeatAsSuspect(state, 0, 1), true);

  state = applyPlayCard(state, 2, '9-hearts');
  assert.equal(isSeatKnownNotPartner(state, 2), false);
  assert.equal(canMarkSeatAsSuspect(state, 0, 2), true);

  assert.equal(isSeatKnownNotPartner(state, 3), false);
  assert.equal(canMarkSeatAsSuspect(state, 0, 3), true);

  // Playing A-hearts reveals partner and disables Suspect?
  state = applyPlayCard(state, 3, 'A-hearts');
  assert.equal(state.partnerRevealed, true);
  assert.equal(canUsePartnerSuspects(state, 0), false);
  assert.equal(canMarkSeatAsSuspect(state, 0, 1), false);
});

test('Jack of Diamonds keeps Suspect? available for trump-void non-cracking opponents until partner reveal (standard and silent solo)', () => {
  const players = createDefaultPlayers(5, 'medium');

  // Case 1: Standard J♦ partner hand (mirrors Karl void in trump, Otto unrevealed partner)
  const partnerHands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', 'Q-hearts', '8-clubs'],
    ['A-clubs', '10-clubs', 'K-clubs', '9-clubs', '8-clubs', '7-clubs'],
    ['Q-diamonds', 'J-diamonds', '9-hearts', '10-hearts', 'K-hearts', '7-hearts'],
    ['A-spades', '10-spades', 'K-spades', '9-spades', '8-spades', '7-spades'],
    ['7-diamonds', '8-diamonds', '9-diamonds', 'K-diamonds', '10-diamonds', 'A-hearts'],
  ];
  let partnerState = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, partnerRule: 'jack-of-diamonds' },
    dealerSeat: 4,
    customDeal: {
      hands: partnerHands.map((h) => h.map(getCard)),
      blind: (['J-spades', 'J-hearts'] as CardId[]).map(getCard),
    },
  });
  partnerState = applyPickDecision(partnerState, 0, true);
  partnerState = applyBury(partnerState, 0, ['J-spades', 'J-hearts']);
  assert.equal(partnerState.goingAlone, false);
  assert.equal(partnerState.partnerSeat, 2);
  assert.equal(partnerState.partnerRevealed, false);

  // Picker leads Q-clubs (trump); seat 1 plays 7-clubs (void in trump), did NOT crack
  partnerState = applyPlayCard(partnerState, 0, 'Q-clubs');
  partnerState = applyPlayCard(partnerState, 1, '7-clubs');
  assert.equal(isSeatKnownNotPartner(partnerState, 1), false);
  assert.equal(canMarkSeatAsSuspect(partnerState, 4, 1), true);
  assert.equal(canUsePartnerSuspects(partnerState, 4), true);

  partnerState = applyPlayCard(partnerState, 2, 'Q-diamonds'); // partner plays trump, still unrevealed
  partnerState = applyPlayCard(partnerState, 3, '7-spades'); // seat 3 also void in trump
  partnerState = applyPlayCard(partnerState, 4, '7-diamonds');
  assert.equal(isSeatKnownNotPartner(partnerState, 1), false);
  assert.equal(isSeatKnownNotPartner(partnerState, 3), false);
  assert.equal(canMarkSeatAsSuspect(partnerState, 4, 1), true);
  assert.equal(canMarkSeatAsSuspect(partnerState, 4, 3), true);

  const afterPartnerTrick = advanceAfterTrick(partnerState);
  assert.equal(isSeatKnownNotPartner(afterPartnerTrick, 1), false);
  assert.equal(isSeatKnownNotPartner(afterPartnerTrick, 3), false);
  assert.equal(canMarkSeatAsSuspect(afterPartnerTrick, 4, 1), true);
  assert.equal(canMarkSeatAsSuspect(afterPartnerTrick, 4, 3), true);

  const sanitizedPartner = sanitizeOnlineGameState(afterPartnerTrick, 4) as unknown as GameState;
  assert.equal(isSeatKnownNotPartner(sanitizedPartner, 1), false);
  assert.equal(canMarkSeatAsSuspect(sanitizedPartner, 4, 1), true);

  // Case 2: Silent J♦ solo (picker holds J♦; seats 1, 2, 3 all void in trump)
  const hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'J-clubs', 'J-diamonds', 'A-diamonds', 'Q-hearts'],
    ['A-clubs', '10-clubs', 'K-clubs', '9-clubs', '8-clubs', '7-clubs'],
    ['A-spades', '10-spades', 'K-spades', '9-spades', '8-spades', '7-spades'],
    ['A-hearts', '10-hearts', 'K-hearts', '9-hearts', '8-hearts', '7-hearts'],
    ['7-diamonds', '8-diamonds', '9-diamonds', 'K-diamonds', '10-diamonds', 'Q-diamonds'],
  ];
  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, partnerRule: 'jack-of-diamonds' },
    dealerSeat: 4,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: (['J-spades', 'J-hearts'] as CardId[]).map(getCard),
    },
  });
  state = applyPickDecision(state, 0, true);
  state = applyBury(state, 0, ['J-spades', 'J-hearts']);
  assert.equal(state.goingAlone, true);
  assert.equal(state.partnerRevealed, false);

  state = applyPlayCard(state, 0, 'Q-clubs');
  state = applyPlayCard(state, 1, '7-clubs');
  state = applyPlayCard(state, 2, '7-spades');
  state = applyPlayCard(state, 3, '7-hearts');
  assert.equal(isSeatKnownNotPartner(state, 1), false);
  assert.equal(isSeatKnownNotPartner(state, 2), false);
  assert.equal(isSeatKnownNotPartner(state, 3), false);
  assert.equal(canMarkSeatAsSuspect(state, 4, 1), true);
  assert.equal(canMarkSeatAsSuspect(state, 4, 2), true);
  assert.equal(canMarkSeatAsSuspect(state, 4, 3), true);
  assert.equal(canUsePartnerSuspects(state, 4), true);

  state = applyPlayCard(state, 4, '7-diamonds');
  const afterTrick = advanceAfterTrick(state);
  assert.equal(isSeatKnownNotPartner(afterTrick, 1), false);
  assert.equal(isSeatKnownNotPartner(afterTrick, 2), false);
  assert.equal(isSeatKnownNotPartner(afterTrick, 3), false);
  assert.equal(canUsePartnerSuspects(afterTrick, 4), true);

  const sanitized = sanitizeOnlineGameState(afterTrick, 4) as unknown as GameState;
  assert.equal(isSeatKnownNotPartner(sanitized, 1), false);
  assert.equal(isSeatKnownNotPartner(sanitized, 2), false);
  assert.equal(isSeatKnownNotPartner(sanitized, 3), false);
  assert.equal(canUsePartnerSuspects(sanitized, 4), true);

  // Once J♦ is played and revealed, Suspect? turns off
  const revealed: GameState = { ...afterTrick, partnerRevealed: true };
  assert.equal(canUsePartnerSuspects(revealed, 4), false);
  assert.equal(canMarkSeatAsSuspect(revealed, 4, 1), false);
});

test('playing all 6 cards while partner is still unrevealed keeps Suspect? available until reveal', () => {
  const base = makeCalledAcePlayingState({ pickerSeat: 0, partnerRule: 'jack-of-diamonds' });
  const exhaustedState: GameState = {
    ...base,
    partnerRevealed: false,
    completedTricks: [1, 2, 3, 4, 5].map((num) => ({
      number: num,
      leadSeat: 0,
      leadEffectiveSuit: 'clubs' as const,
      plays: [
        { seat: 0, card: getCard('7-clubs') },
        { seat: 1, card: getCard('8-clubs') },
        { seat: 2, card: getCard('9-clubs') },
        { seat: 3, card: getCard('K-clubs') },
        { seat: 4, card: getCard('10-clubs') },
      ],
      winnerSeat: 0,
      points: 0,
    })),
    currentTrick: {
      number: 6,
      leadSeat: 0,
      leadEffectiveSuit: 'spades',
      plays: [
        { seat: 0, card: getCard('7-spades') },
        { seat: 1, card: getCard('8-spades') }, // 6th card played by seat 1
      ],
      winnerSeat: null,
      points: 0,
    },
  };

  assert.equal(isSeatKnownNotPartner(exhaustedState, 1), false);
  assert.equal(canMarkSeatAsSuspect(exhaustedState, 0, 1), true);
  assert.equal(canMarkSeatAsSuspect(exhaustedState, 0, 3), true);

  // Once revealed, suspect marking turns off
  assert.equal(
    canMarkSeatAsSuspect({ ...exhaustedState, partnerRevealed: true }, 0, 1),
    false,
  );
  assert.equal(
    canUsePartnerSuspects({ ...exhaustedState, partnerRevealed: true }, 0),
    false,
  );
});

test('tableRoles kills edge-case mutants: trick-over, seat 0 non-picker, Set suspects, Called Ace trump void, 3P tricks, leaster w/ pickerSeat', () => {
  // Seat 0 non-picker is NOT known-not-partner (pickerSeat 1, partnerSeat 2, viewer seat 3 is a Defender)
  const picker1Base = makeCalledAcePlayingState({ pickerSeat: 0, partnerRule: 'called-ace' });
  const picker1: GameState = {
    ...picker1Base,
    pickerSeat: 1,
    partnerSeat: 2,
    goingAlone: false,
    partnerRevealed: false,
    calledCard: { suit: 'hearts', rank: 'A', cardId: 'A-hearts' },
  };
  const viewerDef = 3;
  assert.equal(isSeatKnownNotPartner(picker1, 0), false);
  assert.equal(canMarkSeatAsSuspect(picker1, viewerDef, 0), true);

  // getSeatRoleIndicator accepts a ReadonlySet<number>
  assert.equal(getSeatRoleIndicator(picker1, viewerDef, 0, new Set([0])), 'suspect');
  assert.equal(getSeatRoleIndicator(picker1, viewerDef, 4, new Set([0])), null);

  // trick-over keeps suspect marking active
  const trickOverState: GameState = { ...picker1, phase: 'trick-over' };
  assert.equal(canUsePartnerSuspects(trickOverState, viewerDef), true);
  assert.equal(canMarkSeatAsSuspect(trickOverState, viewerDef, 0), true);

  // In Called Ace mode, showing void in trump does NOT clear a seat (partner can hold A-hearts with 0 trump)
  const calledAceTrumpVoid: GameState = {
    ...picker1,
    calledCard: { suit: 'hearts', rank: 'A', cardId: 'A-hearts' },
    completedTricks: [],
    currentTrick: {
      number: 1,
      leadSeat: 1,
      leadEffectiveSuit: 'trump',
      plays: [
        { seat: 1, card: getCard('Q-clubs') },
        { seat: 0, card: getCard('7-spades') }, // fail on trump lead
      ],
      winnerSeat: null,
      points: 0,
    },
  };
  assert.equal(isSeatKnownNotPartner(calledAceTrumpVoid, 0), false);
  assert.equal(canMarkSeatAsSuspect(calledAceTrumpVoid, viewerDef, 0), true);

  // 3-player game requires 10 tricks (not 6) before exhausted-hand clears a seat
  const players3 = createDefaultPlayers(3, 'medium');
  let state3 = startNewHand({
    players: players3,
    rules: { ...DEFAULT_HOUSE_RULES, playerCount: 3 },
    dealerSeat: 2,
  });
  state3 = applyPickDecision(state3, 0, true);
  state3 = applyBury(state3, 0, [state3.hands[0][0].id, state3.hands[0][1].id]);
  const sixTricks3P: GameState = {
    ...state3,
    partnerRevealed: false,
    completedTricks: [1, 2, 3, 4, 5, 6].map((num) => ({
      number: num,
      leadSeat: 0,
      leadEffectiveSuit: 'clubs' as const,
      plays: [
        { seat: 0, card: getCard('7-clubs') },
        { seat: 1, card: getCard('8-clubs') },
        { seat: 2, card: getCard('9-clubs') },
      ],
      winnerSeat: 0,
      points: 0,
    })),
    currentTrick: {
      number: 7,
      leadSeat: 0,
      leadEffectiveSuit: null,
      plays: [],
      winnerSeat: null,
      points: 0,
    },
  };
  assert.equal(isSeatKnownNotPartner(sixTricks3P, 1), false);

  // Leaster still returns null even if pickerSeat were non-null
  assert.equal(
    getSeatRoleIndicator({ ...picker1, isLeaster: true, pickerSeat: 1 }, viewerDef, 1),
    null,
  );
  // Picking state returns false even with non-null pickerSeat
  assert.equal(canUsePartnerSuspects({ ...picker1, phase: 'picking' }, viewerDef), false);
});

test('getSeatActOrder guards invalid seats and empty player arrays', () => {
  const players = createDefaultPlayers(5, 'medium');
  const state = startNewHand({ players, rules: DEFAULT_HOUSE_RULES, dealerSeat: 4 });
  assert.equal(getSeatActOrder(state, -1), null);
  assert.equal(getSeatActOrder(state, 5), null);
  assert.equal(getSeatActOrder({ ...state, players: [] }, 0), null);
});

test('getSeatActOrder handles 5P and 3P picking order and statuses', () => {
  const players5 = createDefaultPlayers(5, 'medium');
  let state5 = startNewHand({ players: players5, rules: DEFAULT_HOUSE_RULES, dealerSeat: 2 });
  // Forehand is seat 3 -> positions: 3=1, 4=2, 0=3, 1=4, 2=5
  assert.deepEqual(getSeatActOrder(state5, 3), { position: 1, total: 5, status: 'current' });
  assert.deepEqual(getSeatActOrder(state5, 4), { position: 2, total: 5, status: 'upcoming' });
  assert.deepEqual(getSeatActOrder(state5, 0), { position: 3, total: 5, status: 'upcoming' });
  assert.deepEqual(getSeatActOrder(state5, 1), { position: 4, total: 5, status: 'upcoming' });
  assert.deepEqual(getSeatActOrder(state5, 2), { position: 5, total: 5, status: 'upcoming' });

  state5 = applyPickDecision(state5, 3, false);
  state5 = applyPickDecision(state5, 4, false);
  assert.deepEqual(getSeatActOrder(state5, 3), { position: 1, total: 5, status: 'acted' });
  assert.deepEqual(getSeatActOrder(state5, 4), { position: 2, total: 5, status: 'acted' });
  assert.deepEqual(getSeatActOrder(state5, 0), { position: 3, total: 5, status: 'current' });
  assert.deepEqual(getSeatActOrder(state5, 1), { position: 4, total: 5, status: 'upcoming' });
  assert.deepEqual(getSeatActOrder(state5, 2), { position: 5, total: 5, status: 'upcoming' });

  const players3 = createDefaultPlayers(3, 'medium');
  const state3 = startNewHand({
    players: players3,
    rules: { ...DEFAULT_HOUSE_RULES, playerCount: 3 },
    dealerSeat: 0,
  });
  assert.deepEqual(getSeatActOrder(state3, 1), { position: 1, total: 3, status: 'current' });
  assert.deepEqual(getSeatActOrder(state3, 2), { position: 2, total: 3, status: 'upcoming' });
  assert.deepEqual(getSeatActOrder(state3, 0), { position: 3, total: 3, status: 'upcoming' });
});

test('getSeatActOrder returns null for burying, calling, and hand-over', () => {
  const base = makeCalledAcePlayingState({ pickerSeat: 0 });
  assert.equal(getSeatActOrder({ ...base, phase: 'burying' }, 0), null);
  assert.equal(getSeatActOrder({ ...base, phase: 'calling' }, 0), null);
  assert.equal(getSeatActOrder({ ...base, phase: 'hand-over' }, 0), null);
});

test('getSeatActOrder handles cracking queue stability, single-cracker, and recrack', () => {
  const players = createDefaultPlayers(5, 'medium');
  const hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '7-clubs', '8-clubs'],
    ['Q-hearts', 'J-spades', '10-clubs', 'K-clubs', '9-clubs', '7-hearts'],
    ['Q-diamonds', 'J-diamonds', 'A-hearts', '10-hearts', 'K-hearts', '9-hearts'],
    ['J-hearts', '10-diamonds', 'K-diamonds', 'A-spades', '10-spades', 'K-spades'],
    ['9-diamonds', '8-diamonds', '9-spades', '8-spades', '7-spades', '8-hearts'],
  ];
  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, partnerRule: 'called-ace', allowCracking: true },
    dealerSeat: 4,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: (['7-diamonds', 'A-clubs'] as CardId[]).map(getCard),
    },
  });
  // Seat 0 passes, seat 1 picks -> passedSeats = [0], eligible crackers = [2, 3, 4]
  state = applyPickDecision(state, 0, false);
  state = applyPickDecision(state, 1, true);
  state = applyBury(state, 1, ['7-diamonds', 'A-clubs']);
  if (state.phase === 'calling') {
    const opt = getCallableOptions(state.hands[1], state.rules, state.buried).find(
      (o) => o.type === 'call',
    )!;
    state = applyCallDecision(state, 1, opt);
  }
  assert.equal(state.phase, 'cracking');
  // Cracking preserves dealer-relative picking order (dealer=4 -> forehand=0 -> 0=1, 1=2, 2=3, 3=4, 4=5)
  assert.deepEqual(getSeatActOrder(state, 0), { position: 1, total: 5, status: 'acted' });
  assert.deepEqual(getSeatActOrder(state, 1), { position: 2, total: 5, status: 'acted' });
  assert.deepEqual(getSeatActOrder(state, 2), { position: 3, total: 5, status: 'current' });
  assert.deepEqual(getSeatActOrder(state, 3), { position: 4, total: 5, status: 'upcoming' });
  assert.deepEqual(getSeatActOrder(state, 4), { position: 5, total: 5, status: 'upcoming' });

  // Seat 2 declines -> positions stay stable 1..5
  state = applyCrackDecision(state, 2, false);
  assert.deepEqual(getSeatActOrder(state, 0), { position: 1, total: 5, status: 'acted' });
  assert.deepEqual(getSeatActOrder(state, 1), { position: 2, total: 5, status: 'acted' });
  assert.deepEqual(getSeatActOrder(state, 2), { position: 3, total: 5, status: 'acted' });
  assert.deepEqual(getSeatActOrder(state, 3), { position: 4, total: 5, status: 'current' });
  assert.deepEqual(getSeatActOrder(state, 4), { position: 5, total: 5, status: 'upcoming' });

  // Seat 3 cracks -> recrack phase keeps dealer-relative 1..5 with picker (seat 1) current
  state = applyCrackDecision(state, 3, true);
  assert.equal(state.phase, 'cracking');
  assert.equal(state.crackedBySeat, 3);
  assert.deepEqual(getSeatActOrder(state, 0), { position: 1, total: 5, status: 'acted' });
  assert.deepEqual(getSeatActOrder(state, 1), { position: 2, total: 5, status: 'current' });
  assert.deepEqual(getSeatActOrder(state, 2), { position: 3, total: 5, status: 'acted' });
  assert.deepEqual(getSeatActOrder(state, 3), { position: 4, total: 5, status: 'acted' });
  assert.deepEqual(getSeatActOrder(state, 4), { position: 5, total: 5, status: 'acted' });

  // Single eligible cracker -> positions stay 1..5 with remaining cracker current
  const singleCracker: GameState = {
    ...state,
    crackedBySeat: null,
    passedSeats: [0, 2, 3],
    crackingQueue: [4],
    turnSeat: 4,
  };
  assert.deepEqual(getSeatActOrder(singleCracker, 0), { position: 1, total: 5, status: 'acted' });
  assert.deepEqual(getSeatActOrder(singleCracker, 1), { position: 2, total: 5, status: 'acted' });
  assert.deepEqual(getSeatActOrder(singleCracker, 2), { position: 3, total: 5, status: 'acted' });
  assert.deepEqual(getSeatActOrder(singleCracker, 3), { position: 4, total: 5, status: 'acted' });
  assert.deepEqual(getSeatActOrder(singleCracker, 4), { position: 5, total: 5, status: 'current' });

  // 3P cracking with non-zero dealer (dealer=0 -> forehand=1 -> 1=1, 2=2, 0=3)
  const players3 = createDefaultPlayers(3, 'medium');
  let state3 = startNewHand({
    players: players3,
    rules: { ...DEFAULT_HOUSE_RULES, playerCount: 3, allowCracking: true },
    dealerSeat: 0,
  });
  state3 = applyPickDecision(state3, 1, true);
  state3 = applyBury(state3, 1, [state3.hands[1][0].id, state3.hands[1][1].id]);
  assert.equal(state3.phase, 'cracking');
  assert.deepEqual(getSeatActOrder(state3, 1), { position: 1, total: 3, status: 'acted' });
  assert.deepEqual(getSeatActOrder(state3, 2), { position: 2, total: 3, status: 'current' });
  assert.deepEqual(getSeatActOrder(state3, 0), { position: 3, total: 3, status: 'upcoming' });
});

test('getSeatActOrder handles playing with non-zero leadSeat and trick-over', () => {
  const base = makeCalledAcePlayingState({ pickerSeat: 0 });
  const playingState: GameState = {
    ...base,
    dealerSeat: 2,
    phase: 'playing',
    turnSeat: 0,
    currentTrick: {
      number: 2,
      leadSeat: 3,
      leadEffectiveSuit: 'clubs',
      plays: [
        { seat: 3, card: getCard('A-spades') },
        { seat: 4, card: getCard('K-spades') },
      ],
      winnerSeat: null,
      points: 15,
    },
  };
  assert.deepEqual(getSeatActOrder(playingState, 3), { position: 1, total: 5, status: 'acted' });
  assert.deepEqual(getSeatActOrder(playingState, 4), { position: 2, total: 5, status: 'acted' });
  assert.deepEqual(getSeatActOrder(playingState, 0), { position: 3, total: 5, status: 'current' });
  assert.deepEqual(getSeatActOrder(playingState, 1), { position: 4, total: 5, status: 'upcoming' });
  assert.deepEqual(getSeatActOrder(playingState, 2), { position: 5, total: 5, status: 'upcoming' });

  const trickOverState: GameState = {
    ...playingState,
    phase: 'trick-over',
    currentTrick: {
      ...playingState.currentTrick,
      winnerSeat: 3,
      plays: [
        { seat: 3, card: getCard('A-spades') },
        { seat: 4, card: getCard('K-spades') },
        { seat: 0, card: getCard('7-spades') },
        { seat: 1, card: getCard('8-spades') },
        { seat: 2, card: getCard('9-spades') },
      ],
    },
  };
  assert.deepEqual(getSeatActOrder(trickOverState, 3), { position: 1, total: 5, status: 'acted' });
  assert.deepEqual(getSeatActOrder(trickOverState, 4), { position: 2, total: 5, status: 'acted' });
  assert.deepEqual(getSeatActOrder(trickOverState, 0), { position: 3, total: 5, status: 'acted' });
  assert.deepEqual(getSeatActOrder(trickOverState, 1), { position: 4, total: 5, status: 'acted' });
  assert.deepEqual(getSeatActOrder(trickOverState, 2), { position: 5, total: 5, status: 'acted' });
});

test('formatSeatActOrderLabel formats ordinals and statuses cleanly', () => {
  assert.equal(
    formatSeatActOrderLabel({ position: 1, total: 5, status: 'acted' }),
    'Acts 1st of 5, already acted',
  );
  assert.equal(
    formatSeatActOrderLabel({ position: 2, total: 5, status: 'current' }),
    'Acts 2nd of 5, acting now',
  );
  assert.equal(
    formatSeatActOrderLabel({ position: 3, total: 5, status: 'upcoming' }),
    'Acts 3rd of 5, upcoming',
  );
  assert.equal(
    formatSeatActOrderLabel({ position: 4, total: 5, status: 'upcoming' }),
    'Acts 4th of 5, upcoming',
  );
  assert.equal(
    formatSeatActOrderLabel({ position: 11, total: 12, status: 'upcoming' }),
    'Acts 11th of 12, upcoming',
  );
  assert.equal(
    formatSeatActOrderLabel({ position: 13, total: 15, status: 'upcoming' }),
    'Acts 13th of 15, upcoming',
  );
  assert.equal(
    formatSeatActOrderLabel({ position: 21, total: 25, status: 'upcoming' }),
    'Acts 21st of 25, upcoming',
  );
});

test('getPickingOrderCallout returns null outside picking/cracking and for invalid seats', () => {
  const players = createDefaultPlayers(5, 'medium');
  const pickingState = startNewHand({ players, rules: DEFAULT_HOUSE_RULES, dealerSeat: 4 });
  assert.equal(getPickingOrderCallout(pickingState, -1), null);
  assert.equal(getPickingOrderCallout(pickingState, 5), null);
  assert.equal(getPickingOrderCallout({ ...pickingState, players: [] }, 0), null);

  const playingState = makeCalledAcePlayingState({ pickerSeat: 0 });
  assert.equal(getPickingOrderCallout({ ...playingState, phase: 'burying' }, 0), null);
  assert.equal(getPickingOrderCallout({ ...playingState, phase: 'calling' }, 0), null);
  assert.equal(getPickingOrderCallout(playingState, 0), null);
  assert.equal(getPickingOrderCallout({ ...playingState, phase: 'trick-over' }, 0), null);
  assert.equal(getPickingOrderCallout({ ...playingState, phase: 'hand-over' }, 0), null);

  const crackingState: GameState = { ...playingState, phase: 'cracking', dealerSeat: 4 };
  assert.equal(getPickingOrderCallout(crackingState, -1), null);
  assert.equal(getPickingOrderCallout(crackingState, 5), null);
  assert.equal(getPickingOrderCallout({ ...crackingState, players: [] }, 0), null);
});

test('getPickingOrderCallout formats Lead, middle, and Dealer positions for picking and cracking (5P and 3P) with Label in Name', () => {
  const players5 = createDefaultPlayers(5, 'medium');
  const picking5 = startNewHand({
    players: players5,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4, // forehand=0 (1st), 1 (2nd), 2 (3rd), 3 (4th), 4 (5th/Dealer)
  });

  const pickLead5 = getPickingOrderCallout(picking5, 0)!;
  assert.equal(pickLead5.position, 1);
  assert.equal(pickLead5.total, 5);
  assert.equal(pickLead5.promptLabel, 'Your picking order: 1st of 5 (Lead)');
  assert.equal(
    pickLead5.accessibilityLabel,
    'Your picking order: 1st of 5 (Lead). You lead the first trick.',
  );
  assert.ok(pickLead5.accessibilityLabel.startsWith(pickLead5.promptLabel));

  const pickMid5 = getPickingOrderCallout(picking5, 2)!;
  assert.equal(pickMid5.promptLabel, 'Your picking order: 3rd of 5');
  assert.equal(
    pickMid5.accessibilityLabel,
    'Your picking order: 3rd of 5. Same order applies to the first trick.',
  );
  assert.ok(pickMid5.accessibilityLabel.startsWith(pickMid5.promptLabel));

  const pickDealer5 = getPickingOrderCallout(picking5, 4)!;
  assert.equal(pickDealer5.position, 5);
  assert.equal(pickDealer5.total, 5);
  assert.equal(pickDealer5.promptLabel, 'Your picking order: 5th of 5 (Dealer)');
  assert.equal(
    pickDealer5.accessibilityLabel,
    'Your picking order: 5th of 5 (Dealer). You act last on the first trick.',
  );
  assert.ok(pickDealer5.accessibilityLabel.startsWith(pickDealer5.promptLabel));

  const base5 = makeCalledAcePlayingState({ pickerSeat: 1 });
  const cracking5: GameState = {
    ...base5,
    players: players5,
    phase: 'cracking',
    dealerSeat: 4, // forehand=0 (1st), 1 (2nd), 2 (3rd), 3 (4th), 4 (5th/Dealer)
  };

  const lead5 = getPickingOrderCallout(cracking5, 0)!;
  assert.equal(lead5.position, 1);
  assert.equal(lead5.total, 5);
  assert.equal(lead5.promptLabel, 'Your picking order: 1st of 5 (Lead)');
  assert.equal(
    lead5.accessibilityLabel,
    'Your picking order: 1st of 5 (Lead). You lead the first trick.',
  );
  assert.ok(lead5.accessibilityLabel.startsWith(lead5.promptLabel));

  const mid2 = getPickingOrderCallout(cracking5, 1)!;
  assert.equal(mid2.promptLabel, 'Your picking order: 2nd of 5');
  assert.equal(
    mid2.accessibilityLabel,
    'Your picking order: 2nd of 5. Same order applies to the first trick.',
  );
  assert.ok(mid2.accessibilityLabel.startsWith(mid2.promptLabel));

  const mid3 = getPickingOrderCallout(cracking5, 2)!;
  assert.equal(mid3.promptLabel, 'Your picking order: 3rd of 5');
  assert.ok(mid3.accessibilityLabel.startsWith(mid3.promptLabel));

  const mid4 = getPickingOrderCallout(cracking5, 3)!;
  assert.equal(mid4.promptLabel, 'Your picking order: 4th of 5');
  assert.ok(mid4.accessibilityLabel.startsWith(mid4.promptLabel));

  const dealer5 = getPickingOrderCallout(cracking5, 4)!;
  assert.equal(dealer5.position, 5);
  assert.equal(dealer5.total, 5);
  assert.equal(dealer5.promptLabel, 'Your picking order: 5th of 5 (Dealer)');
  assert.equal(
    dealer5.accessibilityLabel,
    'Your picking order: 5th of 5 (Dealer). You act last on the first trick.',
  );
  assert.ok(dealer5.accessibilityLabel.startsWith(dealer5.promptLabel));

  // 3-player table (picking and cracking)
  const players3 = createDefaultPlayers(3, 'medium');
  let state3 = startNewHand({
    players: players3,
    rules: { ...DEFAULT_HOUSE_RULES, playerCount: 3, allowCracking: true },
    dealerSeat: 0, // 1=Lead, 2=2nd, 0=Dealer
  });
  assert.equal(state3.phase, 'picking');
  assert.equal(getPickingOrderCallout(state3, 1)?.promptLabel, 'Your picking order: 1st of 3 (Lead)');
  assert.equal(getPickingOrderCallout(state3, 2)?.promptLabel, 'Your picking order: 2nd of 3');
  assert.equal(getPickingOrderCallout(state3, 0)?.promptLabel, 'Your picking order: 3rd of 3 (Dealer)');

  state3 = applyPickDecision(state3, 1, true);
  state3 = applyBury(state3, 1, [state3.hands[1][0].id, state3.hands[1][1].id]);
  assert.equal(state3.phase, 'cracking');
  assert.equal(getPickingOrderCallout(state3, 1)?.promptLabel, 'Your picking order: 1st of 3 (Lead)');
  assert.equal(getPickingOrderCallout(state3, 2)?.promptLabel, 'Your picking order: 2nd of 3');
  assert.equal(getPickingOrderCallout(state3, 0)?.promptLabel, 'Your picking order: 3rd of 3 (Dealer)');
});

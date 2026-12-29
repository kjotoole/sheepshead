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

test('Called Ace / Called 10 clears seats on first called-suit lead, follow, and void (mid-trick and completed)', () => {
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

  // Trick 1: Picker leads A-spades; seat 1 is void in spades and sloughs 8-hearts (non-called heart) -> NOT cleared!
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
  // Seat 1 is now void in hearts (plays 9-clubs) -> cleared mid-trick.
  // Seat 2 follows with 9-hearts (not A-hearts) -> cleared mid-trick.
  // Seat 3 plays A-hearts later (still hidden before seat 3 acts).
  sloughState = applyPlayCard(sloughState, 0, '7-hearts');
  sloughState = applyPlayCard(sloughState, 1, '9-clubs');
  assert.equal(isSeatKnownNotPartner(sloughState, 1), true);
  assert.equal(canMarkSeatAsSuspect(sloughState, 0, 1), false);
  assert.equal(getSeatRoleIndicator(sloughState, 0, 1, [1, 2]), null);
  assert.equal(isSeatKnownNotPartner(sloughState, 2), false);

  sloughState = applyPlayCard(sloughState, 2, '9-hearts');
  assert.equal(isSeatKnownNotPartner(sloughState, 2), true);
  assert.equal(canMarkSeatAsSuspect(sloughState, 0, 2), false);
  assert.equal(canMarkSeatAsSuspect(sloughState, 0, 3), true);
  assert.equal(canMarkSeatAsSuspect(sloughState, 0, 4), true);

  // Identical on sanitized online state
  const sanitized = sanitizeOnlineGameState(sloughState, 0) as unknown as GameState;
  assert.equal(isSeatKnownNotPartner(sanitized, 1), true);
  assert.equal(isSeatKnownNotPartner(sanitized, 2), true);
  assert.equal(isSeatKnownNotPartner(sanitized, 3), false);

  // Now check leading a non-called card of the called suit clears the leader (in completedTricks too)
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

  // Seat 1 leads 8-hearts (not A-hearts) -> cleared immediately
  leadState = applyPlayCard(leadState, 1, '8-hearts');
  assert.equal(isSeatKnownNotPartner(leadState, 1), true);
  assert.equal(canMarkSeatAsSuspect(leadState, 0, 1), false);
  // Seat 2 follows with 9-hearts -> cleared immediately
  leadState = applyPlayCard(leadState, 2, '9-hearts');
  assert.equal(isSeatKnownNotPartner(leadState, 2), true);
  // Seat 3 plays A-hearts -> reveals partner
  // First verify completedTricks persistence on a void seat if partner hadn't played yet:
  const trickWithCleared = {
    ...leadState,
    currentTrick: {
      ...leadState.currentTrick,
      plays: leadState.currentTrick.plays.slice(0, 2),
    },
    completedTricks: [],
  };
  assert.equal(isSeatKnownNotPartner(trickWithCleared, 1), true);
  assert.equal(isSeatKnownNotPartner(trickWithCleared, 2), true);
  assert.equal(isSeatKnownNotPartner(trickWithCleared, 3), false);

  // Verify completedTricks check directly (e.g. if calledCard wasn't played on trick 1 in a synthetic state)
  const completedCleared: GameState = {
    ...trickWithCleared,
    calledSuitLed: true,
    completedTricks: [
      {
        ...trickWithCleared.currentTrick,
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
  assert.equal(isSeatKnownNotPartner(completedCleared, 1), true);
  assert.equal(isSeatKnownNotPartner(completedCleared, 2), true);
  assert.equal(isSeatKnownNotPartner(completedCleared, 3), false);
  assert.equal(isSeatKnownNotPartner(completedCleared, 4), false);

  // On a subsequent trick after calledSuitLedBeforeTrick flips true, playing non-called suit card does not falsely clear
  const afterCalledTrick: GameState = {
    ...completedCleared,
    currentTrick: {
      number: 2,
      leadSeat: 3,
      leadEffectiveSuit: 'hearts',
      plays: [{ seat: 4, card: getCard('9-spades') }],
      winnerSeat: null,
      points: 0,
    },
  };
  assert.equal(isSeatKnownNotPartner(afterCalledTrick, 4), false);
});

test('Unknown (Card Under) lead clears non-partner seats on first called-suit trick', () => {
  const players = createDefaultPlayers(5, 'medium');
  // Picker seat 0 is void in hearts and calls Unknown A-hearts with 8-clubs as Card Under.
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

  // Picker leads Card Under (treated as hearts lead)
  state = applyPlayCard(state, 0, unknownWithUnder.underCardId);
  assert.equal(state.currentTrick.leadEffectiveSuit, 'hearts');
  assert.equal(state.currentTrick.plays[0].isCardUnder, true);

  // Seat 1 follows with 8-hearts -> cleared!
  state = applyPlayCard(state, 1, '8-hearts');
  assert.equal(isSeatKnownNotPartner(state, 1), true);
  assert.equal(canMarkSeatAsSuspect(state, 0, 1), false);

  // Seat 2 follows with 9-hearts -> cleared!
  state = applyPlayCard(state, 2, '9-hearts');
  assert.equal(isSeatKnownNotPartner(state, 2), true);
  assert.equal(canMarkSeatAsSuspect(state, 0, 2), false);

  // Seat 3 (holds A-hearts) is still eligible until played
  assert.equal(isSeatKnownNotPartner(state, 3), false);
  assert.equal(canMarkSeatAsSuspect(state, 0, 3), true);

  // Verify completedTrick with isCardUnder marks calledSuitLedBeforeTrick = true for subsequent tricks
  const afterUnderTrick: GameState = {
    ...state,
    calledSuitLed: true,
    completedTricks: [
      {
        number: 1,
        leadSeat: 0,
        leadEffectiveSuit: 'spades', // synthetic: even if leadEffectiveSuit differed, isCardUnder sets calledSuitLedBeforeTrick
        plays: [
          { seat: 0, card: getCard('8-clubs'), isCardUnder: true },
          { seat: 1, card: getCard('9-spades') },
        ],
        winnerSeat: 0,
        points: 0,
      },
    ],
    currentTrick: {
      number: 2,
      leadSeat: 0,
      leadEffectiveSuit: 'hearts',
      plays: [{ seat: 4, card: getCard('7-hearts') }],
      winnerSeat: null,
      points: 0,
    },
  };
  assert.equal(isSeatKnownNotPartner(afterUnderTrick, 4), false);

  // Verify completedTrick containing calledCard.cardId (not all plays) also flips calledSuitLedBeforeTrick = true
  const afterCalledCardPlay: GameState = {
    ...state,
    calledSuitLed: true,
    completedTricks: [
      {
        number: 1,
        leadSeat: 0,
        leadEffectiveSuit: 'spades',
        plays: [
          { seat: 3, card: getCard('A-hearts') },
          { seat: 1, card: getCard('9-spades') },
        ],
        winnerSeat: 0,
        points: 0,
      },
    ],
    currentTrick: {
      number: 2,
      leadSeat: 0,
      leadEffectiveSuit: 'hearts',
      plays: [{ seat: 4, card: getCard('7-hearts') }],
      winnerSeat: null,
      points: 0,
    },
  };
  assert.equal(isSeatKnownNotPartner(afterCalledCardPlay, 4), false);

  // Playing the actual calledCard on the first called-suit trick does NOT clear that seat
  const partnerPlayedCalled: GameState = {
    ...state,
    partnerRevealed: false,
    completedTricks: [],
    currentTrick: {
      number: 1,
      leadSeat: 0,
      leadEffectiveSuit: 'hearts',
      plays: [
        { seat: 0, card: getCard('7-hearts') },
        { seat: 3, card: getCard('A-hearts') },
      ],
      winnerSeat: null,
      points: 0,
    },
  };
  assert.equal(isSeatKnownNotPartner(partnerPlayedCalled, 3), false);
});

test('Jack of Diamonds clears seats void in trump and turns off suspect marking when all others cleared', () => {
  const players = createDefaultPlayers(5, 'medium');
  // Picker seat 0 holds J-diamonds (silent solo!). Seats 1, 2, 3 have NO trump; seat 4 has 7-diamonds.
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

  // Defender seat 4 starts able to suspect seats 1, 2, 3
  assert.equal(canUsePartnerSuspects(state, 4), true);

  // Trick 1: Picker leads Q-clubs (trump).
  state = applyPlayCard(state, 0, 'Q-clubs');

  // Seat 1 plays fail (7-clubs) -> void in trump -> cleared mid-trick
  state = applyPlayCard(state, 1, '7-clubs');
  assert.equal(isSeatKnownNotPartner(state, 1), true);
  assert.equal(canMarkSeatAsSuspect(state, 4, 1), false);
  assert.equal(canMarkSeatAsSuspect(state, 4, 2), true);
  assert.equal(canUsePartnerSuspects(state, 4), true);

  // Seat 2 plays fail (7-spades) -> cleared
  state = applyPlayCard(state, 2, '7-spades');
  assert.equal(isSeatKnownNotPartner(state, 2), true);
  assert.equal(canMarkSeatAsSuspect(state, 4, 3), true);
  assert.equal(canUsePartnerSuspects(state, 4), true);

  // Seat 3 plays fail (7-hearts) -> cleared! Now NO opponents remain eligible for seat 4!
  state = applyPlayCard(state, 3, '7-hearts');
  assert.equal(isSeatKnownNotPartner(state, 3), true);
  assert.equal(canMarkSeatAsSuspect(state, 4, 3), false);
  assert.equal(canUsePartnerSuspects(state, 4), false);

  // Seat 4 follows trump (7-diamonds) -> NOT cleared!
  state = applyPlayCard(state, 4, '7-diamonds');
  assert.equal(isSeatKnownNotPartner(state, 4), false);

  // Persists after advanceAfterTrick (completedTricks) and matches sanitized online state
  const afterTrick = advanceAfterTrick(state);
  assert.equal(isSeatKnownNotPartner(afterTrick, 1), true);
  assert.equal(isSeatKnownNotPartner(afterTrick, 2), true);
  assert.equal(isSeatKnownNotPartner(afterTrick, 3), true);
  assert.equal(isSeatKnownNotPartner(afterTrick, 4), false);
  assert.equal(canUsePartnerSuspects(afterTrick, 4), false);

  const sanitized = sanitizeOnlineGameState(afterTrick, 4) as unknown as GameState;
  assert.equal(isSeatKnownNotPartner(sanitized, 1), true);
  assert.equal(isSeatKnownNotPartner(sanitized, 2), true);
  assert.equal(isSeatKnownNotPartner(sanitized, 3), true);
  assert.equal(isSeatKnownNotPartner(sanitized, 4), false);
  assert.equal(canUsePartnerSuspects(sanitized, 4), false);

  // Off-suit play when a FAIL suit is led does NOT clear a seat in J♦ mode
  const failLeadState: GameState = {
    ...afterTrick,
    currentTrick: {
      number: 2,
      leadSeat: 4,
      leadEffectiveSuit: 'clubs',
      plays: [{ seat: 4, card: getCard('8-spades') }],
      winnerSeat: null,
      points: 0,
    },
  };
  assert.equal(isSeatKnownNotPartner(failLeadState, 4), false);
});

test('exhausted hand (all 6 cards played with partner still unrevealed) clears that seat', () => {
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
        { seat: 1, card: getCard('8-spades') }, // 6th card played by seat 1!
      ],
      winnerSeat: null,
      points: 0,
    },
  };

  // Seat 1 has played 6 cards (0 left) -> cleared!
  assert.equal(isSeatKnownNotPartner(exhaustedState, 1), true);
  assert.equal(canMarkSeatAsSuspect(exhaustedState, 0, 1), false);

  // Seats 2, 3, 4 have played only 5 cards (1 left) -> still eligible!
  assert.equal(isSeatKnownNotPartner(exhaustedState, 2), false);
  assert.equal(isSeatKnownNotPartner(exhaustedState, 3), false);
  assert.equal(isSeatKnownNotPartner(exhaustedState, 4), false);
  assert.equal(canMarkSeatAsSuspect(exhaustedState, 0, 3), true);

  // If partnerRevealed is true, exhausted check doesn't apply directly (though suspect marking is off)
  assert.equal(
    isSeatKnownNotPartner({ ...exhaustedState, partnerRevealed: true }, 1),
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
  assert.equal(getSeatActOrder(state, 0), null); // passed seat not in cracking queue
  assert.equal(getSeatActOrder(state, 1), null); // picker not in initial cracking queue
  assert.deepEqual(getSeatActOrder(state, 2), { position: 1, total: 3, status: 'current' });
  assert.deepEqual(getSeatActOrder(state, 3), { position: 2, total: 3, status: 'upcoming' });
  assert.deepEqual(getSeatActOrder(state, 4), { position: 3, total: 3, status: 'upcoming' });

  // Seat 2 declines -> positions stay stable 1..3
  state = applyCrackDecision(state, 2, false);
  assert.deepEqual(getSeatActOrder(state, 2), { position: 1, total: 3, status: 'acted' });
  assert.deepEqual(getSeatActOrder(state, 3), { position: 2, total: 3, status: 'current' });
  assert.deepEqual(getSeatActOrder(state, 4), { position: 3, total: 3, status: 'upcoming' });

  // Seat 3 cracks -> recrack phase has only picker deciding -> returns null for all seats
  state = applyCrackDecision(state, 3, true);
  assert.equal(state.phase, 'cracking');
  assert.equal(state.crackedBySeat, 3);
  for (let s = 0; s < 5; s++) {
    assert.equal(getSeatActOrder(state, s), null);
  }

  // Single eligible cracker -> returns null
  const singleCracker: GameState = {
    ...state,
    crackedBySeat: null,
    passedSeats: [0, 2, 3],
    crackingQueue: [4],
    turnSeat: 4,
  };
  assert.equal(getSeatActOrder(singleCracker, 4), null);

  // Cracking with null pickerSeat -> returns null
  assert.equal(
    getSeatActOrder({ ...state, crackedBySeat: null, pickerSeat: null }, 0),
    null,
  );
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

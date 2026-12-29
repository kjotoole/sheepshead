import { canSeatSeeGoingAlone } from './rules';
import { GameState } from './types';

export type SeatRoleIndicator = 'picker' | 'partner' | 'suspect' | null;
export type SeatActStatus = 'acted' | 'current' | 'upcoming';

export interface SeatActOrder {
  position: number;
  total: number;
  status: SeatActStatus;
}

function hasSuspectMarkingContext(state: GameState, viewerSeat: number): boolean {
  if (state.rules.playerCount !== 5) return false;
  if (state.isLeaster || canSeatSeeGoingAlone(state, viewerSeat)) return false;
  if (state.pickerSeat === null) return false;
  if (state.partnerRevealed) return false;
  if (
    state.phase !== 'cracking' &&
    state.phase !== 'playing' &&
    state.phase !== 'trick-over'
  ) {
    return false;
  }
  // If the viewer is the secret partner, they already know who the partner is.
  if (state.partnerSeat === viewerSeat) return false;
  return true;
}

/**
 * Returns true when `seat` is definitively known NOT to be the secret partner
 * strictly from public game state and Sheepshead rules (never reads
 * `state.partnerSeat`, `state.goingAlone`, or opponents' `state.hands`).
 */
export function isSeatKnownNotPartner(state: GameState, seat: number): boolean {
  if (seat < 0 || seat >= state.players.length) return true;
  if (state.isLeaster || state.pickerSeat === null) return true;
  if (seat === state.pickerSeat) return true;

  // Rules strictly forbid the secret partner from cracking the Picker.
  if (state.crackedBySeat === seat) return true;

  const allTricks =
    state.currentTrick.plays.length > 0
      ? [...state.completedTricks, state.currentTrick]
      : state.completedTricks;
  const calledCard = state.calledCard;
  const isJackOfDiamonds =
    calledCard === null && state.rules.partnerRule === 'jack-of-diamonds';

  let calledSuitLedBeforeTrick = false;
  let seatPlayCount = 0;

  for (const trick of allTricks) {
    const isFirstCalledSuitTrick =
      calledCard !== null &&
      !calledSuitLedBeforeTrick &&
      trick.leadEffectiveSuit === calledCard.suit;

    for (const play of trick.plays) {
      if (play.seat === seat) {
        seatPlayCount += 1;

        // Called Ace / Called 10 / Unknown (Card Under):
        // On the first trick of the called suit, the partner must play the called card.
        // Leading/following with another card or showing void clears this seat.
        if (isFirstCalledSuitTrick && play.card.id !== calledCard.cardId) {
          return true;
        }

        // Jack of Diamonds: showing void in trump proves the seat cannot hold J♦.
        if (isJackOfDiamonds && trick.leadEffectiveSuit === 'trump' && !play.card.isTrump) {
          return true;
        }
      }
    }

    if (
      calledCard !== null &&
      !calledSuitLedBeforeTrick &&
      (trick.leadEffectiveSuit === calledCard.suit ||
        trick.plays.some((p) => p.card.id === calledCard.cardId || p.isCardUnder))
    ) {
      calledSuitLedBeforeTrick = true;
    }
  }

  // A seat with no cards left while the partner is still unrevealed cannot hold the partner card.
  const totalTricks = state.rules.playerCount === 5 ? 6 : 10;
  if (!state.partnerRevealed && seatPlayCount >= totalTricks) {
    return true;
  }

  return false;
}

/**
 * Returns true when the current viewer can mark/unmark at least one opponent as a suspected secret partner.
 */
export function canUsePartnerSuspects(state: GameState, viewerSeat: number): boolean {
  if (!hasSuspectMarkingContext(state, viewerSeat)) return false;
  return state.players.some((_, seat) => canMarkSeatAsSuspect(state, viewerSeat, seat));
}

/**
 * Returns true when `seat` is an eligible opponent that `viewerSeat` can mark as a partner suspect.
 */
export function canMarkSeatAsSuspect(
  state: GameState,
  viewerSeat: number,
  seat: number,
): boolean {
  if (!hasSuspectMarkingContext(state, viewerSeat)) return false;
  if (seat === viewerSeat) return false;
  return !isSeatKnownNotPartner(state, seat);
}

function hasSeat(
  suspectSeats: ReadonlySet<number> | readonly number[] | undefined,
  seat: number,
): boolean {
  if (!suspectSeats) return false;
  if (Array.isArray(suspectSeats)) {
    return suspectSeats.includes(seat);
  }
  return (suspectSeats as ReadonlySet<number>).has(seat);
}

/**
 * Resolves the hidden-information-safe role indicator for `seat` from `viewerSeat`'s perspective.
 */
export function getSeatRoleIndicator(
  state: GameState,
  viewerSeat: number,
  seat: number,
  suspectSeats?: ReadonlySet<number> | readonly number[],
): SeatRoleIndicator {
  if (state.isLeaster || state.pickerSeat === null) return null;
  if (seat === state.pickerSeat) return 'picker';

  const isKnownPartner =
    !state.goingAlone &&
    state.partnerSeat === seat &&
    (state.partnerRevealed || seat === viewerSeat || state.phase === 'hand-over');
  if (isKnownPartner) return 'partner';

  if (canMarkSeatAsSuspect(state, viewerSeat, seat) && hasSeat(suspectSeats, seat)) {
    return 'suspect';
  }

  return null;
}

/**
 * Toggles `targetSeat` in `currentSuspects` if `targetSeat` can be marked as a partner suspect,
 * pruning any previously marked seats that are no longer eligible.
 */
export function togglePartnerSuspect(
  currentSuspects: readonly number[],
  state: GameState,
  viewerSeat: number,
  targetSeat: number,
): number[] {
  const eligibleSuspects = currentSuspects.filter((seat) =>
    canMarkSeatAsSuspect(state, viewerSeat, seat),
  );
  if (!canMarkSeatAsSuspect(state, viewerSeat, targetSeat)) {
    return eligibleSuspects;
  }
  if (eligibleSuspects.includes(targetSeat)) {
    return eligibleSuspects.filter((seat) => seat !== targetSeat);
  }
  return [...eligibleSuspects, targetSeat];
}

function formatOrdinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

/**
 * Computes a seat's 1-based acting order and status for the current phase.
 * Returns `null` during single-actor phases (`burying`, `calling`, recrack),
 * `hand-over`, or when a seat is not in the active queue.
 */
export function getSeatActOrder(state: GameState, seat: number): SeatActOrder | null {
  const count = state.players.length;
  if (count === 0 || seat < 0 || seat >= count) return null;

  if (state.phase === 'picking') {
    const startSeat = (state.dealerSeat + 1) % count;
    const position = ((seat - startSeat + count) % count) + 1;
    const status: SeatActStatus =
      state.turnSeat === seat
        ? 'current'
        : state.passedSeats.includes(seat)
          ? 'acted'
          : 'upcoming';
    return { position, total: count, status };
  }

  if (state.phase === 'cracking') {
    if (state.crackedBySeat !== null || state.pickerSeat === null) return null;
    const fullQueue: number[] = [];
    let cursor = (state.pickerSeat + 1) % count;
    while (cursor !== state.pickerSeat) {
      if (!state.passedSeats.includes(cursor)) {
        fullQueue.push(cursor);
      }
      cursor = (cursor + 1) % count;
    }
    if (fullQueue.length <= 1) return null;
    const idx = fullQueue.indexOf(seat);
    if (idx < 0) return null;
    const status: SeatActStatus =
      state.turnSeat === seat
        ? 'current'
        : state.crackingQueue.includes(seat)
          ? 'upcoming'
          : 'acted';
    return { position: idx + 1, total: fullQueue.length, status };
  }

  if (state.phase === 'playing') {
    const leadSeat = state.currentTrick.leadSeat;
    const position = ((seat - leadSeat + count) % count) + 1;
    const status: SeatActStatus =
      state.turnSeat === seat
        ? 'current'
        : state.currentTrick.plays.some((p) => p.seat === seat)
          ? 'acted'
          : 'upcoming';
    return { position, total: count, status };
  }

  if (state.phase === 'trick-over') {
    const leadSeat = state.currentTrick.leadSeat;
    const position = ((seat - leadSeat + count) % count) + 1;
    return { position, total: count, status: 'acted' };
  }

  return null;
}

/**
 * Formats an accessible screen-reader label for a seat's acting order indicator.
 */
export function formatSeatActOrderLabel(order: SeatActOrder): string {
  const statusText =
    order.status === 'current'
      ? 'acting now'
      : order.status === 'acted'
        ? 'already acted'
        : 'upcoming';
  return `Acts ${formatOrdinal(order.position)} of ${order.total}, ${statusText}`;
}

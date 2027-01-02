import { canSeatSeeGoingAlone } from './rules';
import { GameState } from './types';

export type SeatRoleIndicator = 'picker' | 'partner' | 'suspect' | null;
type SeatActStatus = 'acted' | 'current' | 'upcoming';

export interface SeatActOrder {
  position: number;
  total: number;
  status: SeatActStatus;
}

export interface PickingOrderCallout {
  position: number;
  total: number;
  promptLabel: string;
  accessibilityLabel: string;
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
 * strictly from explicit public table status (invalid seat, pre-pick/leaster,
 * picker, or cracker — never reads `state.partnerSeat`, `state.goingAlone`,
 * or opponents' `state.hands`). Intentionally does not perform automatic
 * card-play or void-tracking deductions so `Suspect?` stays available for
 * non-cracking opponents until the partner is revealed.
 */
export function isSeatKnownNotPartner(state: GameState, seat: number): boolean {
  if (seat < 0 || seat >= state.players.length) return true;
  if (state.isLeaster || state.pickerSeat === null) return true;
  if (seat === state.pickerSeat) return true;

  // Rules strictly forbid the secret partner from cracking the Picker.
  if (state.crackedBySeat === seat) return true;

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
 * During `cracking`, continues to display the dealer-relative picking / Trick-1
 * order (`1..count`) for all seats so players can weigh position before cracking.
 * Returns `null` during single-actor phases (`burying`, `calling`) and `hand-over`.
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
    const startSeat = (state.dealerSeat + 1) % count;
    const position = ((seat - startSeat + count) % count) + 1;
    const status: SeatActStatus =
      state.turnSeat === seat
        ? 'current'
        : state.crackingQueue.includes(seat)
          ? 'upcoming'
          : 'acted';
    return { position, total: count, status };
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

/**
 * Builds a prominent, accessible picking-order callout for the active decision
 * seat during the `picking` and `cracking` phases. Returns `null` for all other
 * phases, invalid seats, or empty player arrays.
 */
export function getPickingOrderCallout(
  state: GameState,
  seat: number,
): PickingOrderCallout | null {
  if (state.phase !== 'picking' && state.phase !== 'cracking') return null;
  const order = getSeatActOrder(state, seat);
  if (!order) return null;

  const ordinal = formatOrdinal(order.position);
  if (order.position === 1) {
    const promptLabel = `Your picking order: ${ordinal} of ${order.total} (Lead)`;
    return {
      position: order.position,
      total: order.total,
      promptLabel,
      accessibilityLabel: `${promptLabel}. You lead the first trick.`,
    };
  }
  if (order.position === order.total) {
    const promptLabel = `Your picking order: ${ordinal} of ${order.total} (Dealer)`;
    return {
      position: order.position,
      total: order.total,
      promptLabel,
      accessibilityLabel: `${promptLabel}. You act last on the first trick.`,
    };
  }
  const promptLabel = `Your picking order: ${ordinal} of ${order.total}`;
  return {
    position: order.position,
    total: order.total,
    promptLabel,
    accessibilityLabel: `${promptLabel}. Same order applies to the first trick.`,
  };
}

import { canSeatSeeGoingAlone } from './rules';
import { GameState } from './types';

export type SeatRoleIndicator = 'picker' | 'partner' | 'suspect' | null;

/**
 * Returns true when the current viewer can mark/unmark opponents as suspected secret partners.
 */
export function canUsePartnerSuspects(state: GameState, viewerSeat: number): boolean {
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
 * Returns true when `seat` is an eligible opponent that `viewerSeat` can mark as a partner suspect.
 */
export function canMarkSeatAsSuspect(
  state: GameState,
  viewerSeat: number,
  seat: number,
): boolean {
  if (!canUsePartnerSuspects(state, viewerSeat)) return false;
  if (seat < 0 || seat >= state.players.length) return false;
  if (seat === viewerSeat || seat === state.pickerSeat) return false;
  return true;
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
 * Toggles `targetSeat` in `currentSuspects` if `targetSeat` can be marked as a partner suspect.
 */
export function togglePartnerSuspect(
  currentSuspects: readonly number[],
  state: GameState,
  viewerSeat: number,
  targetSeat: number,
): number[] {
  if (!canMarkSeatAsSuspect(state, viewerSeat, targetSeat)) {
    return [...currentSuspects];
  }
  if (currentSuspects.includes(targetSeat)) {
    return currentSuspects.filter((seat) => seat !== targetSeat);
  }
  return [...currentSuspects, targetSeat];
}

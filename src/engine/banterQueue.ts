import type { BotBanterContext, BotBanterEvent } from './banter';
import type { GamePhase } from './types';

export interface BanterStateMarker {
  handNumber: number;
  phase: GamePhase;
  currentTrick: { number: number };
}

export const BANTER_GAP_MS = 150;

export const BANTER_EVENT_PRIORITY: Readonly<Record<BotBanterEvent, number>> = {
  mauerCallout: 5,
  alone: 4,
  recrack: 4,
  crack: 4,
  reveal: 4,
  pick: 3,
  schmear: 3,
  leasterOuch: 3,
  winTrick: 2,
  winHand: 2,
  loseHand: 2,
  pass: 1,
  greeting: 1,
};

/**
 * Minimum time (ms) a live quote must remain visible before another quote
 * is allowed to replace it, ensuring players can read every line completely.
 */
export function getBanterMinReadableMs(text: string): number {
  return Math.max(2200, Math.min(4600, 1000 + text.length * 46));
}

/**
 * Full auto-dismiss duration (ms) for a quote when nothing else is waiting.
 */
export function getBanterDurationMs(text: string): number {
  return Math.max(3600, Math.min(6400, 1700 + text.length * 54));
}

export interface BanterQueueItem {
  id: number;
  seat: number;
  event: BotBanterEvent;
  text: string;
  priority: number;
  handNumber: number;
  trickNumber: number;
  phase: GamePhase;
  context?: BotBanterContext;
  minReadableMs: number;
  fullDisplayMs: number;
  /** Elapsed unpaused display time accumulated so far (ms). */
  shownMs: number;
}

export interface BanterQueueState {
  active: BanterQueueItem | null;
  pending: BanterQueueItem | null;
  gapRemainingMs: number;
  nextId: number;
}

export function createInitialBanterQueue(): BanterQueueState {
  return {
    active: null,
    pending: null,
    gapRemainingMs: 0,
    nextId: 1,
  };
}

export interface EnqueueBanterInput {
  seat: number;
  event: BotBanterEvent;
  text: string;
  handNumber: number;
  trickNumber: number;
  phase: GamePhase;
  context?: BotBanterContext;
}

/**
 * Returns true if a queued quote is no longer relevant to the live table state
 * (e.g. a new hand started, or a trick-specific event was left behind by 2+ tricks).
 */
export function isBanterEventStale(
  item: Pick<BanterQueueItem, 'event' | 'handNumber' | 'trickNumber' | 'phase'>,
  state: BanterStateMarker,
): boolean {
  if (item.handNumber !== state.handNumber) {
    return item.event !== 'mauerCallout';
  }
  if (item.event === 'greeting' && state.phase !== 'picking' && state.phase !== 'burying') {
    return true;
  }
  if (
    (item.event === 'pick' || item.event === 'pass') &&
    state.phase !== 'picking' &&
    state.phase !== 'burying' &&
    state.phase !== 'calling'
  ) {
    return true;
  }
  if (
    (item.event === 'schmear' || item.event === 'winTrick' || item.event === 'leasterOuch') &&
    state.currentTrick.number - item.trickNumber > 1
  ) {
    return true;
  }
  if (
    state.phase === 'hand-over' &&
    item.event !== 'mauerCallout' &&
    item.event !== 'winHand' &&
    item.event !== 'loseHand'
  ) {
    return true;
  }
  return false;
}

/**
 * Pure non-overtalking queue enqueue:
 * - If nothing is active and no gap is pending, show immediately.
 * - If an active quote is already shown past its `minReadableMs`, only higher-or-equal
 *   priority replaces it immediately; otherwise wait in the 1-slot pending buffer.
 * - If an active quote has NOT yet met its `minReadableMs`, NEVER overwrite it —
 *   keep the highest-priority (or freshest equal-priority) candidate in `pending`.
 */
export function enqueueBanter(
  queue: BanterQueueState,
  input: EnqueueBanterInput,
): BanterQueueState {
  const priority = BANTER_EVENT_PRIORITY[input.event] ?? 1;
  const item: BanterQueueItem = {
    id: queue.nextId,
    seat: input.seat,
    event: input.event,
    text: input.text,
    priority,
    handNumber: input.handNumber,
    trickNumber: input.trickNumber,
    phase: input.phase,
    context: input.context,
    minReadableMs: getBanterMinReadableMs(input.text),
    fullDisplayMs: getBanterDurationMs(input.text),
    shownMs: 0,
  };

  if (!queue.active && queue.gapRemainingMs <= 0) {
    return {
      active: item,
      pending: null,
      gapRemainingMs: 0,
      nextId: queue.nextId + 1,
    };
  }

  // Active quote is strictly protected until minReadableMs has elapsed (unpaused)
  const shouldReplacePending =
    !queue.pending || item.priority >= queue.pending.priority;

  return {
    active: queue.active,
    pending: shouldReplacePending ? item : queue.pending,
    gapRemainingMs: queue.gapRemainingMs,
    nextId: queue.nextId + 1,
  };
}

/**
 * Advances the banter queue by `deltaMs` of unpaused display time.
 * Drops stale pending quotes before promoting, inserts a brief breathing gap
 * between quotes so transitions feel crisp and readable.
 */
export function tickBanterQueue(
  queue: BanterQueueState,
  deltaMs: number,
  state: BanterStateMarker,
): BanterQueueState {
  const dt = Math.max(0, deltaMs);

  // Drop stale pending item right away
  const freshPending =
    queue.pending && !isBanterEventStale(queue.pending, state) ? queue.pending : null;

  if (!queue.active) {
    if (!freshPending) {
      return {
        ...queue,
        pending: null,
        gapRemainingMs: 0,
      };
    }
    const nextGap = Math.max(0, queue.gapRemainingMs - dt);
    if (nextGap === 0) {
      return {
        ...queue,
        active: { ...freshPending, shownMs: 0 },
        pending: null,
        gapRemainingMs: 0,
      };
    }
    return {
      ...queue,
      pending: freshPending,
      gapRemainingMs: nextGap,
    };
  }

  const nextShown = queue.active.shownMs + dt;

  // If a pending quote is waiting AND the active quote has reached minReadableMs,
  // clear the active quote and start the short breathing gap before promoting.
  if (freshPending && nextShown >= queue.active.minReadableMs) {
    return {
      ...queue,
      active: null,
      pending: freshPending,
      gapRemainingMs: BANTER_GAP_MS,
    };
  }

  // Otherwise auto-clear once fullDisplayMs elapses
  if (nextShown >= queue.active.fullDisplayMs) {
    return {
      ...queue,
      active: null,
      pending: freshPending,
      gapRemainingMs: freshPending ? BANTER_GAP_MS : 0,
    };
  }

  return {
    ...queue,
    active: { ...queue.active, shownMs: nextShown },
    pending: freshPending,
  };
}

/**
 * Returns the next timer delay (ms) needed to drive the next queue transition,
 * or `null` when the queue is completely idle.
 */
export function getNextBanterTickDelayMs(queue: BanterQueueState): number | null {
  if (queue.active) {
    if (queue.pending && queue.active.shownMs < queue.active.minReadableMs) {
      return Math.max(16, queue.active.minReadableMs - queue.active.shownMs);
    }
    if (queue.pending) {
      return 16;
    }
    return Math.max(16, queue.active.fullDisplayMs - queue.active.shownMs);
  }
  if (queue.pending) {
    return Math.max(16, queue.gapRemainingMs);
  }
  return null;
}

export function dismissActiveBanter(queue: BanterQueueState): BanterQueueState {
  if (!queue.active) return queue;
  return {
    ...queue,
    active: null,
    gapRemainingMs: queue.pending ? BANTER_GAP_MS : 0,
  };
}

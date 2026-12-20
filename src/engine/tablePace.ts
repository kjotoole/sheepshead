import { MatchCapabilities } from './protocol';
import { AnimationSpeed } from './settingsValidation';
import { GameModeId } from './types';

export const ANIMATION_SPEED_ORDER: readonly AnimationSpeed[] = [
  'fast',
  'normal',
  'relaxed',
];

/**
 * Delay timings (ms) for CPU decisions and post-trick pause before clearing the trick.
 * Trick pauses leave enough room for the card entrance animation (~180ms) plus reading time.
 */
export const TABLE_PACE_MS: Record<AnimationSpeed, { cpu: number; trick: number }> = {
  fast: { cpu: 320, trick: 800 },
  normal: { cpu: 640, trick: 1600 },
  relaxed: { cpu: 1000, trick: 2600 },
};

const SPEED_LABELS: Record<AnimationSpeed, string> = {
  fast: 'Fast',
  normal: 'Normal',
  relaxed: 'Relaxed',
};

export function formatAnimationSpeedLabel(speed: AnimationSpeed): string {
  return SPEED_LABELS[speed];
}

export function formatTrickPauseLabel(speed: AnimationSpeed): string {
  const seconds = TABLE_PACE_MS[speed].trick / 1000;
  return `${seconds.toFixed(1)}s`;
}

export function getNextAnimationSpeed(speed: AnimationSpeed): AnimationSpeed {
  const idx = ANIMATION_SPEED_ORDER.indexOf(speed);
  if (idx < 0) return 'normal';
  return ANIMATION_SPEED_ORDER[(idx + 1) % ANIMATION_SPEED_ORDER.length];
}

export interface TrickProgressionInput {
  mode: GameModeId;
  capabilities: MatchCapabilities;
  autoAdvanceTricks: boolean;
  animationSpeed: AnimationSpeed;
  autoPlay: boolean;
}

export interface TrickProgressionPolicy {
  /** True only for offline/local games where players may toggle auto vs. wait-for-click and pace. */
  canCustomizeProgression: boolean;
  /** True when trick-over should advance automatically after trickDelayMs. */
  shouldAutoAdvanceTrick: boolean;
  /** True when tapping felt or pressing Space/Enter may skip the remaining pause or advance manually. */
  canSkipTrickWait: boolean;
  /** Pause duration (ms) before automatically clearing a completed trick. */
  trickDelayMs: number;
}

/**
 * Resolves how completed tricks progress across local CPU games and online multiplayer.
 * Online / authoritative remote matches always auto-advance at the shared normal pace.
 */
export function resolveTrickProgressionPolicy(
  input: TrickProgressionInput,
): TrickProgressionPolicy {
  const isOnlineAuthoritative =
    input.mode === 'online-multiplayer' ||
    input.capabilities.isAuthoritativeRemote ||
    !input.capabilities.supportsManualTrickAdvance;

  if (isOnlineAuthoritative) {
    return {
      canCustomizeProgression: false,
      shouldAutoAdvanceTrick: true,
      canSkipTrickWait: false,
      trickDelayMs: TABLE_PACE_MS.normal.trick,
    };
  }

  const allowSim = input.capabilities.supportsAutoSim && input.autoPlay;
  return {
    canCustomizeProgression: true,
    shouldAutoAdvanceTrick: allowSim || input.autoAdvanceTricks,
    canSkipTrickWait: true,
    trickDelayMs: TABLE_PACE_MS[input.animationSpeed].trick,
  };
}

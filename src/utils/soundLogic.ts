/**
 * Pure TypeScript sound scheduling, variation, and perceptual gain helpers.
 * Zero React Native or Expo dependencies so Node unit tests exercise this directly.
 */

export type SoundEffectId =
  | 'shuffle'
  | 'deal'
  | 'play'
  | 'trumpSlam'
  | 'bury'
  | 'select'
  | 'sweep'
  | 'pass'
  | 'handWin'
  | 'handLose';

export interface ScheduledSoundStep {
  delayMs: number;
  volumeScale: number;
  pitchJitter: number;
}

/** Natural foley playback-rate variation bound (±3.8% keeps cardstock sounding physical). */
export const MAX_NATURAL_PITCH_JITTER = 0.038;

/** Perceptual loudness curve exponent for volume slider & scaling. */
const PERCEPTUAL_GAIN_EXPONENT = 1.35;

/** Default shuffle duration alignment before the first dealt card slides out (ms). */
export const SHUFFLE_TO_DEAL_DELAY_MS = 860;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/**
 * Computes perceptually smoothed output gain with optional subtle random humanization.
 */
export function computePerceptualGain(
  masterVolume: number,
  volumeScale = 1,
  gainJitter = 0,
  rand: () => number = Math.random,
): number {
  const safeMaster = clamp01(masterVolume);
  const safeScale = Number.isFinite(volumeScale) ? Math.max(0, volumeScale) : 1;
  const safeJitter = Number.isFinite(gainJitter) ? Math.max(0, Math.min(0.25, gainJitter)) : 0;
  const jitterMul = safeJitter > 0 ? 1 + (clamp01(rand()) * 2 - 1) * safeJitter : 1;
  const linear = clamp01(safeMaster * safeScale * jitterMul);
  if (linear <= 0.0001) return 0;
  return clamp01(Math.pow(linear, PERCEPTUAL_GAIN_EXPONENT));
}

/**
 * Picks the next round-robin variant index while avoiding repeating `lastIndex`
 * whenever two or more variants are available.
 */
export function pickNextVariantIndex(
  variantCount: number,
  lastIndex: number | undefined,
  rand: () => number = Math.random,
): number {
  const count = Math.floor(variantCount);
  if (count <= 1) return 0;
  if (lastIndex === undefined || lastIndex < 0 || lastIndex >= count) {
    return Math.min(count - 1, Math.floor(clamp01(rand()) * count));
  }
  const offset = 1 + Math.min(count - 2, Math.floor(clamp01(rand()) * (count - 1)));
  return (lastIndex + offset) % count;
}

/**
 * Computes a natural playbackRate multiplier, clamping jitter strictly within
 * `±MAX_NATURAL_PITCH_JITTER` so foley never sounds chipmunked or sluggish.
 */
export function computePlaybackRate(
  pitchJitter = 0,
  rand: () => number = Math.random,
): number {
  if (!Number.isFinite(pitchJitter) || pitchJitter <= 0) return 1;
  const clamped = Math.min(MAX_NATURAL_PITCH_JITTER, pitchJitter);
  return 1 + (clamp01(rand()) * 2 - 1) * clamped;
}

/**
 * Builds an organically timed card-dealing cascade aligned right after `shuffle.wav`
 * finishes its final deck square-up tap (~860 ms).
 */
export function buildShuffleDealSchedule(
  cardsToDeal = 6,
  rand: () => number = Math.random,
): ScheduledSoundStep[] {
  const count = Math.max(2, Math.min(Math.floor(cardsToDeal), 10));
  const steps: ScheduledSoundStep[] = [];
  let cursorMs = SHUFFLE_TO_DEAL_DELAY_MS;

  for (let i = 0; i < count; i++) {
    const rStep = clamp01(rand());
    const rVol = clamp01(rand());
    const volumeScale = 0.75 + rVol * 0.09; // subtle 0.75..0.84 dynamic phrasing
    steps.push({
      delayMs: Math.round(cursorMs),
      volumeScale,
      pitchJitter: 0.028,
    });
    // Humanized 78..92 ms spacing between cards matching 110 ms card glides
    cursorMs += 78 + rStep * 14;
  }

  return steps;
}

/**
 * Builds a crisp staggered burst schedule (e.g., picking up the 2-card blind or dealing a drill).
 */
export function buildDealBurstSchedule(
  count = 2,
  intervalMs = 85,
  rand: () => number = Math.random,
): ScheduledSoundStep[] {
  const n = Math.max(1, Math.min(Math.floor(count), 10));
  const baseStep = Number.isFinite(intervalMs) ? Math.max(25, intervalMs) : 85;
  const steps: ScheduledSoundStep[] = [];
  let cursorMs = 0;

  for (let i = 0; i < n; i++) {
    const rStep = clamp01(rand());
    const rVol = clamp01(rand());
    steps.push({
      delayMs: Math.round(cursorMs),
      volumeScale: 0.80 + rVol * 0.08,
      pitchJitter: 0.024,
    });
    // Small ±4 ms organic micro-variation on subsequent cards
    cursorMs += baseStep + (rStep * 2 - 1) * 4;
  }

  return steps;
}

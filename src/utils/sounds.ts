import { AudioPlayer, AudioSource, createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { Platform } from 'react-native';
import {
  buildDealBurstSchedule,
  buildShuffleDealSchedule,
  computePerceptualGain,
  computePlaybackRate,
  pickNextVariantIndex,
  SoundEffectId,
} from './soundLogic';

export type { SoundEffectId };

// Static requires so Metro bundles all 16 WAV assets (10 effects + round-robin variants)
const SOUND_VARIANTS: Record<SoundEffectId, readonly AudioSource[]> = {
  shuffle: [require('../../assets/sounds/shuffle.wav')],
  deal: [
    require('../../assets/sounds/deal.wav'),
    require('../../assets/sounds/deal-2.wav'),
    require('../../assets/sounds/deal-3.wav'),
  ],
  play: [
    require('../../assets/sounds/play.wav'),
    require('../../assets/sounds/play-2.wav'),
    require('../../assets/sounds/play-3.wav'),
  ],
  trumpSlam: [require('../../assets/sounds/trump-slam.wav')],
  bury: [require('../../assets/sounds/bury.wav')],
  select: [
    require('../../assets/sounds/select.wav'),
    require('../../assets/sounds/select-2.wav'),
  ],
  sweep: [require('../../assets/sounds/sweep.wav')],
  pass: [
    require('../../assets/sounds/pass.wav'),
    require('../../assets/sounds/pass-2.wav'),
  ],
  handWin: [require('../../assets/sounds/hand-win.wav')],
  handLose: [require('../../assets/sounds/hand-lose.wav')],
};

/** Pool size per sound on native so rapid deal/play sounds overlap across variants */
const NATIVE_POOL_SIZES: Record<SoundEffectId, number> = {
  shuffle: 1,
  deal: 4,
  play: 3,
  trumpSlam: 2,
  bury: 1,
  select: 2,
  sweep: 1,
  pass: 2,
  handWin: 1,
  handLose: 1,
};

/** Subtle dynamic humanization for repeated tactile foley cues */
const HUMANIZED_GAIN_JITTER: Partial<Record<SoundEffectId, number>> = {
  deal: 0.04,
  play: 0.04,
  select: 0.04,
  pass: 0.04,
  sweep: 0.04,
};

const ALL_SOUND_IDS: readonly SoundEffectId[] = [
  'shuffle',
  'deal',
  'play',
  'trumpSlam',
  'bury',
  'select',
  'sweep',
  'pass',
  'handWin',
  'handLose',
];

let soundEnabled = true;
let masterVolume = 0.8;
const activeTimers = new Set<ReturnType<typeof setTimeout>>();
const lastVariantBySound = new Map<SoundEffectId, number>();

// Native expo-audio pool state (entries distributed across all variants of each sound)
interface NativePoolEntry {
  player: AudioPlayer;
  variantIndex: number;
}
let nativeAudioModeConfigured = false;
const nativePools = new Map<SoundEffectId, { entries: NativePoolEntry[]; cursor: number }>();

// Web Audio API state
interface WebAudioState {
  ctx: AudioContext;
  output: AudioNode;
  buffers: Map<string, AudioBuffer>;
  loading: Map<string, Promise<AudioBuffer | null>>;
}
let webAudio: WebAudioState | null = null;
const webRawBytes = new Map<string, ArrayBuffer>();
const webRawLoading = new Map<string, Promise<ArrayBuffer | null>>();

function variantCacheKey(id: SoundEffectId, variantIndex: number): string {
  return `${id}:${variantIndex}`;
}

function getWebAudioContext(): WebAudioState | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  if (webAudio) return webAudio;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    const ctx = new Ctor();
    let output: AudioNode = ctx.destination;
    if (typeof ctx.createDynamicsCompressor === 'function') {
      try {
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -4;
        limiter.knee.value = 6;
        limiter.ratio.value = 4;
        limiter.attack.value = 0.002;
        limiter.release.value = 0.08;
        limiter.connect(ctx.destination);
        output = limiter;
      } catch {
        output = ctx.destination;
      }
    }
    webAudio = {
      ctx,
      output,
      buffers: new Map(),
      loading: new Map(),
    };
    return webAudio;
  } catch {
    return null;
  }
}

function resolveWebAssetUri(source: AudioSource): string | null {
  if (typeof source === 'string') return source;
  if (source && typeof source === 'object' && 'uri' in source && typeof source.uri === 'string') {
    return source.uri;
  }
  return null;
}

function prefetchWebBytes(id: SoundEffectId, variantIndex: number): Promise<ArrayBuffer | null> {
  const key = variantCacheKey(id, variantIndex);
  const cached = webRawBytes.get(key);
  if (cached) return Promise.resolve(cached);

  const inflight = webRawLoading.get(key);
  if (inflight) return inflight;

  const source = SOUND_VARIANTS[id][variantIndex];
  const uri = source ? resolveWebAssetUri(source) : null;
  if (!uri || typeof fetch === 'undefined') return Promise.resolve(null);

  const promise = fetch(uri)
    .then((res) => (res.ok ? res.arrayBuffer() : null))
    .then((arr) => {
      if (arr) webRawBytes.set(key, arr);
      webRawLoading.delete(key);
      return arr;
    })
    .catch(() => {
      webRawLoading.delete(key);
      return null;
    });

  webRawLoading.set(key, promise);
  return promise;
}

async function loadWebBuffer(
  wa: WebAudioState,
  id: SoundEffectId,
  variantIndex: number,
): Promise<AudioBuffer | null> {
  const key = variantCacheKey(id, variantIndex);
  const cached = wa.buffers.get(key);
  if (cached) return cached;

  const inflight = wa.loading.get(key);
  if (inflight) return inflight;

  const promise = prefetchWebBytes(id, variantIndex)
    .then((arr) => (arr ? wa.ctx.decodeAudioData(arr.slice(0)) : null))
    .then((decoded) => {
      if (decoded) {
        wa.buffers.set(key, decoded);
        // Release raw WAV bytes once decoded to avoid double memory retention
        webRawBytes.delete(key);
      }
      wa.loading.delete(key);
      return decoded;
    })
    .catch(() => {
      wa.loading.delete(key);
      return null;
    });

  wa.loading.set(key, promise);
  return promise;
}

function warmAllWebBuffers(wa: WebAudioState) {
  for (const id of ALL_SOUND_IDS) {
    const variants = SOUND_VARIANTS[id];
    for (let i = 0; i < variants.length; i++) {
      const key = variantCacheKey(id, i);
      if (!wa.buffers.has(key) && !wa.loading.has(key)) {
        loadWebBuffer(wa, id, i).catch(() => {});
      }
    }
  }
}

function ensureNativePool(id: SoundEffectId): { entries: NativePoolEntry[]; cursor: number } | null {
  const existing = nativePools.get(id);
  if (existing) return existing;

  try {
    if (!nativeAudioModeConfigured) {
      nativeAudioModeConfigured = true;
      setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: false,
      }).catch(() => {});
    }
    const variants = SOUND_VARIANTS[id];
    const size = NATIVE_POOL_SIZES[id] ?? 1;
    const entries: NativePoolEntry[] = [];
    const baseVolume = computePerceptualGain(masterVolume, 1, 0);
    for (let i = 0; i < size; i++) {
      const variantIndex = i % variants.length;
      const player = createAudioPlayer(variants[variantIndex]);
      player.volume = baseVolume;
      entries.push({ player, variantIndex });
    }
    const pool = { entries, cursor: 0 };
    nativePools.set(id, pool);
    return pool;
  } catch {
    return null;
  }
}

function pickNextNativeEntry(
  id: SoundEffectId,
  pool: { entries: NativePoolEntry[]; cursor: number },
): NativePoolEntry {
  const entries = pool.entries;
  if (entries.length === 1) return entries[0];

  const variantCount = SOUND_VARIANTS[id].length;
  const targetVariant =
    variantCount > 1
      ? pickNextVariantIndex(variantCount, lastVariantBySound.get(id))
      : undefined;

  if (targetVariant !== undefined) {
    for (let step = 0; step < entries.length; step++) {
      const idx = (pool.cursor + step) % entries.length;
      if (entries[idx].variantIndex === targetVariant) {
        pool.cursor = (idx + 1) % entries.length;
        lastVariantBySound.set(id, targetVariant);
        return entries[idx];
      }
    }
  }

  const chosen = entries[pool.cursor % entries.length];
  pool.cursor = (pool.cursor + 1) % entries.length;
  lastVariantBySound.set(id, chosen.variantIndex);
  return chosen;
}

export function configureSound(options: { enabled?: boolean; volume?: number }) {
  if (typeof options.enabled === 'boolean') {
    soundEnabled = options.enabled;
    if (!soundEnabled) {
      cancelSoundSequences();
    }
  }
  if (typeof options.volume === 'number') {
    masterVolume = Math.max(0, Math.min(1, options.volume));
    const baseVolume = computePerceptualGain(masterVolume, 1, 0);
    for (const pool of nativePools.values()) {
      for (const entry of pool.entries) {
        try {
          entry.player.volume = baseVolume;
        } catch {
          // ignore released players
        }
      }
    }
  }
}

export function getSoundConfig(): { enabled: boolean; volume: number } {
  return { enabled: soundEnabled, volume: masterVolume };
}

export function releaseCardSounds() {
  cancelSoundSequences();
  for (const pool of nativePools.values()) {
    for (const entry of pool.entries) {
      try {
        if (typeof entry.player.remove === 'function') {
          entry.player.remove();
        } else {
          (entry.player as { release?: () => void }).release?.();
        }
      } catch {
        // ignore already-released native players
      }
    }
  }
  nativePools.clear();
  lastVariantBySound.clear();
}

/** Preloads card audio buffers (all 16 variants) so the very first shuffle/deal has zero lag */
export function preloadCardSounds() {
  if (!soundEnabled) return;

  if (Platform.OS === 'web') {
    // Defer raw WAV fetch without instantiating AudioContext before user interaction
    const timer = setTimeout(() => {
      activeTimers.delete(timer);
      if (!soundEnabled) return;
      if (webAudio) {
        warmAllWebBuffers(webAudio);
      } else {
        for (const id of ALL_SOUND_IDS) {
          const variants = SOUND_VARIANTS[id];
          for (let i = 0; i < variants.length; i++) {
            prefetchWebBytes(id, i).catch(() => {});
          }
        }
      }
    }, 50);
    activeTimers.add(timer);
    return;
  }

  for (const id of ALL_SOUND_IDS) {
    ensureNativePool(id);
  }
}

export function playSound(
  id: SoundEffectId,
  options?: { volumeScale?: number; pitchJitter?: number },
) {
  if (!soundEnabled || masterVolume <= 0.001) return;

  const gainJitter = HUMANIZED_GAIN_JITTER[id] ?? 0;
  const vol = computePerceptualGain(masterVolume, options?.volumeScale ?? 1, gainJitter);
  if (vol <= 0.0001) return;

  if (Platform.OS === 'web') {
    if (typeof navigator !== 'undefined') {
      const hasActivation = (
        navigator as unknown as { userActivation?: { hasBeenActive: boolean } }
      ).userActivation?.hasBeenActive;
      if (hasActivation === false && (!webAudio || webAudio.ctx.state === 'suspended')) {
        return;
      }
    }
    const hadContext = webAudio !== null;
    const wa = getWebAudioContext();
    if (!wa) return;
    if (!hadContext) {
      // Background-decode any prefetched WAV bytes once user gesture creates AudioContext
      warmAllWebBuffers(wa);
    }

    const variantIndex = pickNextVariantIndex(
      SOUND_VARIANTS[id].length,
      lastVariantBySound.get(id),
    );
    lastVariantBySound.set(id, variantIndex);

    const trigger = (buffer: AudioBuffer | null) => {
      if (!buffer || !soundEnabled) return;
      const startSource = () => {
        if (!soundEnabled) return;
        try {
          const source = wa.ctx.createBufferSource();
          source.buffer = buffer;
          const rate = computePlaybackRate(options?.pitchJitter ?? 0);
          if (rate !== 1) {
            source.playbackRate.value = rate;
          }
          const gain = wa.ctx.createGain();
          gain.gain.value = vol;
          source.connect(gain);
          gain.connect(wa.output);
          source.start(0);
        } catch {
          // Ignore browser autoplay restrictions before first interaction
        }
      };
      if (wa.ctx.state === 'suspended') {
        wa.ctx.resume().then(startSource).catch(() => {});
      } else {
        startSource();
      }
    };

    const cached = wa.buffers.get(variantCacheKey(id, variantIndex));
    if (cached) {
      trigger(cached);
    } else {
      loadWebBuffer(wa, id, variantIndex).then(trigger).catch(() => {});
    }
    return;
  }

  // Native iOS / Android via expo-audio with variant-aware round-robin pooling
  const pool = ensureNativePool(id);
  if (!pool || pool.entries.length === 0) return;
  const entry = pickNextNativeEntry(id, pool);

  try {
    entry.player.volume = vol;
    entry.player
      .seekTo(0)
      .then(() => {
        if (soundEnabled) entry.player.play();
      })
      .catch(() => {
        try {
          if (soundEnabled) entry.player.play();
        } catch {
          // ignore native playback error
        }
      });
  } catch {
    // ignore native playback error
  }
}

function scheduleSound(delayMs: number, fn: () => void) {
  const timer = setTimeout(() => {
    activeTimers.delete(timer);
    if (soundEnabled) fn();
  }, delayMs);
  activeTimers.add(timer);
}

/** Cancels any queued deal cascade timers (e.g. leaving table or muting) */
export function cancelSoundSequences() {
  for (const t of activeTimers) {
    clearTimeout(t);
  }
  activeTimers.clear();
}

/**
 * Plays a realistic riffle shuffle followed by an organically timed card-dealing cascade.
 */
export function playShuffleAndDeal(cardsToDeal = 6) {
  if (!soundEnabled) return;
  cancelSoundSequences();
  playSound('shuffle', { volumeScale: 1.0 });

  for (const step of buildShuffleDealSchedule(cardsToDeal)) {
    scheduleSound(step.delayMs, () => {
      playSound('deal', {
        volumeScale: step.volumeScale,
        pitchJitter: step.pitchJitter,
      });
    });
  }
}

/**
 * Plays a crisp staggered burst of card deals (e.g. picking up the 2-card blind or dealing a drill).
 */
export function playDealBurst(count = 2, intervalMs = 85) {
  if (!soundEnabled) return;
  for (const step of buildDealBurstSchedule(count, intervalMs)) {
    scheduleSound(step.delayMs, () => {
      playSound('deal', {
        volumeScale: step.volumeScale,
        pitchJitter: step.pitchJitter,
      });
    });
  }
}

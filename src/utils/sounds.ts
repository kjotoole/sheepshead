import { AudioPlayer, AudioSource, createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { Platform } from 'react-native';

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

// Static requires so Metro bundles all 10 WAV assets for Web, iOS, and Android
const SOUND_ASSETS: Record<SoundEffectId, AudioSource> = {
  shuffle: require('../../assets/sounds/shuffle.wav'),
  deal: require('../../assets/sounds/deal.wav'),
  play: require('../../assets/sounds/play.wav'),
  trumpSlam: require('../../assets/sounds/trump-slam.wav'),
  bury: require('../../assets/sounds/bury.wav'),
  select: require('../../assets/sounds/select.wav'),
  sweep: require('../../assets/sounds/sweep.wav'),
  pass: require('../../assets/sounds/pass.wav'),
  handWin: require('../../assets/sounds/hand-win.wav'),
  handLose: require('../../assets/sounds/hand-lose.wav'),
};

/** Pool size per sound on native so rapid deal/play sounds overlap naturally */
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

let soundEnabled = true;
let masterVolume = 0.8;
const activeTimers = new Set<ReturnType<typeof setTimeout>>();

// Native expo-audio pool state
let nativeAudioModeConfigured = false;
const nativePools = new Map<SoundEffectId, { players: AudioPlayer[]; cursor: number }>();

// Web Audio API state
interface WebAudioState {
  ctx: AudioContext;
  buffers: Map<SoundEffectId, AudioBuffer>;
  loading: Map<SoundEffectId, Promise<AudioBuffer | null>>;
}
let webAudio: WebAudioState | null = null;
const webRawBytes = new Map<SoundEffectId, ArrayBuffer>();
const webRawLoading = new Map<SoundEffectId, Promise<ArrayBuffer | null>>();

function getWebAudioContext(): WebAudioState | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  if (webAudio) return webAudio;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    webAudio = {
      ctx: new Ctor(),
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

function prefetchWebBytes(id: SoundEffectId): Promise<ArrayBuffer | null> {
  const cached = webRawBytes.get(id);
  if (cached) return Promise.resolve(cached);

  const inflight = webRawLoading.get(id);
  if (inflight) return inflight;

  const uri = resolveWebAssetUri(SOUND_ASSETS[id]);
  if (!uri || typeof fetch === 'undefined') return Promise.resolve(null);

  const promise = fetch(uri)
    .then((res) => (res.ok ? res.arrayBuffer() : null))
    .then((arr) => {
      if (arr) webRawBytes.set(id, arr);
      webRawLoading.delete(id);
      return arr;
    })
    .catch(() => {
      webRawLoading.delete(id);
      return null;
    });

  webRawLoading.set(id, promise);
  return promise;
}

async function loadWebBuffer(wa: WebAudioState, id: SoundEffectId): Promise<AudioBuffer | null> {
  const cached = wa.buffers.get(id);
  if (cached) return cached;

  const inflight = wa.loading.get(id);
  if (inflight) return inflight;

  const promise = prefetchWebBytes(id)
    .then((arr) => (arr ? wa.ctx.decodeAudioData(arr.slice(0)) : null))
    .then((decoded) => {
      if (decoded) {
        wa.buffers.set(id, decoded);
        // Release raw WAV bytes once decoded into AudioBuffer to avoid double memory retention
        webRawBytes.delete(id);
      }
      wa.loading.delete(id);
      return decoded;
    })
    .catch(() => {
      wa.loading.delete(id);
      return null;
    });

  wa.loading.set(id, promise);
  return promise;
}

function ensureNativePool(id: SoundEffectId): { players: AudioPlayer[]; cursor: number } | null {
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
    const size = NATIVE_POOL_SIZES[id] ?? 1;
    const players: AudioPlayer[] = [];
    for (let i = 0; i < size; i++) {
      const player = createAudioPlayer(SOUND_ASSETS[id]);
      player.volume = masterVolume;
      players.push(player);
    }
    const pool = { players, cursor: 0 };
    nativePools.set(id, pool);
    return pool;
  } catch {
    return null;
  }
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
    for (const pool of nativePools.values()) {
      for (const player of pool.players) {
        try {
          player.volume = masterVolume;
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
    for (const player of pool.players) {
      try {
        player.release?.();
      } catch {
        // ignore already-released native players
      }
    }
  }
  nativePools.clear();
}

/** Preloads card audio buffers so the very first shuffle/deal has zero lag */
export function preloadCardSounds() {
  if (!soundEnabled) return;
  const ids: SoundEffectId[] = [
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

  if (Platform.OS === 'web') {
    // Defer raw WAV fetch without instantiating AudioContext before user interaction
    const timer = setTimeout(() => {
      activeTimers.delete(timer);
      if (!soundEnabled) return;
      for (const id of ids) {
        if (webAudio) {
          loadWebBuffer(webAudio, id).catch(() => {});
        } else {
          prefetchWebBytes(id).catch(() => {});
        }
      }
    }, 50);
    activeTimers.add(timer);
    return;
  }

  for (const id of ids) {
    ensureNativePool(id);
  }
}

export function playSound(
  id: SoundEffectId,
  options?: { volumeScale?: number; pitchJitter?: number },
) {
  if (!soundEnabled || masterVolume <= 0.001) return;

  const vol = Math.max(0, Math.min(1, masterVolume * (options?.volumeScale ?? 1)));

  if (Platform.OS === 'web') {
    if (typeof navigator !== 'undefined') {
      const hasActivation = (
        navigator as unknown as { userActivation?: { hasBeenActive: boolean } }
      ).userActivation?.hasBeenActive;
      if (hasActivation === false && (!webAudio || webAudio.ctx.state === 'suspended')) {
        return;
      }
    }
    const wa = getWebAudioContext();
    if (!wa) return;

    const trigger = (buffer: AudioBuffer | null) => {
      if (!buffer || !soundEnabled) return;
      const startSource = () => {
        if (!soundEnabled) return;
        try {
          const source = wa.ctx.createBufferSource();
          source.buffer = buffer;
          const jitter = options?.pitchJitter ?? 0;
          if (jitter > 0) {
            source.playbackRate.value = 1 + (Math.random() * 2 - 1) * jitter;
          }
          const gain = wa.ctx.createGain();
          gain.gain.value = vol;
          source.connect(gain);
          gain.connect(wa.ctx.destination);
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

    const cached = wa.buffers.get(id);
    if (cached) {
      trigger(cached);
    } else {
      loadWebBuffer(wa, id).then(trigger).catch(() => {});
    }
    return;
  }

  // Native iOS / Android via expo-audio
  const pool = ensureNativePool(id);
  if (!pool || pool.players.length === 0) return;
  const player = pool.players[pool.cursor % pool.players.length];
  pool.cursor = (pool.cursor + 1) % pool.players.length;

  try {
    player.volume = vol;
    player
      .seekTo(0)
      .then(() => {
        if (soundEnabled) player.play();
      })
      .catch(() => {
        try {
          if (soundEnabled) player.play();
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
 * Plays a realistic riffle shuffle followed by a rapid staggered card-dealing cascade.
 */
export function playShuffleAndDeal(cardsToDeal = 6) {
  if (!soundEnabled) return;
  cancelSoundSequences();
  playSound('shuffle', { volumeScale: 1.0 });

  const dealCount = Math.max(2, Math.min(cardsToDeal, 10));
  const startDelayMs = 640;
  const stepMs = 72;

  for (let i = 0; i < dealCount; i++) {
    scheduleSound(startDelayMs + i * stepMs, () => {
      playSound('deal', { volumeScale: 0.78, pitchJitter: 0.065 });
    });
  }
}

/**
 * Plays a crisp staggered burst of card deals (e.g. picking up the 2-card blind or dealing a drill).
 */
export function playDealBurst(count = 2, intervalMs = 85) {
  if (!soundEnabled) return;
  for (let i = 0; i < count; i++) {
    scheduleSound(i * intervalMs, () => {
      playSound('deal', { volumeScale: 0.85, pitchJitter: 0.05 });
    });
  }
}

/**
 * Deterministic Physical-Modeling Card Foley & Clubroom Acoustic Synthesizer
 *
 * Generates 16 cohesive 44.1 kHz 16-bit mono PCM WAV assets in assets/sounds/:
 *   - shuffle.wav
 *   - deal.wav, deal-2.wav, deal-3.wav
 *   - play.wav, play-2.wav, play-3.wav
 *   - trump-slam.wav
 *   - bury.wav
 *   - select.wav, select-2.wav
 *   - sweep.wav
 *   - pass.wav, pass-2.wav
 *   - hand-win.wav
 *   - hand-lose.wav
 *
 * Key acoustic principles:
 *   1. Every synthesis primitive is peak-normalized so layer mix gains are exact
 *      and table impacts can never drown out cardstock or glides.
 *   2. Smooth pink-noise friction with gentle hand-pressure AM replaces random
 *      impulse crackle, eliminating static/sandpaper artifacts.
 *   3. Shuffling models organic 1-3 card clumps of a 32-card Sheepshead deck
 *      cupped in two palms (rich 300-2,500 Hz woody-papery clap body, distinct
 *      bridge-arch pause, cascading waterfall, and restrained square-up tap).
 *   4. Tabletop impacts use zero-mean bipolar acceleration pulses exciting
 *      heavily damped oak-under-baize modes readable on both headphones and
 *      small mobile speakers.
 *
 * Optional CLI flag:
 *   --preview=<path.wav>  Also render a realistic composite mini-hand sequence for ear auditing.
 */
import fs from 'node:fs';
import path from 'node:path';

const SAMPLE_RATE = 44100;
const OUT_DIR = path.resolve(process.cwd(), 'assets/sounds');
const AUDIO_BUDGET_BYTES = 350000;

// Deterministic PRNG (Mulberry32) so generated assets are byte-reproducible
function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Normalizes a buffer in place to `targetPeak` (strictly calibrated gain staging).
 */
function normalizePeak(samples, targetPeak = 1.0) {
  let maxAbs = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (a > maxAbs) maxAbs = a;
  }
  if (maxAbs > 1e-8) {
    const scale = targetPeak / maxAbs;
    for (let i = 0; i < samples.length; i++) {
      samples[i] *= scale;
    }
  }
  return samples;
}

/**
 * Cytomic zero-delay-feedback (TPT) state-variable filter.
 * Safe under rapid sample-by-sample frequency/Q modulation with zero zipper noise.
 */
function svfProcess(samples, type, freqOrFn, qOrFn = 0.8) {
  const len = samples.length;
  const out = new Float32Array(len);
  let ic1eq = 0;
  let ic2eq = 0;
  const freqIsFn = typeof freqOrFn === 'function';
  const qIsFn = typeof qOrFn === 'function';

  let lastFc = -1;
  let lastK = -1;
  let a1 = 0;
  let a2 = 0;
  let a3 = 0;
  let k = 1;

  for (let i = 0; i < len; i++) {
    const t = i / SAMPLE_RATE;
    const u = len > 1 ? i / (len - 1) : 0;
    const fc = clamp(freqIsFn ? freqOrFn(t, u) : freqOrFn, 20, SAMPLE_RATE * 0.44);
    const q = Math.max(0.25, qIsFn ? qOrFn(t, u) : qOrFn);
    const curK = 1 / q;

    if (fc !== lastFc || curK !== lastK) {
      lastFc = fc;
      lastK = curK;
      k = curK;
      const g = Math.tan((Math.PI * fc) / SAMPLE_RATE);
      a1 = 1 / (1 + g * (g + k));
      a2 = g * a1;
      a3 = g * a2;
    }

    const x = samples[i];
    const v3 = x - ic2eq;
    const v1 = a1 * ic1eq + a2 * v3;
    const v2 = ic2eq + a2 * ic1eq + a3 * v3;
    ic1eq = 2 * v1 - ic1eq;
    ic2eq = 2 * v2 - ic2eq;

    if (type === 'lowpass') {
      out[i] = v2;
    } else if (type === 'highpass') {
      out[i] = x - k * v1 - v2;
    } else {
      // Unity-peak bandpass
      out[i] = v1 * k;
    }
  }
  return out;
}

/**
 * Generates pink noise using Paul Kellet's refined 7-pole approximation.
 */
function makePinkNoise(durationSec, rng) {
  const len = Math.max(1, Math.floor(SAMPLE_RATE * durationSec));
  const out = new Float32Array(len);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < len; i++) {
    const white = rng() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
    b6 = white * 0.115926;
  }
  return out;
}

/**
 * Smooth coated-linen-on-wool-baize friction texture.
 * Pure pink noise gently low-passed (5.2-6.4 kHz) and modulated by slow
 * hand-pressure / felt-nap AM (30-50 Hz). Zero discrete impulse crackle.
 */
function makeSmoothFrictionNoise(durationSec, rng, opts = {}) {
  const {
    cutoffHz = 5600,
    amFreqHz = 38,
    amDepth = 0.24,
  } = opts;
  const pink = makePinkNoise(durationSec, rng);
  const smoothed = svfProcess(pink, 'lowpass', cutoffHz, 0.65);

  const modRaw = makePinkNoise(durationSec, rng);
  const modSlow = svfProcess(modRaw, 'lowpass', amFreqHz, 0.65);
  normalizePeak(modSlow, 1.0);

  const out = new Float32Array(smoothed.length);
  for (let i = 0; i < out.length; i++) {
    const mod = 1 + amDepth * modSlow[i];
    out[i] = smoothed[i] * mod;
  }
  return out;
}

function mixInto(target, source, offsetSec, gain = 1.0) {
  const start = Math.floor(offsetSec * SAMPLE_RATE);
  for (let i = 0; i < source.length; i++) {
    const idx = start + i;
    if (idx >= 0 && idx < target.length) {
      target[idx] += source[i] * gain;
    }
  }
}

/**
 * Cupped-hand palm resonance for in-hand riffles and bridges:
 *   - Gentle highpass (115 Hz) removes sub-rumble
 *   - Broad palm-cup body warmth (~460 Hz, Q=0.85)
 *   - Papery stack-clap presence (~1,380 Hz, Q=0.80)
 *   - Soft finger-absorption lowpass (5,600 Hz, Q=0.65)
 */
function applyCuppedHandResonance(samples, wet = 0.24) {
  if (wet <= 0) return samples;
  const hp = svfProcess(samples, 'highpass', 140, 0.70);
  const palm = svfProcess(hp, 'bandpass', 520, 0.85);
  const clap = svfProcess(hp, 'bandpass', 1750, 0.80);

  const combined = new Float32Array(hp.length);
  for (let i = 0; i < hp.length; i++) {
    const res = hp[i] + palm[i] * 0.26 + clap[i] * 0.38;
    combined[i] = hp[i] * (1 - wet) + res * wet;
  }
  return svfProcess(combined, 'lowpass', 8500, 0.65);
}

/**
 * Helper: renders a single phase-coherent heavily-damped cardstock plate impulse.
 * Five inharmonic modes (tau = 0.26-2.6 ms, ±16% per-card frequency jitter) peak
 * together at t=0 for crisp laminated snap with ZERO pitched/metallic ringing.
 */
function renderCardPlatePulse(rng, clumpScale, mode, bright) {
  let pulseMs;
  let modeSpecs;
  let noiseTauSec;
  let noiseGain;
  let noiseLowHz;
  let noiseHighHz;
  let durationSec;

  if (mode === 'bridge') {
    pulseMs = 0.22 + rng() * 0.07;
    modeSpecs = [
      { f: 540,  tau: 0.00105, amp: 0.78 },
      { f: 1180, tau: 0.00080, amp: 0.95 },
      { f: 2150, tau: 0.00055, amp: 0.65 },
      { f: 3450, tau: 0.00034, amp: 0.36 },
      { f: 4900, tau: 0.00020, amp: 0.14 },
    ];
    noiseTauSec = 0.0016 + rng() * 0.0005;
    noiseGain = 0.62;
    noiseLowHz = 1250;
    noiseHighHz = 2550;
    durationSec = 0.015;
  } else if (mode === 'slap') {
    pulseMs = 0.20 + rng() * 0.08;
    modeSpecs = [
      { f: 540,  tau: 0.0026, amp: 0.85 },
      { f: 1180, tau: 0.0019, amp: 0.95 },
      { f: 2150, tau: 0.0012, amp: 0.85 },
      { f: 3450, tau: 0.00070, amp: 0.58 },
      { f: 4900, tau: 0.00040, amp: 0.24 },
    ];
    noiseTauSec = 0.0022 + rng() * 0.0006;
    noiseGain = 0.26;
    noiseLowHz = 1150;
    noiseHighHz = 3800;
    durationSec = 0.019;
  } else if (mode === 'edge') {
    pulseMs = 0.09 + rng() * 0.05;
    modeSpecs = [
      { f: 540,  tau: 0.0011, amp: 0.35 },
      { f: 1180, tau: 0.0009, amp: 0.95 },
      { f: 2150, tau: 0.00070, amp: 0.80 },
      { f: 3450, tau: 0.00045, amp: 0.52 },
      { f: 4900, tau: 0.00028, amp: 0.20 },
    ];
    noiseTauSec = 0.0011 + rng() * 0.0004;
    noiseGain = 0.18;
    noiseLowHz = 1400;
    noiseHighHz = 3800;
    durationSec = 0.012;
  } else {
    // 'riffle'
    pulseMs = 0.10 + rng() * 0.07;
    modeSpecs = [
      { f: 540,  tau: 0.00075, amp: 0.48 },
      { f: 1180, tau: 0.00062, amp: 0.95 },
      { f: 2150, tau: 0.00044, amp: 0.85 },
      { f: 3450, tau: 0.00030, amp: 0.56 },
      { f: 4900, tau: 0.00018, amp: 0.24 },
    ];
    noiseTauSec = 0.0013 + rng() * 0.0004;
    noiseGain = 0.58;
    noiseLowHz = 1500;
    noiseHighHz = 3000;
    durationSec = 0.013;
  }

  const len = Math.max(32, Math.floor(SAMPLE_RATE * durationSec));
  const excLen = Math.max(4, Math.floor(pulseMs * 0.001 * SAMPLE_RATE));
  const exciter = new Float32Array(len);
  for (let i = 0; i < excLen && i < len; i++) {
    const u = i / excLen;
    // Ultra-short zero-mean asymmetric click pulse
    exciter[i] = Math.sin(2 * Math.PI * u) * Math.sin(Math.PI * u);
  }

  const modal = new Float32Array(len);
  for (const m of modeSpecs) {
    const freqJitter = 0.84 + rng() * 0.32;
    const freq = clamp((m.f * bright * freqJitter) / clumpScale, 260, 7600);
    const tau = m.tau * (0.90 + rng() * 0.20) * (1 + (clumpScale - 1) * 0.35);
    const r = Math.exp(-1 / (tau * SAMPLE_RATE));
    const omega = (2 * Math.PI * freq) / SAMPLE_RATE;
    const a1 = -2 * r * Math.cos(omega);
    const a2 = r * r;
    const b0 = (1 - r) * m.amp * 2.2;
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < len; i++) {
      const y0 = b0 * exciter[i] - a1 * y1 - a2 * y2;
      y2 = y1;
      y1 = y0;
      modal[i] += y0;
    }
  }
  normalizePeak(modal, 1.0);

  // Subordinate ultra-short paper-air micro-puff (finishes cleanly inside 4-6 ms)
  const centerHz = clamp((noiseLowHz + rng() * (noiseHighHz - noiseLowHz)) * bright / clumpScale, 1100, 4200);
  const puffQ = mode === 'riffle' || mode === 'bridge' ? 0.50 : 0.68;
  const puff = svfProcess(makePinkNoise(durationSec, rng), 'bandpass', centerHz, puffQ);
  normalizePeak(puff, 1.0);

  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / SAMPLE_RATE;
    const ePuff = (1 - Math.exp(-t / 0.00018)) * Math.exp(-t / noiseTauSec);
    out[i] = modal[i] + puff[i] * ePuff * noiseGain;
  }
  return normalizePeak(out, 1.0);
}

/**
 * Phase-coherent playing-card transient synthesizer (peak-normalized to 1.0).
 *
 * Models real stiff laminated cardstock snaps, riffle ticks, bridge slaps, and
 * flat-face table impacts using ultra-brief damped plate impulses plus optional
 * micro-staggered double contact:
 *   - 'riffle': thumb release -> card tip slaps deck below (+0.9-1.9 ms)
 *   - 'slap':   corner touch at t=0 -> heavier flat-face air-clap (+1.6-2.4 ms)
 */
function synthCardTransient(rng, opts = {}) {
  const {
    clumpSize = 1,
    mode = 'riffle', // 'riffle' | 'bridge' | 'slap' | 'edge'
    brightness = 1.0,
    doubleBounce = mode === 'riffle' || mode === 'slap',
  } = opts;

  const clumpScale = Math.pow(clamp(clumpSize, 1, 3), 0.16);
  const bright = clamp(brightness, 0.78, 1.22);

  if (!doubleBounce) {
    return renderCardPlatePulse(rng, clumpScale, mode, bright);
  }

  if (mode === 'slap') {
    const delaySec = 0.0016 + rng() * 0.0008;
    const corner = renderCardPlatePulse(rng, clumpScale, 'edge', clamp(bright * 1.12, 0.78, 1.24));
    const flat = renderCardPlatePulse(rng, Math.pow(clamp(clumpSize * 1.15, 1, 3), 0.16), 'slap', clamp(bright * 0.90, 0.74, 1.18));
    const totalLen = Math.max(corner.length, Math.floor(delaySec * SAMPLE_RATE) + flat.length);
    const out = new Float32Array(totalLen);
    mixInto(out, corner, 0, 0.62);
    mixInto(out, flat, delaySec, 1.0);
    return normalizePeak(out, 1.0);
  }

  // 'riffle' / 'bridge' double contact: crisp release + slightly softer/darker tip-hit below
  const delaySec = mode === 'bridge'
    ? 0.0006 + rng() * 0.0006
    : 0.0009 + rng() * 0.0010;
  const secondGain = mode === 'bridge' ? 0.35 : 0.45;
  const first = renderCardPlatePulse(rng, clumpScale, mode, bright);
  const second = renderCardPlatePulse(rng, clumpScale, mode, clamp(bright * 0.86, 0.74, 1.18));
  const totalLen = Math.max(first.length, Math.floor(delaySec * SAMPLE_RATE) + second.length);
  const out = new Float32Array(totalLen);
  mixInto(out, first, 0, 1.0);
  mixInto(out, second, delaySec, secondGain);
  return normalizePeak(out, 1.0);
}

/**
 * Physical felt-over-hardwood damped tabletop impact (peak-normalized to 1.0).
 *
 * Uses a zero-mean bipolar acceleration pulse (eliminates sub-300 Hz DC/dome boom)
 * exciting 6 heavily damped solid-oak modes voiced across 145-1,120 Hz so woody
 * weight and knuckle knocks read clearly on headphones AND small phone speakers.
 */
function synthTableImpact(rng, opts = {}) {
  const {
    duration = 0.095,
    contactMs = 2.1,
    tableSpot = 1.0,
    baizeCutoff = 2200,
    dampingScale = 1.0,
    feltNoiseGain = 0.52,
    modeBalance = 'balanced', // 'balanced' | 'knuckle' | 'slap'
  } = opts;

  const len = Math.max(32, Math.floor(SAMPLE_RATE * duration));
  const contactSamples = Math.max(8, Math.floor(contactMs * 0.001 * SAMPLE_RATE));

  const exciter = new Float32Array(len);
  for (let i = 0; i < contactSamples && i < len; i++) {
    const u = i / contactSamples;
    // Zero-mean bipolar acceleration pulse
    exciter[i] = Math.sin(2 * Math.PI * u) * Math.pow(Math.sin(Math.PI * u), 1.2);
  }
  const compNoise = svfProcess(
    makeSmoothFrictionNoise(Math.min(duration, 0.022), rng, { cutoffHz: Math.min(baizeCutoff, 2200), amFreqHz: 35, amDepth: 0.15 }),
    'bandpass',
    modeBalance === 'knuckle' ? 560 : 760,
    0.65,
  );
  normalizePeak(compNoise, 1.0);
  for (let i = 0; i < compNoise.length && i < len; i++) {
    const t = i / SAMPLE_RATE;
    exciter[i] += compNoise[i] * Math.exp(-t / 0.0042) * feltNoiseGain * 0.72;
  }

  // Re-voiced solid-oak modes (clear 300-1,120 Hz wood body, fast dead damping)
  const oakModes = [
    { f: 145,  tau: 0.0120, aBal: 0.34, aKnk: 0.36, aSlp: 0.24 },
    { f: 235,  tau: 0.0098, aBal: 0.44, aKnk: 0.52, aSlp: 0.32 },
    { f: 365,  tau: 0.0076, aBal: 0.52, aKnk: 0.76, aSlp: 0.44 },
    { f: 540,  tau: 0.0056, aBal: 0.44, aKnk: 0.68, aSlp: 0.46 },
    { f: 780,  tau: 0.0040, aBal: 0.32, aKnk: 0.44, aSlp: 0.38 },
    { f: 1120, tau: 0.0028, aBal: 0.22, aKnk: 0.24, aSlp: 0.28 },
  ];

  const rawModal = new Float32Array(len);
  for (const m of oakModes) {
    const amp = modeBalance === 'knuckle' ? m.aKnk : modeBalance === 'slap' ? m.aSlp : m.aBal;
    const freq = m.f * tableSpot * (0.96 + rng() * 0.08);
    const tau = m.tau * dampingScale * (0.88 + rng() * 0.24);
    const r = Math.exp(-1 / (tau * SAMPLE_RATE));
    const omega = (2 * Math.PI * freq) / SAMPLE_RATE;
    const a1 = -2 * r * Math.cos(omega);
    const a2 = r * r;
    const b0 = (1 - r) * amp * 1.4;
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < len; i++) {
      const y0 = b0 * exciter[i] - a1 * y1 - a2 * y2;
      y2 = y1;
      y1 = y0;
      rawModal[i] += y0;
    }
  }
  normalizePeak(rawModal, 1.0);

  // Broad felt-thump texture gives non-tonal tabletop realism
  const feltThump = svfProcess(
    makeSmoothFrictionNoise(Math.min(duration, 0.032), rng, { cutoffHz: 1800, amFreqHz: 32, amDepth: 0.14 }),
    'bandpass',
    modeBalance === 'knuckle' ? 480 : 620,
    0.60,
  );
  normalizePeak(feltThump, 1.0);

  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / SAMPLE_RATE;
    const thumpEnv = i < feltThump.length ? Math.exp(-t / 0.0065) : 0;
    out[i] =
      rawModal[i] * 0.80 +
      feltThump[Math.min(i, feltThump.length - 1)] * thumpEnv * 0.34;
  }

  const shaped = svfProcess(
    svfProcess(out, 'highpass', 65, 0.70),
    'lowpass',
    baizeCutoff,
    0.66,
  );
  return normalizePeak(shaped, 1.0);
}

/**
 * Smooth wool-baize card glide (peak-normalized to 1.0).
 * Blends warm felt-bed friction (450-1,150 Hz) with a velocity-swept
 * cardstock band (fStart -> fEnd) for silky, crackle-free slides.
 */
function synthBaizeGlide(rng, opts = {}) {
  const {
    duration = 0.08,
    fStart = 2300,
    fEnd = 860,
    q = 0.72,
    shapePower = 1.0,
    skew = 0.38,
    feltBedGain = 0.42,
    cutoffHz = 5600,
    amFreqHz = 36,
    amDepth = 0.24,
  } = opts;

  const friction = makeSmoothFrictionNoise(duration, rng, { cutoffHz, amFreqHz, amDepth });
  const topBand = svfProcess(
    friction,
    'bandpass',
    (_t, u) => fEnd + (fStart - fEnd) * Math.pow(1 - u, 1.25),
    q,
  );
  normalizePeak(topBand, 1.0);

  const bedRaw = makeSmoothFrictionNoise(duration, rng, { cutoffHz: 2400, amFreqHz: 30, amDepth: 0.20 });
  const feltBed = svfProcess(
    bedRaw,
    'bandpass',
    (_t, u) => 520 + (980 - 520) * (1 - Math.abs(u - skew)),
    0.65,
  );
  normalizePeak(feltBed, 1.0);

  const out = new Float32Array(topBand.length);
  for (let i = 0; i < out.length; i++) {
    const u = i / Math.max(1, out.length - 1);
    let env;
    if (u < skew) {
      env = Math.sin((u / Math.max(0.01, skew)) * (Math.PI * 0.5));
    } else {
      env = Math.cos(((u - skew) / Math.max(0.01, 1 - skew)) * (Math.PI * 0.5));
    }
    const shapedEnv = Math.pow(Math.max(0, env), shapePower);
    out[i] = (topBand[i] * 0.85 + feltBed[i] * feltBedGain) * shapedEnv;
  }

  return normalizePeak(out, 1.0);
}

/**
 * Warm acoustic felt-mallet / clubroom marimba-harp note for win/lose stingers.
 */
function synthClubroomNote(rng, freq, duration, opts = {}) {
  const {
    gain = 0.5,
    decayTau = 0.19,
    malletBrightness = 1400,
    dualDetuneHz = 0.34,
    warmth = 0.35,
  } = opts;

  const len = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(len);

  // Soft felt mallet contact burst (~3.5 ms)
  const mallet = svfProcess(
    makePinkNoise(Math.min(duration, 0.016), rng),
    'lowpass',
    malletBrightness,
    0.72,
  );

  // Organic partial ratios (marimba/felt-piano warmth: higher partials decay faster)
  const partials = [
    { ratio: 1.0, amp: 0.72, tauMul: 1.0, detune: -dualDetuneHz * 0.5 },
    { ratio: 1.0, amp: 0.30, tauMul: 0.94, detune: dualDetuneHz * 0.5 },
    { ratio: 2.0, amp: 0.24 * (0.65 + warmth * 0.5), tauMul: 0.42, detune: 0.15 },
    { ratio: 3.004, amp: 0.095, tauMul: 0.22, detune: 0.0 },
    { ratio: 4.012, amp: 0.045, tauMul: 0.12, detune: 0.0 },
  ];
  const basePhases = partials.map(() => rng() * Math.PI * 2 * 0.04);
  const bodyFreq = clamp(freq * 0.5, 165, 320);

  for (let i = 0; i < len; i++) {
    const t = i / SAMPLE_RATE;
    const atk = Math.pow(Math.min(1, t / 0.0045), 1.25);
    let tone = 0;
    for (let p = 0; p < partials.length; p++) {
      const part = partials[p];
      const f = freq * part.ratio + part.detune;
      const env = Math.exp(-t / (decayTau * part.tauMul));
      tone += Math.sin(2 * Math.PI * f * t + basePhases[p]) * part.amp * env;
    }
    const body = Math.sin(2 * Math.PI * bodyFreq * t) * Math.exp(-t / 0.045) * 0.08 * warmth;
    const m = i < mallet.length ? mallet[i] * Math.exp(-t / 0.0032) * 0.45 : 0;
    out[i] = (tone * atk + body * atk + m) * gain;
  }

  return svfProcess(out, 'lowpass', Math.min(4800, Math.max(1800, freq * 5.2)), 0.68);
}

/**
 * Cohesive micro-clubroom early reflections (6 low-passed taps, 2.2-21 ms).
 * Glues all foley assets into one shared physical card-table room.
 */
function applyClubroomSpace(samples, wet = 0.22) {
  if (wet <= 0) return samples;
  const taps = [
    { ms: 2.2, g: 0.145 },
    { ms: 5.1, g: -0.095 },
    { ms: 8.7, g: 0.068 },
    { ms: 13.4, g: -0.048 },
    { ms: 17.6, g: 0.034 },
    { ms: 21.3, g: -0.025 },
  ];
  const tailSamples = Math.floor(0.028 * SAMPLE_RATE);
  const wetBuf = new Float32Array(samples.length + tailSamples);
  for (const tap of taps) {
    const delay = Math.floor(tap.ms * 0.001 * SAMPLE_RATE);
    for (let i = 0; i < samples.length; i++) {
      const idx = i + delay;
      if (idx < wetBuf.length) {
        wetBuf[idx] += samples[i] * tap.g;
      }
    }
  }
  const dampedWet = svfProcess(wetBuf, 'lowpass', 2400, 0.7);
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    out[i] = samples[i] + dampedWet[i] * wet;
  }
  return out;
}

/**
 * Studio mastering chain:
 * - Optional clubroom early reflections
 * - DC blocker (R = 0.996)
 * - Gentle air-taming lowpass (highCutHz)
 * - Subtle soft-knee tanh polish
 * - Intentional per-sound targetPeak calibration
 * - Raised-cosine fade-in & fade-out to exact zero
 */
function masterSound(input, opts = {}) {
  const {
    targetPeak = 0.72,
    fadeInMs = 1.6,
    fadeOutMs = 14,
    softClipDrive = 1.08,
    roomWet = 0.20,
    highCutHz = 9500,
  } = opts;

  let buf = roomWet > 0 ? applyClubroomSpace(input, roomWet) : new Float32Array(input);

  // 1. DC blocker
  let prevX = 0;
  let prevY = 0;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i];
    const y = x - prevX + 0.996 * prevY;
    prevX = x;
    prevY = y;
    buf[i] = y;
  }

  // 2. Smooth air-taming lowpass
  buf = svfProcess(buf, 'lowpass', highCutHz, 0.66);

  // 3. Pre-normalize before subtle soft-knee polish
  let preMax = 1e-6;
  for (let i = 0; i < buf.length; i++) {
    const a = Math.abs(buf[i]);
    if (a > preMax) preMax = a;
  }
  const driveNorm = softClipDrive / preMax;
  const tanhNorm = Math.tanh(softClipDrive);
  for (let i = 0; i < buf.length; i++) {
    buf[i] = Math.tanh(buf[i] * driveNorm) / tanhNorm;
  }

  // 4. Remove residual DC offset
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i];
  const mean = sum / buf.length;
  for (let i = 0; i < buf.length; i++) buf[i] -= mean;

  // 5. Raised-cosine fade-in & fade-out to exact zero
  const fadeInSamples = Math.min(Math.floor(buf.length * 0.14), Math.max(24, Math.floor(fadeInMs * 0.001 * SAMPLE_RATE)));
  const fadeOutSamples = Math.min(Math.floor(buf.length * 0.28), Math.max(32, Math.floor(fadeOutMs * 0.001 * SAMPLE_RATE)));

  for (let i = 0; i < fadeInSamples; i++) {
    const w = 0.5 * (1 - Math.cos((Math.PI * i) / fadeInSamples));
    buf[i] *= w;
  }
  for (let i = 0; i < fadeOutSamples; i++) {
    const idx = buf.length - 1 - i;
    const w = 0.5 * (1 - Math.cos((Math.PI * i) / fadeOutSamples));
    buf[idx] *= w;
  }
  buf[0] = 0;
  buf[buf.length - 1] = 0;

  // 6. Calibrate exact targetPeak
  normalizePeak(buf, targetPeak);

  // 7. Tiny interior zero-mean trim (keeps endpoints strictly 0)
  let finalSum = 0;
  for (let i = 0; i < buf.length; i++) finalSum += buf[i];
  const finalMean = finalSum / buf.length;
  if (Math.abs(finalMean) > 1e-6) {
    let wSum = 0;
    const w = new Float32Array(buf.length);
    for (let i = 0; i < buf.length; i++) {
      const fi = i < fadeInSamples ? i / fadeInSamples : 1;
      const fo = i >= buf.length - fadeOutSamples ? (buf.length - 1 - i) / fadeOutSamples : 1;
      const wi = Math.min(fi, fo);
      w[i] = wi;
      wSum += wi;
    }
    const corr = (finalMean * buf.length) / (wSum || 1);
    for (let i = 0; i < buf.length; i++) {
      buf[i] = clamp(buf[i] - corr * w[i], -0.99, 0.99);
    }
    buf[0] = 0;
    buf[buf.length - 1] = 0;
  }

  return buf;
}

// =============================================================================
// 1. SHUFFLE (~0.92s): crisp phase-coherent 32-card riffle, clean bridge-arch
//    pause, flat-face cascading waterfall, light cupped-hand warmth, tidy tap.
// =============================================================================
function genShuffle() {
  const rng = createRng(41041);
  const totalSamples = Math.floor(SAMPLE_RATE * 0.92);
  const inHand = new Float32Array(totalSamples);

  // Stage 1 (0.005-0.050s): Very subtle card-pack bow/split
  mixInto(
    inHand,
    synthBaizeGlide(rng, {
      duration: 0.045,
      fStart: 1450,
      fEnd: 2100,
      q: 0.72,
      skew: 0.55,
      feltBedGain: 0.30,
      cutoffHz: 4800,
    }),
    0.005,
    0.08,
  );

  // Whisper-quiet hand rub during riffle (keeps gaps between individual cards razor-clean)
  mixInto(
    inHand,
    synthBaizeGlide(rng, {
      duration: 0.33,
      fStart: 1850,
      fEnd: 2450,
      q: 0.70,
      skew: 0.48,
      feltBedGain: 0.30,
      cutoffHz: 5400,
      amFreqHz: 26,
      amDepth: 0.28,
    }),
    0.048,
    0.018,
  );

  // Stage 2 (0.048-0.385s): Crisp discrete riffle (22 alternating L/R releases)
  // Clump sizes of 1-2 (occasional 3) naturally cover a 32-card Sheepshead deck.
  const riffleClumps = [1, 1, 2, 1, 1, 2, 1, 2, 1, 1, 2, 1, 2, 1, 1, 2, 1, 2, 1, 1, 2, 2];
  // Non-periodic human timing: slow onset -> uneven alternating middle -> natural deceleration
  const riffleGapsMs = [26, 22, 18, 15, 11, 16, 10, 14, 17, 9, 15, 12, 16, 10, 14, 17, 11, 15, 16, 20, 24, 0];

  let cursor = 0.048;
  for (let i = 0; i < riffleClumps.length; i++) {
    const p = i / (riffleClumps.length - 1);
    const isLeft = i % 2 === 0;
    const clump = riffleClumps[i];
    const bright = (isLeft ? 1.08 : 0.92) + (rng() * 0.14 - 0.07) + p * 0.04;
    const arch = 0.60 + 0.40 * Math.sin(p * Math.PI);
    const dyn = 0.78 + rng() * 0.36;
    mixInto(
      inHand,
      synthCardTransient(rng, {
        clumpSize: clump,
        mode: 'riffle',
        brightness: bright,
        doubleBounce: true,
      }),
      cursor,
      arch * dyn * 0.92,
    );
    const jitterMs = (rng() * 2 - 1) * 1.4;
    cursor += Math.max(0.008, (riffleGapsMs[i] + jitterMs) * 0.001);
  }

  // Stage 3a (0.385-0.490s): Genuine clean ~105ms bridge-arch breathing pause
  mixInto(
    inHand,
    synthBaizeGlide(rng, {
      duration: 0.068,
      fStart: 1050,
      fEnd: 1620,
      q: 0.74,
      skew: 0.65,
      feltBedGain: 0.35,
      cutoffHz: 3800,
    }),
    0.405,
    0.03,
  );

  // Stage 3b (0.490-0.805s): Cascading flat-face bridge waterfall (20 crisp warm slaps)
  const bridgeClumps = [2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 2, 1, 2];
  const bridgeGapsMs = [21, 18, 16, 14, 13, 12, 11, 13, 12, 13, 14, 12, 13, 15, 13, 16, 18, 20, 22, 0];

  // Whisper-faint air rush only (no muddy continuous noise bed)
  mixInto(
    inHand,
    synthBaizeGlide(rng, {
      duration: 0.305,
      fStart: 1500,
      fEnd: 2450,
      q: 0.70,
      skew: 0.50,
      feltBedGain: 0.30,
      cutoffHz: 5200,
      amFreqHz: 24,
      amDepth: 0.25,
    }),
    0.490,
    0.025,
  );

  let bridgeCursor = 0.490;
  for (let i = 0; i < bridgeClumps.length; i++) {
    const p = i / (bridgeClumps.length - 1);
    const clump = bridgeClumps[i];
    const bright = 0.85 + p * 0.22 + (rng() * 0.12 - 0.06);
    const env = 0.56 + 0.44 * Math.sin(p * Math.PI);
    const dyn = 0.78 + rng() * 0.34;
    mixInto(
      inHand,
      synthCardTransient(rng, {
        clumpSize: clump,
        mode: 'bridge',
        brightness: bright,
        doubleBounce: true,
      }),
      bridgeCursor,
      env * dyn * 0.78,
    );
    const jitterMs = (rng() * 2 - 1) * (bridgeGapsMs[i] * 0.16);
    bridgeCursor += Math.max(0.010, (bridgeGapsMs[i] + jitterMs) * 0.001);
  }

  // Light cupped-hand warmth (0.24) + re-normalize so Stage 4 tap gain staging is exact
  const out = normalizePeak(applyCuppedHandResonance(inHand, 0.24), 1.0);

  // Stage 4 (0.815-0.905s): Tidy stacked-deck square-up tap
  const tapAt = 0.818;
  mixInto(
    out,
    synthCardTransient(rng, {
      clumpSize: 3,
      mode: 'edge',
      brightness: 0.96,
      doubleBounce: false,
    }),
    tapAt,
    0.46,
  );
  mixInto(
    out,
    synthCardTransient(rng, {
      clumpSize: 3,
      mode: 'edge',
      brightness: 1.08,
      doubleBounce: false,
    }),
    tapAt + 0.010,
    0.26,
  );
  mixInto(
    out,
    synthTableImpact(rng, {
      duration: 0.072,
      contactMs: 2.0,
      tableSpot: 1.00,
      baizeCutoff: 2350,
      dampingScale: 0.58,
      feltNoiseGain: 0.50,
      modeBalance: 'slap',
    }),
    tapAt + 0.002,
    0.24,
  );

  return masterSound(out, {
    targetPeak: 0.80,
    softClipDrive: 1.06,
    fadeInMs: 2.0,
    fadeOutMs: 20,
    roomWet: 0.18,
    highCutHz: 10800,
  });
}

// =============================================================================
// 2. DEAL (~0.110s x 3 variants): soft thumb slip + silky baize glide + whisper settle
// =============================================================================
function genDealVariant(seed, v) {
  const rng = createRng(seed);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.110));

  // Crisp thumb release off deck edge flowing directly into baize glide
  mixInto(
    out,
    synthCardTransient(rng, {
      clumpSize: 1,
      mode: 'edge',
      brightness: v.flickBright,
      doubleBounce: false,
    }),
    0.004,
    0.46,
  );

  // Hero silky linen-on-baize glide
  mixInto(
    out,
    synthBaizeGlide(rng, {
      duration: v.glideDur,
      fStart: v.fStart,
      fEnd: v.fEnd,
      q: 0.72,
      shapePower: 1.0,
      skew: 0.30,
      feltBedGain: 0.36,
      cutoffHz: 6800,
      amFreqHz: 38,
      amDepth: 0.20,
    }),
    0.007,
    0.88,
  );

  // Whisper-light felt settle (calibrated strictly subordinate to the slide!)
  mixInto(
    out,
    synthTableImpact(rng, {
      duration: 0.036,
      contactMs: 2.4,
      tableSpot: v.spot,
      baizeCutoff: 2100,
      dampingScale: 0.54,
      feltNoiseGain: 0.46,
      modeBalance: 'slap',
    }),
    0.068,
    0.14,
  );

  return masterSound(out, {
    targetPeak: v.peak,
    softClipDrive: 1.08,
    fadeInMs: 2.0,
    fadeOutMs: 16,
    roomWet: 0.16,
    highCutHz: 10200,
  });
}

// =============================================================================
// 3. PLAY (~0.110s x 3 variants): crisp phase-coherent corner->flat slap on baize
// =============================================================================
function genPlayVariant(seed, v) {
  const rng = createRng(seed);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.110));

  // Subtle air approach whip
  mixInto(
    out,
    synthBaizeGlide(rng, {
      duration: 0.016,
      fStart: 1750 * v.bright,
      fEnd: 2900 * v.bright,
      q: 0.76,
      shapePower: 1.05,
      skew: 0.76,
      feltBedGain: 0.22,
      cutoffHz: 5600,
    }),
    0.002,
    0.16,
  );

  const impactAt = 0.015;
  // Crisp phase-coherent corner-touch -> flat-face cardstock slap
  mixInto(
    out,
    synthCardTransient(rng, {
      clumpSize: 1,
      mode: 'slap',
      brightness: v.bright,
      doubleBounce: true,
    }),
    impactAt,
    1.0,
  );
  // Calibrated damped felt-over-oak tabletop backing
  mixInto(
    out,
    synthTableImpact(rng, {
      duration: 0.064,
      contactMs: v.contactMs,
      tableSpot: v.spot,
      baizeCutoff: 2200,
      dampingScale: 0.58,
      feltNoiseGain: 0.48,
      modeBalance: 'slap',
    }),
    impactAt + 0.0018,
    0.42,
  );

  // Brief silky linen-on-baize skid
  mixInto(
    out,
    synthBaizeGlide(rng, {
      duration: 0.034,
      fStart: 2250 * v.bright,
      fEnd: 880,
      q: 0.74,
      shapePower: 1.0,
      skew: 0.22,
      feltBedGain: 0.34,
      cutoffHz: 5200,
    }),
    impactAt + 0.004,
    0.30,
  );

  return masterSound(out, {
    targetPeak: v.peak,
    softClipDrive: 1.10,
    fadeInMs: 1.8,
    fadeOutMs: 14,
    roomWet: 0.19,
    highCutHz: 10800,
  });
}

// =============================================================================
// 4. TRUMP SLAM (~0.165s): bold phase-coherent card WHAP + solid oak weight
// =============================================================================
function genTrumpSlam() {
  const rng = createRng(44041);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.165));

  // Brisk smooth card-whip approach
  mixInto(
    out,
    synthBaizeGlide(rng, {
      duration: 0.020,
      fStart: 1600,
      fEnd: 3400,
      q: 0.76,
      shapePower: 1.0,
      skew: 0.80,
      feltBedGain: 0.24,
      cutoffHz: 6000,
    }),
    0.002,
    0.24,
  );

  const hitAt = 0.019;
  // Bold double-velocity phase-coherent card WHAP
  mixInto(
    out,
    synthCardTransient(rng, {
      clumpSize: 1.6,
      mode: 'slap',
      brightness: 1.06,
      doubleBounce: true,
    }),
    hitAt,
    1.0,
  );

  // Commanding solid-oak felt-table resonance underneath
  mixInto(
    out,
    synthTableImpact(rng, {
      duration: 0.120,
      contactMs: 1.8,
      tableSpot: 0.96,
      baizeCutoff: 2450,
      dampingScale: 0.84,
      feltNoiseGain: 0.56,
      modeBalance: 'balanced',
    }),
    hitAt + 0.0018,
    0.68,
  );

  // Short wool-baize friction stop
  mixInto(
    out,
    synthBaizeGlide(rng, {
      duration: 0.036,
      fStart: 2200,
      fEnd: 820,
      q: 0.74,
      skew: 0.22,
      feltBedGain: 0.36,
      cutoffHz: 5000,
    }),
    hitAt + 0.009,
    0.22,
  );

  return masterSound(out, {
    targetPeak: 0.88,
    softClipDrive: 1.12,
    fadeInMs: 1.8,
    fadeOutMs: 16,
    roomWet: 0.22,
    highCutHz: 10800,
  });
}

// =============================================================================
// 5. BURY (~0.235s): two unhurried silky face-down baize tuck slides
// =============================================================================
function genBury() {
  const rng = createRng(35011);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.235));

  const slides = [
    { offset: 0.006, dur: 0.104, fStart: 1750, fEnd: 720, gain: 0.84, spot: 1.02, tapGain: 0.18 },
    { offset: 0.112, dur: 0.110, fStart: 1580, fEnd: 640, gain: 0.92, spot: 0.97, tapGain: 0.22 },
  ];

  for (const s of slides) {
    mixInto(
      out,
      synthCardTransient(rng, {
        clumpSize: 1,
        mode: 'edge',
        brightness: 0.84,
        doubleBounce: false,
      }),
      s.offset,
      s.gain * 0.22,
    );
    mixInto(
      out,
      synthBaizeGlide(rng, {
        duration: s.dur,
        fStart: s.fStart,
        fEnd: s.fEnd,
        q: 0.72,
        shapePower: 1.0,
        skew: 0.42,
        feltBedGain: 0.46,
        cutoffHz: 4600,
        amFreqHz: 32,
        amDepth: 0.20,
      }),
      s.offset + 0.004,
      s.gain * 0.95,
    );
    mixInto(
      out,
      synthTableImpact(rng, {
        duration: 0.048,
        contactMs: 2.8,
        tableSpot: s.spot,
        baizeCutoff: 1550,
        dampingScale: 0.62,
        feltNoiseGain: 0.45,
        modeBalance: 'slap',
      }),
      s.offset + 0.064,
      s.tapGain,
    );
  }

  return masterSound(out, {
    targetPeak: 0.54,
    softClipDrive: 1.06,
    fadeInMs: 2.2,
    fadeOutMs: 18,
    roomWet: 0.16,
    highCutHz: 7800,
  });
}

// =============================================================================
// 6. SELECT (~0.058s x 2 variants): delicate fingertip cardstock edge nudge
// =============================================================================
function genSelectVariant(seed, v) {
  const rng = createRng(seed);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.058));

  mixInto(
    out,
    synthCardTransient(rng, {
      clumpSize: 1,
      mode: 'edge',
      brightness: v.bright,
      doubleBounce: false,
    }),
    0.003,
    0.62,
  );

  mixInto(
    out,
    synthBaizeGlide(rng, {
      duration: 0.024,
      fStart: 2250 * v.bright,
      fEnd: 1180 * v.bright,
      q: 0.76,
      shapePower: 1.10,
      skew: 0.34,
      feltBedGain: 0.32,
      cutoffHz: 5000,
    }),
    0.007,
    0.42,
  );

  return masterSound(out, {
    targetPeak: v.peak,
    softClipDrive: 1.04,
    fadeInMs: 2.0,
    fadeOutMs: 12,
    roomWet: 0.12,
    highCutHz: 7200,
  });
}

// =============================================================================
// 7. SWEEP (~0.275s): velvety dual-layer baize gather + 4 edge kisses + tidy tap
// =============================================================================
function genSweep() {
  const rng = createRng(37011);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.275));

  // Velvety accelerating dual-layer wool-baize gather
  mixInto(
    out,
    synthBaizeGlide(rng, {
      duration: 0.200,
      fStart: 1050,
      fEnd: 2350,
      q: 0.70,
      shapePower: 0.90,
      skew: 0.62,
      feltBedGain: 0.48,
      cutoffHz: 5200,
      amFreqHz: 30,
      amDepth: 0.22,
    }),
    0.004,
    0.78,
  );
  mixInto(
    out,
    synthBaizeGlide(rng, {
      duration: 0.188,
      fStart: 620,
      fEnd: 1320,
      q: 0.68,
      shapePower: 1.0,
      skew: 0.58,
      feltBedGain: 0.52,
      cutoffHz: 3800,
      amFreqHz: 26,
      amDepth: 0.20,
    }),
    0.012,
    0.52,
  );

  // 4 soft warm card-edge kisses as gathered cards slide together
  const kisses = [
    { at: 0.024, b: 0.94, g: 0.28 },
    { at: 0.066, b: 1.02, g: 0.34 },
    { at: 0.108, b: 1.08, g: 0.38 },
    { at: 0.148, b: 1.14, g: 0.42 },
  ];
  for (const k of kisses) {
    mixInto(
      out,
      synthCardTransient(rng, {
        clumpSize: 1,
        mode: 'edge',
        brightness: k.b,
        doubleBounce: false,
      }),
      k.at,
      k.g,
    );
  }

  // Tidy stacked square-up tap onto baize
  mixInto(
    out,
    synthCardTransient(rng, {
      clumpSize: 3,
      mode: 'edge',
      brightness: 0.96,
      doubleBounce: false,
    }),
    0.206,
    0.60,
  );
  mixInto(
    out,
    synthTableImpact(rng, {
      duration: 0.064,
      contactMs: 2.2,
      tableSpot: 0.99,
      baizeCutoff: 2250,
      dampingScale: 0.64,
      feltNoiseGain: 0.50,
      modeBalance: 'slap',
    }),
    0.208,
    0.34,
  );

  return masterSound(out, {
    targetPeak: 0.70,
    softClipDrive: 1.10,
    fadeInMs: 2.2,
    fadeOutMs: 18,
    roomWet: 0.20,
    highCutHz: 9800,
  });
}

// =============================================================================
// 8. PASS (~0.165s x 2 variants): Wisconsin tavern double knuckle-rap on oak-baize
// =============================================================================
function genPassVariant(seed, v) {
  const rng = createRng(seed);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.165));

  const knocks = [
    { at: 0.004, g: 1.0, spot: v.spot1, contactMs: v.contact1, baizeCut: v.cut1 },
    { at: 0.004 + v.gapSec, g: v.secondGain, spot: v.spot2, contactMs: v.contact2, baizeCut: v.cut2 },
  ];

  for (const kn of knocks) {
    mixInto(
      out,
      synthTableImpact(rng, {
        duration: 0.068,
        contactMs: kn.contactMs,
        tableSpot: kn.spot,
        baizeCutoff: kn.baizeCut,
        dampingScale: v.damp * 0.85,
        feltNoiseGain: 0.62,
        modeBalance: 'knuckle',
      }),
      kn.at,
      kn.g,
    );
    // Soft skin-on-baize contact brush
    const skin = svfProcess(
      makeSmoothFrictionNoise(0.014, rng, { cutoffHz: 1800, amFreqHz: 32, amDepth: 0.15 }),
      'bandpass',
      820,
      0.68,
    );
    normalizePeak(skin, 1.0);
    for (let i = 0; i < skin.length; i++) {
      const t = i / SAMPLE_RATE;
      skin[i] *= Math.sin(Math.min(1, t / 0.0016) * (Math.PI * 0.5)) * Math.exp(-t / 0.0034);
    }
    mixInto(out, skin, kn.at, kn.g * 0.28);
  }

  return masterSound(out, {
    targetPeak: v.peak,
    softClipDrive: 1.08,
    fadeInMs: 2.0,
    fadeOutMs: 14,
    roomWet: 0.22,
    highCutHz: 4200,
  });
}

// =============================================================================
// 9. HAND WIN (~0.520s): silky card flourish + warm felt-marimba Fmaj9 roll
// =============================================================================
function genHandWin() {
  const rng = createRng(39011);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.520));

  // Silky opening 3-card flourish fading organically into chord
  for (let i = 0; i < 3; i++) {
    mixInto(
      out,
      synthCardTransient(rng, {
        clumpSize: 1,
        mode: 'edge',
        brightness: 0.88 + i * 0.10,
        doubleBounce: false,
      }),
      0.004 + i * 0.022,
      0.13 + i * 0.025,
    );
  }
  mixInto(
    out,
    synthBaizeGlide(rng, {
      duration: 0.080,
      fStart: 1550,
      fEnd: 2450,
      q: 0.74,
      skew: 0.45,
      feltBedGain: 0.36,
      cutoffHz: 4800,
    }),
    0.004,
    0.14,
  );

  // Warm rolled Fmaj9 chord (F4 - A4 - C5 - E5 - G5)
  const notes = [
    { f: 349.23, at: 0.030, dur: 0.45, g: 0.40, tau: 0.195, mb: 1120 }, // F4
    { f: 440.00, at: 0.070, dur: 0.41, g: 0.36, tau: 0.175, mb: 1240 }, // A4
    { f: 523.25, at: 0.110, dur: 0.37, g: 0.34, tau: 0.160, mb: 1360 }, // C5
    { f: 659.25, at: 0.150, dur: 0.33, g: 0.28, tau: 0.138, mb: 1480 }, // E5
    { f: 783.99, at: 0.190, dur: 0.30, g: 0.24, tau: 0.125, mb: 1600 }, // G5
  ];
  for (const n of notes) {
    mixInto(
      out,
      synthClubroomNote(rng, n.f, n.dur, {
        gain: n.g,
        decayTau: n.tau,
        malletBrightness: n.mb,
        warmth: 0.40,
      }),
      n.at,
      1.0,
    );
  }

  return masterSound(out, {
    targetPeak: 0.50,
    fadeInMs: 2.5,
    fadeOutMs: 36,
    softClipDrive: 1.03,
    roomWet: 0.28,
    highCutHz: 8500,
  });
}

// =============================================================================
// 10. HAND LOSE (~0.415s): muted card settle + warm descending D4 -> C4 -> A3
// =============================================================================
function genHandLose() {
  const rng = createRng(39511);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.415));

  mixInto(
    out,
    synthBaizeGlide(rng, {
      duration: 0.072,
      fStart: 1350,
      fEnd: 740,
      q: 0.74,
      skew: 0.38,
      feltBedGain: 0.42,
      cutoffHz: 4200,
    }),
    0.004,
    0.18,
  );

  const notes = [
    { f: 293.66, at: 0.018, dur: 0.22, g: 0.40, tau: 0.130, mb: 980 }, // D4
    { f: 261.63, at: 0.106, dur: 0.23, g: 0.38, tau: 0.126, mb: 920 }, // C4
    { f: 220.00, at: 0.194, dur: 0.195, g: 0.42, tau: 0.112, mb: 850 }, // A3
  ];
  for (const n of notes) {
    mixInto(
      out,
      synthClubroomNote(rng, n.f, n.dur, {
        gain: n.g,
        decayTau: n.tau,
        malletBrightness: n.mb,
        warmth: 0.44,
      }),
      n.at,
      1.0,
    );
  }

  return masterSound(out, {
    targetPeak: 0.36,
    fadeInMs: 2.5,
    fadeOutMs: 36,
    softClipDrive: 1.02,
    roomWet: 0.26,
    highCutHz: 7600,
  });
}

function encodeWav(samples) {
  const numSamples = samples.length;
  const dataSize = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < numSamples; i++) {
    const s = clamp(samples[i], -1, 1);
    buffer.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
  }
  return buffer;
}

function computeStats(samples) {
  let maxAbs = 0;
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    const a = Math.abs(v);
    if (a > maxAbs) maxAbs = a;
    sum += v;
    sumSq += v * v;
  }
  const mean = sum / samples.length;
  const rms = Math.sqrt(sumSq / samples.length);
  const toDb = (x) => (x > 1e-8 ? `${(20 * Math.log10(x)).toFixed(1)} dB` : '-inf');
  let edgeMax = 0;
  for (let i = 0; i < Math.min(12, samples.length); i++) {
    edgeMax = Math.max(edgeMax, Math.abs(samples[i]), Math.abs(samples[samples.length - 1 - i]));
  }
  return {
    durMs: Math.round((samples.length / SAMPLE_RATE) * 1000),
    peakDb: toDb(maxAbs),
    rmsDb: toDb(rms),
    dc: mean,
    edgeMax,
  };
}

function buildAssets() {
  return [
    ['shuffle.wav', genShuffle()],
    ['deal.wav', genDealVariant(32041, { flickBright: 1.02, glideDur: 0.088, fStart: 2750, fEnd: 1020, spot: 1.00, peak: 0.62 })],
    ['deal-2.wav', genDealVariant(32042, { flickBright: 1.10, glideDur: 0.084, fStart: 3050, fEnd: 1120, spot: 1.05, peak: 0.60 })],
    ['deal-3.wav', genDealVariant(32043, { flickBright: 0.96, glideDur: 0.092, fStart: 2550, fEnd: 940, spot: 0.95, peak: 0.64 })],
    ['play.wav', genPlayVariant(33041, { bright: 1.00, contactMs: 1.9, spot: 1.00, peak: 0.78 })],
    ['play-2.wav', genPlayVariant(33042, { bright: 1.09, contactMs: 1.75, spot: 1.06, peak: 0.76 })],
    ['play-3.wav', genPlayVariant(33043, { bright: 0.92, contactMs: 2.1, spot: 0.94, peak: 0.80 })],
    ['trump-slam.wav', genTrumpSlam()],
    ['bury.wav', genBury()],
    ['select.wav', genSelectVariant(36001, { bright: 0.94, peak: 0.36 })],
    ['select-2.wav', genSelectVariant(36002, { bright: 1.04, peak: 0.34 })],
    ['sweep.wav', genSweep()],
    ['pass.wav', genPassVariant(38001, { gapSec: 0.084, secondGain: 0.78, spot1: 1.02, spot2: 1.07, contact1: 2.3, contact2: 2.5, cut1: 2600, cut2: 2350, damp: 0.86, peak: 0.72 })],
    ['pass-2.wav', genPassVariant(38002, { gapSec: 0.080, secondGain: 0.80, spot1: 1.09, spot2: 1.03, contact1: 2.1, contact2: 2.4, cut1: 2750, cut2: 2450, damp: 0.82, peak: 0.70 })],
    ['hand-win.wav', genHandWin()],
    ['hand-lose.wav', genHandLose()],
  ];
}

function renderPreviewSequence(assetMap, outPath) {
  const events = [
    // Select UI ticks
    { name: 'select.wav', t: 0.10, g: 1.0 },
    { name: 'select-2.wav', t: 0.32, g: 1.0 },
    // Shuffle + 6-card deal cascade (aligned at 0.65 + 0.86 = 1.51s)
    { name: 'shuffle.wav', t: 0.65, g: 1.0 },
    { name: 'deal.wav', t: 1.51, g: 0.78 },
    { name: 'deal-2.wav', t: 1.60, g: 0.82 },
    { name: 'deal-3.wav', t: 1.68, g: 0.76 },
    { name: 'deal.wav', t: 1.77, g: 0.80 },
    { name: 'deal-2.wav', t: 1.85, g: 0.78 },
    { name: 'deal-3.wav', t: 1.94, g: 0.82 },
    // Passes (double knuckle knocks)
    { name: 'pass.wav', t: 2.38, g: 0.90 },
    { name: 'pass-2.wav', t: 2.86, g: 0.86 },
    // 2-card blind deal burst + bury
    { name: 'deal.wav', t: 3.35, g: 0.86 },
    { name: 'deal-3.wav', t: 3.44, g: 0.84 },
    { name: 'bury.wav', t: 3.88, g: 1.0 },
    // 5-card trick including trump slam
    { name: 'play.wav', t: 4.50, g: 1.0 },
    { name: 'play-2.wav', t: 4.88, g: 0.96 },
    { name: 'play-3.wav', t: 5.26, g: 1.0 },
    { name: 'trump-slam.wav', t: 5.64, g: 1.0 },
    { name: 'play.wav', t: 6.10, g: 0.98 },
    // Trick sweep
    { name: 'sweep.wav', t: 6.65, g: 1.0 },
    // Hand win chime
    { name: 'hand-win.wav', t: 7.35, g: 1.0 },
    // Hand lose chime
    { name: 'hand-lose.wav', t: 8.20, g: 1.0 },
  ];

  const totalSec = 9.0;
  const mix = new Float32Array(Math.floor(SAMPLE_RATE * totalSec));
  for (const ev of events) {
    const src = assetMap.get(ev.name);
    if (src) mixInto(mix, src, ev.t, ev.g);
  }
  for (let i = 0; i < mix.length; i++) {
    mix[i] = clamp(mix[i], -0.98, 0.98);
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, encodeWav(mix));
  console.log(`\nPreview sequence written: ${outPath} (${(mix.length / SAMPLE_RATE).toFixed(2)}s)`);
}

fs.mkdirSync(OUT_DIR, { recursive: true });
const assets = buildAssets();
const assetMap = new Map();
let totalBytes = 0;

console.log('Filename         | Dur ms |  Bytes |  Peak dB |   RMS dB | DC offset | Edge max');
console.log('-----------------+--------+--------+----------+----------+-----------+---------');
for (const [filename, samples] of assets) {
  const wav = encodeWav(samples);
  const fullPath = path.join(OUT_DIR, filename);
  fs.writeFileSync(fullPath, wav);
  assetMap.set(filename, samples);
  totalBytes += wav.length;
  const st = computeStats(samples);
  console.log(
    `${filename.padEnd(16)} | ${String(st.durMs).padStart(6)} | ${String(wav.length).padStart(6)} | ${st.peakDb.padStart(8)} | ${st.rmsDb.padStart(8)} | ${st.dc.toExponential(2).padStart(9)} | ${st.edgeMax.toFixed(5).padStart(8)}`,
  );
}

const pctBudget = ((totalBytes / AUDIO_BUDGET_BYTES) * 100).toFixed(1);
console.log('-----------------+--------+--------+----------+----------+-----------+---------');
console.log(
  `TOTAL (${assets.length} files) |        | ${String(totalBytes).padStart(6)} | Budget: ${AUDIO_BUDGET_BYTES} B (${pctBudget}% used)`,
);

const previewArg = process.argv.find((a) => a.startsWith('--preview='));
if (previewArg) {
  const previewPath = path.resolve(previewArg.slice('--preview='.length));
  renderPreviewSequence(assetMap, previewPath);
}

if (totalBytes > AUDIO_BUDGET_BYTES) {
  console.error(`ERROR: Total WAV bytes (${totalBytes}) exceed budget (${AUDIO_BUDGET_BYTES}).`);
  process.exit(1);
}

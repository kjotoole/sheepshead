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
 * Generates organic linen-cardstock-on-wool-baize friction texture:
 * ~65% warm pink bed + ~35% sparse smoothed stick-slip micro-bumps.
 * Avoids harsh white-noise aerosol hiss.
 */
function makeLinenFrictionNoise(durationSec, rng, density = 0.045, bumpWidthMs = 0.35) {
  const len = Math.max(1, Math.floor(SAMPLE_RATE * durationSec));
  const pink = makePinkNoise(durationSec, rng);
  const bumps = new Float32Array(len);
  const halfWidth = Math.max(2, Math.floor((bumpWidthMs * 0.001 * SAMPLE_RATE) * 0.5));

  for (let i = 0; i < len; i++) {
    if (rng() < density) {
      const amp = (rng() * 2 - 1) * (0.45 + 0.55 * rng());
      // Smooth Hann micro-grain representing embossed linen weave catching felt fibers
      for (let k = -halfWidth; k <= halfWidth; k++) {
        const idx = i + k;
        if (idx >= 0 && idx < len) {
          const w = 0.5 * (1 + Math.cos((Math.PI * k) / halfWidth));
          bumps[idx] += amp * w;
        }
      }
    }
  }

  // Softly normalize bumps to match pink RMS before blending
  let pinkSq = 0;
  let bumpSq = 0;
  for (let i = 0; i < len; i++) {
    pinkSq += pink[i] * pink[i];
    bumpSq += bumps[i] * bumps[i];
  }
  const pinkRms = Math.sqrt(pinkSq / len) || 1;
  const bumpRms = Math.sqrt(bumpSq / len) || 1;
  const bumpScale = pinkRms / bumpRms;

  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = pink[i] * 0.65 + bumps[i] * bumpScale * 0.35;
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
 * Physical cardstock edge-release snap (Iteration 2: paper-first, zero ratchet tone).
 * Real Bicycle/Kem playing-card snaps are ~85% ultra-short, varied filtered paper/air
 * transients and ~15% heavily damped, non-pitched cardstock flex body.
 */
function synthCardSnap(rng, opts = {}) {
  const {
    duration = 0.028,
    brightness = 1.0, // 0.7 = darker/thicker, 1.3 = crisper/brighter
    sharpness = 1.0,  // controls transient tightness
    whipGain = 0.7,
    bodyGain = 0.45,
    leadInMs = 0.0,
  } = opts;

  const len = Math.max(16, Math.floor(SAMPLE_RATE * duration));
  const out = new Float32Array(len);
  const startIdx = Math.min(len - 8, Math.floor(leadInMs * 0.001 * SAMPLE_RATE));

  // 1. Crisp, dry broadband paper-air crack (two-band noise burst, fast exponential decay)
  const rawNoise = makeLinenFrictionNoise(duration, rng, 0.075, 0.22);
  const hiStart = clamp(5600 * brightness, 3000, 9200);
  const hiEnd = clamp(2100 * brightness, 1100, 3800);
  const crackHi = svfProcess(
    rawNoise,
    'bandpass',
    (t) => hiEnd + (hiStart - hiEnd) * Math.exp(-t / 0.0024),
    0.85, // wide natural paper bandwidth (not a whistling whistle!)
  );

  const midNoise = makePinkNoise(duration, rng);
  const crackMid = svfProcess(
    midNoise,
    'bandpass',
    clamp(1650 * brightness * (0.9 + rng() * 0.22), 750, 3100),
    0.72,
  );

  // 2. Subtle heavily-damped single-cycle cardstock snap-back (no pitched ringing!)
  const flexNoise = svfProcess(
    makePinkNoise(duration, rng),
    'bandpass',
    clamp(920 * brightness * (0.85 + rng() * 0.3), 480, 1800),
    0.9,
  );

  // 3. Soft micro air-pop (zero-mean bipolar, ultra-short 0.35-0.65ms)
  const popWidth = clamp(0.0005 / sharpness, 0.00028, 0.0008);
  const hiTau = clamp(0.0026 / Math.sqrt(sharpness), 0.0015, 0.0042) * (0.85 + rng() * 0.3);
  const midTau = clamp(0.0044 / Math.sqrt(sharpness), 0.0024, 0.0068) * (0.85 + rng() * 0.3);
  const flexTau = 0.0032 + rng() * 0.0018;

  for (let i = startIdx; i < len; i++) {
    const t = (i - startIdx) / SAMPLE_RATE;
    const atk = 1 - Math.exp(-t / 0.00032);
    const x = t / popWidth;
    const microEdge =
      x < 3.6
        ? (Math.sin(Math.PI * x * 0.55) * Math.exp(-x * 1.15)) * 0.42
        : 0;
    const hi = crackHi[i] * atk * Math.exp(-t / hiTau) * 2.35 * whipGain;
    const mid = crackMid[i] * atk * Math.exp(-t / midTau) * 2.1 * bodyGain;
    const flx = flexNoise[i] * atk * Math.exp(-t / flexTau) * 1.3 * bodyGain;
    out[i] = hi + mid + flx + microEdge * (0.28 + 0.14 * rng());
  }
  return out;
}

/**
 * Physical felt-over-hardwood damped tabletop impact (Iteration 2: dry felt-wood, zero bongo ring).
 * - Raised-cosine contact force pulse + wool-baize compression noise
 * - Heavily damped 7-mode solid-oak bank (fast natural decay so modes blend into real wood *thud*)
 * - Wool-baize absorption lowpass filter
 */
function synthTableImpact(rng, opts = {}) {
  const {
    duration = 0.10,
    contactMs = 2.0,
    tableSpot = 1.0,
    baizeCutoff = 2200,
    dampingScale = 1.0,
    feltNoiseGain = 0.48,
    modeBalance = 'balanced', // 'balanced' | 'knuckle' | 'slap'
  } = opts;

  const len = Math.max(32, Math.floor(SAMPLE_RATE * duration));
  const contactSamples = Math.max(6, Math.floor(contactMs * 0.001 * SAMPLE_RATE));

  const exciter = new Float32Array(len);
  const compNoise = svfProcess(
    makeLinenFrictionNoise(Math.min(duration, 0.024), rng, 0.095, 0.42),
    'lowpass',
    Math.min(baizeCutoff * 0.85, 2000),
    0.68,
  );
  for (let i = 0; i < contactSamples && i < len; i++) {
    const u = i / contactSamples;
    const w = Math.pow(Math.sin(Math.PI * u), 1.6);
    exciter[i] += w * 0.82;
  }
  for (let i = 0; i < compNoise.length && i < len; i++) {
    const t = i / SAMPLE_RATE;
    exciter[i] += compNoise[i] * Math.exp(-t / 0.0040) * feltNoiseGain * 2.1;
  }

  // Heavily damped hardwood-under-baize modes (short tau = solid dead oak, NOT a hollow drum!)
  const oakModes = [
    { f: 98,  tau: 0.0135, aBal: 0.56, aKnk: 0.62, aSlp: 0.46 },
    { f: 149, tau: 0.0110, aBal: 0.48, aKnk: 0.72, aSlp: 0.42 },
    { f: 217, tau: 0.0085, aBal: 0.42, aKnk: 0.68, aSlp: 0.36 },
    { f: 312, tau: 0.0064, aBal: 0.32, aKnk: 0.46, aSlp: 0.30 },
    { f: 446, tau: 0.0048, aBal: 0.24, aKnk: 0.28, aSlp: 0.26 },
    { f: 625, tau: 0.0036, aBal: 0.17, aKnk: 0.14, aSlp: 0.22 },
    { f: 860, tau: 0.0026, aBal: 0.12, aKnk: 0.06, aSlp: 0.18 },
  ];

  const rawModal = new Float32Array(len);
  for (const m of oakModes) {
    const amp =
      modeBalance === 'knuckle' ? m.aKnk : modeBalance === 'slap' ? m.aSlp : m.aBal;
    const freq = m.f * tableSpot * (0.96 + rng() * 0.08);
    const tau = m.tau * dampingScale * (0.88 + rng() * 0.24);
    const r = Math.exp(-1 / (tau * SAMPLE_RATE));
    const omega = (2 * Math.PI * freq) / SAMPLE_RATE;
    const a1 = -2 * r * Math.cos(omega);
    const a2 = r * r;
    const b0 = (1 - r) * amp * 1.55;
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < len; i++) {
      const y0 = b0 * exciter[i] - a1 * y1 - a2 * y2;
      y2 = y1;
      y1 = y0;
      rawModal[i] += y0;
    }
  }

  // Broad felt-thump noise body gives realistic non-tonal table mass
  const feltThump = svfProcess(
    makePinkNoise(Math.min(duration, 0.036), rng),
    'bandpass',
    modeBalance === 'knuckle' ? 290 : 380,
    0.58,
  );
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / SAMPLE_RATE;
    const thumpEnv = i < feltThump.length ? Math.exp(-t / 0.0068) * 1.55 : 0;
    out[i] =
      rawModal[i] * 0.85 +
      feltThump[Math.min(i, feltThump.length - 1)] * thumpEnv * 0.55 +
      exciter[i] * (modeBalance === 'slap' ? 0.52 : 0.34);
  }
  return svfProcess(out, 'lowpass', baizeCutoff, 0.66);
}

/**
 * Cohesive micro-clubroom early reflections (6 low-passed taps, 2.2-21 ms).
 * Glues all foley assets into one shared physical card-table room.
 */
function applyClubroomSpace(samples, wet = 0.24) {
  if (wet <= 0) return samples;
  const taps = [
    { ms: 2.2, g: 0.145 },   // -16.8 dB tabletop edge bounce
    { ms: 5.1, g: -0.095 },  // -20.4 dB chair / chest bounce
    { ms: 8.7, g: 0.068 },   // -23.3 dB
    { ms: 13.4, g: -0.048 }, // -26.4 dB
    { ms: 17.6, g: 0.034 },  // -29.4 dB
    { ms: 21.3, g: -0.025 }, // -32.0 dB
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
  const dampedWet = svfProcess(wetBuf, 'lowpass', 2600, 0.7);
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    out[i] = samples[i] + dampedWet[i] * wet;
  }
  return out;
}

/**
 * Smooth swept-SVF linen-on-baize card glide segment.
 */
function synthBaizeGlide(rng, opts = {}) {
  const {
    duration = 0.08,
    fStart = 3200,
    fEnd = 1250,
    q = 0.9,
    density = 0.042,
    shapePower = 1.0,
    skew = 0.42, // envelope peak position (0..1)
  } = opts;
  const friction = makeLinenFrictionNoise(duration, rng, density, 0.36);
  const filtered = svfProcess(
    friction,
    'bandpass',
    (_t, u) => fEnd + (fStart - fEnd) * Math.pow(1 - u, 1.35),
    q,
  );
  const out = new Float32Array(filtered.length);
  for (let i = 0; i < out.length; i++) {
    const u = i / Math.max(1, out.length - 1);
    let env;
    if (u < skew) {
      env = Math.sin((u / skew) * (Math.PI * 0.5));
    } else {
      env = Math.cos(((u - skew) / (1 - skew)) * (Math.PI * 0.5));
    }
    out[i] = filtered[i] * Math.pow(Math.max(0, env), shapePower) * 2.2;
  }
  return out;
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

  // Brief rosewood/soundboard body bloom (~245 Hz or scaled gently)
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
 * Studio mastering chain:
 * - DC blocker (R = 0.996)
 * - Gentle 12.5 kHz air-taming lowpass
 * - Soft-knee tanh transient polish
 * - Intentional per-sound target peak calibration (NOT uniform 0.88!)
 * - Raised-cosine fade-in (0.4 ms) and fade-out (8-20 ms) to exact zero
 */
function masterSound(input, opts = {}) {
  const {
    targetPeak = 0.72,
    fadeInMs = 0.45,
    fadeOutMs = 12,
    softClipDrive = 1.08,
    roomWet = 0.22,
    highCutHz = 12500,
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

  // 2. Gentle air-taming lowpass to remove brittle phone-speaker fizz
  buf = svfProcess(buf, 'lowpass', highCutHz, 0.68);

  // 3. Pre-normalize before subtle soft-knee polish so drive behaves consistently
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

  // 4. Subtract any residual DC offset introduced by asymmetric peaks + soft clipping
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i];
  const mean = sum / buf.length;
  for (let i = 0; i < buf.length; i++) buf[i] -= mean;

  // 5. Raised-cosine fade-in & fade-out to exact zero crossings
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

  // 6. Scale to intentional targetPeak (endpoints remain exact 0)
  let postMax = 1e-6;
  for (let i = 0; i < buf.length; i++) {
    const a = Math.abs(buf[i]);
    if (a > postMax) postMax = a;
  }
  const scale = targetPeak / postMax;
  for (let i = 0; i < buf.length; i++) {
    buf[i] *= scale;
  }

  // 7. Tiny final zero-mean correction on interior samples only (keeps edges strictly 0)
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

/**
 * Dedicated stiff playing-card edge/corner snap (Iteration 4).
 * Zero sinusoidal ringing and zero < 350 Hz drum boom — built from:
 *   1. Ultra-brief (0.20-0.38 ms) bipolar zero-mean edge impulse -> 2.6-5.6 kHz SVF BP
 *   2. Tight papery linen-friction burst -> 2.2-5.5 kHz SVF BP
 *   3. Dry laminated-cardstock flex body -> 850-1700 Hz SVF BP
 */
function synthCrispCardFlick(rng, opts = {}) {
  const {
    brightness = 1.0,
    decayMs = 4.2,       // ~3.2-4.8 ms for crisp riffles; ~11-18 ms for flat card slaps
    edgeWidthMs = 0.28,  // 0.20-0.38 ms crisp snap width
    edgeGain = 1.0,
    paperGain = 0.9,
    bodyGain = 0.55,
    leadInMs = 0.0,
  } = opts;

  const durationSec = Math.max(0.016, leadInMs * 0.001 + decayMs * 0.001 * 4.2);
  const len = Math.max(32, Math.floor(SAMPLE_RATE * durationSec));
  const startIdx = Math.min(len - 16, Math.floor(leadInMs * 0.001 * SAMPLE_RATE));

  // 1. Ultra-brief zero-mean bipolar edge snap impulse
  const rawImp = new Float32Array(len);
  const halfW = Math.max(3, Math.floor((edgeWidthMs * 0.001 * SAMPLE_RATE) * 0.5));
  for (let i = 0; i < halfW * 2 && startIdx + i < len; i++) {
    const u = i / (halfW * 2);
    rawImp[startIdx + i] = Math.sin(u * 2 * Math.PI) * Math.sin(u * Math.PI);
  }
  const edgeFreq = clamp(3900 * brightness * (0.9 + rng() * 0.22), 2600, 5600);
  const edgeSnap = svfProcess(rawImp, 'bandpass', edgeFreq, 1.3 + rng() * 0.3);

  // 2. Tight papery burst (2.2-5.5 kHz, wide natural bandwidth)
  const paperFreqStart = clamp(4600 * brightness * (0.9 + rng() * 0.2), 2800, 5800);
  const paperFreqEnd = clamp(2350 * brightness * (0.9 + rng() * 0.2), 1800, 3200);
  const paperTau = Math.max(0.0022, decayMs * 0.001 * (0.88 + rng() * 0.24));
  const rawPaper = makeLinenFrictionNoise(durationSec, rng, 0.09, 0.19);
  const paperBand = svfProcess(
    rawPaper,
    'bandpass',
    (t) => {
      const lt = Math.max(0, t - startIdx / SAMPLE_RATE);
      return paperFreqEnd + (paperFreqStart - paperFreqEnd) * Math.exp(-lt / (paperTau * 0.85));
    },
    0.95,
  );

  // 3. Dry laminated cardstock flex body (850-1700 Hz — crisp, NO drum boom)
  const bodyFreq = clamp(1220 * brightness * (0.85 + rng() * 0.3), 850, 1700);
  const bodyTau = Math.max(0.0028, decayMs * 0.001 * 0.62 * (0.88 + rng() * 0.24));
  const bodyBand = svfProcess(makePinkNoise(durationSec, rng), 'bandpass', bodyFreq, 0.95);

  const out = new Float32Array(len);
  for (let i = startIdx; i < len; i++) {
    const t = (i - startIdx) / SAMPLE_RATE;
    const atk = 1 - Math.exp(-t / 0.00022);
    const ePaper = atk * Math.exp(-t / paperTau);
    const eBody = atk * Math.exp(-t / bodyTau);
    out[i] =
      edgeSnap[i] * edgeGain * 2.25 +
      paperBand[i] * ePaper * paperGain * 3.1 +
      bodyBand[i] * eBody * bodyGain * 2.4;
  }
  return out;
}

// =============================================================================
// 1. SHUFFLE (~0.74s): razor-crisp "t-t-trrrrrrt ... brrrrrrt" riffle & bridge
// =============================================================================
function genShuffle() {
  const rng = createRng(21041);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.74));

  // Quiet deck split brush (0.004-0.048s)
  mixInto(
    out,
    synthBaizeGlide(rng, { duration: 0.044, fStart: 1950, fEnd: 2950, q: 0.95, density: 0.04, skew: 0.55 }),
    0.004,
    0.15,
  );

  // Whisper-quiet hand rustle bed (0.06 gain so gaps between cards stay razor-articulated!)
  mixInto(
    out,
    synthBaizeGlide(rng, { duration: 0.25, fStart: 2500, fEnd: 3500, q: 0.85, density: 0.035, skew: 0.5 }),
    0.058,
    0.06,
  );

  // 28 razor-crisp riffle flaps: separated onset -> rapid middle -> gentle taper
  let cursor = 0.055;
  const riffleCount = 28;
  for (let c = 0; c < riffleCount; c++) {
    const p = c / (riffleCount - 1);
    const isLeftThumb = c % 2 === 0;
    const bright = (isLeftThumb ? 1.08 : 0.94) + (rng() * 0.24 - 0.12) + p * 0.08;
    const flick = synthCrispCardFlick(rng, {
      brightness: bright,
      decayMs: 3.6 + rng() * 1.2,
      edgeWidthMs: 0.22 + rng() * 0.12,
      edgeGain: 1.05,
      paperGain: 0.95,
      bodyGain: 0.52,
    });
    const arch = 0.58 + 0.42 * Math.sin(p * Math.PI);
    const micro = 0.82 + rng() * 0.34;
    mixInto(out, flick, cursor, arch * micro * 0.78);

    let step;
    if (c < 4) {
      // Iconic separated t-t-trrrrrrt onset (14 -> 11 ms)
      step = 0.014 - c * 0.001 + (rng() * 0.0014 - 0.0007);
    } else if (c >= riffleCount - 4) {
      // Gentle ease on final 4 cards (10 -> 13 ms)
      const tailIdx = c - (riffleCount - 4);
      step = 0.010 + tailIdx * 0.001 + (rng() * 0.0012 - 0.0006);
    } else {
      // Rapid alternating riffle middle (7.2..9.8 ms with subtle paired L/R timing)
      const midP = (c - 4) / (riffleCount - 8);
      const base = 0.0094 - 0.0016 * Math.sin(midP * Math.PI);
      const pair = isLeftThumb ? -0.0012 : 0.0015;
      step = clamp(base + pair + (rng() * 0.0014 - 0.0007), 0.0072, 0.0098);
    }
    cursor += step;
  }

  // Clean ~50 ms bridge-arch pause with tiny flex whisper
  const pauseStart = cursor + 0.006;
  mixInto(
    out,
    synthBaizeGlide(rng, { duration: 0.048, fStart: 1600, fEnd: 2600, q: 1.0, density: 0.032, skew: 0.72 }),
    pauseStart,
    0.08,
  );

  // 22 springy cascading bridge waterfall flaps (6.8 -> 5.0 ms, rising brightness 0.88 -> 1.26)
  let bridgeCursor = pauseStart + 0.052;
  const bridgeCount = 22;
  for (let c = 0; c < bridgeCount; c++) {
    const p = c / (bridgeCount - 1);
    const bright = 0.88 + p * 0.38 + (rng() * 0.14 - 0.07);
    const flick = synthCrispCardFlick(rng, {
      brightness: bright,
      decayMs: 3.2 + rng() * 1.0,
      edgeWidthMs: 0.21 + rng() * 0.09,
      edgeGain: 1.12,
      paperGain: 0.92,
      bodyGain: 0.44,
    });
    const env = 0.46 + 0.54 * Math.sin(Math.min(1, p * 1.15) * (Math.PI * 0.75));
    mixInto(out, flick, bridgeCursor, env * (0.85 + rng() * 0.28) * 0.72);
    bridgeCursor += 0.0068 - p * 0.0018 + (rng() * 0.0008 - 0.0004);
  }

  // Crisp tidy stacked-cardstock square-up tap (double edge tick + light felt settle)
  const tapAt = Math.min(0.635, bridgeCursor + 0.028);
  mixInto(
    out,
    synthCrispCardFlick(rng, {
      brightness: 0.96,
      decayMs: 6.2,
      edgeWidthMs: 0.30,
      edgeGain: 1.0,
      paperGain: 0.95,
      bodyGain: 0.78,
    }),
    tapAt,
    0.65,
  );
  mixInto(
    out,
    synthCrispCardFlick(rng, {
      brightness: 1.12,
      decayMs: 4.5,
      edgeWidthMs: 0.24,
      edgeGain: 0.85,
      paperGain: 0.7,
      bodyGain: 0.5,
    }),
    tapAt + 0.007,
    0.34,
  );
  mixInto(
    out,
    synthTableImpact(rng, {
      duration: 0.068,
      contactMs: 2.0,
      tableSpot: 1.0,
      baizeCutoff: 2100,
      dampingScale: 0.56,
      feltNoiseGain: 0.48,
      modeBalance: 'slap',
    }),
    tapAt + 0.001,
    0.32,
  );

  return masterSound(out, {
    targetPeak: 0.80,
    softClipDrive: 1.35,
    fadeInMs: 2.0,
    fadeOutMs: 18,
    roomWet: 0.20,
    highCutHz: 12400,
  });
}

// =============================================================================
// 2. DEAL (~0.105s x 3 variants): crisp thumb-release flick + silky baize glide
// =============================================================================
function genDealVariant(seed, v) {
  const rng = createRng(seed);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.105));

  // Distinct crisp dry thumb-flick release at 2.5 ms (zero start-edge click!)
  mixInto(
    out,
    synthCrispCardFlick(rng, {
      brightness: v.flickBright,
      decayMs: 4.5,
      edgeWidthMs: 0.24,
      edgeGain: 1.05,
      paperGain: 0.92,
      bodyGain: 0.52,
      leadInMs: 0,
    }),
    0.0025,
    0.62,
  );

  // Immediately transitions into silky swept linen-on-baize glide
  mixInto(
    out,
    synthBaizeGlide(rng, {
      duration: v.glideDur,
      fStart: v.fStart,
      fEnd: v.fEnd,
      q: 0.80,
      density: 0.044,
      shapePower: 1.0,
      skew: 0.28,
    }),
    0.006,
    0.78,
  );

  // Feather-light felt settle
  mixInto(
    out,
    synthTableImpact(rng, {
      duration: 0.032,
      contactMs: 2.1,
      tableSpot: v.spot,
      baizeCutoff: 1900,
      dampingScale: 0.52,
      feltNoiseGain: 0.42,
      modeBalance: 'slap',
    }),
    0.064,
    0.14,
  );

  return masterSound(out, {
    targetPeak: v.peak,
    softClipDrive: 1.15,
    fadeInMs: 2.2,
    fadeOutMs: 15,
    roomWet: 0.15,
    highCutHz: 12200,
  });
}

// =============================================================================
// 3. PLAY (~0.115s x 3 variants): unmistakable crisp playing-card slap on baize
// =============================================================================
function genPlayVariant(seed, v) {
  const rng = createRng(seed);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.115));

  // Brisk airy card-whip approach (0.002-0.022s)
  mixInto(
    out,
    synthBaizeGlide(rng, {
      duration: 0.020,
      fStart: 2400 * v.bright,
      fEnd: 4600 * v.bright,
      q: 0.88,
      density: 0.05,
      shapePower: 1.05,
      skew: 0.78,
    }),
    0.002,
    0.34,
  );

  const impactAt = 0.015;
  // HERO crisp flat laminated cardstock snap-slap (1.2-5.5 kHz front and center!)
  mixInto(
    out,
    synthCrispCardFlick(rng, {
      brightness: v.bright,
      decayMs: v.decayMs,
      edgeWidthMs: v.edgeWidthMs,
      edgeGain: 1.12,
      paperGain: 1.05,
      bodyGain: 0.72,
    }),
    impactAt,
    1.15,
  );

  // Dry flat-paper baize-contact slap burst (1.0-3.8 kHz, Q=0.72, tau=7.5 ms)
  const slapNoise = makeLinenFrictionNoise(0.036, rng, 0.085, 0.24);
  const slapBand = svfProcess(
    slapNoise,
    'bandpass',
    (t) => (1100 + 2600 * Math.exp(-t / 0.006)) * v.bright,
    0.72,
  );
  for (let i = 0; i < slapBand.length; i++) {
    const t = i / SAMPLE_RATE;
    slapBand[i] *= (1 - Math.exp(-t / 0.00035)) * Math.exp(-t / 0.0075) * 2.6;
  }
  mixInto(out, slapBand, impactAt + 0.0005, 1.08);

  // Crisp short linen-on-baize skid
  mixInto(
    out,
    synthBaizeGlide(rng, {
      duration: 0.044,
      fStart: 3200 * v.bright,
      fEnd: 1200,
      q: 0.82,
      density: 0.044,
      shapePower: 1.0,
      skew: 0.18,
    }),
    impactAt + 0.001,
    0.62,
  );

  // Restrained damped felt-table backing (subtle weight, NEVER like a knock/footstep!)
  mixInto(
    out,
    synthTableImpact(rng, {
      duration: 0.062,
      contactMs: v.contactMs,
      tableSpot: v.spot,
      baizeCutoff: 1900,
      dampingScale: 0.50,
      feltNoiseGain: 0.42,
      modeBalance: 'slap',
    }),
    impactAt + 0.001,
    0.22,
  );

  return masterSound(out, {
    targetPeak: v.peak,
    softClipDrive: 1.22,
    fadeInMs: 2.0,
    fadeOutMs: 14,
    roomWet: 0.18,
    highCutHz: 12400,
  });
}

// =============================================================================
// 4. TRUMP SLAM (~0.195s): authoritative crisp flat-card WHACK + solid oak weight
// =============================================================================
function genTrumpSlam() {
  const rng = createRng(24041);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.195));

  // Fast brisk card-whip air cut (0.002-0.028s)
  mixInto(
    out,
    synthBaizeGlide(rng, {
      duration: 0.026,
      fStart: 2000,
      fEnd: 5400,
      q: 0.86,
      density: 0.055,
      shapePower: 1.0,
      skew: 0.82,
    }),
    0.002,
    0.50,
  );

  const hitAt = 0.019;
  // Bold double-layer crisp cardstock flat-WHACK
  mixInto(
    out,
    synthCrispCardFlick(rng, {
      brightness: 1.18,
      decayMs: 14.0,
      edgeWidthMs: 0.25,
      edgeGain: 1.25,
      paperGain: 1.15,
      bodyGain: 0.78,
    }),
    hitAt,
    1.28,
  );
  mixInto(
    out,
    synthCrispCardFlick(rng, {
      brightness: 0.85,
      decayMs: 18.0,
      edgeWidthMs: 0.34,
      edgeGain: 0.95,
      paperGain: 1.0,
      bodyGain: 0.82,
    }),
    hitAt + 0.002,
    0.85,
  );

  // Crisp flat-card air-snap puff (1.6 kHz -> 650 Hz, Q=0.65, tau=5.5 ms)
  const puff = svfProcess(
    makePinkNoise(0.026, rng),
    'bandpass',
    (_t, u) => 1600 - 950 * u,
    0.65,
  );
  for (let i = 0; i < puff.length; i++) {
    const t = i / SAMPLE_RATE;
    puff[i] *= (1 - Math.exp(-t / 0.0005)) * Math.exp(-t / 0.0055) * 2.1;
  }
  mixInto(out, puff, hitAt + 0.001, 0.62);

  // Solid-oak felt-table resonance underneath (commanding weight WITHOUT burying the whack)
  mixInto(
    out,
    synthTableImpact(rng, {
      duration: 0.135,
      contactMs: 1.5,
      tableSpot: 0.96,
      baizeCutoff: 2400,
      dampingScale: 0.82,
      feltNoiseGain: 0.56,
      modeBalance: 'balanced',
    }),
    hitAt + 0.001,
    0.52,
  );

  // Brisk wool-baize friction stop
  mixInto(
    out,
    synthBaizeGlide(rng, {
      duration: 0.042,
      fStart: 2800,
      fEnd: 1100,
      q: 0.82,
      density: 0.044,
      skew: 0.22,
    }),
    hitAt + 0.009,
    0.42,
  );

  return masterSound(out, {
    targetPeak: 0.88,
    softClipDrive: 1.32,
    fadeInMs: 2.0,
    fadeOutMs: 18,
    roomWet: 0.22,
    highCutHz: 12400,
  });
}

// =============================================================================
// 5. BURY (~0.25s): two distinct silky face-down baize tuck slides
// =============================================================================
function genBury() {
  const rng = createRng(25011);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.25));

  const slides = [
    { offset: 0.004, dur: 0.112, fStart: 2250, fEnd: 1020, gain: 0.82, spot: 1.02, tapGain: 0.22 },
    { offset: 0.108, dur: 0.122, fStart: 2020, fEnd: 920, gain: 0.95, spot: 0.97, tapGain: 0.28 },
  ];

  for (const s of slides) {
    mixInto(
      out,
      synthCardSnap(rng, { duration: 0.018, brightness: 0.76, sharpness: 0.82, whipGain: 0.45, bodyGain: 0.25 }),
      s.offset,
      s.gain * 0.26,
    );
    mixInto(
      out,
      synthBaizeGlide(rng, {
        duration: s.dur,
        fStart: s.fStart,
        fEnd: s.fEnd,
        q: 0.78,
        density: 0.042,
        shapePower: 1.0,
        skew: 0.44,
      }),
      s.offset + 0.004,
      s.gain * 0.95,
    );
    // Soft dry card-on-baize tuck settle (no hollow thok)
    mixInto(
      out,
      synthTableImpact(rng, {
        duration: 0.050,
        contactMs: 2.8,
        tableSpot: s.spot,
        baizeCutoff: 1450,
        dampingScale: 0.62,
        feltNoiseGain: 0.45,
        modeBalance: 'slap',
      }),
      s.offset + 0.068,
      s.tapGain,
    );
  }

  return masterSound(out, {
    targetPeak: 0.54,
    fadeInMs: 2.4,
    fadeOutMs: 16,
    roomWet: 0.16,
    highCutHz: 9800,
  });
}

// =============================================================================
// 6. SELECT (~0.055s x 2 variants): delicate, crisp fingertip cardstock edge lift
// =============================================================================
function genSelectVariant(seed, v) {
  const rng = createRng(seed);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.055));

  // Subtle papery edge tick starting after 2.2 ms lead-in (zero edge click!)
  mixInto(
    out,
    synthCardSnap(rng, {
      duration: 0.017,
      brightness: v.bright,
      sharpness: 0.88,
      whipGain: 0.62,
      bodyGain: 0.30,
      leadInMs: 2.2,
    }),
    0.0,
    0.58,
  );

  // Feathery dry linen brush
  mixInto(
    out,
    synthBaizeGlide(rng, {
      duration: 0.032,
      fStart: 2800 * v.bright,
      fEnd: 1550 * v.bright,
      q: 0.82,
      density: 0.038,
      shapePower: 1.15,
      skew: 0.32,
    }),
    0.008,
    0.66,
  );

  return masterSound(out, {
    targetPeak: v.peak,
    fadeInMs: 2.4,
    fadeOutMs: 12,
    roomWet: 0.10,
    highCutHz: 8200,
  });
}

// =============================================================================
// 7. SWEEP (~0.29s): silky baize gather + 4 papery collection kisses + tidy stack tap
// =============================================================================
function genSweep() {
  const rng = createRng(27011);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.29));

  // Smooth accelerating wool-baize gathering sweep
  mixInto(
    out,
    synthBaizeGlide(rng, {
      duration: 0.215,
      fStart: 1350,
      fEnd: 3050,
      q: 0.78,
      density: 0.048,
      shapePower: 0.9,
      skew: 0.62,
    }),
    0.004,
    0.72,
  );
  mixInto(
    out,
    synthBaizeGlide(rng, {
      duration: 0.20,
      fStart: 880,
      fEnd: 1700,
      q: 0.75,
      density: 0.038,
      shapePower: 1.0,
      skew: 0.58,
    }),
    0.012,
    0.52,
  );

  // 4 soft papery card-edge kisses as gathered cards slide together
  const kisses = [
    { at: 0.024, b: 0.88, g: 0.34 },
    { at: 0.068, b: 0.98, g: 0.42 },
    { at: 0.112, b: 1.06, g: 0.46 },
    { at: 0.154, b: 1.14, g: 0.52 },
  ];
  for (const k of kisses) {
    mixInto(
      out,
      synthCardSnap(rng, { duration: 0.018, brightness: k.b, sharpness: 0.92, whipGain: 0.62, bodyGain: 0.28 }),
      k.at,
      k.g,
    );
  }

  // Tidy papery packet square-up tap onto baize
  mixInto(
    out,
    synthCardSnap(rng, { duration: 0.022, brightness: 0.88, sharpness: 1.0, whipGain: 0.65, bodyGain: 0.44 }),
    0.213,
    0.66,
  );
  mixInto(
    out,
    synthTableImpact(rng, {
      duration: 0.068,
      contactMs: 2.3,
      tableSpot: 0.99,
      baizeCutoff: 2050,
      dampingScale: 0.68,
      feltNoiseGain: 0.52,
      modeBalance: 'slap',
    }),
    0.215,
    0.48,
  );

  return masterSound(out, {
    targetPeak: 0.72,
    softClipDrive: 1.28,
    fadeInMs: 2.4,
    fadeOutMs: 16,
    roomWet: 0.20,
    highCutHz: 10800,
  });
}

// =============================================================================
// 8. PASS (~0.165s x 2 variants): authentic Wisconsin double knuckle-rap on felt-oak
// =============================================================================
function genPassVariant(seed, v) {
  const rng = createRng(seed);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.165));

  const knocks = [
    { at: 0.002, g: 1.0, spot: v.spot1, contactMs: v.contact1, baizeCut: v.cut1 },
    { at: 0.002 + v.gapSec, g: v.secondGain, spot: v.spot2, contactMs: v.contact2, baizeCut: v.cut2 },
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
        feltNoiseGain: 0.66,
        modeBalance: 'knuckle',
      }),
      kn.at,
      kn.g,
    );
    // Warm padded knuckle-on-baize contact brush
    const skin = svfProcess(
      makeLinenFrictionNoise(0.012, rng, 0.08, 0.5),
      'lowpass',
      1150,
      0.7,
    );
    for (let i = 0; i < skin.length; i++) {
      const t = i / SAMPLE_RATE;
      skin[i] *= Math.sin(Math.min(1, t / 0.0018) * (Math.PI * 0.5)) * Math.exp(-t / 0.0032);
    }
    mixInto(out, skin, kn.at, kn.g * 0.36);
  }

  return masterSound(out, {
    targetPeak: v.peak,
    fadeInMs: 2.0,
    fadeOutMs: 14,
    roomWet: 0.22,
    highCutHz: 3800,
  });
}

// =============================================================================
// 9. HAND WIN (~0.58s): silky 3-card rustle + warm acoustic felt-marimba Fmaj9 roll
// =============================================================================
function genHandWin() {
  const rng = createRng(29011);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.58));

  // Quiet silky 3-card flourish fading organically into chord (4 ms lead-in)
  for (let i = 0; i < 3; i++) {
    mixInto(
      out,
      synthCardSnap(rng, { duration: 0.018, brightness: 0.85 + i * 0.12, whipGain: 0.55, bodyGain: 0.25 }),
      0.004 + i * 0.022,
      0.16 + i * 0.03,
    );
  }
  mixInto(
    out,
    synthBaizeGlide(rng, { duration: 0.085, fStart: 1850, fEnd: 2950, q: 0.82, density: 0.036, skew: 0.45 }),
    0.004,
    0.16,
  );

  // Warm rolled Fmaj9 chord (F4 - A4 - C5 - E5 - G5), gently calibrated with clean decay tail
  const notes = [
    { f: 349.23, at: 0.032, dur: 0.50, g: 0.40, tau: 0.22, mb: 1120 }, // F4
    { f: 440.00, at: 0.074, dur: 0.46, g: 0.36, tau: 0.20, mb: 1240 }, // A4
    { f: 523.25, at: 0.116, dur: 0.42, g: 0.34, tau: 0.185, mb: 1360 }, // C5
    { f: 659.25, at: 0.158, dur: 0.38, g: 0.28, tau: 0.153, mb: 1480 }, // E5 (-10% tau)
    { f: 783.99, at: 0.200, dur: 0.34, g: 0.24, tau: 0.140, mb: 1600 }, // G5 (-10% tau)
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
// 10. HAND LOSE (~0.46s): muted card-settle rustle + dignified warm D4 -> C4 -> A3 cadence
// =============================================================================
function genHandLose() {
  const rng = createRng(29511);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.46));

  // Subtle muted card settle
  mixInto(
    out,
    synthBaizeGlide(rng, { duration: 0.075, fStart: 1500, fEnd: 820, q: 0.82, density: 0.036, skew: 0.38 }),
    0.004,
    0.20,
  );

  // Gentle, understated acoustic descending cadence (D4 -> C4 -> A3), clean decay tail
  const notes = [
    { f: 293.66, at: 0.020, dur: 0.25, g: 0.40, tau: 0.145, mb: 980 }, // D4
    { f: 261.63, at: 0.118, dur: 0.26, g: 0.38, tau: 0.140, mb: 920 }, // C4 (-10% tau)
    { f: 220.00, at: 0.218, dur: 0.215, g: 0.42, tau: 0.126, mb: 850 }, // A3 (-10% tau)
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
    ['deal.wav', genDealVariant(22041, { flickBright: 1.08, glideDur: 0.082, fStart: 3700, fEnd: 1300, spot: 1.00, peak: 0.62 })],
    ['deal-2.wav', genDealVariant(22042, { flickBright: 1.18, glideDur: 0.078, fStart: 4050, fEnd: 1450, spot: 1.05, peak: 0.60 })],
    ['deal-3.wav', genDealVariant(22043, { flickBright: 1.02, glideDur: 0.086, fStart: 3450, fEnd: 1180, spot: 0.95, peak: 0.64 })],
    ['play.wav', genPlayVariant(23041, { bright: 1.02, decayMs: 12.5, edgeWidthMs: 0.25, contactMs: 1.8, spot: 1.00, peak: 0.78 })],
    ['play-2.wav', genPlayVariant(23042, { bright: 1.12, decayMs: 11.2, edgeWidthMs: 0.23, contactMs: 1.65, spot: 1.06, peak: 0.76 })],
    ['play-3.wav', genPlayVariant(23043, { bright: 0.93, decayMs: 13.8, edgeWidthMs: 0.28, contactMs: 2.0, spot: 0.94, peak: 0.80 })],
    ['trump-slam.wav', genTrumpSlam()],
    ['bury.wav', genBury()],
    ['select.wav', genSelectVariant(26001, { bright: 0.94, peak: 0.36 })],
    ['select-2.wav', genSelectVariant(26002, { bright: 1.05, peak: 0.34 })],
    ['sweep.wav', genSweep()],
    ['pass.wav', genPassVariant(28001, { gapSec: 0.084, secondGain: 0.76, spot1: 0.98, spot2: 1.03, contact1: 2.9, contact2: 3.1, cut1: 1650, cut2: 1500, damp: 0.92, peak: 0.72 })],
    ['pass-2.wav', genPassVariant(28002, { gapSec: 0.080, secondGain: 0.79, spot1: 1.05, spot2: 1.00, contact1: 2.7, contact2: 3.0, cut1: 1780, cut2: 1580, damp: 0.86, peak: 0.70 })],
    ['hand-win.wav', genHandWin()],
    ['hand-lose.wav', genHandLose()],
  ];
}

function renderPreviewSequence(assetMap, outPath) {
  const events = [
    // Select UI ticks
    { name: 'select.wav', t: 0.10, g: 1.0 },
    { name: 'select-2.wav', t: 0.32, g: 1.0 },
    // Shuffle + 6-card deal cascade
    { name: 'shuffle.wav', t: 0.65, g: 1.0 },
    { name: 'deal.wav', t: 1.35, g: 0.78 },
    { name: 'deal-2.wav', t: 1.42, g: 0.82 },
    { name: 'deal-3.wav', t: 1.49, g: 0.76 },
    { name: 'deal.wav', t: 1.56, g: 0.80 },
    { name: 'deal-2.wav', t: 1.63, g: 0.78 },
    { name: 'deal-3.wav', t: 1.70, g: 0.82 },
    // Passes (double knuckle knocks)
    { name: 'pass.wav', t: 2.18, g: 0.90 },
    { name: 'pass-2.wav', t: 2.66, g: 0.86 },
    // 2-card blind deal burst + bury
    { name: 'deal.wav', t: 3.15, g: 0.86 },
    { name: 'deal-3.wav', t: 3.24, g: 0.84 },
    { name: 'bury.wav', t: 3.68, g: 1.0 },
    // 5-card trick including trump slam
    { name: 'play.wav', t: 4.30, g: 1.0 },
    { name: 'play-2.wav', t: 4.68, g: 0.96 },
    { name: 'play-3.wav', t: 5.06, g: 1.0 },
    { name: 'trump-slam.wav', t: 5.44, g: 1.0 },
    { name: 'play.wav', t: 5.90, g: 0.98 },
    // Trick sweep
    { name: 'sweep.wav', t: 6.45, g: 1.0 },
    // Hand win chime
    { name: 'hand-win.wav', t: 7.15, g: 1.0 },
    // Hand lose chime
    { name: 'hand-lose.wav', t: 8.10, g: 1.0 },
  ];

  const totalSec = 8.9;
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

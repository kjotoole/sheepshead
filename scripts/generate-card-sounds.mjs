/**
 * Deterministic PCM WAV Card Foley Synthesizer
 * Generates realistic playing-card sound effects (shuffle, deal, play, trump slam,
 * bury, select, trick sweep, table knock/pass, win, lose) as 44.1kHz 16-bit mono WAV files.
 */
import fs from 'node:fs';
import path from 'node:path';

const SAMPLE_RATE = 44100;
const OUT_DIR = path.resolve(process.cwd(), 'assets/sounds');

// Deterministic PRNG (Mulberry32) so generated audio assets are reproducible
function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Simple 2-pole biquad bandpass/lowpass/highpass filter
function applyBiquad(samples, type, freqHz, q = 1.0) {
  const out = new Float32Array(samples.length);
  const w0 = (2 * Math.PI * freqHz) / SAMPLE_RATE;
  const cosW = Math.cos(w0);
  const sinW = Math.sin(w0);
  const alpha = sinW / (2 * q);

  let b0 = 0, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;
  if (type === 'bandpass') {
    b0 = alpha;
    b1 = 0;
    b2 = -alpha;
    a0 = 1 + alpha;
    a1 = -2 * cosW;
    a2 = 1 - alpha;
  } else if (type === 'highpass') {
    b0 = (1 + cosW) / 2;
    b1 = -(1 + cosW);
    b2 = (1 + cosW) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cosW;
    a2 = 1 - alpha;
  } else {
    // lowpass
    b0 = (1 - cosW) / 2;
    b1 = 1 - cosW;
    b2 = (1 - cosW) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cosW;
    a2 = 1 - alpha;
  }

  b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x0 = samples[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    out[i] = y0;
    x2 = x1; x1 = x0;
    y2 = y1; y1 = y0;
  }
  return out;
}

function makeNoiseBuffer(durationSec, rng) {
  const len = Math.floor(SAMPLE_RATE * durationSec);
  const buf = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    buf[i] = rng() * 2 - 1;
  }
  return buf;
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

function normalizeAndFade(buf, peak = 0.88) {
  let maxVal = 0.0001;
  for (let i = 0; i < buf.length; i++) {
    const a = Math.abs(buf[i]);
    if (a > maxVal) maxVal = a;
  }
  const scale = peak / maxVal;
  const fadeOutSamples = Math.min(440, Math.floor(buf.length * 0.08));
  for (let i = 0; i < buf.length; i++) {
    let v = buf[i] * scale;
    if (i > buf.length - fadeOutSamples) {
      const rem = (buf.length - i) / fadeOutSamples;
      v *= rem;
    }
    buf[i] = Math.max(-1, Math.min(1, v));
  }
  return buf;
}

function encodeWav(samples) {
  const numSamples = samples.length;
  const dataSize = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20);  // PCM format
  buffer.writeUInt16LE(1, 22);  // Mono
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);  // Block align
  buffer.writeUInt16LE(16, 34); // Bits per sample
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
  }
  return buffer;
}

/** Single crisp cardstock flick (used in riffles & card plays) */
function synthCardFlick(rng, brightness = 3600, bodyFreq = 260, duration = 0.038) {
  const raw = makeNoiseBuffer(duration, rng);
  const crisp = applyBiquad(raw, 'bandpass', brightness, 1.3);
  const body = applyBiquad(raw, 'bandpass', bodyFreq, 2.2);
  const out = new Float32Array(raw.length);
  for (let i = 0; i < out.length; i++) {
    const t = i / SAMPLE_RATE;
    const atk = Math.min(1, t / 0.0018);
    const envCrisp = atk * Math.exp(-t / 0.0075);
    const envBody = atk * Math.exp(-t / 0.011);
    out[i] = crisp[i] * envCrisp * 1.15 + body[i] * envBody * 0.45;
  }
  return out;
}

/** Soft felt table thump */
function synthFeltThump(duration = 0.09, startFreq = 165, endFreq = 72) {
  const len = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(len);
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SAMPLE_RATE;
    const freq = endFreq + (startFreq - endFreq) * Math.exp(-t / 0.018);
    phase += (2 * Math.PI * freq) / SAMPLE_RATE;
    const env = Math.min(1, t / 0.003) * Math.exp(-t / 0.024);
    out[i] = Math.sin(phase) * env;
  }
  return out;
}

/** 1. Riffle + Bridge Card Shuffle (~0.84s) */
function genShuffle() {
  const rng = createRng(1001);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.86));

  // Initial deck grip / split rustle
  const grip = applyBiquad(makeNoiseBuffer(0.09, rng), 'bandpass', 2200, 1.1);
  for (let i = 0; i < grip.length; i++) {
    const t = i / SAMPLE_RATE;
    grip[i] *= Math.sin((t / 0.09) * Math.PI) * 0.25;
  }
  mixInto(out, grip, 0.0, 1.0);

  // Riffle cascade (24 cards interleaving)
  let cursor = 0.085;
  for (let c = 0; c < 24; c++) {
    const progress = c / 24;
    const brightness = 2900 + rng() * 1900 + progress * 600;
    const body = 220 + rng() * 120;
    const flick = synthCardFlick(rng, brightness, body, 0.036);
    const gain = 0.45 + Math.sin(progress * Math.PI) * 0.45 + rng() * 0.15;
    mixInto(out, flick, cursor, gain);
    // Natural acceleration then slight slowdown
    const step = 0.011 + (1 - Math.sin(progress * Math.PI)) * 0.009 + rng() * 0.005;
    cursor += step;
  }

  // Bridge waterfall snap (16 tightly packed micro-flutters)
  let bridgeCursor = cursor + 0.055;
  for (let c = 0; c < 16; c++) {
    const p = c / 16;
    const flick = synthCardFlick(rng, 2400 + p * 2200, 290, 0.03);
    mixInto(out, flick, bridgeCursor, 0.35 + p * 0.4);
    bridgeCursor += 0.0075 + (1 - p) * 0.005;
  }

  // Final deck square-up tap onto felt
  mixInto(out, synthFeltThump(0.08, 150, 75), bridgeCursor + 0.02, 0.55);
  return normalizeAndFade(out, 0.86);
}

/** 2. Crisp Card Deal Slide (~0.135s) */
function genDeal() {
  const rng = createRng(2002);
  const len = Math.floor(SAMPLE_RATE * 0.135);
  const out = new Float32Array(len);

  // Crisp thumb flick off top of deck
  mixInto(out, synthCardFlick(rng, 4400, 310, 0.035), 0.0, 0.8);

  // Linen paper glide swoosh
  const raw = makeNoiseBuffer(0.12, rng);
  const hi = applyBiquad(raw, 'bandpass', 3600, 1.2);
  const mid = applyBiquad(raw, 'bandpass', 1600, 1.1);
  for (let i = 0; i < raw.length; i++) {
    const t = i / SAMPLE_RATE;
    const u = t / 0.12;
    const env = Math.sin(u * Math.PI) * Math.exp(-t / 0.065);
    const val = (hi[i] * (1 - u * 0.65) + mid[i] * (0.4 + u * 0.6)) * env;
    out[Math.min(len - 1, i + Math.floor(0.01 * SAMPLE_RATE))] += val * 0.72;
  }

  // Gentle landing tap
  mixInto(out, synthFeltThump(0.05, 140, 80), 0.075, 0.28);
  return normalizeAndFade(out, 0.78);
}

/** 3. Card Play Snap onto Felt (~0.145s) */
function genPlay() {
  const rng = createRng(3003);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.145));

  // Crisp card snap + slight slide
  mixInto(out, synthCardFlick(rng, 3900, 290, 0.045), 0.0, 0.95);
  mixInto(out, synthFeltThump(0.085, 165, 78), 0.008, 0.62);

  const tail = applyBiquad(makeNoiseBuffer(0.09, rng), 'bandpass', 2100, 1.2);
  for (let i = 0; i < tail.length; i++) {
    const t = i / SAMPLE_RATE;
    tail[i] *= Math.exp(-t / 0.025) * 0.35;
  }
  mixInto(out, tail, 0.022, 1.0);
  return normalizeAndFade(out, 0.82);
}

/** 4. Authoritative Trump / Queen / Crack Slam (~0.21s) */
function genTrumpSlam() {
  const rng = createRng(4004);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.21));

  // Double-layered crisp snap
  mixInto(out, synthCardFlick(rng, 4600, 340, 0.05), 0.0, 1.0);
  mixInto(out, synthCardFlick(rng, 2500, 210, 0.055), 0.006, 0.75);
  // Richer felt + wood resonance thump
  mixInto(out, synthFeltThump(0.14, 210, 62), 0.005, 0.95);
  mixInto(out, synthFeltThump(0.11, 115, 48), 0.008, 0.55);
  return normalizeAndFade(out, 0.9);
}

/** 5. Double Face-Down Card Bury Slide (~0.26s) */
function genBury() {
  const rng = createRng(5005);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.26));

  for (const offset of [0.0, 0.095]) {
    const raw = makeNoiseBuffer(0.13, rng);
    const muffled = applyBiquad(raw, 'bandpass', 1450, 1.0);
    for (let i = 0; i < muffled.length; i++) {
      const t = i / SAMPLE_RATE;
      muffled[i] *= Math.sin((t / 0.13) * Math.PI) * 0.75;
    }
    mixInto(out, muffled, offset, 0.8);
    mixInto(out, synthFeltThump(0.06, 130, 72), offset + 0.045, 0.35);
  }
  return normalizeAndFade(out, 0.76);
}

/** 6. Delicate Card Select / Lift Rustle (~0.075s) */
function genSelect() {
  const rng = createRng(6006);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.075));
  mixInto(out, synthCardFlick(rng, 5200, 420, 0.032), 0.0, 0.85);
  const brush = applyBiquad(makeNoiseBuffer(0.05, rng), 'highpass', 3200, 0.9);
  for (let i = 0; i < brush.length; i++) {
    const t = i / SAMPLE_RATE;
    brush[i] *= Math.exp(-t / 0.015) * 0.28;
  }
  mixInto(out, brush, 0.01, 1.0);
  return normalizeAndFade(out, 0.62);
}

/** 7. Trick Gather / Sweep Cards into Stack (~0.31s) */
function genSweep() {
  const rng = createRng(7007);
  const len = Math.floor(SAMPLE_RATE * 0.31);
  const out = new Float32Array(len);

  const raw = makeNoiseBuffer(0.24, rng);
  const lo = applyBiquad(raw, 'bandpass', 1250, 1.0);
  const hi = applyBiquad(raw, 'bandpass', 2800, 1.1);
  for (let i = 0; i < raw.length; i++) {
    const t = i / SAMPLE_RATE;
    const u = t / 0.24;
    const env = Math.sin(u * Math.PI) * (0.65 + 0.35 * Math.sin(u * Math.PI * 2));
    out[i] += (lo[i] * 0.7 + hi[i] * 0.55) * env;
  }
  // Final neat stack tap
  mixInto(out, synthCardFlick(rng, 3000, 240, 0.035), 0.225, 0.65);
  mixInto(out, synthFeltThump(0.07, 155, 76), 0.23, 0.5);
  return normalizeAndFade(out, 0.78);
}

/** 8. Classic Wisconsin Double Knuckle Knock ("Pass") (~0.14s) */
function genPassKnock() {
  const rng = createRng(8008);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.16));

  for (const [offset, gain] of [[0.0, 0.95], [0.068, 0.78]]) {
    const len = Math.floor(SAMPLE_RATE * 0.065);
    const knock = new Float32Array(len);
    const click = applyBiquad(makeNoiseBuffer(0.018, rng), 'bandpass', 1600, 1.5);
    for (let i = 0; i < len; i++) {
      const t = i / SAMPLE_RATE;
      const env = Math.min(1, t / 0.0012) * Math.exp(-t / 0.014);
      const wood =
        Math.sin(2 * Math.PI * 270 * t) * 0.7 +
        Math.sin(2 * Math.PI * 485 * t) * 0.35 +
        Math.sin(2 * Math.PI * 820 * t) * 0.15;
      knock[i] = wood * env + (i < click.length ? click[i] * Math.exp(-t / 0.004) * 0.45 : 0);
    }
    mixInto(out, knock, offset, gain);
  }
  return normalizeAndFade(out, 0.8);
}

/** 9. Hand Win Warm Acoustic Triad + Mini Card Flourish (~0.56s) */
function genHandWin() {
  const rng = createRng(9009);
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.58));

  // Quick subtle card fan flourish at start
  for (let i = 0; i < 4; i++) {
    mixInto(out, synthCardFlick(rng, 3500 + i * 400, 280, 0.025), i * 0.028, 0.28);
  }

  // Warm bell/marimba C-major-9 ascending arpeggio
  const notes = [
    { freq: 523.25, offset: 0.04, dur: 0.32, gain: 0.42 }, // C5
    { freq: 659.25, offset: 0.12, dur: 0.34, gain: 0.45 }, // E5
    { freq: 783.99, offset: 0.20, dur: 0.36, gain: 0.48 }, // G5
    { freq: 1046.5, offset: 0.28, dur: 0.28, gain: 0.4 },  // C6
  ];
  for (const n of notes) {
    const len = Math.floor(SAMPLE_RATE * n.dur);
    const tone = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const t = i / SAMPLE_RATE;
      const env = Math.min(1, t / 0.006) * Math.exp(-t / 0.11);
      tone[i] =
        (Math.sin(2 * Math.PI * n.freq * t) * 0.8 +
          Math.sin(2 * Math.PI * n.freq * 2 * t) * 0.2 * Math.exp(-t / 0.04)) *
        env;
    }
    mixInto(out, tone, n.offset, n.gain);
  }
  return normalizeAndFade(out, 0.72);
}

/** 10. Hand Lose Gentle Descending Cadence (~0.44s) */
function genHandLose() {
  const out = new Float32Array(Math.floor(SAMPLE_RATE * 0.46));
  const notes = [
    { freq: 440.0, offset: 0.0, dur: 0.22, gain: 0.42 },  // A4
    { freq: 349.23, offset: 0.12, dur: 0.24, gain: 0.42 }, // F4
    { freq: 329.63, offset: 0.22, dur: 0.24, gain: 0.38 }, // E4
  ];
  for (const n of notes) {
    const len = Math.floor(SAMPLE_RATE * n.dur);
    const tone = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const t = i / SAMPLE_RATE;
      const env = Math.min(1, t / 0.008) * Math.exp(-t / 0.095);
      tone[i] = Math.sin(2 * Math.PI * n.freq * t) * env;
    }
    mixInto(out, tone, n.offset, n.gain);
  }
  return normalizeAndFade(out, 0.64);
}

fs.mkdirSync(OUT_DIR, { recursive: true });

const files = [
  ['shuffle.wav', genShuffle()],
  ['deal.wav', genDeal()],
  ['play.wav', genPlay()],
  ['trump-slam.wav', genTrumpSlam()],
  ['bury.wav', genBury()],
  ['select.wav', genSelect()],
  ['sweep.wav', genSweep()],
  ['pass.wav', genPassKnock()],
  ['hand-win.wav', genHandWin()],
  ['hand-lose.wav', genHandLose()],
];

for (const [filename, samples] of files) {
  const wav = encodeWav(samples);
  const fullPath = path.join(OUT_DIR, filename);
  fs.writeFileSync(fullPath, wav);
  console.log(`Generated ${filename} (${(wav.length / 1024).toFixed(1)} KB)`);
}

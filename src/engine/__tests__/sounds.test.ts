import assert from 'node:assert/strict';
import test from 'node:test';

// Minimal Node fs/path/process ambient types without requiring @types/node
declare const process: { cwd(): string };
declare function require(name: string): {
  existsSync(p: string): boolean;
  readdirSync(p: string): string[];
  readFileSync(p: string): {
    length: number;
    toString(enc: string, start: number, end: number): string;
    readUInt16LE(offset: number): number;
    readUInt32LE(offset: number): number;
    readInt16LE(offset: number): number;
  };
  resolve(...parts: string[]): string;
};

const fs = require('node:fs');
const path = require('node:path');

interface SoundSpec {
  file: string;
  minDurationSec: number;
  maxDurationSec: number;
  minPeak: number;
  minRms: number;
}

const EXPECTED_SOUNDS: SoundSpec[] = [
  { file: 'shuffle.wav', minDurationSec: 0.7, maxDurationSec: 1.0, minPeak: 0.5, minRms: 0.04 },
  { file: 'deal.wav', minDurationSec: 0.1, maxDurationSec: 0.25, minPeak: 0.45, minRms: 0.05 },
  { file: 'deal-2.wav', minDurationSec: 0.1, maxDurationSec: 0.25, minPeak: 0.45, minRms: 0.05 },
  { file: 'deal-3.wav', minDurationSec: 0.1, maxDurationSec: 0.25, minPeak: 0.45, minRms: 0.05 },
  { file: 'play.wav', minDurationSec: 0.1, maxDurationSec: 0.25, minPeak: 0.55, minRms: 0.05 },
  { file: 'play-2.wav', minDurationSec: 0.1, maxDurationSec: 0.25, minPeak: 0.55, minRms: 0.05 },
  { file: 'play-3.wav', minDurationSec: 0.1, maxDurationSec: 0.25, minPeak: 0.55, minRms: 0.05 },
  { file: 'trump-slam.wav', minDurationSec: 0.15, maxDurationSec: 0.35, minPeak: 0.65, minRms: 0.05 },
  { file: 'bury.wav', minDurationSec: 0.2, maxDurationSec: 0.4, minPeak: 0.4, minRms: 0.04 },
  { file: 'select.wav', minDurationSec: 0.05, maxDurationSec: 0.15, minPeak: 0.25, minRms: 0.03 },
  { file: 'select-2.wav', minDurationSec: 0.05, maxDurationSec: 0.15, minPeak: 0.25, minRms: 0.03 },
  { file: 'sweep.wav', minDurationSec: 0.22, maxDurationSec: 0.45, minPeak: 0.45, minRms: 0.04 },
  { file: 'pass.wav', minDurationSec: 0.1, maxDurationSec: 0.28, minPeak: 0.5, minRms: 0.05 },
  { file: 'pass-2.wav', minDurationSec: 0.1, maxDurationSec: 0.28, minPeak: 0.5, minRms: 0.05 },
  { file: 'hand-win.wav', minDurationSec: 0.4, maxDurationSec: 0.8, minPeak: 0.35, minRms: 0.05 },
  { file: 'hand-lose.wav', minDurationSec: 0.3, maxDurationSec: 0.7, minPeak: 0.25, minRms: 0.04 },
];

const AUDIO_BUDGET_SAFE_MAX_BYTES = 335_000;
const SAMPLE_RATE = 44100;

interface BandShares {
  sub300: number;
  mid300to2500: number;
  mid300to3200: number;
  above3200: number;
  above300: number;
}

function measureBandShares(samples: Float64Array): BandShares {
  const n = 512;
  const hop = 256;
  let total = 0;
  let sub300 = 0;
  let mid300to2500 = 0;
  let mid300to3200 = 0;
  let above3200 = 0;

  for (let off = 0; off + n <= samples.length; off += hop) {
    for (let k = 1; k < n / 2; k++) {
      let re = 0;
      let im = 0;
      const w0 = (-2 * Math.PI * k) / n;
      for (let m = 0; m < n; m++) {
        const win = 0.5 * (1 - Math.cos((2 * Math.PI * m) / (n - 1)));
        const v = samples[off + m] * win;
        re += v * Math.cos(w0 * m);
        im += v * Math.sin(w0 * m);
      }
      const p = re * re + im * im;
      const hz = (k * SAMPLE_RATE) / n;
      total += p;
      if (hz < 300) {
        sub300 += p;
      } else {
        if (hz < 2500) mid300to2500 += p;
        if (hz < 3200) mid300to3200 += p;
        else above3200 += p;
      }
    }
  }

  const denom = total || 1;
  return {
    sub300: sub300 / denom,
    mid300to2500: mid300to2500 / denom,
    mid300to3200: mid300to3200 / denom,
    above3200: above3200 / denom,
    above300: (denom - sub300) / denom,
  };
}

function windowPeak(samples: Float64Array, startSec: number, endSec: number): number {
  const start = Math.max(0, Math.floor(startSec * SAMPLE_RATE));
  const end = Math.min(samples.length, Math.floor(endSec * SAMPLE_RATE));
  let peak = 0;
  for (let i = start; i < end; i++) {
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a;
  }
  return peak;
}

test('all 16 card foley WAV assets match exact inventory, PCM format, budget, DC, edge, and loudness contracts', () => {
  const soundsDir = path.resolve(process.cwd(), 'assets', 'sounds');
  const actualFiles = fs
    .readdirSync(soundsDir)
    .filter((f: string) => f.endsWith('.wav'))
    .sort();
  const expectedFiles = EXPECTED_SOUNDS.map((s) => s.file).sort();
  assert.deepEqual(actualFiles, expectedFiles, 'assets/sounds WAV inventory mismatch');

  let totalBytes = 0;
  const peaks = new Map<string, number>();
  const waveforms = new Map<string, Float64Array>();

  for (const spec of EXPECTED_SOUNDS) {
    const filePath = path.resolve(soundsDir, spec.file);
    assert.ok(fs.existsSync(filePath), `Missing sound asset: ${spec.file}`);

    const buf = fs.readFileSync(filePath);
    totalBytes += buf.length;
    assert.ok(buf.length > 44, `${spec.file} too small`);
    assert.equal(buf.toString('ascii', 0, 4), 'RIFF', `${spec.file} missing RIFF header`);
    assert.equal(buf.toString('ascii', 8, 12), 'WAVE', `${spec.file} missing WAVE header`);
    assert.equal(buf.toString('ascii', 12, 16), 'fmt ', `${spec.file} missing fmt chunk`);
    assert.equal(buf.readUInt16LE(20), 1, `${spec.file} must be PCM`);
    assert.equal(buf.readUInt16LE(22), 1, `${spec.file} must be mono`);
    assert.equal(buf.readUInt32LE(24), SAMPLE_RATE, `${spec.file} must be 44100 Hz`);
    assert.equal(buf.readUInt16LE(34), 16, `${spec.file} must be 16-bit`);
    assert.equal(buf.toString('ascii', 36, 40), 'data', `${spec.file} missing data chunk`);

    const dataBytes = buf.readUInt32LE(40);
    assert.equal(44 + dataBytes, buf.length, `${spec.file} data size mismatch`);
    const numSamples = dataBytes / 2;
    const durationSec = numSamples / SAMPLE_RATE;
    assert.ok(
      durationSec >= spec.minDurationSec && durationSec <= spec.maxDurationSec,
      `${spec.file} duration ${durationSec.toFixed(3)}s outside [${spec.minDurationSec}, ${spec.maxDurationSec}]`,
    );

    const samples = new Float64Array(numSamples);
    let peak = 0;
    let sum = 0;
    let sumSq = 0;
    let edgeMax = 0;
    for (let i = 0; i < numSamples; i++) {
      const sample = buf.readInt16LE(44 + i * 2) / 32768;
      samples[i] = sample;
      const abs = Math.abs(sample);
      if (abs > peak) peak = abs;
      sum += sample;
      sumSq += sample * sample;
      if (i < 12 || i >= numSamples - 12) {
        if (abs > edgeMax) edgeMax = abs;
      }
    }
    const rms = Math.sqrt(sumSq / numSamples);
    const dcOffset = sum / numSamples;
    peaks.set(spec.file, peak);
    waveforms.set(spec.file, samples);

    assert.ok(peak >= spec.minPeak, `${spec.file} peak too quiet (${peak.toFixed(3)} < ${spec.minPeak})`);
    assert.ok(peak <= 0.96, `${spec.file} peak too hot (${peak.toFixed(3)} > 0.96)`);
    assert.ok(rms >= spec.minRms, `${spec.file} RMS too quiet (${rms.toFixed(4)} < ${spec.minRms})`);
    assert.ok(Math.abs(dcOffset) < 0.002, `${spec.file} DC offset too high (${dcOffset})`);
    assert.ok(edgeMax <= 0.01, `${spec.file} edge click detected (${edgeMax.toFixed(5)} > 0.01)`);
  }

  assert.ok(
    totalBytes <= AUDIO_BUDGET_SAFE_MAX_BYTES,
    `Total audio WAV bytes (${totalBytes}) exceed safe budget (${AUDIO_BUDGET_SAFE_MAX_BYTES})`,
  );

  // Perceptual loudness ordering: subtle UI select < normal card play < trump slam
  const selectPeak = peaks.get('select.wav') ?? 0;
  const playPeak = peaks.get('play.wav') ?? 0;
  const slamPeak = peaks.get('trump-slam.wav') ?? 0;
  assert.ok(selectPeak < playPeak, `select (${selectPeak}) should be softer than play (${playPeak})`);
  assert.ok(playPeak < slamPeak, `play (${playPeak}) should be softer than trump-slam (${slamPeak})`);

  // Spectral balance & envelope anti-regression checks
  const shuffleSamples = waveforms.get('shuffle.wav')!;
  const shuffleBands = measureBandShares(shuffleSamples);
  assert.ok(shuffleBands.sub300 < 0.35, `shuffle.wav <300Hz too boomy: ${(shuffleBands.sub300 * 100).toFixed(1)}%`);
  assert.ok(
    shuffleBands.mid300to2500 >= 0.4,
    `shuffle.wav 300-2500Hz too hollow: ${(shuffleBands.mid300to2500 * 100).toFixed(1)}%`,
  );
  assert.ok(
    shuffleBands.above3200 <= 0.35,
    `shuffle.wav >3200Hz too shrill: ${(shuffleBands.above3200 * 100).toFixed(1)}%`,
  );
  const rifflePeak = windowPeak(shuffleSamples, 0.07, 0.39);
  const tailTapPeak = windowPeak(shuffleSamples, 0.78, 0.90);
  assert.ok(
    tailTapPeak <= rifflePeak * 1.5,
    `shuffle.wav square-up tap (${tailTapPeak.toFixed(3)}) dwarfs riffle (${rifflePeak.toFixed(3)})`,
  );

  for (const file of ['deal.wav', 'deal-2.wav', 'deal-3.wav', 'play.wav', 'play-2.wav', 'play-3.wav', 'bury.wav', 'sweep.wav']) {
    const bands = measureBandShares(waveforms.get(file)!);
    assert.ok(bands.sub300 < 0.55, `${file} <300Hz too boomy: ${(bands.sub300 * 100).toFixed(1)}%`);
    assert.ok(
      bands.mid300to3200 >= 0.35,
      `${file} 300-3200Hz too hollow: ${(bands.mid300to3200 * 100).toFixed(1)}%`,
    );
  }

  const slamBands = measureBandShares(waveforms.get('trump-slam.wav')!);
  assert.ok(slamBands.sub300 < 0.65, `trump-slam.wav <300Hz too boomy: ${(slamBands.sub300 * 100).toFixed(1)}%`);
  assert.ok(
    slamBands.mid300to3200 >= 0.28,
    `trump-slam.wav 300-3200Hz too hollow: ${(slamBands.mid300to3200 * 100).toFixed(1)}%`,
  );

  for (const file of ['pass.wav', 'pass-2.wav']) {
    const bands = measureBandShares(waveforms.get(file)!);
    assert.ok(
      bands.above300 >= 0.1,
      `${file} lacks audible >300Hz knuckle clarity: ${(bands.above300 * 100).toFixed(1)}%`,
    );
  }
});

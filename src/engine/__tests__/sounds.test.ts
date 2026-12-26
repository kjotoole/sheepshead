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
    assert.equal(buf.readUInt32LE(24), 44100, `${spec.file} must be 44100 Hz`);
    assert.equal(buf.readUInt16LE(34), 16, `${spec.file} must be 16-bit`);
    assert.equal(buf.toString('ascii', 36, 40), 'data', `${spec.file} missing data chunk`);

    const dataBytes = buf.readUInt32LE(40);
    assert.equal(44 + dataBytes, buf.length, `${spec.file} data size mismatch`);
    const numSamples = dataBytes / 2;
    const durationSec = numSamples / 44100;
    assert.ok(
      durationSec >= spec.minDurationSec && durationSec <= spec.maxDurationSec,
      `${spec.file} duration ${durationSec.toFixed(3)}s outside [${spec.minDurationSec}, ${spec.maxDurationSec}]`,
    );

    let peak = 0;
    let sum = 0;
    let sumSq = 0;
    let edgeMax = 0;
    for (let i = 0; i < numSamples; i++) {
      const sample = buf.readInt16LE(44 + i * 2) / 32768;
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
});

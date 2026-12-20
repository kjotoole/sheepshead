import assert from 'node:assert/strict';
import test from 'node:test';

// Minimal Node fs/path/process ambient types without requiring @types/node
declare const process: { cwd(): string };
declare function require(name: string): {
  existsSync(p: string): boolean;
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

const EXPECTED_SOUNDS: { file: string; minDurationSec: number; maxDurationSec: number }[] = [
  { file: 'shuffle.wav', minDurationSec: 0.7, maxDurationSec: 1.2 },
  { file: 'deal.wav', minDurationSec: 0.1, maxDurationSec: 0.25 },
  { file: 'play.wav', minDurationSec: 0.1, maxDurationSec: 0.25 },
  { file: 'trump-slam.wav', minDurationSec: 0.15, maxDurationSec: 0.35 },
  { file: 'bury.wav', minDurationSec: 0.2, maxDurationSec: 0.4 },
  { file: 'select.wav', minDurationSec: 0.05, maxDurationSec: 0.15 },
  { file: 'sweep.wav', minDurationSec: 0.22, maxDurationSec: 0.45 },
  { file: 'pass.wav', minDurationSec: 0.1, maxDurationSec: 0.28 },
  { file: 'hand-win.wav', minDurationSec: 0.4, maxDurationSec: 0.8 },
  { file: 'hand-lose.wav', minDurationSec: 0.3, maxDurationSec: 0.7 },
];

test('all 10 card foley WAV assets exist with valid 44.1kHz 16-bit PCM headers and non-silent signal', () => {
  for (const spec of EXPECTED_SOUNDS) {
    const filePath = path.resolve(process.cwd(), 'assets', 'sounds', spec.file);
    assert.ok(fs.existsSync(filePath), `Missing sound asset: ${spec.file}`);

    const buf = fs.readFileSync(filePath);
    assert.ok(buf.length > 44, `${spec.file} too small`);
    assert.equal(buf.toString('ascii', 0, 4), 'RIFF', `${spec.file} missing RIFF header`);
    assert.equal(buf.toString('ascii', 8, 12), 'WAVE', `${spec.file} missing WAVE header`);
    assert.equal(buf.readUInt16LE(20), 1, `${spec.file} must be PCM`);
    assert.equal(buf.readUInt16LE(22), 1, `${spec.file} must be mono`);
    assert.equal(buf.readUInt32LE(24), 44100, `${spec.file} must be 44100 Hz`);
    assert.equal(buf.readUInt16LE(34), 16, `${spec.file} must be 16-bit`);

    const dataBytes = buf.readUInt32LE(40);
    const numSamples = dataBytes / 2;
    const durationSec = numSamples / 44100;
    assert.ok(
      durationSec >= spec.minDurationSec && durationSec <= spec.maxDurationSec,
      `${spec.file} duration ${durationSec.toFixed(3)}s outside [${spec.minDurationSec}, ${spec.maxDurationSec}]`,
    );

    // Ensure signal is actually audible (non-silent)
    let peak = 0;
    for (let i = 0; i < numSamples; i++) {
      const sample = Math.abs(buf.readInt16LE(44 + i * 2));
      if (sample > peak) peak = sample;
    }
    assert.ok(peak > 12000, `${spec.file} peak amplitude too quiet (${peak})`);
  }
});

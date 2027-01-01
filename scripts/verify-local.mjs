import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const isFull = process.argv.includes('--full');
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWin = process.platform === 'win32';
const npmBin = isWin ? 'npm.cmd' : 'npm';
const npxBin = isWin ? 'npx.cmd' : 'npx';
const exportDir = path.join(rootDir, '.android-export-check');
const iosExportDir = path.join(rootDir, '.ios-export-check');

const env = {
  ...process.env,
  CI: '1',
  EXPO_NO_TELEMETRY: '1',
};

function runStep(label, cmd, args) {
  console.log(`\n==> ${label}`);
  const res = spawnSync(cmd, args, {
    cwd: rootDir,
    stdio: 'inherit',
    env,
    shell: isWin,
  });
  if (res.status !== 0) {
    console.error(`\n[verify-local] FAILED at: ${label}`);
    process.exit(res.status ?? 1);
  }
}

try {
  runStep('TypeScript typecheck', npmBin, ['run', 'typecheck']);
  runStep('ESLint', npxBin, ['eslint', '.']);
  runStep('Unused code & dependencies (knip)', npmBin, ['run', 'check:unused']);
  runStep('Engine unit tests', npmBin, ['test']);
  runStep('Server & API compatibility tests', npmBin, ['run', 'test:server']);
  runStep('Security helper unit tests', npmBin, ['run', 'test:security']);
  runStep('Perf helper unit tests', npmBin, ['run', 'test:perf']);
  runStep('CI validator unit tests', npmBin, ['run', 'test:ci-scripts']);
  runStep('WCAG validator unit tests', npmBin, ['run', 'test:wcag:unit']);
  runStep('Markup validator unit tests', npmBin, ['run', 'test:markup']);
  runStep('WCAG design-token & color-consistency check', npmBin, ['run', 'test:wcag:tokens']);
  runStep('Headless game simulation', npmBin, ['run', 'simulate']);
  runStep('Online multiplayer latency & disconnect simulation', npmBin, ['run', 'simulate:online']);
  runStep('Android project config validation', npmBin, ['run', 'validate:android']);
  runStep('Maestro cross-platform flow validation', npmBin, ['run', 'validate:maestro']);
  runStep('Offline supply-chain security check', npmBin, ['run', 'security:check:offline']);
  runStep('Web SPA export', npmBin, ['run', 'build:web']);
  runStep('HTML & CSS validation (source & built dist)', npmBin, ['run', 'validate:markup', '--', '--require-dist']);

  if (isFull) {
    runStep('Playwright E2E tests', npmBin, ['run', 'test:e2e']);
    runStep('WCAG 2.2 AA browser audit (axe-core)', npmBin, ['run', 'test:wcag:web']);
    runStep('Quick performance suite', npmBin, ['run', 'perf:quick']);
    runStep('Android JS bundle export check', npxBin, [
      'expo',
      'export',
      '--platform',
      'android',
      '--output-dir',
      '.android-export-check',
    ]);
    runStep('iOS JS bundle export check', npxBin, [
      'expo',
      'export',
      '--platform',
      'ios',
      '--output-dir',
      '.ios-export-check',
    ]);
  }

  console.log(`\n[verify-local] All ${isFull ? 'full' : 'standard'} checks passed.`);
} finally {
  if (fs.existsSync(exportDir)) {
    fs.rmSync(exportDir, { recursive: true, force: true });
  }
  if (fs.existsSync(iosExportDir)) {
    fs.rmSync(iosExportDir, { recursive: true, force: true });
  }
}

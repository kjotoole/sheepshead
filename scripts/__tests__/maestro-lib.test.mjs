import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  APP_ID_RE,
  DEFAULT_CI_TEST_APP_ID,
  buildMaestroTestArgs,
  checkLocalToolchain,
  resolveMaestroAppId,
  validateMaestroFlows,
} from '../maestro-lib.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

describe('DEFAULT_CI_TEST_APP_ID', () => {
  it('is a valid reverse-DNS test-only identifier', () => {
    assert.match(DEFAULT_CI_TEST_APP_ID, APP_ID_RE);
    assert.equal(DEFAULT_CI_TEST_APP_ID, 'com.example.sheepshead.e2e');
  });
});

describe('validateMaestroFlows', () => {
  it('accepts valid cross-platform parameterized flows with persistence and gameplay checks', () => {
    const result = validateMaestroFlows([
      {
        file: '.maestro/01-lobby.yml',
        content: [
          'appId: ${APP_ID}',
          '---',
          '- launchApp:',
          '    clearState: true',
          '- assertVisible:',
          '    id: "play-felt-oval"',
          '- assertVisible:',
          '    id: "play-hand-fan"',
          '- assertNotVisible: "UNEXPECTED ERROR"',
          '- launchApp:',
          '    clearState: false',
          '- tapOn: "Play"',
        ].join('\n'),
      },
    ]);
    assert.deepEqual(result, { ok: true, errors: [] });
  });

  it('rejects empty flow list', () => {
    const result = validateMaestroFlows([]);
    assert.equal(result.ok, false);
    assert.match(result.errors[0], /No Maestro flow files/i);
  });

  it('rejects hardcoded appId instead of ${APP_ID}', () => {
    const result = validateMaestroFlows([
      {
        file: '.maestro/bad.yml',
        content: [
          'appId: dev.otoole.sheepshead',
          '---',
          '- launchApp:',
          '    clearState: false',
          '- assertVisible:',
          '    id: "play-felt-oval"',
          '- assertVisible:',
          '    id: "play-hand-fan"',
          '- assertNotVisible: "UNEXPECTED ERROR"',
        ].join('\n'),
      },
    ]);
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), /appId: \$\{APP_ID\}/);
  });

  it('rejects Android-only bare "- back" commands', () => {
    const result = validateMaestroFlows([
      {
        file: '.maestro/back.yml',
        content: [
          'appId: ${APP_ID}',
          '---',
          '- launchApp:',
          '    clearState: false',
          '- back',
          '- assertVisible:',
          '    id: "play-felt-oval"',
          '- assertVisible:',
          '    id: "play-hand-fan"',
          '- assertNotVisible: "UNEXPECTED ERROR"',
        ].join('\n'),
      },
    ]);
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), /Android-only "- back"/);
  });

  it('rejects slow optional "Close app" taps inside flows', () => {
    const result = validateMaestroFlows([
      {
        file: '.maestro/slow.yml',
        content: [
          'appId: ${APP_ID}',
          '---',
          '- launchApp:',
          '    clearState: true',
          '- tapOn:',
          '    text: "Close app"',
          '    optional: true',
          '- launchApp:',
          '    clearState: false',
          '- assertVisible:',
          '    id: "play-felt-oval"',
          '- assertVisible:',
          '    id: "play-hand-fan"',
          '- assertNotVisible: "UNEXPECTED ERROR"',
        ].join('\n'),
      },
    ]);
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), /slow optional "Close app"/i);

    const inlineResult = validateMaestroFlows([
      {
        file: '.maestro/slow-inline.yml',
        content: [
          'appId: ${APP_ID}',
          '---',
          '- launchApp:',
          '    clearState: false',
          '- tapOn: "Close app"',
          '- assertVisible:',
          '    id: "play-felt-oval"',
          '- assertVisible:',
          '    id: "play-hand-fan"',
          '- assertNotVisible: "UNEXPECTED ERROR"',
        ].join('\n'),
      },
    ]);
    assert.equal(inlineResult.ok, false);
    assert.match(inlineResult.errors.join('\n'), /slow optional "Close app"/i);
  });

  it('rejects flows missing separator, launchApp, error guard, persistence, or gameplay checks', () => {
    const result = validateMaestroFlows([
      {
        file: '.maestro/incomplete.yml',
        content: 'appId: ${APP_ID}\n- tapOn: "Play"\n',
      },
    ]);
    assert.equal(result.ok, false);
    const joined = result.errors.join('\n');
    assert.match(joined, /missing "---"/);
    assert.match(joined, /missing "- launchApp"/);
    assert.match(joined, /UNEXPECTED ERROR/);
    assert.match(joined, /clearState: false/);
    assert.match(joined, /play-hand-fan/);
  });

  it('passes against the real .maestro/*.yml files in this repository', () => {
    const dir = path.join(ROOT_DIR, '.maestro');
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
      .sort()
      .map((f) => ({
        file: `.maestro/${f}`,
        content: fs.readFileSync(path.join(dir, f), 'utf8'),
      }));
    const result = validateMaestroFlows(files);
    assert.equal(result.ok, true, result.errors.join('\n'));
    assert.ok(files.length >= 3, 'Expected at least 3 cross-platform Maestro flows');
  });
});

describe('resolveMaestroAppId', () => {
  const appJson = {
    expo: {
      android: { package: 'com.example.android' },
      ios: { bundleIdentifier: 'com.example.ios' },
    },
  };

  it('prefers MAESTRO_APP_ID, then platform secret env, then app.json fallback', () => {
    assert.equal(
      resolveMaestroAppId({
        platform: 'android',
        env: { MAESTRO_APP_ID: 'org.override.app', ANDROID_APP_ID: 'org.secret.android' },
        appJson,
      }),
      'org.override.app',
    );
    assert.equal(
      resolveMaestroAppId({
        platform: 'android',
        env: { ANDROID_APP_ID: 'org.secret.android' },
        appJson,
      }),
      'org.secret.android',
    );
    assert.equal(
      resolveMaestroAppId({
        platform: 'ios',
        env: { IOS_APP_ID: 'org.secret.ios' },
        appJson,
      }),
      'org.secret.ios',
    );
    assert.equal(resolveMaestroAppId({ platform: 'android', appJson }), 'com.example.android');
    assert.equal(resolveMaestroAppId({ platform: 'ios', appJson }), 'com.example.ios');
  });

  it('rejects unsupported platforms, missing appIds, and invalid formats', () => {
    assert.throws(() => resolveMaestroAppId({ platform: 'web', appJson }), /Unsupported/);
    assert.throws(() => resolveMaestroAppId({ platform: 'android', appJson: {} }), /Missing android appId/);
    assert.throws(
      () => resolveMaestroAppId({ platform: 'ios', env: { IOS_APP_ID: 'bad id' }, appJson }),
      /Invalid ios appId/,
    );
  });
});

describe('checkLocalToolchain', () => {
  it('defers iOS runs to GitHub Actions on non-macOS hosts', () => {
    const res = checkLocalToolchain({
      platform: 'ios',
      hostPlatform: 'win32',
      env: {},
      hasCommand: () => true,
    });
    assert.equal(res.canRun, false);
    assert.equal(res.deferredToCi, true);
    assert.match(res.reason, /maestro-ios-ci/);
  });

  it('checks macOS iOS prerequisites when hostPlatform is darwin', () => {
    const ready = checkLocalToolchain({
      platform: 'ios',
      hostPlatform: 'darwin',
      env: {},
      hasCommand: () => true,
    });
    assert.equal(ready.canRun, true);
    assert.equal(ready.deferredToCi, false);

    const missing = checkLocalToolchain({
      platform: 'ios',
      hostPlatform: 'darwin',
      env: {},
      hasCommand: (cmd) => cmd !== 'pod' && cmd !== 'maestro',
    });
    assert.equal(missing.canRun, false);
    assert.deepEqual(missing.missing, ['pod', 'maestro']);
  });

  it('checks Android prerequisites and SDK env var', () => {
    const ready = checkLocalToolchain({
      platform: 'android',
      hostPlatform: 'win32',
      env: { ANDROID_HOME: 'C:\\Android\\Sdk' },
      hasCommand: () => true,
    });
    assert.equal(ready.canRun, true);

    const missing = checkLocalToolchain({
      platform: 'android',
      hostPlatform: 'linux',
      env: {},
      hasCommand: (cmd) => cmd === 'java',
    });
    assert.equal(missing.canRun, false);
    assert.equal(missing.deferredToCi, false);
    assert.deepEqual(missing.missing, ['adb', 'maestro', 'ANDROID_HOME/ANDROID_SDK_ROOT']);
  });

  it('rejects unsupported platform', () => {
    const res = checkLocalToolchain({ platform: 'windows', hostPlatform: 'win32' });
    assert.equal(res.canRun, false);
    assert.equal(res.deferredToCi, false);
  });
});

describe('buildMaestroTestArgs', () => {
  it('constructs parameterized maestro test invocation', () => {
    assert.deepEqual(
      buildMaestroTestArgs({
        appId: 'com.example.app',
        flowFiles: ['.maestro/01.yml', '.maestro/02.yml'],
      }),
      ['test', '-e', 'APP_ID=com.example.app', '.maestro/01.yml', '.maestro/02.yml'],
    );
  });

  it('rejects invalid appId or empty flow list', () => {
    assert.throws(() => buildMaestroTestArgs({ appId: '', flowFiles: ['.maestro/01.yml'] }), /Invalid appId/);
    assert.throws(() => buildMaestroTestArgs({ appId: 'com.example.app', flowFiles: [] }), /At least one/);
  });
});

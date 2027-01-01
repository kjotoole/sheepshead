// Pure ESM helpers for cross-platform Maestro flow validation and runner orchestration.

export const APP_ID_RE = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_-]+)+$/;
export const DEFAULT_CI_TEST_APP_ID = 'com.example.sheepshead.e2e';

const APP_ID_HEADER_RE = /^appId:\s*\$\{APP_ID\}\s*$/m;
const BARE_BACK_RE = /^\s*-\s*back\s*(?:#.*)?$/m;
const LAUNCH_APP_RE = /^\s*-\s*launchApp\b/m;
const UNEXPECTED_ERROR_GUARD_RE = /assertNotVisible:\s*["']?UNEXPECTED ERROR["']?/;
const SLOW_CLOSE_APP_TAP_RE = /-\s*tapOn:\s*(?:\n\s+text:\s*)?["']Close app["']/m;
const CLEAR_STATE_FALSE_RE = /clearState:\s*false\b/;
const GAMEPLAY_HAND_FAN_RE = /id:\s*["']?play-hand-fan["']?/;
const GAMEPLAY_FELT_OVAL_RE = /id:\s*["']?play-felt-oval["']?/;

/**
 * Validate Maestro flow files for cross-platform Android + iOS compatibility,
 * speed hygiene, effectiveness coverage, and parameterized appId usage.
 * @param {Array<{ file: string, content: string }>} flows
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validateMaestroFlows(flows) {
  const errors = [];

  if (!Array.isArray(flows) || flows.length === 0) {
    return {
      ok: false,
      errors: ['No Maestro flow files found in .maestro/*.yml.'],
    };
  }

  let hasUnexpectedErrorGuard = false;
  let hasColdRelaunchPersistenceCheck = false;
  let hasGameplayTableCheck = false;

  for (const flow of flows) {
    const file = flow?.file || '<unknown>';
    const content = typeof flow?.content === 'string' ? flow.content : '';
    const normalized = content.replace(/\r\n/g, '\n');
    const lines = normalized.split('\n');
    const firstNonEmpty = lines.find((line) => line.trim().length > 0)?.trim() ?? '';

    if (!/^appId:\s*\$\{APP_ID\}$/.test(firstNonEmpty) || !APP_ID_HEADER_RE.test(normalized)) {
      errors.push(
        `${file}: first non-empty line must be "appId: \${APP_ID}" (do not hardcode appId; inject via -e APP_ID=...).`,
      );
    }

    if (!/^---\s*$/m.test(normalized)) {
      errors.push(`${file}: missing "---" Maestro document separator.`);
    }

    if (!LAUNCH_APP_RE.test(normalized)) {
      errors.push(`${file}: missing "- launchApp" step.`);
    }

    if (BARE_BACK_RE.test(normalized)) {
      errors.push(
        `${file}: contains Android-only "- back" command which breaks iPhone (iOS) Simulator runs; use in-app navigation buttons instead.`,
      );
    }

    if (SLOW_CLOSE_APP_TAP_RE.test(normalized)) {
      errors.push(
        `${file}: contains slow optional "Close app" tap; suppress Android ANR dialogs via adb setup instead of stalling every flow.`,
      );
    }

    if (UNEXPECTED_ERROR_GUARD_RE.test(normalized)) {
      hasUnexpectedErrorGuard = true;
    }

    if (CLEAR_STATE_FALSE_RE.test(normalized)) {
      hasColdRelaunchPersistenceCheck = true;
    }

    if (GAMEPLAY_HAND_FAN_RE.test(normalized) && GAMEPLAY_FELT_OVAL_RE.test(normalized)) {
      hasGameplayTableCheck = true;
    }
  }

  if (!hasUnexpectedErrorGuard) {
    errors.push(
      'At least one Maestro flow must include assertNotVisible: "UNEXPECTED ERROR".',
    );
  }

  if (!hasColdRelaunchPersistenceCheck) {
    errors.push(
      'At least one Maestro flow must verify persistence across a cold relaunch (clearState: false).',
    );
  }

  if (!hasGameplayTableCheck) {
    errors.push(
      'At least one Maestro flow must assert live gameplay table rendering (play-hand-fan and play-felt-oval).',
    );
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Resolve the target native appId for Android or iOS, preferring environment
 * overrides (e.g. GitHub Actions secrets) and validating reverse-DNS format.
 * @param {{ platform: string, env?: Record<string, string | undefined>, appJson?: object }} opts
 * @returns {string}
 */
export function resolveMaestroAppId({ platform, env = {}, appJson = {} }) {
  if (platform !== 'android' && platform !== 'ios') {
    throw new Error(`Unsupported Maestro platform "${platform}" (expected "android" or "ios").`);
  }

  const override =
    (env.MAESTRO_APP_ID || '').trim() ||
    (platform === 'android' ? (env.ANDROID_APP_ID || '').trim() : (env.IOS_APP_ID || '').trim());

  const fallback =
    platform === 'android'
      ? String(appJson?.expo?.android?.package ?? '').trim()
      : String(appJson?.expo?.ios?.bundleIdentifier ?? '').trim();

  const resolved = override || fallback;
  if (!resolved) {
    throw new Error(
      `Missing ${platform} appId. Set ${platform === 'android' ? 'ANDROID_APP_ID' : 'IOS_APP_ID'} (or MAESTRO_APP_ID) or configure app.json.`,
    );
  }
  if (!APP_ID_RE.test(resolved)) {
    throw new Error(`Invalid ${platform} appId "${resolved}". Expected reverse-DNS format (e.g. com.example.app).`);
  }
  return resolved;
}

/**
 * Check whether the current host has the required toolchain to build & run
 * Maestro native E2E tests for the requested platform.
 * @param {{ platform: string, hostPlatform?: string, env?: Record<string, string | undefined>, hasCommand?: (cmd: string) => boolean }} opts
 * @returns {{ canRun: boolean, deferredToCi: boolean, missing: string[], reason: string }}
 */
export function checkLocalToolchain({
  platform,
  hostPlatform = process.platform,
  env = process.env,
  hasCommand = () => false,
}) {
  if (platform !== 'android' && platform !== 'ios') {
    return {
      canRun: false,
      deferredToCi: false,
      missing: [`platform=${platform}`],
      reason: `Unsupported platform "${platform}". Expected "android" or "ios".`,
    };
  }

  if (platform === 'ios' && hostPlatform !== 'darwin') {
    return {
      canRun: false,
      deferredToCi: true,
      missing: ['macOS + Xcode (deferred to GitHub Actions maestro-ios-ci)'],
      reason:
        `iPhone (iOS) Simulator builds require macOS + Xcode (current host: ${hostPlatform}). ` +
        'Run locally only on macOS, or rely on GitHub Actions job "maestro-ios-ci" (macos-latest).',
    };
  }

  const missing = [];
  if (platform === 'android') {
    for (const cmd of ['java', 'adb', 'maestro']) {
      if (!hasCommand(cmd)) missing.push(cmd);
    }
    const sdkPath = (env.ANDROID_HOME || env.ANDROID_SDK_ROOT || '').trim();
    if (!sdkPath) {
      missing.push('ANDROID_HOME/ANDROID_SDK_ROOT');
    }
    if (missing.length > 0) {
      return {
        canRun: false,
        deferredToCi: false,
        missing,
        reason:
          `Missing local Android Maestro prerequisites: ${missing.join(', ')}. ` +
          'Install JDK 17+, Android SDK/emulator, and Maestro CLI — or rely on GitHub Actions job "maestro-android-ci".',
      };
    }
    return {
      canRun: true,
      deferredToCi: false,
      missing: [],
      reason: 'Android local Maestro toolchain is ready.',
    };
  }

  for (const cmd of ['xcodebuild', 'xcrun', 'pod', 'maestro']) {
    if (!hasCommand(cmd)) missing.push(cmd);
  }
  if (missing.length > 0) {
    return {
      canRun: false,
      deferredToCi: false,
      missing,
      reason:
        `Missing local iOS Maestro prerequisites: ${missing.join(', ')}. ` +
        'Install Xcode Command Line Tools, CocoaPods, and Maestro CLI — or rely on GitHub Actions job "maestro-ios-ci".',
    };
  }
  return {
    canRun: true,
    deferredToCi: false,
    missing: [],
    reason: 'iOS local Maestro toolchain is ready.',
  };
}

/**
 * Build CLI arguments for invoking Maestro with parameterized APP_ID.
 * @param {{ flowFiles: string[], appId: string }} opts
 * @returns {string[]}
 */
export function buildMaestroTestArgs({ flowFiles, appId }) {
  if (!appId || !APP_ID_RE.test(appId)) {
    throw new Error(`Invalid appId "${appId ?? ''}" for Maestro CLI invocation.`);
  }
  if (!Array.isArray(flowFiles) || flowFiles.length === 0) {
    throw new Error('At least one Maestro flow file is required.');
  }
  return ['test', '-e', `APP_ID=${appId}`, ...flowFiles];
}

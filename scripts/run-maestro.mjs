#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildMaestroTestArgs,
  checkLocalToolchain,
  resolveMaestroAppId,
  validateMaestroFlows,
} from './maestro-lib.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAESTRO_DIR = path.join(ROOT_DIR, '.maestro');
const IS_WIN = process.platform === 'win32';
const NPX_BIN = IS_WIN ? 'npx.cmd' : 'npx';

function parseArgs(argv) {
  let validateOnly = false;
  let strict = false;
  let keepNative = false;
  let platform = '';
  let apkPath = '';
  let appPath = '';

  for (const arg of argv) {
    if (arg === '--validate-only') validateOnly = true;
    else if (arg === '--strict') strict = true;
    else if (arg === '--keep-native') keepNative = true;
    else if (arg.startsWith('--platform=')) platform = arg.slice('--platform='.length).trim().toLowerCase();
    else if (arg.startsWith('--apk=')) apkPath = arg.slice('--apk='.length).trim();
    else if (arg.startsWith('--app=')) appPath = arg.slice('--app='.length).trim();
  }

  return { validateOnly, strict, keepNative, platform, apkPath, appPath };
}

function loadMaestroFlows() {
  if (!fs.existsSync(MAESTRO_DIR)) return [];
  const entries = fs
    .readdirSync(MAESTRO_DIR)
    .filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'))
    .sort();
  return entries.map((name) => ({
    file: `.maestro/${name}`,
    absPath: path.join(MAESTRO_DIR, name),
    content: fs.readFileSync(path.join(MAESTRO_DIR, name), 'utf8'),
  }));
}

function hasCommand(cmd) {
  const pathEnv = process.env.PATH || process.env.Path || '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const exts = IS_WIN
    ? (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
    : [''];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, IS_WIN && !cmd.toLowerCase().endsWith(ext.toLowerCase()) ? `${cmd}${ext}` : cmd);
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return true;
        }
      } catch {
        // Ignore unreadable PATH directories
      }
    }
  }
  return false;
}

function runChecked(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    env: {
      ...process.env,
      CI: '1',
      EXPO_NO_TELEMETRY: '1',
      ...(opts.env || {}),
    },
    shell: IS_WIN && opts.shell !== false,
    ...opts,
  });
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status ?? 'signal'}): ${cmd} ${args.join(' ')}`);
  }
}

function findIosSimulatorUdid() {
  const res = spawnSync('xcrun', ['simctl', 'list', 'devices', 'available', '-j'], {
    encoding: 'utf8',
  });
  if (res.status !== 0) {
    throw new Error('Failed to list available iOS simulators via xcrun simctl.');
  }
  const data = JSON.parse(res.stdout || '{}');
  const devicesByRuntime = data.devices || {};
  const runtimes = Object.keys(devicesByRuntime)
    .filter((rt) => rt.includes('iOS'))
    .sort()
    .reverse();

  for (const rt of runtimes) {
    const devices = devicesByRuntime[rt] || [];
    const booted = devices.find((d) => d.state === 'Booted' && /iPhone/i.test(d.name));
    if (booted) return booted.udid;
    const anyIphone = devices.find((d) => d.isAvailable !== false && /iPhone/i.test(d.name));
    if (anyIphone) return anyIphone.udid;
  }
  throw new Error('No available iPhone Simulator found.');
}

function findBuiltIosApp(derivedDataDir) {
  const productsDir = path.join(derivedDataDir, 'Build', 'Products', 'Release-iphonesimulator');
  if (!fs.existsSync(productsDir)) {
    throw new Error(`Built iOS Simulator products directory not found: ${productsDir}`);
  }
  const entry = fs.readdirSync(productsDir).find((name) => name.endsWith('.app'));
  if (!entry) {
    throw new Error(`No .app bundle found in ${productsDir}`);
  }
  return path.join(productsDir, entry);
}

function runAndroid({ appId, flowFiles, apkPath, keepNative }) {
  const androidDir = path.join(ROOT_DIR, 'android');
  const existedBefore = fs.existsSync(androidDir);
  let targetApk = apkPath ? path.resolve(ROOT_DIR, apkPath) : '';

  try {
    if (!targetApk) {
      console.log('[maestro] Running Expo prebuild for Android...');
      runChecked(NPX_BIN, ['expo', 'prebuild', '--platform', 'android', '--clean'], {
        env: { ANDROID_APP_ID: appId },
      });
      const gradlew = IS_WIN ? path.join(androidDir, 'gradlew.bat') : path.join(androidDir, 'gradlew');
      console.log('[maestro] Building x86_64 release APK via Gradle...');
      runChecked(
        gradlew,
        ['assembleRelease', '-PreactNativeArchitectures=x86_64', '--no-daemon'],
        { cwd: androidDir },
      );
      targetApk = path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
    }

    if (!fs.existsSync(targetApk)) {
      throw new Error(`Android APK not found: ${targetApk}`);
    }

    console.log(`[maestro] Installing APK: ${targetApk}`);
    runChecked('adb', ['install', '-r', targetApk], { shell: false });

    const maestroArgs = buildMaestroTestArgs({ flowFiles, appId });
    console.log(`[maestro] Running ${flowFiles.length} flow(s) on Android...`);
    runChecked('maestro', maestroArgs, { shell: IS_WIN });
  } finally {
    if (!apkPath && !keepNative && !existedBefore && fs.existsSync(androidDir)) {
      fs.rmSync(androidDir, { recursive: true, force: true });
    }
  }
}

function runIos({ appId, flowFiles, appPath, keepNative }) {
  const iosDir = path.join(ROOT_DIR, 'ios');
  const existedBefore = fs.existsSync(iosDir);
  let targetApp = appPath ? path.resolve(ROOT_DIR, appPath) : '';

  try {
    if (!targetApp) {
      console.log('[maestro] Running Expo prebuild for iOS...');
      runChecked(NPX_BIN, ['expo', 'prebuild', '--platform', 'ios', '--clean', '--no-install'], {
        env: { IOS_APP_ID: appId },
      });
      console.log('[maestro] Installing CocoaPods dependencies...');
      runChecked('pod', ['install'], { cwd: iosDir, shell: false });

      const workspace = fs.readdirSync(iosDir).find((name) => name.endsWith('.xcworkspace'));
      if (!workspace) {
        throw new Error(`No .xcworkspace found in ${iosDir}`);
      }
      const scheme = workspace.replace(/\.xcworkspace$/, '');
      const derivedDataDir = path.join(iosDir, 'build');
      console.log(`[maestro] Building Release Simulator app for scheme "${scheme}"...`);
      runChecked(
        'xcodebuild',
        [
          '-workspace',
          workspace,
          '-scheme',
          scheme,
          '-configuration',
          'Release',
          '-sdk',
          'iphonesimulator',
          '-destination',
          'generic/platform=iOS Simulator',
          '-derivedDataPath',
          derivedDataDir,
          'CODE_SIGNING_ALLOWED=NO',
          'CODE_SIGNING_REQUIRED=NO',
        ],
        { cwd: iosDir, shell: false },
      );
      targetApp = findBuiltIosApp(derivedDataDir);
    }

    if (!fs.existsSync(targetApp)) {
      throw new Error(`iOS Simulator .app not found: ${targetApp}`);
    }

    const udid = findIosSimulatorUdid();
    console.log(`[maestro] Booting iPhone Simulator ${udid}...`);
    spawnSync('xcrun', ['simctl', 'boot', udid], { stdio: 'ignore' });
    runChecked('xcrun', ['simctl', 'bootstatus', udid, '-b'], { shell: false });
    console.log(`[maestro] Installing app bundle: ${targetApp}`);
    runChecked('xcrun', ['simctl', 'install', udid, targetApp], { shell: false });

    const maestroArgs = buildMaestroTestArgs({ flowFiles, appId });
    console.log(`[maestro] Running ${flowFiles.length} flow(s) on iPhone Simulator...`);
    runChecked('maestro', maestroArgs, { shell: false });
  } finally {
    if (!appPath && !keepNative && !existedBefore && fs.existsSync(iosDir)) {
      fs.rmSync(iosDir, { recursive: true, force: true });
    }
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const flows = loadMaestroFlows();
  const validation = validateMaestroFlows(flows);

  if (!validation.ok) {
    console.error('[maestro] Flow validation FAILED:');
    for (const err of validation.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log(`[maestro] Validated ${flows.length} cross-platform flow(s): ${flows.map((f) => f.file).join(', ')}`);

  if (args.validateOnly) {
    return;
  }

  const platform = args.platform || (process.platform === 'darwin' ? 'ios' : 'android');
  const check = checkLocalToolchain({
    platform,
    hostPlatform: process.platform,
    env: process.env,
    hasCommand,
  });

  if (!check.canRun) {
    if (check.deferredToCi) {
      console.log(`[maestro] DEFERRED TO CI: ${check.reason}`);
      process.exit(args.strict ? 1 : 0);
    }
    console.error(`[maestro] ${check.reason}`);
    process.exit(1);
  }

  const appJson = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'app.json'), 'utf8'));
  const appId = resolveMaestroAppId({
    platform,
    env: process.env,
    appJson,
  });
  const flowFiles = flows.map((f) => f.file);

  if (platform === 'android') {
    runAndroid({ appId, flowFiles, apkPath: args.apkPath, keepNative: args.keepNative });
  } else {
    runIos({ appId, flowFiles, appPath: args.appPath, keepNative: args.keepNative });
  }
}

try {
  main();
} catch (err) {
  console.error(`[maestro] ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}

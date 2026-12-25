import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PROJECT_ID = 'your-gcp-project-id';
const REGION = 'us-central1';
const SERVICE_NAME = 'the-sheepshead-fold';
const IMAGE_REPO = `us-central1-docker.pkg.dev/${PROJECT_ID}/cloud-run-source-deploy/${SERVICE_NAME}`;
const PUBLIC_GOOGLE_CLIENT_ID =
  'YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com';
const PUBLIC_AUTH_API_URL =
  'https://your-service.example.run.app';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const skipVerify = args.includes('--skip-verify');
const tagArg = args.find((a) => a.startsWith('--tag='));

function defaultTag() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return [
    'release',
    `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}`,
    `${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`,
  ].join('-');
}

const rawTag = tagArg ? tagArg.slice('--tag='.length).trim() : defaultTag();
if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(rawTag)) {
  console.error(`[deploy-cloudrun] Invalid image tag: "${rawTag}"`);
  process.exit(1);
}

const image = `${IMAGE_REPO}:${rawTag}`;

function resolveGcloud() {
  const candidates = [];
  if (process.platform === 'win32') {
    if (process.env.LOCALAPPDATA) {
      candidates.push(
        path.join(
          process.env.LOCALAPPDATA,
          'Google',
          'Cloud SDK',
          'google-cloud-sdk',
          'bin',
          'gcloud.cmd',
        ),
      );
    }
    candidates.push('gcloud.cmd', 'gcloud');
  } else {
    candidates.push('gcloud');
  }

  for (const bin of candidates) {
    if (path.isAbsolute(bin)) {
      if (fs.existsSync(bin)) return bin;
      continue;
    }
    const probe = spawnSync(`"${bin}" --version`, {
      stdio: 'ignore',
      shell: process.platform === 'win32',
    });
    if (probe.status === 0) return bin;
  }
  return candidates[0];
}

function quoteWinArg(arg) {
  return /[\s,=;^&|<>()]/.test(arg) ? `"${arg.replace(/"/g, '""')}"` : arg;
}

function runStep(label, command, cmdArgs) {
  console.log(`\n[deploy-cloudrun] ${label}`);
  console.log(`  > ${command} ${cmdArgs.join(' ')}`);
  if (dryRun) return;

  const isWinCmd = process.platform === 'win32' && /\.(cmd|bat)$/i.test(command);
  const res = isWinCmd
    ? spawnSync([quoteWinArg(command), ...cmdArgs.map(quoteWinArg)].join(' '), {
        stdio: 'inherit',
        shell: true,
      })
    : spawnSync(command, cmdArgs, {
        stdio: 'inherit',
        shell: false,
      });
  if (res.error) {
    console.error(`[deploy-cloudrun] Failed to execute ${command}:`, res.error.message);
    process.exit(1);
  }
  if (res.status !== 0) {
    console.error(`[deploy-cloudrun] Step failed with exit code ${res.status}`);
    process.exit(res.status || 1);
  }
}

const gcloud = resolveGcloud();
const substitutions = [
  `_EXPO_PUBLIC_GOOGLE_CLIENT_ID=${PUBLIC_GOOGLE_CLIENT_ID}`,
  `_EXPO_PUBLIC_AUTH_API_URL=${PUBLIC_AUTH_API_URL}`,
  `_IMAGE=${image}`,
].join(',');

console.log(`[deploy-cloudrun] Target service: ${SERVICE_NAME} (${PROJECT_ID} / ${REGION})`);
console.log(`[deploy-cloudrun] Target image:   ${image}`);
if (dryRun) {
  console.log('[deploy-cloudrun] Mode:           DRY RUN (no commands will execute)');
}

runStep('1/3 Cloud Build (deploy/cloudbuild.yaml + OSV-Scanner)', gcloud, [
  'builds',
  'submit',
  '.',
  `--project=${PROJECT_ID}`,
  `--region=${REGION}`,
  '--config=deploy/cloudbuild.yaml',
  `--substitutions=${substitutions}`,
  '--quiet',
]);

runStep('2/3 Roll out Cloud Run revision', gcloud, [
  'run',
  'services',
  'update',
  SERVICE_NAME,
  `--project=${PROJECT_ID}`,
  `--region=${REGION}`,
  `--image=${image}`,
  '--quiet',
]);

if (!skipVerify) {
  runStep('3/3 Live HTTP + Playwright @smoke validation', process.execPath, [
    'scripts/verify-live.mjs',
    '--smoke',
  ]);
} else {
  console.log('\n[deploy-cloudrun] 3/3 Skipping live verification (--skip-verify).');
}

console.log(`\n[deploy-cloudrun] ${dryRun ? 'Dry run complete.' : 'Deploy complete!'}`);

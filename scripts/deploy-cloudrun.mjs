import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renderCloudRunServiceYaml } from './security-lib.mjs';

function loadLocalDeployEnv() {
  const envPath = path.join(process.cwd(), '.env.deploy.local');
  if (!fs.existsSync(envPath)) return;
  const text = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim();
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadLocalDeployEnv();

function requireEnv(name) {
  const val = (process.env[name] || '').trim();
  if (!val) {
    console.error(`[deploy-cloudrun] Missing required env var "${name}". Set it in your shell or gitignored .env.deploy.local.`);
    process.exit(1);
  }
  return val;
}

const PROJECT_ID = requireEnv('GCP_PROJECT_ID');
const REGION = (process.env.GCP_REGION || 'us-central1').trim();
const SERVICE_NAME = (process.env.CLOUD_RUN_SERVICE || 'the-sheepshead-fold').trim();
const IMAGE_REPO = (
  process.env.GCP_ARTIFACT_REPO ||
  `${REGION}-docker.pkg.dev/${PROJECT_ID}/cloud-run-source-deploy/${SERVICE_NAME}`
).trim();
const RUNTIME_SERVICE_ACCOUNT = requireEnv('GCP_RUNTIME_SERVICE_ACCOUNT');
const PUBLIC_GOOGLE_CLIENT_ID = requireEnv('EXPO_PUBLIC_GOOGLE_CLIENT_ID');
const PUBLIC_AUTH_API_URL = requireEnv('CLOUD_RUN_URL').replace(/\/+$/, '');
const ANDROID_ASSETLINKS_SHA256 = (process.env.ANDROID_ASSETLINKS_SHA256 || '').trim();
const SESSION_SECRET_NAME = requireEnv('GCP_SESSION_SECRET_NAME');
const GOOGLE_CLIENT_SECRET_NAME = requireEnv('GCP_GOOGLE_CLIENT_SECRET_NAME');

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
    const probe = spawnSync(bin, ['--version'], {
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

function runCapture(command, cmdArgs) {
  const isWinCmd = process.platform === 'win32' && /\.(cmd|bat)$/i.test(command);
  const res = isWinCmd
    ? spawnSync([quoteWinArg(command), ...cmdArgs.map(quoteWinArg)].join(' '), {
        encoding: 'utf8',
        shell: true,
      })
    : spawnSync(command, cmdArgs, {
        encoding: 'utf8',
        shell: false,
      });
  return res.status === 0 ? String(res.stdout || '').trim() : '';
}

function getGitShortSha() {
  const res = spawnSync('git', ['rev-parse', '--short=8', 'HEAD'], { encoding: 'utf8' });
  return res.status === 0 ? String(res.stdout || '').trim() : '';
}

const gcloud = resolveGcloud();
const appBuild = getGitShortSha();
const prevRevision = dryRun
  ? ''
  : runCapture(gcloud, [
      'run',
      'services',
      'describe',
      SERVICE_NAME,
      `--project=${PROJECT_ID}`,
      `--region=${REGION}`,
      '--format=value(status.latestReadyRevisionName)',
      '--quiet',
    ]);
const substitutions = [
  `_EXPO_PUBLIC_GOOGLE_CLIENT_ID=${PUBLIC_GOOGLE_CLIENT_ID}`,
  `_EXPO_PUBLIC_AUTH_API_URL=${PUBLIC_AUTH_API_URL}`,
  ...(ANDROID_ASSETLINKS_SHA256 ? [`_ANDROID_ASSETLINKS_SHA256=${ANDROID_ASSETLINKS_SHA256}`] : []),
  ...(appBuild ? [`_APP_BUILD=${appBuild}`] : []),
  `_IMAGE=${image}`,
].join(',');

console.log(`[deploy-cloudrun] Target service: ${SERVICE_NAME} (${PROJECT_ID} / ${REGION})`);
console.log(`[deploy-cloudrun] Target image:   ${image}`);
if (appBuild) {
  console.log(`[deploy-cloudrun] App build SHA:  ${appBuild}`);
}
if (prevRevision) {
  console.log(`[deploy-cloudrun] Rollback rev:   ${prevRevision}`);
}
if (dryRun) {
  console.log('[deploy-cloudrun] Mode:           DRY RUN (no commands will execute)');
}

runStep('1/3 Cloud Build (deploy/cloudbuild.yaml + OSV-Scanner + KICS)', gcloud, [
  'builds',
  'submit',
  '.',
  `--project=${PROJECT_ID}`,
  `--region=${REGION}`,
  '--config=deploy/cloudbuild.yaml',
  `--substitutions=${substitutions}`,
  '--quiet',
]);

const serviceTemplatePath = path.join(process.cwd(), 'deploy', 'service.yaml');
const renderedServiceYaml = renderCloudRunServiceYaml(
  fs.readFileSync(serviceTemplatePath, 'utf8'),
  {
    image,
    serviceAccount: RUNTIME_SERVICE_ACCOUNT,
    projectId: PROJECT_ID,
    allowedOrigins: PUBLIC_AUTH_API_URL,
    allowedRedirectUris: `${PUBLIC_AUTH_API_URL}/auth/callback,sheepshead://auth/callback`,
    googleClientId: PUBLIC_GOOGLE_CLIENT_ID,
    sessionSecretName: SESSION_SECRET_NAME,
    googleClientSecretName: GOOGLE_CLIENT_SECRET_NAME,
  },
);
const renderedTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheepshead-service-'));
const renderedServicePath = path.join(renderedTmpDir, 'service.yaml');
fs.writeFileSync(renderedServicePath, renderedServiceYaml, { encoding: 'utf8', mode: 0o600 });

try {
  runStep('2a/3 Validate Cloud Run service YAML (deploy/service.yaml)', gcloud, [
    'run',
    'services',
    'replace',
    renderedServicePath,
    `--project=${PROJECT_ID}`,
    `--region=${REGION}`,
    '--dry-run',
    '--quiet',
  ]);

  runStep('2b/3 Apply Cloud Run service YAML (deploy/service.yaml)', gcloud, [
    'run',
    'services',
    'replace',
    renderedServicePath,
    `--project=${PROJECT_ID}`,
    `--region=${REGION}`,
    '--quiet',
  ]);
} finally {
  if (fs.existsSync(renderedTmpDir)) {
    fs.rmSync(renderedTmpDir, { recursive: true, force: true });
  }
}

if (!skipVerify) {
  console.log('\n[deploy-cloudrun] 3/3 Live HTTP + Playwright @smoke validation');
  console.log(`  > ${process.execPath} scripts/verify-live.mjs --smoke`);
  if (!dryRun) {
    const verifyRes = spawnSync(process.execPath, ['scripts/verify-live.mjs', '--smoke'], {
      stdio: 'inherit',
      shell: false,
    });
    if (verifyRes.status !== 0) {
      console.error(`[deploy-cloudrun] Live validation failed (exit ${verifyRes.status ?? 1}).`);
      if (prevRevision) {
        console.error(`[deploy-cloudrun] Rolling back traffic to ${prevRevision}...`);
        runStep('Rollback traffic to previous healthy revision', gcloud, [
          'run',
          'services',
          'update-traffic',
          SERVICE_NAME,
          `--project=${PROJECT_ID}`,
          `--region=${REGION}`,
          `--to-revisions=${prevRevision}=100`,
          '--quiet',
        ]);
      }
      process.exit(verifyRes.status || 1);
    }
  }
} else {
  console.log('\n[deploy-cloudrun] 3/3 Skipping live verification (--skip-verify).');
}

console.log(`\n[deploy-cloudrun] ${dryRun ? 'Dry run complete.' : 'Deploy complete!'}`);

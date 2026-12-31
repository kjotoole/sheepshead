import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildCloudRunOriginConfig,
  extractTrafficTagTarget,
  renderCloudRunServiceYaml,
  selectActiveLiveRevision,
} from './security-lib.mjs';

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
const CUSTOM_DOMAIN_URL = (process.env.CUSTOM_DOMAIN_URL || '').trim().replace(/\/+$/, '');
const ORIGIN_CONFIG = buildCloudRunOriginConfig({
  cloudRunUrl: PUBLIC_AUTH_API_URL,
  customDomainUrl: CUSTOM_DOMAIN_URL,
});
const PRIMARY_PUBLIC_URL = ORIGIN_CONFIG.primaryOrigin;
const EXTRA_ORIGINS = ORIGIN_CONFIG.origins.filter((o) => o !== PRIMARY_PUBLIC_URL);
const DISALLOWED_CLOUD_RUN_ORIGIN =
  CUSTOM_DOMAIN_URL && PUBLIC_AUTH_API_URL !== PRIMARY_PUBLIC_URL ? PUBLIC_AUTH_API_URL : '';
const ANDROID_ASSETLINKS_SHA256 = (process.env.ANDROID_ASSETLINKS_SHA256 || '').trim();
const SESSION_SECRET_NAME = requireEnv('GCP_SESSION_SECRET_NAME');
const GOOGLE_CLIENT_SECRET_NAME = requireEnv('GCP_GOOGLE_CLIENT_SECRET_NAME');

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const skipVerify = args.includes('--skip-verify');
const skipGhChecks = args.includes('--skip-gh-checks');
const waitGh = args.includes('--wait-gh');
const tagArg = args.find((a) => a.startsWith('--tag='));
const CANDIDATE_TAG = 'candidate';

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

function getGitFullSha() {
  const res = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' });
  return res.status === 0 ? String(res.stdout || '').trim() : '';
}

function getGitStatusPorcelain() {
  const res = spawnSync('git', ['status', '--porcelain'], { encoding: 'utf8' });
  return res.status === 0 ? String(res.stdout || '').trim() : '';
}

function describeServiceJson(gcloudBin) {
  const raw = runCapture(gcloudBin, [
    'run',
    'services',
    'describe',
    SERVICE_NAME,
    `--project=${PROJECT_ID}`,
    `--region=${REGION}`,
    '--format=json',
    '--quiet',
  ]);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function removeCandidateTag(gcloudBin) {
  runStep(`Remove temporary "${CANDIDATE_TAG}" traffic tag`, gcloudBin, [
    'run',
    'services',
    'update-traffic',
    SERVICE_NAME,
    `--project=${PROJECT_ID}`,
    `--region=${REGION}`,
    `--remove-tags=${CANDIDATE_TAG}`,
    '--quiet',
  ]);
}

const gcloud = resolveGcloud();
const appBuild = getGitShortSha();
const fullHeadSha = getGitFullSha();

if (!skipGhChecks) {
  console.log('\n[deploy-cloudrun] 0/5 Verifying clean worktree & passing GitHub checks');
  if (dryRun) {
    console.log(`  > git status --porcelain (must be clean)`);
    console.log(`  > ${process.execPath} scripts/verify-gh.mjs --sha=${fullHeadSha || 'HEAD'}${waitGh ? '' : ' --no-wait'}`);
  } else {
    const dirty = getGitStatusPorcelain();
    if (dirty) {
      console.error('[deploy-cloudrun] Refusing to deploy with uncommitted changes. Commit and push to origin/main first so GitHub checks validate this exact code.');
      console.error(dirty);
      process.exit(1);
    }
    if (!fullHeadSha) {
      console.error('[deploy-cloudrun] Could not resolve HEAD commit SHA.');
      process.exit(1);
    }
    const ghArgs = ['scripts/verify-gh.mjs', `--sha=${fullHeadSha}`, ...(waitGh ? [] : ['--no-wait'])];
    const ghRes = spawnSync(process.execPath, ghArgs, { stdio: 'inherit', shell: false });
    if (ghRes.status !== 0) {
      console.error(
        '\n[deploy-cloudrun] Refusing to deploy: GitHub checks have not all passed for this commit.\n' +
          'Push to origin/main and wait for all GitHub checks to pass (npm run verify:gh).\n' +
          'Note: pushes to main also trigger automated Cloud Run deployment in .github/workflows/ci-cd.yml.',
      );
      process.exit(ghRes.status || 1);
    }
  }
} else {
  console.warn('\n[deploy-cloudrun] WARNING: Bypassing GitHub checks gate (--skip-gh-checks).');
}

const prevServiceJson = dryRun ? null : describeServiceJson(gcloud);
const prevRevision = dryRun ? '' : selectActiveLiveRevision(prevServiceJson);
const substitutions = [
  `_EXPO_PUBLIC_GOOGLE_CLIENT_ID=${PUBLIC_GOOGLE_CLIENT_ID}`,
  `_EXPO_PUBLIC_AUTH_API_URL=${PRIMARY_PUBLIC_URL}`,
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
  console.log(`[deploy-cloudrun] Active rev:     ${prevRevision} (100% traffic pinned during candidate validation)`);
}
if (dryRun) {
  console.log('[deploy-cloudrun] Mode:           DRY RUN (no commands will execute)');
}

runStep('1/5 Cloud Build (deploy/cloudbuild.yaml + OSV-Scanner + KICS)', gcloud, [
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
    allowedOrigins: ORIGIN_CONFIG.allowedOrigins,
    allowedRedirectUris: ORIGIN_CONFIG.allowedRedirectUris,
    canonicalHost: ORIGIN_CONFIG.canonicalHost,
    googleClientId: PUBLIC_GOOGLE_CLIENT_ID,
    sessionSecretName: SESSION_SECRET_NAME,
    googleClientSecretName: GOOGLE_CLIENT_SECRET_NAME,
    ...(prevRevision ? { pinnedRevision: prevRevision, candidateTag: CANDIDATE_TAG } : {}),
  },
);
const renderedTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheepshead-service-'));
const renderedServicePath = path.join(renderedTmpDir, 'service.yaml');
fs.writeFileSync(renderedServicePath, renderedServiceYaml, { encoding: 'utf8', mode: 0o600 });

try {
  runStep('2a/5 Validate Cloud Run service YAML (deploy/service.yaml)', gcloud, [
    'run',
    'services',
    'replace',
    renderedServicePath,
    `--project=${PROJECT_ID}`,
    `--region=${REGION}`,
    '--dry-run',
    '--quiet',
  ]);

  runStep(
    prevRevision
      ? `2b/5 Deploy candidate revision at 0% traffic (tag=${CANDIDATE_TAG})`
      : '2b/5 Apply initial Cloud Run service YAML (deploy/service.yaml)',
    gcloud,
    [
      'run',
      'services',
      'replace',
      renderedServicePath,
      `--project=${PROJECT_ID}`,
      `--region=${REGION}`,
      '--quiet',
    ],
  );
} finally {
  if (fs.existsSync(renderedTmpDir)) {
    fs.rmSync(renderedTmpDir, { recursive: true, force: true });
  }
}

let newRevision = '';
if (prevRevision) {
  let candidateUrl = `https://${CANDIDATE_TAG}---${SERVICE_NAME}.example.run.app`;
  if (!dryRun) {
    const updatedServiceJson = describeServiceJson(gcloud);
    const candidateTarget = extractTrafficTagTarget(updatedServiceJson, CANDIDATE_TAG);
    if (!candidateTarget?.revisionName || !candidateTarget?.url) {
      console.error(`[deploy-cloudrun] Could not resolve "${CANDIDATE_TAG}" traffic tag revision/URL from Cloud Run status.`);
      process.exit(1);
    }
    newRevision = candidateTarget.revisionName;
    candidateUrl = candidateTarget.url;
  }

  const candidateVerifyArgs = [
    'scripts/verify-live.mjs',
    candidateUrl,
    '--wait-ready',
    ...(appBuild ? [`--expect-build=${appBuild}`] : []),
    '--expect-storage=firestore',
    `--expected-origin=${PRIMARY_PUBLIC_URL}`,
    ...EXTRA_ORIGINS.map((origin) => `--extra-origin=${origin}`),
    ...(DISALLOWED_CLOUD_RUN_ORIGIN ? [`--disallowed-origin=${DISALLOWED_CLOUD_RUN_ORIGIN}`] : []),
  ];
  console.log(`\n[deploy-cloudrun] 3/5 Pre-traffic readiness & live validation (${candidateUrl})`);
  console.log(`  > ${process.execPath} ${candidateVerifyArgs.join(' ')}`);
  if (!dryRun) {
    const preVerifyRes = spawnSync(process.execPath, candidateVerifyArgs, {
      stdio: 'inherit',
      shell: false,
    });
    if (preVerifyRes.status !== 0) {
      console.error(
        `[deploy-cloudrun] Pre-traffic validation FAILED (exit ${preVerifyRes.status ?? 1}). ` +
          `Live traffic remains 100% on ${prevRevision}.`,
      );
      removeCandidateTag(gcloud);
      process.exit(preVerifyRes.status || 1);
    }
  }

  runStep(
    `4/5 Promote validated revision ${newRevision || '<candidate>'} to 100% traffic`,
    gcloud,
    [
      'run',
      'services',
      'update-traffic',
      SERVICE_NAME,
      `--project=${PROJECT_ID}`,
      `--region=${REGION}`,
      `--to-revisions=${newRevision || '<candidate>'}=100`,
      `--remove-tags=${CANDIDATE_TAG}`,
      '--quiet',
    ],
  );
} else {
  console.log('\n[deploy-cloudrun] 3-4/5 Initial service creation (no prior live revision to pin).');
}

if (!skipVerify) {
  const postVerifyArgs = [
    'scripts/verify-live.mjs',
    PRIMARY_PUBLIC_URL,
    '--wait-ready',
    ...(appBuild ? [`--expect-build=${appBuild}`] : []),
    '--expect-storage=firestore',
    ...EXTRA_ORIGINS.map((origin) => `--extra-origin=${origin}`),
    ...(DISALLOWED_CLOUD_RUN_ORIGIN
      ? [`--redirect-from=${DISALLOWED_CLOUD_RUN_ORIGIN}`, `--disallowed-origin=${DISALLOWED_CLOUD_RUN_ORIGIN}`]
      : []),
    '--smoke',
  ];
  console.log('\n[deploy-cloudrun] 5/5 Post-promotion live HTTP + Playwright @smoke validation');
  console.log(`  > ${process.execPath} ${postVerifyArgs.join(' ')}`);
  if (!dryRun) {
    const verifyRes = spawnSync(process.execPath, postVerifyArgs, {
      stdio: 'inherit',
      shell: false,
    });
    if (verifyRes.status !== 0) {
      console.error(`[deploy-cloudrun] Post-promotion validation failed (exit ${verifyRes.status ?? 1}).`);
      if (prevRevision && newRevision && prevRevision !== newRevision) {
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
  console.log('\n[deploy-cloudrun] 5/5 Skipping post-promotion verification (--skip-verify).');
}

console.log(`\n[deploy-cloudrun] ${dryRun ? 'Dry run complete.' : 'Deploy complete!'}`);

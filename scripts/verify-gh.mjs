import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_REPO = 'kjotoole/sheepshead';
const DEFAULT_INTERVAL_SEC = 15;
const DEFAULT_TIMEOUT_SEC = 900;
const DEFAULT_START_GRACE_SEC = 60;

const PASSING_CHECK_CONCLUSIONS = new Set(['success', 'skipped', 'neutral']);

function parsePositiveInt(raw, fallback) {
  const n = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function parseGitHubRepoFromRemote(remoteUrl) {
  const text = String(remoteUrl || '').trim();
  const match = text.match(/github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i);
  return match ? match[1] : null;
}

export function evaluateCommitChecks({ checkRuns = [], commitStatuses = [] } = {}) {
  const total = checkRuns.length + commitStatuses.length;
  const pending = [];
  const failed = [];
  const passed = [];
  const skipped = [];

  for (const run of checkRuns) {
    const name = run?.name || 'unnamed check';
    const url = run?.html_url || run?.details_url || '';
    const app = run?.app?.slug || '';
    const label = app ? `${name} (${app})` : name;
    if (run?.status !== 'completed') {
      pending.push({ kind: 'check-run', label, state: run?.status || 'pending', detail: '', url });
      continue;
    }
    const conclusion = run?.conclusion || 'unknown';
    if (conclusion === 'skipped' || conclusion === 'neutral') {
      skipped.push({ kind: 'check-run', label, state: conclusion, detail: '', url });
    } else if (PASSING_CHECK_CONCLUSIONS.has(conclusion)) {
      passed.push({ kind: 'check-run', label, state: conclusion, detail: '', url });
    } else {
      failed.push({
        kind: 'check-run',
        label,
        state: conclusion,
        detail: run?.output?.title || '',
        url,
      });
    }
  }

  for (const st of commitStatuses) {
    const label = st?.context || 'unnamed status';
    const state = st?.state || 'pending';
    const detail = st?.description || '';
    const url = st?.target_url || '';
    if (state === 'pending') {
      pending.push({ kind: 'status', label, state, detail, url });
    } else if (state === 'success') {
      passed.push({ kind: 'status', label, state, detail, url });
    } else {
      failed.push({ kind: 'status', label, state, detail, url });
    }
  }

  return {
    total,
    done: total > 0 && pending.length === 0,
    ok: total > 0 && pending.length === 0 && failed.length === 0,
    passed,
    skipped,
    pending,
    failed,
  };
}

function resolveGhBinary() {
  const candidates = [];
  const home = os.homedir();
  if (process.platform === 'win32') {
    candidates.push(
      path.join(home, '.gemini', 'config', 'plugins', 'github', 'skills', 'github', 'scripts', 'gh.cmd'),
      'gh.cmd',
      'gh',
    );
  } else {
    candidates.push(
      path.join(home, '.gemini', 'config', 'plugins', 'github', 'skills', 'github', 'scripts', 'gh'),
      '/opt/antigravity/bin/gh',
      'gh',
    );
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
  return null;
}

function quoteWinArg(arg) {
  return /[\s,=;^&|<>()]/.test(arg) ? `"${arg.replace(/"/g, '""')}"` : arg;
}

function runGhJson(ghBin, apiPath) {
  const args = ['api', apiPath];
  const isWinCmd = process.platform === 'win32' && /\.(cmd|bat)$/i.test(ghBin);
  const res = isWinCmd
    ? spawnSync([quoteWinArg(ghBin), ...args.map(quoteWinArg)].join(' '), {
        encoding: 'utf8',
        shell: true,
      })
    : spawnSync(ghBin, args, {
        encoding: 'utf8',
        shell: false,
      });

  if (res.error) {
    throw new Error(`Failed to execute ${ghBin}: ${res.error.message}`);
  }
  if (res.status !== 0) {
    const stderr = String(res.stderr || '').trim();
    const stdout = String(res.stdout || '').trim();
    throw new Error(
      `gh api ${apiPath} exited ${res.status}${stderr ? `: ${stderr}` : stdout ? `: ${stdout}` : ''}`,
    );
  }
  return JSON.parse(String(res.stdout || '{}'));
}

function getGitValue(args) {
  const res = spawnSync('git', args, { encoding: 'utf8', shell: false });
  return res.status === 0 ? String(res.stdout || '').trim() : '';
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function printSummary(result, sha) {
  console.log(
    `[verify-gh] Commit ${sha.slice(0, 8)} — ${result.passed.length} passed, ${result.skipped.length} skipped, ${result.pending.length} pending, ${result.failed.length} failed`,
  );
  for (const item of result.passed) {
    console.log(`  PASS  ${item.label}`);
  }
  for (const item of result.skipped) {
    console.log(`  SKIP  ${item.label} (${item.state})`);
  }
  for (const item of result.pending) {
    console.log(`  WAIT  ${item.label} (${item.state})${item.detail ? ` — ${item.detail}` : ''}`);
  }
  for (const item of result.failed) {
    console.error(`  FAIL  ${item.label} (${item.state})${item.detail ? ` — ${item.detail}` : ''}`);
    if (item.url) {
      console.error(`        ${item.url}`);
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  const noWait = args.includes('--no-wait');
  const allowEmpty = args.includes('--allow-empty');
  const shaArg = args.find((a) => a.startsWith('--sha='));
  const repoArg = args.find((a) => a.startsWith('--repo='));
  const intervalArg = args.find((a) => a.startsWith('--interval='));
  const timeoutArg = args.find((a) => a.startsWith('--timeout='));

  const intervalSec = intervalArg
    ? parsePositiveInt(intervalArg.slice('--interval='.length), DEFAULT_INTERVAL_SEC)
    : DEFAULT_INTERVAL_SEC;
  const timeoutSec = timeoutArg
    ? parsePositiveInt(timeoutArg.slice('--timeout='.length), DEFAULT_TIMEOUT_SEC)
    : DEFAULT_TIMEOUT_SEC;

  const ghBin = resolveGhBinary();
  if (!ghBin) {
    console.error(
      '[verify-gh] Could not locate gh CLI (Antigravity GitHub plugin launcher or gh on PATH).',
    );
    process.exit(1);
  }

  const repo =
    (repoArg ? repoArg.slice('--repo='.length).trim() : '') ||
    parseGitHubRepoFromRemote(getGitValue(['config', '--get', 'remote.origin.url'])) ||
    DEFAULT_REPO;

  const sha =
    (shaArg ? shaArg.slice('--sha='.length).trim() : '') ||
    getGitValue(['rev-parse', 'HEAD']);

  if (!/^[0-9a-f]{7,64}$/i.test(sha)) {
    console.error(`[verify-gh] Invalid commit SHA: "${sha}"`);
    process.exit(1);
  }

  console.log(`[verify-gh] Watching ${repo}@${sha.slice(0, 8)} (timeout=${timeoutSec}s, interval=${intervalSec}s)`);

  const startedAt = Date.now();
  const deadline = startedAt + timeoutSec * 1000;
  let lastSnapshot = '';

  while (true) {
    const [checkRunsPayload, statusPayload] = [
      runGhJson(ghBin, `repos/${repo}/commits/${sha}/check-runs?per_page=100`),
      runGhJson(ghBin, `repos/${repo}/commits/${sha}/status?per_page=100`),
    ];

    const checkRuns = Array.isArray(checkRunsPayload?.check_runs) ? checkRunsPayload.check_runs : [];
    const commitStatuses = Array.isArray(statusPayload?.statuses) ? statusPayload.statuses : [];
    const result = evaluateCommitChecks({ checkRuns, commitStatuses });

    const elapsedSec = Math.floor((Date.now() - startedAt) / 1000);
    const snapshot = `${result.passed.length}/${result.skipped.length}/${result.pending.length}/${result.failed.length}`;

    if (noWait) {
      printSummary(result, sha);
      if (result.total === 0 && !allowEmpty) {
        console.error('[verify-gh] No check-runs or commit statuses found.');
        process.exit(1);
      }
      if (result.failed.length > 0 || (result.pending.length > 0 && !allowEmpty)) {
        process.exit(1);
      }
      process.exit(0);
    }

    if (result.total > 0 && result.done) {
      printSummary(result, sha);
      if (result.ok) {
        console.log(`\n[verify-gh] All GitHub checks and statuses passed in ${elapsedSec}s.`);
        process.exit(0);
      }
      console.error(`\n[verify-gh] FAILED (${result.failed.length} check/status failure(s)).`);
      process.exit(1);
    }

    if (result.total === 0 && elapsedSec >= DEFAULT_START_GRACE_SEC) {
      if (allowEmpty) {
        console.log(`[verify-gh] No checks registered after ${elapsedSec}s (--allow-empty).`);
        process.exit(0);
      }
      console.error(`[verify-gh] No check-runs or commit statuses appeared after ${elapsedSec}s.`);
      process.exit(1);
    }

    if (Date.now() >= deadline) {
      printSummary(result, sha);
      console.error(`\n[verify-gh] Timed out after ${timeoutSec}s waiting for GitHub checks.`);
      process.exit(1);
    }

    if (snapshot !== lastSnapshot) {
      console.log(
        `[verify-gh] (${elapsedSec}s) ${result.passed.length} passed, ${result.skipped.length} skipped, ${result.pending.length} pending, ${result.failed.length} failed`,
      );
      lastSnapshot = snapshot;
    }

    await sleep(intervalSec * 1000);
  }
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  main().catch((err) => {
    console.error('[verify-gh] Error:', err.message);
    process.exit(1);
  });
}

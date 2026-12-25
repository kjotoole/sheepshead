#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const KICS_IMAGE =
  'checkmarx/kics:v2.2.3@sha256:3a4b37f6dc3e76b0169130e670f439f6d58e3a297734ff9ce1ceac5430634120';

const ROOT_DIR = process.cwd();
const RAW_ARGS = process.argv.slice(2);
const OPTIONAL = RAW_ARGS.includes('--optional');
const JSON_OUTPUT = RAW_ARGS.includes('--json');
const EXTRA_ARGS = RAW_ARGS.filter((a) => a !== '--optional' && a !== '--json');
const REPORT_DIR = path.join(ROOT_DIR, 'reports', 'kics');

function hasBinary(bin) {
  const probe = spawnSync(bin, ['version'], {
    stdio: 'ignore',
    windowsHide: true,
    shell: false,
  });
  return probe.status === 0;
}

function summarizeReport(reportDir) {
  const jsonPath = path.join(reportDir, 'kics-results.json');
  if (!fs.existsSync(jsonPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  } catch {
    return null;
  }
}

function printMissingInstructions() {
  const payload = {
    ok: OPTIONAL,
    skipped: true,
    reason: 'Neither local `kics` binary nor `docker` CLI was found on PATH.',
    image: KICS_IMAGE,
    installHints: [
      'Install Docker Desktop / Engine and re-run `npm run security:iac`.',
      'Or install the KICS CLI binary (v2.2.3+) from https://github.com/Checkmarx/kics/releases.',
      'Cloud Build (deploy/cloudbuild.yaml) and GitHub Actions (.github/workflows/security.yml) run KICS automatically.',
    ],
  };
  if (JSON_OUTPUT) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.log('\n[security:iac] KICS runner unavailable locally.');
    console.log(`  ${payload.reason}`);
    for (const hint of payload.installHints) {
      console.log(`  - ${hint}`);
    }
    console.log('');
  }
}

function main() {
  const useLocalKics = hasBinary('kics');
  const useDocker = !useLocalKics && hasBinary('docker');

  if (!useLocalKics && !useDocker) {
    printMissingInstructions();
    process.exit(OPTIONAL ? 0 : 1);
  }

  fs.mkdirSync(REPORT_DIR, { recursive: true });

  const command = useLocalKics ? 'kics' : 'docker';
  const args = useLocalKics
    ? ['scan', '-p', ROOT_DIR, '-o', REPORT_DIR, '--ci', ...EXTRA_ARGS]
    : [
        'run',
        '--rm',
        '-w',
        '/workspace',
        '-v',
        `${ROOT_DIR}:/workspace:ro`,
        '-v',
        `${REPORT_DIR}:/reports`,
        KICS_IMAGE,
        'scan',
        '-p',
        '/workspace',
        '-o',
        '/reports',
        '--ci',
        ...EXTRA_ARGS,
      ];

  const res = spawnSync(command, args, {
    cwd: ROOT_DIR,
    stdio: JSON_OUTPUT ? 'pipe' : 'inherit',
    encoding: 'utf8',
    windowsHide: true,
    shell: false,
  });

  if (JSON_OUTPUT) {
    const report = summarizeReport(REPORT_DIR);
    console.log(
      JSON.stringify(
        {
          ok: res.status === 0,
          exitCode: res.status,
          runner: useLocalKics ? 'kics' : 'docker',
          image: useLocalKics ? null : KICS_IMAGE,
          reportDir: path.relative(ROOT_DIR, REPORT_DIR),
          severityCounters: report?.severity_counters ?? null,
          totalCounter: report?.total_counter ?? null,
          filesScanned: report?.files_scanned ?? null,
        },
        null,
        2,
      ),
    );
  }

  if (res.error) {
    console.error(`[security:iac] Failed to execute ${command}: ${res.error.message}`);
    process.exit(1);
  }
  process.exit(res.status ?? 1);
}

main();

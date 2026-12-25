#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { evaluateZapReport, normalizeZapSarifForGitHub } from './security-lib.mjs';

export const ZAP_IMAGE = 'ghcr.io/zaproxy/zaproxy:2.17.1';

const ROOT_DIR = process.cwd();
const RAW_ARGS = process.argv.slice(2);
const OPTIONAL = RAW_ARGS.includes('--optional');
const JSON_OUTPUT = RAW_ARGS.includes('--json');
const PASSIVE_ONLY = RAW_ARGS.includes('--passive-only');
const EVALUATE_ONLY = RAW_ARGS.includes('--evaluate-only');
const TARGET_ARG = RAW_ARGS.find((a) => a.startsWith('--target='));
const TARGET_URL = (TARGET_ARG ? TARGET_ARG.slice('--target='.length) : process.env.DAST_TARGET_URL || 'http://127.0.0.1:8080').trim().replace(/\/+$/, '');
const ZAP_PORT_ARG = RAW_ARGS.find((a) => a.startsWith('--zap-port='));
const ZAP_PORT = (ZAP_PORT_ARG ? ZAP_PORT_ARG.slice('--zap-port='.length) : process.env.ZAP_PORT || '8090').trim();
const SECURITY_DIR = path.join(ROOT_DIR, 'security');
const REPORT_DIR = path.join(ROOT_DIR, 'reports', 'dast');
const REPORT_JSON_PATH = path.join(REPORT_DIR, 'zap-report.json');
const REPORT_SARIF_PATH = path.join(REPORT_DIR, 'zap-report.sarif.json');
const REPORT_GITHUB_SARIF_PATH = path.join(REPORT_DIR, 'zap-report.github.sarif.json');
const POLICY_PATH = path.join(ROOT_DIR, 'security-policy.json');
const PLAN_NAME = PASSIVE_ONLY ? 'zap-plan-passive.yaml' : 'zap-plan.yaml';
const TODAY_ISO = new Date().toISOString().slice(0, 10);

function hasDocker() {
  const probe = spawnSync('docker', ['version'], {
    stdio: 'ignore',
    windowsHide: true,
    shell: false,
  });
  return probe.status === 0;
}

function printMissingInstructions() {
  const payload = {
    ok: OPTIONAL,
    skipped: true,
    reason: 'Docker CLI was not found on PATH (required to run OWASP ZAP locally).',
    image: ZAP_IMAGE,
    installHints: [
      'Install Docker Desktop / Engine and re-run `npm run security:dast -- --target=http://127.0.0.1:8080`.',
      'GitHub Actions (.github/workflows/security.yml -> dast-zap-scan) runs OWASP ZAP automatically against the exact production container.',
    ],
  };
  if (JSON_OUTPUT) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.log('\n[security:dast] OWASP ZAP runner unavailable locally.');
    console.log(`  ${payload.reason}`);
    for (const hint of payload.installHints) {
      console.log(`  - ${hint}`);
    }
    console.log('');
  }
}

function escapeMdCell(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ');
}

function buildStepSummary(evalResult, targetUrl) {
  const lines = [
    `### OWASP ZAP DAST (\`${PASSIVE_ONLY ? 'passive-only' : 'full active + OpenAPI'}\`)`,
    `- **Target**: \`${targetUrl}\``,
    `- **Image**: \`${ZAP_IMAGE}\``,
    `- **Alerts**: High=${evalResult.counts.high}, Medium=${evalResult.counts.medium}, Low=${evalResult.counts.low}, Info=${evalResult.counts.info} (Total=${evalResult.counts.total})`,
    `- **Gate (risk >= ${evalResult.failOnRisk})**: ${evalResult.ok ? 'PASS' : `FAIL (${evalResult.failing.length} blocking, ${evalResult.expiredAllowed.length} expired)`}`,
  ];
  const allAlerts = [
    ...evalResult.failing.map((a) => ({ status: 'FAIL', ...a })),
    ...evalResult.expiredAllowed.map((a) => ({ status: 'EXPIRED', ...a })),
    ...evalResult.allowed.map((a) => ({ status: 'ALLOWED', ...a })),
    ...evalResult.advisory.map((a) => ({ status: 'INFO', ...a })),
  ];
  if (allAlerts.length > 0) {
    lines.push('', '| Status | Risk | Plugin ID | Alert | Count | Sample URI |', '| --- | --- | --- | --- | ---: | --- |');
    for (const a of allAlerts.slice(0, 50)) {
      const name = escapeMdCell(a.name);
      const uri = escapeMdCell(a.sampleUri).slice(0, 90);
      lines.push(`| ${a.status} | ${a.riskLabel} | \`${a.pluginId}\` | ${name} | ${a.count} | \`${uri}\` |`);
    }
  }
  return `${lines.join('\n')}\n\n`;
}

function main() {
  if (!EVALUATE_ONLY) {
    if (!hasDocker()) {
      printMissingInstructions();
      process.exit(OPTIONAL ? 0 : 1);
    }

    fs.mkdirSync(REPORT_DIR, { recursive: true });
    try {
      fs.chmodSync(REPORT_DIR, 0o777);
    } catch {
      // Non-fatal on Windows
    }

    const args = [
      'run',
      '--rm',
      '--network',
      'host',
      '-e',
      `ZAP_TARGET_URL=${TARGET_URL}`,
      '-v',
      `${SECURITY_DIR}:/zap/config:ro`,
      '-v',
      `${REPORT_DIR}:/zap/wrk:rw`,
      ZAP_IMAGE,
      'zap.sh',
      '-cmd',
      '-host',
      '127.0.0.1',
      '-port',
      ZAP_PORT,
      '-autorun',
      `/zap/config/${PLAN_NAME}`,
    ];

    const res = spawnSync('docker', args, {
      cwd: ROOT_DIR,
      stdio: JSON_OUTPUT ? 'pipe' : 'inherit',
      encoding: 'utf8',
      windowsHide: true,
      shell: false,
    });
    if (res.error) {
      console.error(`[security:dast] Failed to run Docker: ${res.error.message}`);
      process.exit(1);
    }
    if (res.status !== 0) {
      console.error(`[security:dast] ZAP exited with code ${res.status}.`);
      process.exit(res.status ?? 1);
    }
  }

  if (!fs.existsSync(REPORT_JSON_PATH)) {
    console.error(`[security:dast] Expected ZAP JSON report not found at ${REPORT_JSON_PATH}.`);
    process.exit(1);
  }

  const policy = fs.existsSync(POLICY_PATH)
    ? JSON.parse(fs.readFileSync(POLICY_PATH, 'utf8'))
    : {};
  const reportJson = JSON.parse(fs.readFileSync(REPORT_JSON_PATH, 'utf8'));
  const evalResult = evaluateZapReport(reportJson, policy.dast || {}, { todayIso: TODAY_ISO });

  if (fs.existsSync(REPORT_SARIF_PATH)) {
    const rawSarif = JSON.parse(fs.readFileSync(REPORT_SARIF_PATH, 'utf8'));
    const normalizedSarif = normalizeZapSarifForGitHub(rawSarif);
    fs.writeFileSync(REPORT_GITHUB_SARIF_PATH, JSON.stringify(normalizedSarif, null, 2));
  }

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, buildStepSummary(evalResult, TARGET_URL));
  }

  if (JSON_OUTPUT) {
    console.log(JSON.stringify({ target: TARGET_URL, image: ZAP_IMAGE, ...evalResult }, null, 2));
  } else {
    console.log(`\n[security:dast] OWASP ZAP Summary — ${TARGET_URL}`);
    console.log(`  Alerts: High=${evalResult.counts.high}, Medium=${evalResult.counts.medium}, Low=${evalResult.counts.low}, Info=${evalResult.counts.info}`);
    for (const a of evalResult.allowed) {
      console.log(`  [ALLOW] [${a.riskLabel}] ${a.pluginId} ${a.name} (expires ${a.expiresOn}): ${a.reason}`);
    }
    for (const a of evalResult.expiredAllowed) {
      console.error(`  [EXPIRED] [${a.riskLabel}] ${a.pluginId} ${a.name} (expired ${a.expiresOn}): ${a.reason}`);
    }
    for (const a of evalResult.failing) {
      console.error(`  [FAIL] [${a.riskLabel}] ${a.pluginId} ${a.name} (${a.count}x, ${a.sampleUri})`);
    }
    console.log(evalResult.ok ? '  Result: PASS\n' : '  Result: FAIL\n');
  }

  process.exit(evalResult.ok ? 0 : 1);
}

main();

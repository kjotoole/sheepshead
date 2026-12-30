#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  evaluateCloudRunServicePolicy,
  evaluateDockerfilePolicy,
  evaluateKicsConfigPolicy,
  evaluateLockfilePolicy,
  evaluateOsvFindings,
  evaluateSastDastConfigPolicy,
  evaluateWorkflowPinningPolicy,
  evaluateWorkflowToolchainPolicy,
  extractLockfilePackages,
  parseOsvToml,
  queryOsvBatch,
} from './security-lib.mjs';

const ROOT_DIR = process.cwd();
const ARGS = new Set(process.argv.slice(2));
const OFFLINE = ARGS.has('--offline');
const JSON_OUTPUT = ARGS.has('--json');
const TODAY_ISO = new Date().toISOString().slice(0, 10);

const LIFECYCLE_HOOKS = ['preinstall', 'install', 'postinstall'];

function readJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8'));
}

function readTextIfExists(relPath) {
  const full = path.join(ROOT_DIR, relPath);
  return fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : '';
}

function scanInstalledLifecycleScripts(lockJson) {
  const locked = extractLockfilePackages(lockJson);
  const found = [];
  for (const pkg of locked) {
    const pkgJsonPath = path.join(ROOT_DIR, pkg.lockPath, 'package.json');
    if (!fs.existsSync(pkgJsonPath)) continue;
    try {
      const manifest = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
      const scripts = manifest?.scripts;
      if (!scripts || typeof scripts !== 'object') continue;
      const hooks = {};
      for (const hook of LIFECYCLE_HOOKS) {
        if (typeof scripts[hook] === 'string' && scripts[hook].trim()) {
          hooks[hook] = scripts[hook];
        }
      }
      if (Object.keys(hooks).length > 0) {
        found.push({
          name: pkg.name,
          version: pkg.version,
          lockPath: pkg.lockPath,
          dev: pkg.dev,
          hooks,
        });
      }
    } catch {
      // Skip unreadable nested manifests
    }
  }
  return found;
}

function resolveNpmCliJs() {
  if (process.env.npm_execpath && fs.existsSync(process.env.npm_execpath) && process.env.npm_execpath.endsWith('.js')) {
    return process.env.npm_execpath;
  }
  if (process.platform === 'win32' && process.env.APPDATA) {
    try {
      const globalNpmCliJs = path.join(process.env.APPDATA, 'npm', 'node_modules', 'npm', 'bin', 'npm-cli.js');
      if (fs.existsSync(globalNpmCliJs)) return globalNpmCliJs;
    } catch {
      // Fall back to Node's bundled npm when APPDATA is unreadable (e.g., restricted sandbox)
    }
  }
  const sibling = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (fs.existsSync(sibling)) return sibling;
  return null;
}

function runNpm(args) {
  const npmCliJs = resolveNpmCliJs();
  if (npmCliJs) {
    return spawnSync(process.execPath, [npmCliJs, ...args], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      windowsHide: true,
    });
  }
  if (process.platform === 'win32') {
    const comspec = process.env.ComSpec || 'cmd.exe';
    return spawnSync(comspec, ['/d', '/s', '/c', `npm.cmd ${args.join(' ')}`], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      windowsHide: true,
    });
  }
  return spawnSync('npm', args, {
    cwd: ROOT_DIR,
    encoding: 'utf8',
  });
}

function runLockfileLint() {
  const binPath = path.join(ROOT_DIR, 'node_modules', 'lockfile-lint', 'bin', 'lockfile-lint.js');
  if (!fs.existsSync(binPath)) {
    return {
      name: 'lockfile-lint',
      status: 'fail',
      summary: 'lockfile-lint binary not found in node_modules. Run npm install.',
      errors: ['Missing node_modules/lockfile-lint/bin/lockfile-lint.js'],
    };
  }
  const proc = spawnSync(
    process.execPath,
    [binPath],
    { cwd: ROOT_DIR, encoding: 'utf8', windowsHide: true }
  );
  const ok = proc.status === 0;
  const output = `${proc.stdout || ''}${proc.stderr || ''}`.trim();
  return {
    name: 'lockfile-lint',
    status: ok ? 'pass' : 'fail',
    summary: ok ? 'All lockfile registry, HTTPS, name, and integrity checks passed.' : 'lockfile-lint reported violations.',
    errors: ok ? [] : output.split(/\r?\n/).filter(Boolean),
  };
}

function readWorkflowFiles() {
  const files = [];
  const wfDir = path.join(ROOT_DIR, '.github', 'workflows');
  if (fs.existsSync(wfDir)) {
    for (const name of fs.readdirSync(wfDir).sort()) {
      if (name.endsWith('.yml') || name.endsWith('.yaml')) {
        files.push({
          file: `.github/workflows/${name}`,
          content: fs.readFileSync(path.join(wfDir, name), 'utf8'),
        });
      }
    }
  }
  const actionsDir = path.join(ROOT_DIR, '.github', 'actions');
  if (fs.existsSync(actionsDir)) {
    for (const entry of fs.readdirSync(actionsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory()) continue;
      for (const actionFile of ['action.yml', 'action.yaml']) {
        const full = path.join(actionsDir, entry.name, actionFile);
        if (fs.existsSync(full)) {
          files.push({
            file: `.github/actions/${entry.name}/${actionFile}`,
            content: fs.readFileSync(full, 'utf8'),
          });
        }
      }
    }
  }
  return files;
}

function runPolicyAudit(pkgJson, lockJson, policy) {
  const nodeModulesScripts = scanInstalledLifecycleScripts(lockJson);
  const lockResult = evaluateLockfilePolicy(pkgJson, lockJson, policy, {
    nodeModulesScripts,
    todayIso: TODAY_ISO,
  });
  const dockerfileText = readTextIfExists('Dockerfile');
  const dockerResult = dockerfileText
    ? evaluateDockerfilePolicy(dockerfileText, policy)
    : { errors: [], warnings: [] };
  const kicsResult = evaluateKicsConfigPolicy(readTextIfExists('kics.config'));
  const serviceResult = evaluateCloudRunServicePolicy(readTextIfExists('deploy/service.yaml'));
  const workflowFiles = readWorkflowFiles();
  const workflowResult = evaluateWorkflowPinningPolicy(workflowFiles);
  const toolchainResult = evaluateWorkflowToolchainPolicy(workflowFiles, dockerfileText);
  const sastDastResult = evaluateSastDastConfigPolicy({
    codeqlConfigText: readTextIfExists('.github/codeql/codeql-config.yml'),
    zapPlanText: readTextIfExists('security/zap-plan.yaml'),
    openApiText: readTextIfExists('security/openapi.yaml'),
  });

  const errors = [
    ...lockResult.errors,
    ...dockerResult.errors,
    ...kicsResult.errors,
    ...serviceResult.errors,
    ...workflowResult.errors,
    ...toolchainResult.errors,
    ...sastDastResult.errors,
  ];
  const warnings = [
    ...lockResult.warnings,
    ...dockerResult.warnings,
    ...kicsResult.warnings,
    ...serviceResult.warnings,
    ...workflowResult.warnings,
    ...toolchainResult.warnings,
    ...sastDastResult.warnings,
  ];
  const s = lockResult.stats;
  return {
    name: 'supply-chain-policy',
    status: errors.length === 0 ? 'pass' : 'fail',
    summary:
      errors.length === 0
        ? `Checked ${s.lockedPackages} locked pkgs (${s.directDependencies} direct), Dockerfile, kics.config, deploy/service.yaml, CodeQL/ZAP/OpenAPI & workflow SHA pinning: 0 violations, ${s.deprecatedAllowed} allowed deprecated dev exception(s).`
        : `Found ${errors.length} policy violation(s).`,
    errors,
    warnings,
    stats: s,
  };
}

async function runOsvCheck(lockJson) {
  const locked = extractLockfilePackages(lockJson);
  const osvToml = readTextIfExists('osv-scanner.toml');
  const ignoredVulns = parseOsvToml(osvToml);
  try {
    const { checkedCount, findings, details } = await queryOsvBatch(locked);
    const evalResult = evaluateOsvFindings(findings, ignoredVulns, TODAY_ISO);
    const errors = [];
    const warnings = [];

    for (const m of evalResult.malware) {
      errors.push(`MALWARE [${m.vulnId}] ${m.name}@${m.version} (${m.dev ? 'dev' : 'prod'}) — OpenSSF MAL advisories cannot be ignored.`);
    }
    for (const a of evalResult.active) {
      const info = details[a.vulnId];
      const sev = info?.severity ? ` [${info.severity}]` : '';
      const fix = info?.fixed?.length ? ` (fixed: ${info.fixed.join(', ')})` : '';
      errors.push(`${a.vulnId}${sev} ${a.name}@${a.version} (${a.dev ? 'dev' : 'prod'})${fix}: ${info?.summary || 'See https://osv.dev/vulnerability/' + a.vulnId}`);
    }
    for (const e of evalResult.expiredIgnores) {
      errors.push(`EXPIRED IGNORE [${e.vulnId}] ${e.name}@${e.version} expired on ${e.ignoreUntil}: ${e.reason}`);
    }
    for (const ig of evalResult.ignored) {
      warnings.push(`Suppressed [${ig.vulnId}] ${ig.name}@${ig.version} until ${ig.ignoreUntil || 'indefinite'}: ${ig.reason}`);
    }

    return {
      name: 'osv-scan',
      status: errors.length === 0 ? 'pass' : 'fail',
      summary:
        errors.length === 0
          ? `Checked ${checkedCount} unique packages against OSV.dev + OpenSSF MAL-*: 0 active vulnerabilities, 0 malware, ${evalResult.ignored.length} suppressed.`
          : `Found ${evalResult.malware.length} malware, ${evalResult.active.length} active vuln(s), ${evalResult.expiredIgnores.length} expired ignore(s).`,
      errors,
      warnings,
    };
  } catch (err) {
    return {
      name: 'osv-scan',
      status: 'fail',
      summary: `OSV.dev query failed: ${err instanceof Error ? err.message : String(err)}`,
      errors: [err instanceof Error ? err.message : String(err)],
      warnings: [],
    };
  }
}

function runNpmAudit(policy) {
  const level = policy.auditLevel || 'moderate';
  const proc = runNpm(['audit', `--audit-level=${level}`, '--json']);
  let report = null;
  try {
    report = JSON.parse(proc.stdout || '{}');
  } catch {
    // fallback to raw text
  }
  const counts = report?.metadata?.vulnerabilities || {};
  const total = typeof counts.total === 'number' ? counts.total : null;
  if (proc.status === 0 && total === 0) {
    return {
      name: 'npm-audit',
      status: 'pass',
      summary: `0 vulnerabilities found (audit-level=${level}).`,
      errors: [],
      warnings: [],
    };
  }
  if (report?.error) {
    return {
      name: 'npm-audit',
      status: 'fail',
      summary: `npm audit error: ${report.error.summary || report.message || 'unknown error'}`,
      errors: [report.message || report.error.summary || 'npm audit failed'],
      warnings: [],
    };
  }
  const vulns = report?.vulnerabilities ? Object.values(report.vulnerabilities) : [];
  const errors = vulns.map((v) => `${v.name} [${v.severity}]`);
  return {
    name: 'npm-audit',
    status: proc.status === 0 ? 'pass' : 'fail',
    summary:
      total !== null
        ? `Total: ${total} (critical=${counts.critical || 0}, high=${counts.high || 0}, moderate=${counts.moderate || 0}, low=${counts.low || 0})`
        : `npm audit exited with code ${proc.status}`,
    errors: proc.status === 0 ? [] : errors.length > 0 ? errors : [(proc.stderr || proc.stdout || 'npm audit failed').trim()],
    warnings: [],
  };
}

function runNpmAuditSignatures() {
  const proc = runNpm(['audit', 'signatures']);
  const ok = proc.status === 0;
  const lines = `${proc.stdout || ''}\n${proc.stderr || ''}`.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const sigLine = lines.find((l) => l.includes('verified registry signatures')) || '';
  const attLine = lines.find((l) => l.includes('verified attestations')) || '';
  return {
    name: 'npm-audit-signatures',
    status: ok ? 'pass' : 'fail',
    summary: ok ? [sigLine, attLine].filter(Boolean).join('; ') || 'All package signatures verified.' : 'Signature verification failed.',
    errors: ok ? [] : lines,
    warnings: [],
  };
}

async function main() {
  const pkgJson = readJson('package.json');
  const lockJson = readJson('package-lock.json');
  const policy = readJson('security-policy.json');

  const results = [];
  results.push(runLockfileLint());
  results.push(runPolicyAudit(pkgJson, lockJson, policy));

  if (!OFFLINE) {
    results.push(await runOsvCheck(lockJson));
    results.push(runNpmAudit(policy));
    results.push(runNpmAuditSignatures());
  } else {
    results.push({
      name: 'online-checks',
      status: 'skip',
      summary: 'Skipped (--offline): OSV.dev + OpenSSF MAL-*, npm audit, npm audit signatures.',
      errors: [],
      warnings: [],
    });
  }

  const failed = results.filter((r) => r.status === 'fail');

  if (JSON_OUTPUT) {
    console.log(JSON.stringify({ ok: failed.length === 0, offline: OFFLINE, date: TODAY_ISO, results }, null, 2));
  } else {
    console.log(`\nSecurity Check (${OFFLINE ? 'offline' : 'full'}) — ${TODAY_ISO}`);
    console.log('='.repeat(64));
    for (const r of results) {
      const badge = r.status === 'pass' ? '[PASS]' : r.status === 'skip' ? '[SKIP]' : '[FAIL]';
      console.log(`${badge} ${r.name}: ${r.summary}`);
      for (const w of r.warnings || []) {
        console.log(`       note: ${w}`);
      }
      for (const e of r.errors || []) {
        console.log(`       ERROR: ${e}`);
      }
    }
    console.log('='.repeat(64));
    console.log(failed.length === 0 ? 'All security checks passed.\n' : `${failed.length} check(s) failed.\n`);
  }

  process.exit(failed.length === 0 ? 0 : 1);
}

main();

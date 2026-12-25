#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { evaluateSarifReport } from './security-lib.mjs';

function parseArgs(argv) {
  let target = '';
  let toolLabel = 'SARIF Scan';
  let failLevel = 'error';
  let jsonOutput = false;
  let writeSummary = Boolean(process.env.GITHUB_STEP_SUMMARY);

  for (const arg of argv) {
    if (arg.startsWith('--tool=')) toolLabel = arg.slice('--tool='.length).trim() || toolLabel;
    else if (arg.startsWith('--fail-level=')) failLevel = arg.slice('--fail-level='.length).trim().toLowerCase();
    else if (arg === '--json') jsonOutput = true;
    else if (arg === '--summary') writeSummary = true;
    else if (!target && !arg.startsWith('--')) target = arg;
  }
  return { target, toolLabel, failLevel, jsonOutput, writeSummary };
}

function collectSarifFiles(targetPath) {
  if (!fs.existsSync(targetPath)) return [];
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) return [targetPath];
  const files = [];
  for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
    const full = path.join(targetPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectSarifFiles(full));
    } else if (entry.name.toLowerCase().endsWith('.sarif')) {
      files.push(full);
    }
  }
  return files.sort();
}

function escapeMdCell(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ');
}

function buildMarkdownSummary(toolLabel, files, merged) {
  const lines = [
    `### ${toolLabel}`,
    `- **SARIF files**: ${files.length}`,
    `- **Total findings**: ${merged.counts.total} (error=${merged.counts.error}, warning=${merged.counts.warning}, note=${merged.counts.note})`,
    `- **Gate (\`>= ${merged.failLevel}\`)**: ${merged.ok ? 'PASS' : `FAIL (${merged.failing.length} blocking)`}`,
  ];
  if (merged.findings.length > 0) {
    lines.push('', '| Level | Rule | Location | Message |', '| --- | --- | --- | --- |');
    for (const f of merged.findings.slice(0, 50)) {
      const loc = f.uri ? `${f.uri}${f.line ? `:${f.line}` : ''}` : '-';
      const msg = escapeMdCell(f.message).slice(0, 180);
      lines.push(`| ${f.level} | \`${f.ruleId}\` | \`${loc}\` | ${msg} |`);
    }
    if (merged.findings.length > 50) {
      lines.push(`| ... | | | ${merged.findings.length - 50} additional finding(s) omitted |`);
    }
  }
  return `${lines.join('\n')}\n\n`;
}

function main() {
  const { target, toolLabel, failLevel, jsonOutput, writeSummary } = parseArgs(process.argv.slice(2));
  if (!target) {
    console.error('Usage: node scripts/check-sarif.mjs <sarif-file-or-dir> [--tool="..."] [--fail-level=error|warning|note] [--summary] [--json]');
    process.exit(1);
  }

  const resolved = path.resolve(target);
  const files = collectSarifFiles(resolved);
  if (files.length === 0) {
    console.error(`[check-sarif] No .sarif files found at "${resolved}".`);
    process.exit(1);
  }

  const counts = { error: 0, warning: 0, note: 0, none: 0, total: 0 };
  const findings = [];
  const failing = [];

  for (const file of files) {
    const json = JSON.parse(fs.readFileSync(file, 'utf8'));
    const res = evaluateSarifReport(json, { failLevel });
    counts.error += res.counts.error;
    counts.warning += res.counts.warning;
    counts.note += res.counts.note;
    counts.none += res.counts.none;
    counts.total += res.counts.total;
    findings.push(...res.findings);
    failing.push(...res.failing);
  }

  const merged = { ok: failing.length === 0, failLevel, counts, findings, failing };

  if (writeSummary && process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, buildMarkdownSummary(toolLabel, files, merged));
  }

  if (jsonOutput) {
    console.log(JSON.stringify({ tool: toolLabel, files: files.length, ...merged }, null, 2));
  } else {
    console.log(`\n[check-sarif] ${toolLabel}`);
    console.log(`  Files: ${files.length} | Total: ${counts.total} (error=${counts.error}, warning=${counts.warning}, note=${counts.note})`);
    for (const f of findings.slice(0, 30)) {
      const loc = f.uri ? `${f.uri}${f.line ? `:${f.line}` : ''}` : '-';
      console.log(`  [${f.level.toUpperCase()}] ${f.ruleId} (${loc}) — ${f.message}`);
    }
    console.log(merged.ok ? '  Result: PASS\n' : `  Result: FAIL (${failing.length} finding(s) at or above "${failLevel}")\n`);
  }

  process.exit(merged.ok ? 0 : 1);
}

main();

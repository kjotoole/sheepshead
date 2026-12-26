#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDesignSystemContrastAudit,
  parseDarkSuitColorsFromSource,
  parseThemeTokensFromSource,
  scanHardcodedUiColors,
  validateThemeMetadataSync,
} from './wcag-lib.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPORT_DIR = path.join(ROOT_DIR, 'reports', 'wcag');
const REPORT_PATH = path.join(REPORT_DIR, 'tokens.json');

function walkTsFiles(relDir, out = []) {
  const absDir = path.join(ROOT_DIR, relDir);
  if (!fs.existsSync(absDir)) return out;
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    const abs = path.join(absDir, entry.name);
    const rel = path.relative(ROOT_DIR, abs).replace(/\\/g, '/');
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__') walkTsFiles(rel, out);
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push({ path: rel, content: fs.readFileSync(abs, 'utf8') });
    }
  }
  return out;
}

function listDirFiles(relDir) {
  const abs = path.join(ROOT_DIR, relDir);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs);
}

function main() {
  const colorsSource = fs.readFileSync(path.join(ROOT_DIR, 'src/theme/colors.ts'), 'utf8');
  const cardsSource = fs.readFileSync(path.join(ROOT_DIR, 'src/engine/cards.ts'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'public/index.html'), 'utf8');
  const manifestJson = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'public/manifest.json'), 'utf8'));
  const appJson = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'app.json'), 'utf8'));

  const theme = parseThemeTokensFromSource(colorsSource);
  const darkSuits = parseDarkSuitColorsFromSource(cardsSource);

  const contrast = buildDesignSystemContrastAudit(theme, darkSuits);
  const uiFiles = [...walkTsFiles('src/app'), ...walkTsFiles('src/components')];
  const colorDrift = scanHardcodedUiColors(uiFiles);
  const metadataSync = validateThemeMetadataSync({
    theme,
    indexHtml,
    manifestJson,
    appJson,
    publicFontFiles: listDirFiles('public/fonts'),
    assetFontFiles: listDirFiles('assets/fonts'),
  });

  const passed = contrast.passed && colorDrift.passed && metadataSync.passed;
  const report = {
    timestamp: new Date().toISOString(),
    passed,
    contrast: {
      total: contrast.checks.length,
      passed: contrast.passed,
      failureCount: contrast.failures.length,
      failures: contrast.failures,
    },
    colorDrift: {
      scannedFiles: uiFiles.length,
      passed: colorDrift.passed,
      violationCount: colorDrift.violations.length,
      violations: colorDrift.violations,
    },
    metadataSync,
  };

  fs.mkdirSync(REPORT_DIR, { recursive: true });
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));

  console.log('\n=== WCAG 2.2 AA Design-Token & Color Consistency Audit ===');
  console.log(
    `  ${contrast.passed ? 'PASS' : 'FAIL'}  Contrast checks: ${contrast.checks.length - contrast.failures.length}/${contrast.checks.length} passing`,
  );
  console.log(
    `  ${colorDrift.passed ? 'PASS' : 'FAIL'}  Hardcoded UI color drift: ${colorDrift.violations.length} violation(s) across ${uiFiles.length} files`,
  );
  console.log(
    `  ${metadataSync.passed ? 'PASS' : 'FAIL'}  Metadata & font asset sync: ${metadataSync.errors.length} error(s)`,
  );

  if (!contrast.passed) {
    console.error('\nContrast failures:');
    for (const f of contrast.failures) {
      console.error(`  - ${f.name}: ${f.ratio}:1 (need ${f.min}:1) fg=${f.fg} bg=${f.bg}`);
    }
  }
  if (!colorDrift.passed) {
    console.error('\nHardcoded UI color literals found:');
    for (const v of colorDrift.violations.slice(0, 30)) {
      console.error(`  - ${v.path}:${v.line} -> ${v.literal}`);
    }
  }
  if (!metadataSync.passed) {
    console.error('\nMetadata / font sync errors:');
    for (const e of metadataSync.errors) {
      console.error(`  - ${e}`);
    }
  }

  console.log(`Report written: ${path.relative(ROOT_DIR, REPORT_PATH)}`);
  if (!passed) process.exit(1);
}

main();

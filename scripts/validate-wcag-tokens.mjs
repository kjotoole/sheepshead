#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDesignSystemContrastAudit,
  parseDarkSuitColorsFromSource,
  parseLightSuitColorsFromSource,
  parseThemeTokensFromSource,
  scanHardcodedUiColors,
  scanUiEmojiLiterals,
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

  const darkTheme = parseThemeTokensFromSource(colorsSource, 'DARK_THEME');
  const lightTheme = parseThemeTokensFromSource(colorsSource, 'LIGHT_THEME');
  const darkSuits = parseDarkSuitColorsFromSource(cardsSource);
  const lightSuits = parseLightSuitColorsFromSource(cardsSource);

  const darkContrast = buildDesignSystemContrastAudit(darkTheme, darkSuits);
  const lightContrast = buildDesignSystemContrastAudit(lightTheme, lightSuits);
  const combinedChecks = darkContrast.checks.length + lightContrast.checks.length;
  const combinedFailures = [
    ...darkContrast.failures.map((f) => ({ ...f, theme: 'dark' })),
    ...lightContrast.failures.map((f) => ({ ...f, theme: 'light' })),
  ];
  const contrastPassed = darkContrast.passed && lightContrast.passed;

  const uiFiles = [...walkTsFiles('src/app'), ...walkTsFiles('src/components')];
  const colorDrift = scanHardcodedUiColors(uiFiles);
  const uiEmoji = scanUiEmojiLiterals(uiFiles);
  const metadataSync = validateThemeMetadataSync({
    theme: darkTheme,
    indexHtml,
    manifestJson,
    appJson,
    publicFontFiles: listDirFiles('public/fonts'),
    assetFontFiles: listDirFiles('assets/fonts'),
  });

  const passed = contrastPassed && colorDrift.passed && uiEmoji.passed && metadataSync.passed;
  const report = {
    timestamp: new Date().toISOString(),
    passed,
    contrast: {
      total: combinedChecks,
      passed: contrastPassed,
      failureCount: combinedFailures.length,
      failures: combinedFailures,
      dark: {
        total: darkContrast.checks.length,
        passed: darkContrast.passed,
        failureCount: darkContrast.failures.length,
      },
      light: {
        total: lightContrast.checks.length,
        passed: lightContrast.passed,
        failureCount: lightContrast.failures.length,
      },
    },
    colorDrift: {
      scannedFiles: uiFiles.length,
      passed: colorDrift.passed,
      violationCount: colorDrift.violations.length,
      violations: colorDrift.violations,
    },
    uiEmoji: {
      scannedFiles: uiFiles.length,
      passed: uiEmoji.passed,
      violationCount: uiEmoji.violations.length,
      violations: uiEmoji.violations,
    },
    metadataSync,
  };

  fs.mkdirSync(REPORT_DIR, { recursive: true });
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));

  console.log('\n=== WCAG 2.2 AA Design-Token & Color Consistency Audit ===');
  console.log(
    `  ${darkContrast.passed ? 'PASS' : 'FAIL'}  Dark theme contrast: ${darkContrast.checks.length - darkContrast.failures.length}/${darkContrast.checks.length} passing`,
  );
  console.log(
    `  ${lightContrast.passed ? 'PASS' : 'FAIL'}  Light theme contrast: ${lightContrast.checks.length - lightContrast.failures.length}/${lightContrast.checks.length} passing`,
  );
  console.log(
    `  ${colorDrift.passed ? 'PASS' : 'FAIL'}  Hardcoded UI color drift: ${colorDrift.violations.length} violation(s) across ${uiFiles.length} files`,
  );
  console.log(
    `  ${uiEmoji.passed ? 'PASS' : 'FAIL'}  Standard UI emoji literals: ${uiEmoji.violations.length} violation(s) across ${uiFiles.length} files`,
  );
  console.log(
    `  ${metadataSync.passed ? 'PASS' : 'FAIL'}  Metadata & font asset sync: ${metadataSync.errors.length} error(s)`,
  );

  if (!contrastPassed) {
    console.error('\nContrast failures:');
    for (const f of combinedFailures) {
      console.error(`  - [${f.theme}] ${f.name}: ${f.ratio}:1 (need ${f.min}:1) fg=${f.fg} bg=${f.bg}`);
    }
  }
  if (!colorDrift.passed) {
    console.error('\nHardcoded UI color literals found:');
    for (const v of colorDrift.violations.slice(0, 30)) {
      console.error(`  - ${v.path}:${v.line} -> ${v.literal}`);
    }
  }
  if (!uiEmoji.passed) {
    console.error('\nStandard UI emoji literals found (use SheepsheadIcon SVG instead):');
    for (const v of uiEmoji.violations.slice(0, 30)) {
      console.error(`  - ${v.path}:${v.line} -> ${v.glyph}`);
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

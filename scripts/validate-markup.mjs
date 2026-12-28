#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HtmlValidate } from 'html-validate';
import stylelint from 'stylelint';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT_DIR = path.resolve(__dirname, '..');

function walkFiles(baseDir, rootDir, out) {
  if (!fs.existsSync(baseDir)) return;
  for (const entry of fs.readdirSync(baseDir, { withFileTypes: true })) {
    const abs = path.join(baseDir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      walkFiles(abs, rootDir, out);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (ext === '.html' || ext === '.css') {
        out.push(path.relative(rootDir, abs).replace(/\\/g, '/'));
      }
    }
  }
}

/**
 * Extract inline <style> blocks from an HTML string with 1-indexed start line numbers.
 * @param {string} html
 * @returns {Array<{ css: string, startLine: number }>}
 */
export function extractStyleBlocks(html) {
  const blocks = [];
  const styleRe = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  let match;
  while ((match = styleRe.exec(html)) !== null) {
    const openTagEnd = match.index + match[0].indexOf('>') + 1;
    const before = html.slice(0, openTagEnd);
    const startLine = before.split(/\r?\n/).length;
    blocks.push({ css: match[1], startLine });
  }
  return blocks;
}

/**
 * Discover HTML and CSS files under public/, src/, and dist/ (if present).
 * @param {string} rootDir
 * @param {{ requireDist?: boolean }} [options]
 */
export function discoverMarkupFiles(rootDir, { requireDist = false } = {}) {
  const found = [];
  walkFiles(path.join(rootDir, 'public'), rootDir, found);
  walkFiles(path.join(rootDir, 'src'), rootDir, found);

  const distDir = path.join(rootDir, 'dist');
  const distIndex = path.join(distDir, 'index.html');
  const distMissing = requireDist && !fs.existsSync(distIndex);
  if (fs.existsSync(distDir)) {
    walkFiles(distDir, rootDir, found);
  }

  const uniqueSorted = [...new Set(found)].sort();
  return {
    htmlFiles: uniqueSorted.filter((f) => f.toLowerCase().endsWith('.html')),
    cssFiles: uniqueSorted.filter((f) => f.toLowerCase().endsWith('.css')),
    distMissing,
  };
}

/**
 * Validate HTML files with html-validate.
 * @param {string[]} files Relative POSIX paths under rootDir
 * @param {{ rootDir: string, configFile?: string }} options
 */
export async function validateHtmlFiles(files, { rootDir, configFile }) {
  const cfgPath = configFile || path.join(rootDir, '.htmlvalidate.json');
  const config = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const htmlvalidate = new HtmlValidate(config);

  const diagnostics = [];
  let errorCount = 0;
  let warningCount = 0;

  for (const relFile of files) {
    const absFile = path.join(rootDir, relFile);
    const content = fs.readFileSync(absFile, 'utf8');
    const report = await htmlvalidate.validateString(content, relFile);
    for (const result of report.results) {
      for (const msg of result.messages) {
        const severity = msg.severity === 2 ? 'error' : 'warning';
        if (severity === 'error') errorCount += 1;
        else warningCount += 1;
        diagnostics.push({
          file: relFile,
          line: msg.line ?? 1,
          column: msg.column ?? 1,
          ruleId: msg.ruleId || 'html-validate',
          severity,
          message: msg.message,
        });
      }
    }
  }

  return {
    passed: errorCount === 0,
    filesChecked: files.length,
    errorCount,
    warningCount,
    diagnostics,
  };
}

/**
 * Validate standalone CSS files and inline <style> blocks inside HTML files with stylelint.
 * @param {{ cssFiles: string[], htmlFiles: string[] }} fileGroups
 * @param {{ rootDir: string, configFile?: string }} options
 */
export async function validateCssFiles({ cssFiles = [], htmlFiles = [] }, { rootDir, configFile }) {
  const cfgPath = configFile || path.join(rootDir, '.stylelintrc.json');
  const diagnostics = [];
  let errorCount = 0;
  let warningCount = 0;
  let filesChecked = 0;

  if (cssFiles.length > 0) {
    filesChecked += cssFiles.length;
    const res = await stylelint.lint({
      files: cssFiles,
      cwd: rootDir,
      configFile: cfgPath,
      allowEmptyInput: true,
    });
    for (const r of res.results) {
      const relFile = path.relative(rootDir, r.source || '').replace(/\\/g, '/');
      for (const w of r.warnings) {
        const severity = w.severity === 'error' ? 'error' : 'warning';
        if (severity === 'error') errorCount += 1;
        else warningCount += 1;
        diagnostics.push({
          file: relFile,
          line: w.line ?? 1,
          column: w.column ?? 1,
          ruleId: w.rule || 'stylelint',
          severity,
          message: w.text,
        });
      }
    }
  }

  for (const relHtml of htmlFiles) {
    const absHtml = path.join(rootDir, relHtml);
    const html = fs.readFileSync(absHtml, 'utf8');
    const blocks = extractStyleBlocks(html);
    if (blocks.length === 0) continue;
    filesChecked += 1;

    for (const block of blocks) {
      if (!block.css.trim()) continue;
      const res = await stylelint.lint({
        code: block.css,
        codeFilename: absHtml,
        cwd: rootDir,
        configFile: cfgPath,
      });
      for (const r of res.results) {
        for (const w of r.warnings) {
          const severity = w.severity === 'error' ? 'error' : 'warning';
          if (severity === 'error') errorCount += 1;
          else warningCount += 1;
          diagnostics.push({
            file: relHtml,
            line: (w.line ?? 1) + block.startLine - 1,
            column: w.column ?? 1,
            ruleId: w.rule || 'stylelint',
            severity,
            message: w.text,
          });
        }
      }
    }
  }

  return {
    passed: errorCount === 0,
    filesChecked,
    errorCount,
    warningCount,
    diagnostics,
  };
}

/**
 * Run HTML and/or CSS validation across the repository.
 * @param {{ rootDir?: string, htmlOnly?: boolean, cssOnly?: boolean, requireDist?: boolean }} [options]
 */
export async function validateMarkup({
  rootDir = DEFAULT_ROOT_DIR,
  htmlOnly = false,
  cssOnly = false,
  requireDist = false,
} = {}) {
  const { htmlFiles, cssFiles, distMissing } = discoverMarkupFiles(rootDir, { requireDist });

  const html = cssOnly
    ? null
    : await validateHtmlFiles(htmlFiles, { rootDir });

  const css = htmlOnly
    ? null
    : await validateCssFiles({ cssFiles, htmlFiles }, { rootDir });

  const passed =
    !distMissing &&
    (html ? html.passed : true) &&
    (css ? css.passed : true);

  return {
    passed,
    distMissing,
    html,
    css,
  };
}

function printDiagnostics(label, result) {
  if (!result) return;
  const badge = result.passed ? 'PASS' : 'FAIL';
  console.log(
    `  ${badge}  ${label}: ${result.filesChecked} file(s), ${result.errorCount} error(s), ${result.warningCount} warning(s)`,
  );
  for (const d of result.diagnostics) {
    const tag = d.severity === 'error' ? 'ERROR' : 'WARN';
    console.log(`        ${tag} ${d.file}:${d.line}:${d.column} [${d.ruleId}] ${d.message}`);
  }
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const htmlOnly = args.has('--html-only');
  const cssOnly = args.has('--css-only');
  const requireDist = args.has('--require-dist');
  const jsonOutput = args.has('--json');

  const summary = await validateMarkup({
    rootDir: DEFAULT_ROOT_DIR,
    htmlOnly,
    cssOnly,
    requireDist,
  });

  if (jsonOutput) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log('\n=== HTML & CSS Validation ===');
    if (summary.distMissing) {
      console.error('  FAIL  dist/index.html is missing (required by --require-dist). Run "npm run build:web" first.');
    }
    printDiagnostics('HTML (html-validate)', summary.html);
    printDiagnostics('CSS (stylelint)', summary.css);
    console.log(summary.passed ? '\nAll markup validation checks passed.\n' : '\nMarkup validation failed.\n');
  }

  process.exit(summary.passed ? 0 : 1);
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isDirectRun) {
  main().catch((err) => {
    console.error('[validate-markup] Error:', err);
    process.exit(1);
  });
}

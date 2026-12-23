import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import {
  evaluateBudgets,
  formatBytes,
  loadBudgets,
  renderMarkdownTable,
  writeJsonReport,
} from './perf-lib.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.resolve(process.env.PERF_DIST_DIR || path.join(ROOT_DIR, 'dist'));
const BUDGETS_PATH = path.join(__dirname, 'budgets.json');
const REPORT_PATH = path.join(ROOT_DIR, 'reports', 'perf', 'bundle.json');

const AUDIO_EXTS = new Set(['.wav', '.mp3', '.ogg', '.m4a']);
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.svg', '.ico', '.gif']);

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

function extractHtmlScriptPaths(html) {
  const refs = new Set();
  const re = /<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
  let match;
  while ((match = re.exec(html)) !== null) {
    const src = match[1].split('?')[0].split('#')[0];
    if (src.startsWith('/')) {
      refs.add(src.replace(/^\/+/, ''));
    } else if (!src.startsWith('http://') && !src.startsWith('https://')) {
      refs.add(src.replace(/^\.\//, ''));
    }
  }
  return refs;
}

function isInitialRouteJs(relPosix, htmlScripts) {
  if (htmlScripts.has(relPosix)) return true;
  if (!relPosix.startsWith('_expo/static/js/web/') || !relPosix.endsWith('.js')) return false;
  const base = path.posix.basename(relPosix);
  return (
    base.startsWith('entry-') ||
    base.startsWith('__expo-metro-runtime-') ||
    base.startsWith('__common-') ||
    base.startsWith('_layout-') ||
    base.startsWith('index-')
  );
}

function main() {
  const indexHtmlPath = path.join(DIST_DIR, 'index.html');
  if (!fs.existsSync(indexHtmlPath)) {
    console.error(`[perf:bundle] Missing ${indexHtmlPath}. Run "npm run build:web" first.`);
    process.exit(1);
  }

  const indexHtml = fs.readFileSync(indexHtmlPath, 'utf8');
  const htmlScripts = extractHtmlScriptPaths(indexHtml);
  const allFiles = walkFiles(DIST_DIR).sort();

  const fileEntries = [];
  let totalDistRawBytes = 0;
  let totalDistGzipBytes = 0;
  let initialRouteJsRawBytes = 0;
  let initialRouteJsGzipBytes = 0;
  let playChunkRawBytes = 0;
  let playChunkGzipBytes = 0;
  let otherJsRawBytes = 0;
  let otherJsGzipBytes = 0;
  let audioTotalRawBytes = 0;
  let audioTotalGzipBytes = 0;
  let imagesTotalRawBytes = 0;
  let imagesTotalGzipBytes = 0;
  let largestJsChunkRawBytes = 0;
  let largestJsChunkGzipBytes = 0;
  let largestJsChunkName = '';

  const initialJsFiles = [];
  const routeChunks = [];

  for (const fullPath of allFiles) {
    const rel = path.relative(DIST_DIR, fullPath).split(path.sep).join('/');
    const ext = path.extname(fullPath).toLowerCase();
    const buf = fs.readFileSync(fullPath);
    const rawBytes = buf.byteLength;
    const gzipBytes = zlib.gzipSync(buf, { level: 6 }).byteLength;

    totalDistRawBytes += rawBytes;
    totalDistGzipBytes += gzipBytes;

    let category = 'other';
    if (ext === '.js' || ext === '.mjs') {
      const base = path.posix.basename(rel);
      if (rawBytes > largestJsChunkRawBytes) {
        largestJsChunkRawBytes = rawBytes;
        largestJsChunkGzipBytes = gzipBytes;
        largestJsChunkName = rel;
      }
      if (isInitialRouteJs(rel, htmlScripts)) {
        category = 'js-initial';
        initialRouteJsRawBytes += rawBytes;
        initialRouteJsGzipBytes += gzipBytes;
        initialJsFiles.push({ file: rel, rawBytes, gzipBytes });
      } else if (rel.startsWith('_expo/static/js/web/') && base.startsWith('play-')) {
        category = 'js-play';
        playChunkRawBytes += rawBytes;
        playChunkGzipBytes += gzipBytes;
        routeChunks.push({ file: base, route: '/play', rawBytes, gzipBytes });
      } else {
        category = 'js-lazy';
        otherJsRawBytes += rawBytes;
        otherJsGzipBytes += gzipBytes;
        const routeMatch = /^([a-zA-Z0-9_-]+)-[a-f0-9]+\.js$/.exec(base);
        routeChunks.push({
          file: base,
          route: routeMatch ? `/${routeMatch[1]}` : base,
          rawBytes,
          gzipBytes,
        });
      }
    } else if (AUDIO_EXTS.has(ext)) {
      category = 'audio';
      audioTotalRawBytes += rawBytes;
      audioTotalGzipBytes += gzipBytes;
    } else if (IMAGE_EXTS.has(ext)) {
      category = 'image';
      imagesTotalRawBytes += rawBytes;
      imagesTotalGzipBytes += gzipBytes;
    }

    fileEntries.push({ file: rel, category, rawBytes, gzipBytes });
  }

  const metrics = {
    fileCount: fileEntries.length,
    initialRouteJsRawBytes,
    initialRouteJsGzipBytes,
    playChunkRawBytes,
    playChunkGzipBytes,
    otherJsRawBytes,
    otherJsGzipBytes,
    largestJsChunkRawBytes,
    largestJsChunkGzipBytes,
    audioTotalRawBytes,
    audioTotalGzipBytes,
    imagesTotalRawBytes,
    imagesTotalGzipBytes,
    totalDistRawBytes,
    totalDistGzipBytes,
  };

  const budgets = loadBudgets(BUDGETS_PATH);
  const evaluation = evaluateBudgets(metrics, budgets.bundle);

  const report = {
    suite: 'bundle',
    timestamp: new Date().toISOString(),
    distDir: DIST_DIR,
    gzipLevel: 6,
    passed: evaluation.passed,
    metrics,
    directions: Object.fromEntries(Object.keys(metrics).map((k) => [k, 'lower'])),
    largestJsChunkName,
    initialJsFiles: initialJsFiles.sort((a, b) => b.gzipBytes - a.gzipBytes),
    routeChunks: routeChunks.sort((a, b) => b.gzipBytes - a.gzipBytes),
    filesTop15: [...fileEntries].sort((a, b) => b.rawBytes - a.rawBytes).slice(0, 15),
    budgets: evaluation,
  };

  writeJsonReport(REPORT_PATH, report);

  console.log('\n=== Web Bundle & Asset Budget Audit (gzip-6) ===');
  console.log(
    renderMarkdownTable(
      ['Check', 'Actual', 'Budget', 'Margin', 'Status'],
      evaluation.checks.map((c) => [
        c.label,
        formatBytes(c.actual),
        c.max !== null ? `<= ${formatBytes(c.max)}` : `>= ${formatBytes(c.min)}`,
        c.marginPct !== null ? `${c.marginPct > 0 ? '+' : ''}${c.marginPct}%` : 'n/a',
        c.passed ? 'PASS' : 'FAIL',
      ]),
    ),
  );
  console.log(`\nInitial JS files (${initialJsFiles.length}):`);
  for (const f of report.initialJsFiles) {
    console.log(`  - ${path.posix.basename(f.file)}: ${formatBytes(f.rawBytes)} raw / ${formatBytes(f.gzipBytes)} gzip`);
  }
  console.log(`Largest JS chunk: ${path.posix.basename(largestJsChunkName)} (${formatBytes(largestJsChunkRawBytes)} raw / ${formatBytes(largestJsChunkGzipBytes)} gzip)`);
  console.log(`Total dist/: ${fileEntries.length} files, ${formatBytes(totalDistRawBytes)} raw / ${formatBytes(totalDistGzipBytes)} gzip`);
  console.log(`Report written: ${REPORT_PATH}`);

  if (!evaluation.passed) {
    console.error('\n[perf:bundle] FAILED budget checks:');
    for (const f of evaluation.failures) {
      console.error(`  - ${f.label}: ${f.reason}`);
    }
    process.exit(1);
  }
  console.log('\n[perf:bundle] PASS');
}

main();

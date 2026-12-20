import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PNG } from 'pngjs';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const ASSETS_DIR = path.join(ROOT_DIR, 'assets');

// Matches CLUB_PATH trefoil geometry from src/components/cards/SvgCard.tsx
const CLUB_PATH =
  'M 0 -9.8 A 4.4 4.4 0 1 1 0 -1.0 A 4.4 4.4 0 1 1 0 -9.8 Z ' +
  'M -5.1 -2.8 A 4.3 4.3 0 1 1 -5.1 5.8 A 4.3 4.3 0 1 1 -5.1 -2.8 Z ' +
  'M 5.1 -2.8 A 4.3 4.3 0 1 1 5.1 5.8 A 4.3 4.3 0 1 1 5.1 -2.8 Z ' +
  'M -2.2 1.2 L 2.2 1.2 L 1.2 6.5 C 1.8 8.5 3 9.7 4.4 10.5 L -4.4 10.5 C -3 9.7 -1.8 8.5 -1.2 6.5 Z';

function findBrowserExecutable() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  for (const exe of candidates) {
    if (fs.existsSync(exe)) return exe;
  }
  throw new Error('Could not find Chrome or Edge executable for SVG rasterization.');
}

function sheepHeadGroup(transform, { bold = false } = {}) {
  const outerStroke = bold ? 2.8 : 2.2;
  const faceStroke = bold ? 2.4 : 2.0;
  const curlStroke = bold ? 2.2 : 1.8;
  const crownStroke = bold ? 2.2 : 1.8;
  return `
    <g transform="${transform}">
      <!-- Floppy sheep ears -->
      <path d="M -21 -7 C -34 -7, -43 2, -41 11 C -39 17, -29 16, -23 7 Z"
            fill="#3E3834" stroke="#1E1B18" stroke-width="${outerStroke}" stroke-linejoin="round" />
      <path d="M -24 -3 C -32 -3, -38 3, -37 9 C -35 13, -29 12, -24 5 Z" fill="#F2A7B0" />
      <path d="M 21 -7 C 34 -7, 43 2, 41 11 C 39 17, 29 16, 23 7 Z"
            fill="#3E3834" stroke="#1E1B18" stroke-width="${outerStroke}" stroke-linejoin="round" />
      <path d="M 24 -3 C 32 -3, 38 3, 37 9 C 35 13, 29 12, 24 5 Z" fill="#F2A7B0" />

      <!-- Fluffy cream wool head & cheeks -->
      <path d="M -12 -22 C -8 -30, 8 -30, 12 -22 C 20 -26, 28 -20, 26 -11 C 33 -7, 34 4, 28 10 C 31 18, 24 26, 15 24 C 12 31, 3 32, 0 28 C -3 32, -12 31, -15 24 C -24 26, -31 18, -28 10 C -34 4, -33 -7, -26 -11 C -28 -20, -20 -26, -12 -22 Z"
            fill="#FAF6EC" stroke="#1E1B18" stroke-width="${outerStroke}" stroke-linejoin="round" />
      <path d="M -24 14 C -21 23, -12 29, 0 27 C 12 29, 21 23, 24 14 C 19 21, 10 24, 0 23 C -10 24, -19 21, -24 14 Z"
            fill="#E5DCC7" />

      <!-- Sheep face -->
      <path d="M -19 -2 C -19 -14, -10 -18, 0 -18 C 10 -18, 19 -14, 19 -2 C 21 11, 14 22, 0 22 C -14 22, -21 11, -19 -2 Z"
            fill="url(#faceGrad)" stroke="#1E1B18" stroke-width="${faceStroke}" />

      <!-- Cute forehead wool curls -->
      <path d="M -18 -9 C -18 -17, -9 -19, -5 -14 C -2 -19, 6 -19, 8 -14 C 12 -18, 19 -16, 18 -9 C 14 -5, 9 -7, 6 -9 C 2 -5, -3 -5, -6 -9 C -10 -6, -15 -6, -18 -9 Z"
            fill="#FAF6EC" stroke="#1E1B18" stroke-width="${curlStroke}" stroke-linejoin="round" />

      <!-- Glossy expressive eyes -->
      <circle cx="-9.2" cy="1.5" r="4.8" fill="#FFFDF8" />
      <circle cx="-8.8" cy="1.7" r="3.3" fill="#171513" />
      <circle cx="-9.9" cy="0.3" r="1.3" fill="#FFFFFF" />
      <circle cx="-7.5" cy="3.1" r="0.65" fill="#FFFFFF" />

      <circle cx="9.2" cy="1.5" r="4.8" fill="#FFFDF8" />
      <circle cx="8.8" cy="1.7" r="3.3" fill="#171513" />
      <circle cx="7.7" cy="0.3" r="1.3" fill="#FFFFFF" />
      <circle cx="10.1" cy="3.1" r="0.65" fill="#FFFFFF" />

      <!-- Rosy cheeks -->
      <ellipse cx="-13.2" cy="7.8" rx="3.3" ry="2.0" fill="#F48F9E" fill-opacity="0.78" />
      <ellipse cx="13.2" cy="7.8" rx="3.3" ry="2.0" fill="#F48F9E" fill-opacity="0.78" />

      <!-- Nose & sweet smile -->
      <path d="M -3.2 8.2 Q 0 7.1 3.2 8.2 Q 2.6 11.4 0 11.8 Q -2.6 11.4 -3.2 8.2 Z" fill="#F4A6B2" />
      <path d="M 0 11.8 L 0 13.4 M -4.6 13.4 Q -2.3 16.0 0 13.4 Q 2.3 16.0 4.6 13.4"
            fill="none" stroke="#FAF6EC" stroke-width="${bold ? 2.0 : 1.6}" stroke-linecap="round" stroke-linejoin="round" />

      <!-- Regal Queen's crown with Club jewel -->
      <path d="M -16 -22 L -20 -38 L -8 -31 L 0 -44 L 8 -31 L 20 -38 L 16 -22 Z"
            fill="url(#goldGrad)" stroke="#78350F" stroke-width="${crownStroke}" stroke-linejoin="round" />
      <circle cx="0" cy="-45.5" r="2.8" fill="#FFFBEB" stroke="#92400E" stroke-width="1.2" />
      <circle cx="-20.5" cy="-39.2" r="2.3" fill="#FFFBEB" stroke="#92400E" stroke-width="1.2" />
      <circle cx="20.5" cy="-39.2" r="2.3" fill="#FFFBEB" stroke="#92400E" stroke-width="1.2" />
      <path d="M -17 -24 Q 0 -20.5 17 -24 L 16 -19 Q 0 -15.5 -16 -19 Z"
            fill="#D97706" stroke="#78350F" stroke-width="1.4" stroke-linejoin="round" />

      <!-- Center Club (♣) jewel -->
      <circle cx="0" cy="-29.5" r="6.6" fill="#FFFDF5" stroke="#92400E" stroke-width="1.3" />
      <g transform="translate(0, -29.5) scale(0.5)">
        <path d="${CLUB_PATH}" fill="#15803D" />
      </g>
    </g>
  `;
}

const SHARED_DEFS = `
  <defs>
    <radialGradient id="feltGrad" cx="50%" cy="46%" r="62%">
      <stop offset="0%" stop-color="#355B2D" />
      <stop offset="65%" stop-color="#263822" />
      <stop offset="100%" stop-color="#182716" />
    </radialGradient>
    <linearGradient id="goldGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FDE68A" />
      <stop offset="50%" stop-color="#F7C631" />
      <stop offset="100%" stop-color="#C98A16" />
    </linearGradient>
    <linearGradient id="faceGrad" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#564C45" />
      <stop offset="100%" stop-color="#38322E" />
    </linearGradient>
  </defs>
`;

function buildAppIconSvg() {
  // Full-bleed square felt crest for iOS / legacy icon (1024x1024)
  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 120 120">
      ${SHARED_DEFS}
      <rect x="0" y="0" width="120" height="120" fill="url(#feltGrad)" />
      <rect x="7" y="7" width="106" height="106" rx="20" fill="none" stroke="#F7C631" stroke-opacity="0.82" stroke-width="2" />
      <text x="19" y="26.5" text-anchor="middle" font-family="system-ui, -apple-system, Segoe UI, Arial, sans-serif" font-size="16" font-weight="900" fill="#FAF6EC">Q</text>
      <g transform="translate(19, 36) scale(0.56)">
        <path d="${CLUB_PATH}" fill="#6EE787" />
      </g>
      ${sheepHeadGroup('translate(63, 70) scale(0.92)')}
    </svg>
  `;
}

function buildFaviconSvg() {
  // Crisp rounded-square badge for web favicon (48x48)
  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 120 120">
      ${SHARED_DEFS}
      <rect x="1" y="1" width="118" height="118" rx="26" fill="url(#feltGrad)" />
      <rect x="6.5" y="6.5" width="107" height="107" rx="20" fill="none" stroke="#F7C631" stroke-opacity="0.88" stroke-width="2.6" />
      <text x="20" y="27.5" text-anchor="middle" font-family="system-ui, -apple-system, Segoe UI, Arial, sans-serif" font-size="18" font-weight="900" fill="#FFFFFF">Q</text>
      <g transform="translate(20, 38.5) scale(0.62)">
        <path d="${CLUB_PATH}" fill="#6EE787" />
      </g>
      ${sheepHeadGroup('translate(64, 71) scale(0.93)', { bold: true })}
    </svg>
  `;
}

function buildSplashIconSvg() {
  // Rounded crest emblem centered on transparent background (1024x1024)
  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 120 120">
      ${SHARED_DEFS}
      <rect x="4" y="4" width="112" height="112" rx="26" fill="url(#feltGrad)" stroke="#45753C" stroke-width="2" />
      <rect x="9" y="9" width="102" height="102" rx="21" fill="none" stroke="#F7C631" stroke-opacity="0.82" stroke-width="1.8" />
      <text x="21" y="27.5" text-anchor="middle" font-family="system-ui, -apple-system, Segoe UI, Arial, sans-serif" font-size="15.5" font-weight="900" fill="#FAF6EC">Q</text>
      <g transform="translate(21, 36.5) scale(0.54)">
        <path d="${CLUB_PATH}" fill="#6EE787" />
      </g>
      ${sheepHeadGroup('translate(63, 70) scale(0.89)')}
    </svg>
  `;
}

function buildAndroidForegroundSvg() {
  // Adaptive icon foreground: safe zone is central 66% diameter (radius ~39.6 around 60,60)
  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 120 120">
      ${SHARED_DEFS}
      <text x="32.5" y="34" text-anchor="middle" font-family="system-ui, -apple-system, Segoe UI, Arial, sans-serif" font-size="13.5" font-weight="900" fill="#FAF6EC">Q</text>
      <g transform="translate(32.5, 42) scale(0.46)">
        <path d="${CLUB_PATH}" fill="#6EE787" />
      </g>
      ${sheepHeadGroup('translate(63, 67.5) scale(0.75)')}
    </svg>
  `;
}

function buildAndroidBackgroundSvg() {
  // Adaptive icon background: matches felt gradient (512x512)
  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 120 120">
      ${SHARED_DEFS}
      <rect x="0" y="0" width="120" height="120" fill="url(#feltGrad)" />
    </svg>
  `;
}

function buildAndroidMonochromeSvg() {
  // Pure white silhouette with transparent cutouts inside Android safe zone (432x432)
  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="432" height="432" viewBox="0 0 120 120">
      <defs>
        <mask id="monoMask">
          <rect x="0" y="0" width="120" height="120" fill="black" />
          <g transform="translate(60, 67) scale(0.82)">
            <!-- Solid white outer sheep + crown + ears -->
            <path d="M -21 -7 C -34 -7, -43 2, -41 11 C -39 17, -29 16, -23 7 Z" fill="white" />
            <path d="M 21 -7 C 34 -7, 43 2, 41 11 C 39 17, 29 16, 23 7 Z" fill="white" />
            <path d="M -12 -22 C -8 -30, 8 -30, 12 -22 C 20 -26, 28 -20, 26 -11 C 33 -7, 34 4, 28 10 C 31 18, 24 26, 15 24 C 12 31, 3 32, 0 28 C -3 32, -12 31, -15 24 C -24 26, -31 18, -28 10 C -34 4, -33 -7, -26 -11 C -28 -20, -20 -26, -12 -22 Z" fill="white" />
            <path d="M -16 -22 L -20 -38 L -8 -31 L 0 -44 L 8 -31 L 20 -38 L 16 -22 Z" fill="white" />
            <circle cx="0" cy="-45.5" r="2.8" fill="white" />
            <circle cx="-20.5" cy="-39.2" r="2.3" fill="white" />
            <circle cx="20.5" cy="-39.2" r="2.3" fill="white" />

            <!-- Cutout gap between crown and wool -->
            <path d="M -17 -22.5 Q 0 -19 17 -22.5" fill="none" stroke="black" stroke-width="2.6" stroke-linecap="round" />

            <!-- Cutout Club (♣) inside crown -->
            <g transform="translate(0, -29.5) scale(0.56)">
              <path d="${CLUB_PATH}" fill="black" />
            </g>

            <!-- Cutout face outline & features -->
            <path d="M -19 -2 C -19 -14, -10 -18, 0 -18 C 10 -18, 19 -14, 19 -2 C 21 11, 14 22, 0 22 C -14 22, -21 11, -19 -2 Z"
                  fill="none" stroke="black" stroke-width="2.6" />
            <path d="M -18 -9 C -18 -17, -9 -19, -5 -14 C -2 -19, 6 -19, 8 -14 C 12 -18, 19 -16, 18 -9 C 14 -5, 9 -7, 6 -9 C 2 -5, -3 -5, -6 -9 C -10 -6, -15 -6, -18 -9 Z"
                  fill="white" stroke="black" stroke-width="2.2" stroke-linejoin="round" />

            <!-- Cutout eyes (pupils) & nose/smile -->
            <circle cx="-9.2" cy="1.8" r="4.0" fill="black" />
            <circle cx="-10.2" cy="0.5" r="1.4" fill="white" />
            <circle cx="9.2" cy="1.8" r="4.0" fill="black" />
            <circle cx="8.2" cy="0.5" r="1.4" fill="white" />
            <path d="M -3.2 8.2 Q 0 7.1 3.2 8.2 Q 2.6 11.4 0 11.8 Q -2.6 11.4 -3.2 8.2 Z" fill="black" />
            <path d="M 0 11.8 L 0 13.4 M -4.6 13.4 Q -2.3 16.0 0 13.4 Q 2.3 16.0 4.6 13.4"
                  fill="none" stroke="black" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
          </g>
        </mask>
      </defs>
      <rect x="0" y="0" width="120" height="120" fill="#FFFFFF" mask="url(#monoMask)" />
    </svg>
  `;
}

function renderSvgToPng(browserExe, svgContent, width, height, outPath) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheepshead-brand-'));
  const htmlPath = path.join(tmpDir, 'render.html');
  const rawPath = path.join(tmpDir, 'raw.png');
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body {
    margin: 0;
    padding: 0;
    width: ${width}px;
    height: ${height}px;
    overflow: hidden;
    background: transparent;
  }
  svg {
    display: block;
    width: ${width}px;
    height: ${height}px;
  }
</style>
</head>
<body>${svgContent}</body>
</html>`;
  fs.writeFileSync(htmlPath, html, 'utf8');

  try {
    execFileSync(
      browserExe,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        '--default-background-color=00000000',
        '--hide-scrollbars',
        '--force-device-scale-factor=1',
        `--window-size=${width},${height}`,
        `--screenshot=${rawPath}`,
        pathToFileURL(htmlPath).href,
      ],
      { stdio: 'pipe' }
    );

    const buf = fs.readFileSync(rawPath);
    const png = PNG.sync.read(buf);
    if (png.width === width && png.height === height) {
      fs.writeFileSync(outPath, buf);
    } else {
      // Crop exact top-left WxH if headless window chrome altered output dimensions
      const exact = new PNG({ width, height });
      PNG.bitblt(png, exact, 0, 0, Math.min(width, png.width), Math.min(height, png.height), 0, 0);
      fs.writeFileSync(outPath, PNG.sync.write(exact));
    }

    const verified = PNG.sync.read(fs.readFileSync(outPath));
    if (verified.width !== width || verified.height !== height) {
      throw new Error(`Dimension mismatch for ${outPath}: got ${verified.width}x${verified.height}`);
    }
    console.log(`Generated ${path.relative(ROOT_DIR, outPath)} (${verified.width}x${verified.height})`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

const browserExe = findBrowserExecutable();
const jobs = [
  { file: 'icon.png', width: 1024, height: 1024, svg: buildAppIconSvg() },
  { file: 'favicon.png', width: 48, height: 48, svg: buildFaviconSvg() },
  { file: 'splash-icon.png', width: 1024, height: 1024, svg: buildSplashIconSvg() },
  { file: 'android-icon-foreground.png', width: 512, height: 512, svg: buildAndroidForegroundSvg() },
  { file: 'android-icon-background.png', width: 512, height: 512, svg: buildAndroidBackgroundSvg() },
  { file: 'android-icon-monochrome.png', width: 432, height: 432, svg: buildAndroidMonochromeSvg() },
];

for (const job of jobs) {
  renderSvgToPng(browserExe, job.svg, job.width, job.height, path.join(ASSETS_DIR, job.file));
}

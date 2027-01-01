import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAuthServer } from '../server/authServer.mjs';
import { createMemoryStore } from '../server/firestoreStore.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.resolve(process.env.E2E_DIST_DIR || path.join(ROOT_DIR, 'dist'));
const HOST = (process.env.E2E_HOST || '127.0.0.1').trim();
const PORT = Number(process.env.E2E_PORT || 4173);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
};

const INDEX_HTML_PATH = path.join(DIST_DIR, 'index.html');
if (!fs.existsSync(INDEX_HTML_PATH)) {
  console.error(`[serve-e2e] Missing ${INDEX_HTML_PATH}. Run "npm run build:web" first.`);
  process.exit(1);
}

// Build a static allowlist Map once at startup (caching buffers in memory so repeated
// E2E/perf/mutation runs never re-open files from disk).
const STATIC_FILES = new Map();
function indexDistFiles(dir, prefix = '') {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    const urlPath = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      indexDistFiles(fullPath, urlPath);
    } else if (entry.isFile()) {
      const ext = path.extname(fullPath).toLowerCase();
      const mime =
        path.basename(fullPath) === 'manifest.json'
          ? 'application/manifest+json; charset=utf-8'
          : MIME_TYPES[ext] || 'application/octet-stream';
      const cacheControl =
        ext === '.html'
          ? 'no-cache'
          : fullPath.includes(`${path.sep}_expo${path.sep}static${path.sep}`) ||
              fullPath.includes(`${path.sep}assets${path.sep}`) ||
              fullPath.includes(`${path.sep}fonts${path.sep}`)
            ? 'public, max-age=31536000, immutable'
            : 'public, max-age=3600';
      STATIC_FILES.set(urlPath, {
        body: fs.readFileSync(fullPath),
        mime,
        cacheControl,
      });
    }
  }
}
indexDistFiles(DIST_DIR);
const INDEX_ASSET = STATIC_FILES.get('/index.html');

const silentLogger = {
  emit() {},
  debug() {},
  info() {},
  warn() {},
  error() {},
  critical() {},
};

const apiOrigin = `http://${HOST}:${PORT}`;
const store = createMemoryStore();
const authServer = createAuthServer({
  store,
  authSecret:
    process.env.AUTH_SECRET ||
    'e2e-authjs-test-secret-0123456789abcdef0123456789abcdef',
  googleClientId: process.env.AUTH_GOOGLE_ID || 'e2e-google-client-id',
  googleClientSecret: process.env.AUTH_GOOGLE_SECRET || 'e2e-google-client-secret',
  appleClientId: process.env.AUTH_APPLE_ID || 'com.sheepsheadfold.e2e',
  appleClientSecret: process.env.AUTH_APPLE_SECRET || 'e2e-apple-client-secret',
  allowKeycloakTestProvider: process.env.ALLOW_KEYCLOAK_TEST_PROVIDER === '1',
  allowedOrigins: [apiOrigin, `http://localhost:${PORT}`],
  secureCookie: false,
  rateLimitMax: 300,
  profileRateLimitMax: 1000,
  logger: silentLogger,
});

const STATIC_SECURITY_HEADERS = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.googleusercontent.com https://*.ggpht.com; media-src 'self' blob:; connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};

function sendStaticAsset(req, res, asset, isHtmlFallback = false) {
  res.writeHead(200, {
    ...STATIC_SECURITY_HEADERS,
    'Content-Type': asset.mime,
    'Content-Length': asset.body.byteLength,
    'Cache-Control': isHtmlFallback ? 'no-cache' : asset.cacheControl,
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  res.end(asset.body);
}

const server = http.createServer((req, res) => {
  const rawUrl = req.url || '/';
  const qIndex = rawUrl.indexOf('?');
  const pathname = qIndex >= 0 ? rawUrl.slice(0, qIndex) : rawUrl;

  if (pathname === '/health' || pathname === '/healthz') {
    req.url = '/api/health';
    authServer.emit('request', req, res);
    return;
  }

  if (pathname.startsWith('/api/')) {
    authServer.emit('request', req, res);
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed\n');
    return;
  }

  if (pathname === '/' || pathname === '') {
    sendStaticAsset(req, res, INDEX_ASSET, true);
    return;
  }

  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request\n');
    return;
  }
  const normalized = path.posix.normalize(decoded);
  if (normalized.includes('\0') || normalized.startsWith('..')) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request\n');
    return;
  }

  const staticAsset = STATIC_FILES.get(normalized);
  if (staticAsset) {
    sendStaticAsset(req, res, staticAsset, false);
    return;
  }

  // If the request clearly looks like a missing static asset (has extension), return 404.
  const ext = path.extname(normalized);
  if (ext && ext !== '.html') {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found\n');
    return;
  }

  // SPA fallback matching deploy/nginx.conf.template
  sendStaticAsset(req, res, INDEX_ASSET, true);
});

server.listen(PORT, HOST, () => {
  console.log(`[serve-e2e] Ready at http://${HOST}:${PORT} (dist=${DIST_DIR})`);
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  server.closeAllConnections?.();
  server.close();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.stdin.on('end', shutdown);
process.stdin.on('close', shutdown);

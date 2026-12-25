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

if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  console.error(`[serve-e2e] Missing ${path.join(DIST_DIR, 'index.html')}. Run "npm run build:web" first.`);
  process.exit(1);
}
const DIST_REAL = fs.realpathSync(DIST_DIR);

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
  allowedOrigins: [apiOrigin, `http://localhost:${PORT}`],
  allowedRedirectUris: [`${apiOrigin}/auth/callback`, 'sheepshead://auth/callback'],
  secureCookie: false,
  logger: silentLogger,
});

function resolveSafeStaticPath(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  const normalized = path.posix.normalize(decoded);
  if (normalized.includes('\0') || normalized.startsWith('..')) return null;
  const rel = normalized.replace(/^\/+/, '');
  const fullPath = path.resolve(DIST_REAL, rel);
  if (fullPath !== DIST_REAL && !fullPath.startsWith(DIST_REAL + path.sep)) {
    return null;
  }
  if (!fs.existsSync(fullPath)) return { path: fullPath, exists: false };
  const realPath = fs.realpathSync(fullPath);
  if (realPath !== DIST_REAL && !realPath.startsWith(DIST_REAL + path.sep)) {
    return null;
  }
  const stat = fs.statSync(realPath);
  return { path: realPath, exists: stat.isFile() };
}

const STATIC_SECURITY_HEADERS = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.googleusercontent.com https://*.ggpht.com; media-src 'self' blob:; connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
};

function sendFile(req, res, filePath, isHtmlFallback = false) {
  const safeFile = fs.realpathSync(filePath);
  if (safeFile !== DIST_REAL && !safeFile.startsWith(DIST_REAL + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden\n');
    return;
  }
  const ext = path.extname(safeFile).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const cacheControl =
    isHtmlFallback || ext === '.html'
      ? 'no-cache'
      : safeFile.includes(`${path.sep}_expo${path.sep}static${path.sep}`) ||
          safeFile.includes(`${path.sep}assets${path.sep}`)
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=3600';

  res.writeHead(200, {
    ...STATIC_SECURITY_HEADERS,
    'Content-Type': mime,
    'Cache-Control': cacheControl,
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(safeFile);
  stream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    res.end();
  });
  stream.pipe(res);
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
    sendFile(req, res, path.join(DIST_DIR, 'index.html'), true);
    return;
  }

  const candidate = resolveSafeStaticPath(pathname);
  if (!candidate) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request\n');
    return;
  }

  if (candidate.exists) {
    sendFile(req, res, candidate.path, false);
    return;
  }

  // If the request clearly looks like a missing static asset (has extension), return 404.
  const ext = path.extname(pathname);
  if (ext && ext !== '.html') {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found\n');
    return;
  }

  // SPA fallback matching deploy/nginx.conf.template
  sendFile(req, res, path.join(DIST_DIR, 'index.html'), true);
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

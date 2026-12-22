import path from 'node:path';
import { createAuthServer } from './authServer.mjs';

const port = Number(process.env.AUTH_PORT || process.env.PORT || 8787);
const host = (process.env.AUTH_HOST || process.env.HOST || '127.0.0.1').trim();
const dataDir = process.env.DATA_DIR || path.resolve(process.cwd(), '.auth-data');

if (process.env.NODE_ENV === 'production' && !process.env.SESSION_SECRET?.trim()) {
  if (process.env.ALLOW_DEGRADED_AUTH === '1') {
    console.warn(
      'SESSION_SECRET is not mounted; Auth API running in degraded mode (Guest play unaffected).',
    );
  } else {
    console.error('SESSION_SECRET is required in production.');
    process.exit(1);
  }
}

const server = createAuthServer({ dataDir });
server.listen(port, host, () => {
  console.log(`Sheepshead Auth API listening on http://${host}:${port}`);
});

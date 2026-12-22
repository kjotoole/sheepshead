import path from 'node:path';
import { createAuthServer } from './authServer.mjs';

const port = Number(process.env.PORT || 8787);
const dataDir = process.env.DATA_DIR || path.resolve(process.cwd(), '.auth-data');

if (process.env.NODE_ENV === 'production' && !process.env.SESSION_SECRET) {
  console.error('SESSION_SECRET is required in production.');
  process.exit(1);
}

const server = createAuthServer({ dataDir });
server.listen(port, () => {
  console.log(`Sheepshead Auth API listening on http://localhost:${port}`);
});

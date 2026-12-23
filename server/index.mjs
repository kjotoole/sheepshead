import path from 'node:path';
import { createAuthServer } from './authServer.mjs';
import {
  createFileStore,
  createFirestoreStore,
  resolveGcpProjectId,
} from './firestoreStore.mjs';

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

async function createConfiguredStore() {
  const backend = (process.env.STORAGE_BACKEND || '').trim().toLowerCase();
  const wantsFirestore =
    backend === 'firestore' ||
    (!backend && Boolean(process.env.FIRESTORE_PROJECT_ID || process.env.K_SERVICE));

  if (wantsFirestore) {
    const projectId = await resolveGcpProjectId();
    if (projectId) {
      return createFirestoreStore({
        projectId,
        databaseId: process.env.FIRESTORE_DATABASE_ID || '(default)',
      });
    }
    console.warn(
      'Firestore requested but GCP project ID could not be resolved; falling back to local file store.',
    );
  }
  return createFileStore(dataDir);
}

const store = await createConfiguredStore();
const server = createAuthServer({ store, dataDir });
server.listen(port, host, () => {
  console.log(
    `Sheepshead Auth API listening on http://${host}:${port} (storage=${store.backend})`,
  );
});

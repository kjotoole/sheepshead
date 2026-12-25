import path from 'node:path';
import { createAuthServer } from './authServer.mjs';
import {
  createFileStore,
  createFirestoreStore,
  resolveGcpProjectId,
} from './firestoreStore.mjs';
import { createStructuredLogger } from './logger.mjs';

const port = Number(process.env.AUTH_PORT || process.env.PORT || 8787);
const host = (process.env.AUTH_HOST || process.env.HOST || '127.0.0.1').trim();
const dataDir = process.env.DATA_DIR || path.resolve(process.cwd(), '.auth-data');
const log = createStructuredLogger({ component: 'auth-api' });

if (process.env.NODE_ENV === 'production' && !process.env.SESSION_SECRET?.trim()) {
  if (process.env.ALLOW_DEGRADED_AUTH === '1') {
    log.warn(
      'degraded_auth_mode',
      'SESSION_SECRET is not mounted; Auth API running in degraded mode (Guest play unaffected).',
    );
  } else {
    log.critical('missing_session_secret', 'SESSION_SECRET is required in production.');
    process.exit(1);
  }
}

process.on('uncaughtException', (err) => {
  log.critical('uncaught_exception', err?.message || 'Uncaught exception', {
    errorName: err?.name,
    stack: err?.stack,
  });
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  log.error('unhandled_rejection', String(reason?.message || reason), {
    errorName: reason?.name,
    stack: reason?.stack,
  });
});

async function createConfiguredStore() {
  const backend = (process.env.STORAGE_BACKEND || '').trim().toLowerCase();
  const isCloudRunProd = process.env.NODE_ENV === 'production' && Boolean(process.env.K_SERVICE);
  const wantsFirestore =
    backend === 'firestore' ||
    (!backend && Boolean(process.env.FIRESTORE_PROJECT_ID || process.env.K_SERVICE));

  if (wantsFirestore) {
    let projectId = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      projectId = await resolveGcpProjectId();
      if (projectId) break;
      await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
    }
    if (projectId) {
      return createFirestoreStore({
        projectId,
        databaseId: process.env.FIRESTORE_DATABASE_ID || '(default)',
      });
    }
    if (backend === 'firestore' || isCloudRunProd) {
      log.critical(
        'firestore_project_unresolved',
        'Firestore is required in production/Cloud Run but GCP project ID could not be resolved.',
      );
      process.exit(1);
    }
    log.warn(
      'firestore_project_unresolved',
      'Firestore requested but GCP project ID could not be resolved; falling back to local file store.',
    );
  }
  return createFileStore(dataDir);
}

const store = await createConfiguredStore();
const server = createAuthServer({ store, dataDir, logger: log });
server.listen(port, host, () => {
  log.info(
    'server_started',
    `Sheepshead Auth API listening on http://${host}:${port} (storage=${store.backend})`,
    {
      context: {
        host,
        port,
        storageBackend: store.backend,
        oauthConfigured: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
      },
    },
  );
});

let shuttingDown = false;
function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info('server_shutdown', `Received ${signal}; shutting down Auth API gracefully.`);
  const forceTimer = setTimeout(() => process.exit(0), 5000);
  forceTimer.unref?.();
  server.close(() => {
    clearTimeout(forceTimer);
    process.exit(0);
  });
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

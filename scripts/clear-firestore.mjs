#!/usr/bin/env node
import { initFirebaseAdminFirestore } from '../server/authAdapter.mjs';
import {
  AUTHJS_FRESH_START_VERSION,
  ensureAuthJsFreshStart,
} from '../server/firestoreReset.mjs';
import { resolveGcpProjectId } from '../server/firestoreStore.mjs';

const args = process.argv.slice(2);
const confirmed = args.includes('--confirm');
const force = args.includes('--force');

if (!confirmed) {
  console.error(
    '[clear-firestore] Refusing to wipe Firestore without --confirm.\n' +
      'Usage: node scripts/clear-firestore.mjs --confirm [--force]',
  );
  process.exit(1);
}

async function main() {
  const projectId = await resolveGcpProjectId();
  if (!projectId) {
    console.error(
      '[clear-firestore] Missing GCP project ID. Set FIRESTORE_PROJECT_ID or GOOGLE_CLOUD_PROJECT.',
    );
    process.exit(1);
  }
  const databaseId = (process.env.FIRESTORE_DATABASE_ID || '(default)').trim();
  const db = initFirebaseAdminFirestore({ projectId, databaseId });
  const result = await ensureAuthJsFreshStart(db, {
    version: AUTHJS_FRESH_START_VERSION,
    force,
    logger: {
      info: (event, message, meta) => {
        console.log(JSON.stringify({ severity: 'INFO', event, message, ...meta }));
      },
    },
  });
  console.log(JSON.stringify({ ok: true, projectId, databaseId, ...result }));
}

main().catch((err) => {
  console.error('[clear-firestore] Failed:', err?.message || err);
  process.exit(1);
});

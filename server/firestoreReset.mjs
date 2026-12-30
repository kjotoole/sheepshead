export const AUTHJS_FRESH_START_VERSION = 'authjs-v2-fresh-start';
export const SYSTEM_META_COLLECTION = 'systemMeta';
export const SCHEMA_DOC_ID = 'authjs_schema_version';

/**
 * Performs a one-time, marker-gated recursive wipe of all Firestore collections
 * (except `systemMeta`) on initial deploy of the Auth.js schema so the database
 * starts completely fresh. Subsequent boots skip the wipe when the version marker
 * already matches `AUTHJS_FRESH_START_VERSION`.
 *
 * Fails closed by throwing on any Firestore error so startup / readiness never
 * silently ignores a failed reset.
 */
export async function ensureAuthJsFreshStart(firestoreDb, options = {}) {
  const {
    version = AUTHJS_FRESH_START_VERSION,
    force = false,
    logger = null,
    nowFn = () => new Date().toISOString(),
  } = options;

  if (!firestoreDb || typeof firestoreDb.collection !== 'function') {
    throw new Error('ensureAuthJsFreshStart requires a valid Firestore instance');
  }

  const metaRef = firestoreDb.collection(SYSTEM_META_COLLECTION).doc(SCHEMA_DOC_ID);
  if (!force) {
    const existingSnap = await metaRef.get();
    const existingData = existingSnap?.exists ? existingSnap.data() : null;
    if (existingData && existingData.version === version) {
      logger?.info?.(
        'db_fresh_start_skipped',
        `Firestore schema marker already matches ${version}; skipping initial reset.`,
        { context: { version } },
      );
      return { wiped: false, alreadyCurrent: true, clearedCollections: [] };
    }
  }

  const collections = await firestoreDb.listCollections();
  const clearedCollections = [];
  for (const colRef of collections) {
    const colId = String(colRef?.id || '').trim();
    if (!colId || colId === SYSTEM_META_COLLECTION) continue;
    await firestoreDb.recursiveDelete(colRef);
    clearedCollections.push(colId);
  }

  const clearedAt = nowFn();
  await metaRef.set({
    version,
    authEngine: 'authjs',
    clearedAt,
    clearedCollections,
  });

  logger?.info?.(
    'db_fresh_start_completed',
    `Cleared ${clearedCollections.length} Firestore collection(s) for fresh Auth.js start (${version}).`,
    {
      context: {
        version,
        clearedCollections,
        clearedAt,
      },
    },
  );

  return {
    wiped: true,
    alreadyCurrent: false,
    clearedCollections,
    clearedAt,
  };
}

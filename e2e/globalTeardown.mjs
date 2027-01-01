import fs from 'node:fs';
import path from 'node:path';
import { removeDirWithRetry } from '../scripts/playwright-env.mjs';

export default async function globalTeardown() {
  const directRoot = process.env.E2E_DIRECT_TMP_ROOT;
  if (!directRoot) return;

  await removeDirWithRetry(directRoot);

  const baseDir = path.dirname(directRoot);
  try {
    if (fs.readdirSync(baseDir).length === 0) {
      fs.rmdirSync(baseDir);
    }
  } catch {
    // Ignore if already removed or non-empty
  }
}

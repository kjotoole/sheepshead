import fs from 'node:fs';
import path from 'node:path';

const RETRYABLE_RM_CODES = new Set(['EBUSY', 'EPERM', 'ENOTEMPTY']);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function removeDirWithRetry(dirPath, attempts = 8, delayMs = 150) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      fs.rmSync(dirPath, { recursive: true, force: true });
      return;
    } catch (err) {
      const code = err && typeof err === 'object' ? err.code : undefined;
      if (code === 'ENOENT') return;
      if (!code || !RETRYABLE_RM_CODES.has(code) || i === attempts - 1) {
        return;
      }
      await sleep(delayMs);
    }
  }
}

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

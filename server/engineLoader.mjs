import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

let cached = null;

/**
 * Loads the compiled pure TypeScript Sheepshead engine (`.server-dist/engine/*`)
 * so the authoritative Node multiplayer server executes the exact same rules,
 * legal-play validation, AI, and hidden-information sanitizers as the client.
 */
export function loadEngine() {
  if (cached) return cached;
  const distRoot = path.resolve(__dirname, '../.server-dist/engine');
  cached = {
    ai: require(path.join(distRoot, 'ai.js')),
    apiVersion: require(path.join(distRoot, 'apiVersion.js')),
    bots: require(path.join(distRoot, 'bots.js')),
    botSearch: require(path.join(distRoot, 'botSearch.js')),
    cards: require(path.join(distRoot, 'cards.js')),
    handHistory: require(path.join(distRoot, 'handHistory.js')),
    handHistoryMeta: require(path.join(distRoot, 'handHistoryMeta.js')),
    matchSession: require(path.join(distRoot, 'matchSession.js')),
    online: require(path.join(distRoot, 'online.js')),
    playerMemory: require(path.join(distRoot, 'playerMemory.js')),
    protocol: require(path.join(distRoot, 'protocol.js')),
    rules: require(path.join(distRoot, 'rules.js')),
    settingsValidation: require(path.join(distRoot, 'settingsValidation.js')),
  };
  return cached;
}

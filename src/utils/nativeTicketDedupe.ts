export interface TicketExchangeOutcome {
  ok: boolean;
  code?: string;
}

export interface TicketExchangeDeduplicatorOptions {
  ttlMs?: number;
  maxEntries?: number;
  nowFn?: () => number;
}

interface CacheEntry<T> {
  promise: Promise<T>;
  settled: boolean;
  expiresAt: number;
}

const DEFAULT_TTL_MS = 30_000;
const DEFAULT_MAX_ENTRIES = 16;

/**
 * Coalesces concurrent native OAuth ticket exchanges and caches settled
 * non-network outcomes briefly so dual delivery (e.g. WebBrowser return +
 * Expo Router deep-link mount) never redeems a single-use ticket twice.
 */
export function createTicketExchangeDeduplicator<T extends TicketExchangeOutcome>(
  opts: TicketExchangeDeduplicatorOptions = {},
): {
  run: (ticket: string, executor: () => Promise<T>) => Promise<T>;
  clear: () => void;
} {
  const ttlMs = opts.ttlMs ?? DEFAULT_TTL_MS;
  const maxEntries = opts.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const nowFn = opts.nowFn ?? (() => Date.now());
  const entries = new Map<string, CacheEntry<T>>();

  function pruneExpired(now: number): void {
    for (const [key, entry] of entries) {
      if (entry.settled && entry.expiresAt <= now) {
        entries.delete(key);
      }
    }
  }

  function evictOverflow(): void {
    while (entries.size >= maxEntries) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey === undefined) break;
      entries.delete(oldestKey);
    }
  }

  function run(ticket: string, executor: () => Promise<T>): Promise<T> {
    const now = nowFn();
    pruneExpired(now);

    const existing = entries.get(ticket);
    if (existing) {
      return existing.promise;
    }

    evictOverflow();

    let resolveExec!: (value: T) => void;
    let rejectExec!: (reason: unknown) => void;
    const promise = new Promise<T>((resolve, reject) => {
      resolveExec = resolve;
      rejectExec = reject;
    });

    const entry: CacheEntry<T> = {
      promise,
      settled: false,
      expiresAt: Infinity,
    };
    entries.set(ticket, entry);

    let rawPromise: Promise<T>;
    try {
      rawPromise = Promise.resolve(executor());
    } catch (err) {
      if (entries.get(ticket) === entry) {
        entries.delete(ticket);
      }
      rejectExec(err);
      return promise;
    }

    rawPromise.then(
      (result) => {
        if (!result.ok && result.code === 'network') {
          if (entries.get(ticket) === entry) {
            entries.delete(ticket);
          }
        } else {
          entry.settled = true;
          entry.expiresAt = nowFn() + ttlMs;
        }
        resolveExec(result);
      },
      (err) => {
        if (entries.get(ticket) === entry) {
          entries.delete(ticket);
        }
        rejectExec(err);
      },
    );

    return promise;
  }

  function clear(): void {
    entries.clear();
  }

  return { run, clear };
}

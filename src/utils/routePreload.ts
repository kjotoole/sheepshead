export const APP_ROUTE_CHUNK_KEYS = [
  'home',
  'training',
  'history',
  'settings',
  'new-game',
  'play',
  'academy-bundle',
  'profile',
  'multiplayer',
  'room',
  'join',
  'auth-callback',
] as const;

export type AppRouteChunkKey = (typeof APP_ROUTE_CHUNK_KEYS)[number];

export type RouteLoaderMap<K extends string = AppRouteChunkKey> = Record<
  K,
  () => Promise<unknown>
>;

export type PreloadScheduler = (run: () => void) => () => void;

export interface RoutePreloader<K extends string = AppRouteChunkKey> {
  isChunkLoaded: (key: K) => boolean;
  areChunksLoaded: (keys: readonly K[]) => boolean;
  markChunkLoaded: (key: K) => void;
  preloadChunk: (key: K) => Promise<void>;
  preloadChunks: (keys: readonly K[]) => Promise<void>;
  warmChunks: (keys: readonly K[], scheduleNext?: PreloadScheduler) => () => void;
  reset: () => void;
}

export type NavigationAction = 'push' | 'replace' | 'dismissTo' | 'navigate';

export interface NavigateOptions {
  onBeforeNavigate?: () => void;
  onAfterNavigate?: () => void;
}

export interface PreloadedNavigator {
  cancelPending: () => void;
  prefetchHref: (href: string) => void;
  navigate: (action: NavigationAction, href: string, options?: NavigateOptions) => void;
}

const SAFE_LESSON_ID_RE = /^[a-z0-9-]{1,48}$/i;

const defaultScheduler: PreloadScheduler = (run) => {
  Promise.resolve().then(run);
  return () => {};
};

function parseHrefParts(href: string): { pathname: string; search: string } | null {
  if (typeof href !== 'string') {
    return null;
  }
  const trimmed = href.trim();
  if (!trimmed) {
    return null;
  }

  let rawPathAndQuery = trimmed;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return null;
      }
      rawPathAndQuery = `${parsed.pathname}${parsed.search}`;
    } catch {
      return null;
    }
  } else if (trimmed.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return null;
  }

  const hashIdx = rawPathAndQuery.indexOf('#');
  const withoutHash = hashIdx >= 0 ? rawPathAndQuery.slice(0, hashIdx) : rawPathAndQuery;
  const queryIdx = withoutHash.indexOf('?');
  const rawPathname = queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash;
  const search = queryIdx >= 0 ? withoutHash.slice(queryIdx + 1) : '';
  const withLeadingSlash = rawPathname.startsWith('/') ? rawPathname : `/${rawPathname}`;
  const normalized = withLeadingSlash.replace(/\/+$/, '') || '/';

  return { pathname: normalized, search };
}

/**
 * Maps an internal Expo Router href to the async JS chunk keys required to
 * render the destination screen without falling back to a blank Suspense frame.
 */
export function resolveRouteChunksForHref(href: string): AppRouteChunkKey[] {
  const parts = parseHrefParts(href);
  if (!parts) {
    return [];
  }

  const { pathname, search } = parts;
  switch (pathname) {
    case '/':
    case '/index':
      return ['home'];
    case '/training': {
      const params = new URLSearchParams(search);
      const lesson = params.get('lesson') ?? '';
      if (SAFE_LESSON_ID_RE.test(lesson)) {
        return ['training', 'play', 'academy-bundle'];
      }
      return ['training'];
    }
    case '/history':
      return ['history'];
    case '/settings':
      return ['settings'];
    case '/new-game':
      return ['new-game'];
    case '/play': {
      const params = new URLSearchParams(search);
      if (params.get('mode') === 'academy') {
        return ['play', 'academy-bundle'];
      }
      return ['play'];
    }
    case '/profile':
      return ['profile'];
    case '/multiplayer':
      return ['multiplayer'];
    case '/room':
      return ['room'];
    case '/join':
      return ['join'];
    case '/auth/callback':
      return ['auth-callback'];
    default:
      return [];
  }
}

/**
 * Pure, framework-agnostic coordinator for warming and awaiting async route
 * chunks and secondary lazy bundles before swapping screens.
 */
export function createRoutePreloader<K extends string = AppRouteChunkKey>(
  loaders: RouteLoaderMap<K>,
): RoutePreloader<K> {
  const loaded = new Set<K>();
  const inFlight = new Map<K, Promise<void>>();

  const isChunkLoaded = (key: K): boolean => loaded.has(key);

  const areChunksLoaded = (keys: readonly K[]): boolean => keys.every((key) => loaded.has(key));

  const markChunkLoaded = (key: K): void => {
    loaded.add(key);
  };

  const preloadChunk = (key: K): Promise<void> => {
    if (loaded.has(key)) {
      return Promise.resolve();
    }
    const existing = inFlight.get(key);
    if (existing) {
      return existing;
    }

    let request: Promise<unknown>;
    try {
      request = Promise.resolve(loaders[key]());
    } catch {
      return Promise.resolve();
    }

    const tracked = request
      .then(() => {
        loaded.add(key);
      })
      .catch(() => {
        // Swallow transient failures so callers never receive unhandled rejections;
        // navigation still proceeds and ErrorBoundary handles genuine stale chunks.
      })
      .finally(() => {
        inFlight.delete(key);
      });

    inFlight.set(key, tracked);
    return tracked;
  };

  const preloadChunks = (keys: readonly K[]): Promise<void> => {
    const unique: K[] = [];
    for (const key of keys) {
      if (!loaded.has(key) && !unique.includes(key)) {
        unique.push(key);
      }
    }
    if (unique.length === 0) {
      return Promise.resolve();
    }
    return Promise.all(unique.map((key) => preloadChunk(key))).then(() => undefined);
  };

  const warmChunks = (
    keys: readonly K[],
    scheduleNext: PreloadScheduler = defaultScheduler,
  ): (() => void) => {
    const queue: K[] = [];
    for (const key of keys) {
      if (!loaded.has(key) && !queue.includes(key)) {
        queue.push(key);
      }
    }
    let cancelled = false;
    let cancelPending: (() => void) | null = null;
    let index = 0;

    const scheduleStep = () => {
      if (cancelled || index >= queue.length) {
        return;
      }
      cancelPending = scheduleNext(() => {
        cancelPending = null;
        if (cancelled) {
          return;
        }
        const nextKey = queue[index];
        index += 1;
        if (loaded.has(nextKey)) {
          scheduleStep();
          return;
        }
        void preloadChunk(nextKey).then(() => {
          scheduleStep();
        });
      });
    };

    scheduleStep();

    return () => {
      cancelled = true;
      cancelPending?.();
      cancelPending = null;
    };
  };

  const reset = (): void => {
    loaded.clear();
    inFlight.clear();
  };

  return {
    isChunkLoaded,
    areChunksLoaded,
    markChunkLoaded,
    preloadChunk,
    preloadChunks,
    warmChunks,
    reset,
  };
}

/**
 * Wraps imperative navigation calls so web waits for unloaded destination
 * chunks before swapping routes, preventing stale rapid taps from winning.
 */
export function createPreloadedNavigator<K extends string = AppRouteChunkKey>({
  preloader,
  resolveChunks,
  isWeb,
  perform,
}: {
  preloader: RoutePreloader<K>;
  resolveChunks: (href: string) => readonly K[];
  isWeb: boolean;
  perform: (action: NavigationAction, href: string) => void;
}): PreloadedNavigator {
  let latestNavToken = 0;

  const cancelPending = (): void => {
    latestNavToken += 1;
  };

  const prefetchHref = (href: string): void => {
    if (!isWeb) {
      return;
    }
    const chunks = resolveChunks(href);
    if (chunks.length > 0) {
      void preloader.preloadChunks(chunks);
    }
  };

  const navigate = (
    action: NavigationAction,
    href: string,
    options?: NavigateOptions,
  ): void => {
    latestNavToken += 1;
    const token = latestNavToken;
    const chunks = resolveChunks(href);

    const commit = () => {
      options?.onBeforeNavigate?.();
      perform(action, href);
      options?.onAfterNavigate?.();
    };

    if (!isWeb || chunks.length === 0 || preloader.areChunksLoaded(chunks)) {
      commit();
      return;
    }

    void preloader.preloadChunks(chunks).then(() => {
      if (token === latestNavToken) {
        commit();
      }
    });
  };

  return {
    cancelPending,
    prefetchHref,
    navigate,
  };
}

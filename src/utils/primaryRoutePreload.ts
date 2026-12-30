import { PRIMARY_NAV_TABS, type PrimaryNavTab } from './primaryNav';

export type PrimaryRouteLoaderMap = Record<PrimaryNavTab, () => Promise<unknown>>;

export type PrimaryPreloadScheduler = (run: () => void) => () => void;

export interface PrimaryRoutePreloader {
  isTabLoaded: (tab: PrimaryNavTab) => boolean;
  markTabLoaded: (tab: PrimaryNavTab) => void;
  preloadTab: (tab: PrimaryNavTab) => Promise<void>;
  getSiblingTabs: (activeTab: PrimaryNavTab) => PrimaryNavTab[];
  warmSiblingTabs: (
    activeTab: PrimaryNavTab,
    scheduleNext?: PrimaryPreloadScheduler,
  ) => () => void;
  reset: () => void;
}

const defaultScheduler: PrimaryPreloadScheduler = (run) => {
  Promise.resolve().then(run);
  return () => {};
};

/**
 * Pure, framework-agnostic coordinator for warming async primary-tab route
 * chunks without mounting hidden navigator screens.
 */
export function createPrimaryRoutePreloader(
  loaders: PrimaryRouteLoaderMap,
): PrimaryRoutePreloader {
  const loaded = new Set<PrimaryNavTab>();
  const inFlight = new Map<PrimaryNavTab, Promise<void>>();

  const isTabLoaded = (tab: PrimaryNavTab): boolean => loaded.has(tab);

  const markTabLoaded = (tab: PrimaryNavTab): void => {
    loaded.add(tab);
  };

  const preloadTab = (tab: PrimaryNavTab): Promise<void> => {
    if (loaded.has(tab)) {
      return Promise.resolve();
    }
    const existing = inFlight.get(tab);
    if (existing) {
      return existing;
    }

    let request: Promise<unknown>;
    try {
      request = Promise.resolve(loaders[tab]());
    } catch {
      return Promise.resolve();
    }

    const tracked = request
      .then(() => {
        loaded.add(tab);
      })
      .catch(() => {
        // Swallow transient failures so callers never receive unhandled rejections;
        // navigation still proceeds and ErrorBoundary handles genuine stale chunks.
      })
      .finally(() => {
        inFlight.delete(tab);
      });

    inFlight.set(tab, tracked);
    return tracked;
  };

  const getSiblingTabs = (activeTab: PrimaryNavTab): PrimaryNavTab[] =>
    PRIMARY_NAV_TABS.filter((entry) => entry.id !== activeTab).map((entry) => entry.id);

  const warmSiblingTabs = (
    activeTab: PrimaryNavTab,
    scheduleNext: PrimaryPreloadScheduler = defaultScheduler,
  ): (() => void) => {
    markTabLoaded(activeTab);
    const queue = getSiblingTabs(activeTab).filter((tab) => !loaded.has(tab));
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
        const nextTab = queue[index];
        index += 1;
        if (loaded.has(nextTab)) {
          scheduleStep();
          return;
        }
        void preloadTab(nextTab).then(() => {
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
    isTabLoaded,
    markTabLoaded,
    preloadTab,
    getSiblingTabs,
    warmSiblingTabs,
    reset,
  };
}

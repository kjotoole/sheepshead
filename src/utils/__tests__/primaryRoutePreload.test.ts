import assert from 'node:assert/strict';
import test from 'node:test';
import type { PrimaryNavTab } from '../primaryNav';
import {
  createPrimaryRoutePreloader,
  type PrimaryRouteLoaderMap,
} from '../primaryRoutePreload';

function createDeferred() {
  let resolve!: () => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createSpyLoaders() {
  const counts: Record<PrimaryNavTab, number> = {
    home: 0,
    learn: 0,
    history: 0,
    settings: 0,
  };
  const handlers: Record<PrimaryNavTab, () => Promise<unknown>> = {
    home: async () => undefined,
    learn: async () => undefined,
    history: async () => undefined,
    settings: async () => undefined,
  };
  const loaders: PrimaryRouteLoaderMap = {
    home: () => {
      counts.home += 1;
      return handlers.home();
    },
    learn: () => {
      counts.learn += 1;
      return handlers.learn();
    },
    history: () => {
      counts.history += 1;
      return handlers.history();
    },
    settings: () => {
      counts.settings += 1;
      return handlers.settings();
    },
  };
  return { counts, handlers, loaders };
}

test('tracks loaded state via markTabLoaded and preloadTab without calling loader twice', async () => {
  const { counts, loaders } = createSpyLoaders();
  const preloader = createPrimaryRoutePreloader(loaders);

  assert.equal(preloader.isTabLoaded('home'), false);
  assert.equal(preloader.isTabLoaded('learn'), false);

  preloader.markTabLoaded('home');
  assert.equal(preloader.isTabLoaded('home'), true);
  await preloader.preloadTab('home');
  assert.equal(counts.home, 0);

  await preloader.preloadTab('learn');
  assert.equal(preloader.isTabLoaded('learn'), true);
  assert.equal(counts.learn, 1);

  await preloader.preloadTab('learn');
  assert.equal(counts.learn, 1);
});

test('deduplicates concurrent preloadTab calls for the same tab', async () => {
  const { counts, handlers, loaders } = createSpyLoaders();
  const deferred = createDeferred();
  handlers.history = () => deferred.promise;

  const preloader = createPrimaryRoutePreloader(loaders);
  const p1 = preloader.preloadTab('history');
  const p2 = preloader.preloadTab('history');

  assert.equal(p1, p2);
  assert.equal(counts.history, 1);
  assert.equal(preloader.isTabLoaded('history'), false);

  deferred.resolve();
  await Promise.all([p1, p2]);
  assert.equal(preloader.isTabLoaded('history'), true);
});

test('allows retry after async rejection or synchronous throw without unhandled rejection', async () => {
  const { counts, handlers, loaders } = createSpyLoaders();
  handlers.settings = () => Promise.reject(new Error('network blip'));
  handlers.learn = () => {
    throw new Error('sync loader error');
  };

  const preloader = createPrimaryRoutePreloader(loaders);

  await preloader.preloadTab('settings');
  assert.equal(preloader.isTabLoaded('settings'), false);
  assert.equal(counts.settings, 1);

  handlers.settings = async () => undefined;
  await preloader.preloadTab('settings');
  assert.equal(preloader.isTabLoaded('settings'), true);
  assert.equal(counts.settings, 2);

  await preloader.preloadTab('learn');
  assert.equal(preloader.isTabLoaded('learn'), false);
  assert.equal(counts.learn, 1);

  handlers.learn = async () => undefined;
  await preloader.preloadTab('learn');
  assert.equal(preloader.isTabLoaded('learn'), true);
  assert.equal(counts.learn, 2);
});

test('returns sibling tabs excluding the active tab in primary nav order', () => {
  const { loaders } = createSpyLoaders();
  const preloader = createPrimaryRoutePreloader(loaders);

  assert.deepEqual(preloader.getSiblingTabs('home'), ['learn', 'history', 'settings']);
  assert.deepEqual(preloader.getSiblingTabs('learn'), ['home', 'history', 'settings']);
  assert.deepEqual(preloader.getSiblingTabs('history'), ['home', 'learn', 'settings']);
  assert.deepEqual(preloader.getSiblingTabs('settings'), ['home', 'learn', 'history']);
});

test('warms unloaded siblings sequentially using default microtask scheduler', async () => {
  const { counts, loaders } = createSpyLoaders();
  const preloader = createPrimaryRoutePreloader(loaders);

  preloader.markTabLoaded('settings');
  const cancel = preloader.warmSiblingTabs('home');

  assert.equal(preloader.isTabLoaded('home'), true);
  assert.equal(counts.home, 0);

  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.equal(counts.home, 0);
  assert.equal(counts.learn, 1);
  assert.equal(counts.history, 1);
  assert.equal(counts.settings, 0);
  assert.equal(preloader.isTabLoaded('learn'), true);
  assert.equal(preloader.isTabLoaded('history'), true);
  cancel();
});

test('supports custom scheduler cancellation and skips siblings loaded while queued', async () => {
  const { counts, handlers, loaders } = createSpyLoaders();
  const learnDeferred = createDeferred();
  handlers.learn = () => learnDeferred.promise;

  const scheduled: (() => void)[] = [];
  const canceled: number[] = [];
  const scheduleNext = (run: () => void) => {
    const idx = scheduled.length;
    scheduled.push(run);
    return () => {
      canceled.push(idx);
    };
  };

  const preloader = createPrimaryRoutePreloader(loaders);
  const cancel = preloader.warmSiblingTabs('home', scheduleNext);

  assert.equal(scheduled.length, 1);
  scheduled[0]();
  assert.equal(counts.learn, 1);
  assert.equal(counts.history, 0);

  preloader.markTabLoaded('history');
  learnDeferred.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(scheduled.length, 2);
  scheduled[1]();
  assert.equal(counts.history, 0);
  assert.equal(scheduled.length, 3);

  cancel();
  assert.deepEqual(canceled, [2]);
  scheduled[2]();
  assert.equal(counts.settings, 0);
});

test('ignores in-flight resolution scheduling when canceled before loader finishes', async () => {
  const { counts, handlers, loaders } = createSpyLoaders();
  const deferred = createDeferred();
  handlers.learn = () => deferred.promise;

  const scheduled: (() => void)[] = [];
  const preloader = createPrimaryRoutePreloader(loaders);
  const cancel = preloader.warmSiblingTabs('home', (run) => {
    scheduled.push(run);
    return () => {};
  });

  scheduled[0]();
  assert.equal(counts.learn, 1);
  cancel();
  deferred.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(scheduled.length, 1);
  assert.equal(counts.history, 0);
  assert.equal(counts.settings, 0);
});

test('filters already-loaded siblings upfront and stops when queue completes', async () => {
  const { counts, loaders } = createSpyLoaders();
  const scheduled: (() => void)[] = [];
  const preloader = createPrimaryRoutePreloader(loaders);

  preloader.markTabLoaded('settings');
  preloader.warmSiblingTabs('home', (run) => {
    scheduled.push(run);
    return () => {};
  });

  // Step 1: learn
  assert.equal(scheduled.length, 1);
  scheduled[0]();
  await new Promise((resolve) => setTimeout(resolve, 0));

  // Step 2: history (settings was filtered upfront)
  assert.equal(scheduled.length, 2);
  scheduled[1]();
  await new Promise((resolve) => setTimeout(resolve, 0));

  // Queue exhausted: no 3rd step scheduled
  assert.equal(scheduled.length, 2);
  assert.equal(counts.home, 0);
  assert.equal(counts.learn, 1);
  assert.equal(counts.history, 1);
  assert.equal(counts.settings, 0);
});

test('ignores default scheduler callback if canceled before microtask runs', async () => {
  const { counts, loaders } = createSpyLoaders();
  const preloader = createPrimaryRoutePreloader(loaders);

  const cancel = preloader.warmSiblingTabs('home');
  cancel();
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.equal(counts.learn, 0);
  assert.equal(counts.history, 0);
  assert.equal(counts.settings, 0);
});

test('clears loaded and in-flight state on reset', async () => {
  const { counts, handlers, loaders } = createSpyLoaders();
  const first = createDeferred();
  handlers.learn = () => first.promise;

  const preloader = createPrimaryRoutePreloader(loaders);
  const firstCall = preloader.preloadTab('learn');
  preloader.markTabLoaded('home');

  preloader.reset();
  assert.equal(preloader.isTabLoaded('home'), false);
  assert.equal(preloader.isTabLoaded('learn'), false);

  handlers.learn = async () => undefined;
  await preloader.preloadTab('learn');
  assert.equal(counts.learn, 2);
  assert.equal(preloader.isTabLoaded('learn'), true);

  first.resolve();
  await firstCall;
});

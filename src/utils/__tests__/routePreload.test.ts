import assert from 'node:assert/strict';
import test from 'node:test';
import {
  APP_ROUTE_CHUNK_KEYS,
  type AppRouteChunkKey,
  createPreloadedNavigator,
  createRoutePreloader,
  type NavigationAction,
  resolveRouteChunksForHref,
  type RouteLoaderMap,
} from '../routePreload';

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
  const counts = {} as Record<AppRouteChunkKey, number>;
  const handlers = {} as Record<AppRouteChunkKey, () => Promise<unknown>>;
  const loaders = {} as RouteLoaderMap<AppRouteChunkKey>;

  for (const key of APP_ROUTE_CHUNK_KEYS) {
    counts[key] = 0;
    handlers[key] = async () => undefined;
    loaders[key] = () => {
      counts[key] += 1;
      return handlers[key]();
    };
  }

  return { counts, handlers, loaders };
}

test('resolveRouteChunksForHref maps all internal routes and query variants', () => {
  assert.deepEqual(resolveRouteChunksForHref('/'), ['home']);
  assert.deepEqual(resolveRouteChunksForHref('  /settings  '), ['settings']);
  assert.deepEqual(resolveRouteChunksForHref('/index'), ['home']);
  assert.deepEqual(resolveRouteChunksForHref('/index/'), ['home']);
  assert.deepEqual(resolveRouteChunksForHref('/settings///'), ['settings']);
  assert.deepEqual(resolveRouteChunksForHref('///'), []);
  assert.deepEqual(resolveRouteChunksForHref('/#top'), ['home']);
  assert.deepEqual(resolveRouteChunksForHref('?mode=academy'), ['home']);
  assert.deepEqual(resolveRouteChunksForHref('/training'), ['training']);
  assert.deepEqual(resolveRouteChunksForHref('/training/'), ['training']);
  assert.deepEqual(
    resolveRouteChunksForHref('/training?lesson=basics-tricks-and-points'),
    ['training', 'play', 'academy-bundle'],
  );
  assert.deepEqual(resolveRouteChunksForHref('/training?lesson=!basics-tricks'), ['training']);
  assert.deepEqual(resolveRouteChunksForHref('/training?lesson=bad/id!'), ['training']);
  assert.deepEqual(resolveRouteChunksForHref('/training?lesson='), ['training']);
  assert.deepEqual(resolveRouteChunksForHref('/history'), ['history']);
  assert.deepEqual(resolveRouteChunksForHref('/history?hand=h1&mode=online'), ['history']);
  assert.deepEqual(resolveRouteChunksForHref('/settings'), ['settings']);
  assert.deepEqual(resolveRouteChunksForHref('/settings?tab=rules&from=play'), ['settings']);
  assert.deepEqual(resolveRouteChunksForHref('/new-game'), ['new-game']);
  assert.deepEqual(resolveRouteChunksForHref('/play'), ['play']);
  assert.deepEqual(resolveRouteChunksForHref('/play?mode=solo-bots'), ['play']);
  assert.deepEqual(resolveRouteChunksForHref('/play?mode=online-multiplayer&code=ABC'), ['play']);
  assert.deepEqual(resolveRouteChunksForHref('/play?mode=academy'), ['play', 'academy-bundle']);
  assert.deepEqual(
    resolveRouteChunksForHref('/play?mode=academy&lesson=1-trump-power'),
    ['play', 'academy-bundle'],
  );
  assert.deepEqual(resolveRouteChunksForHref('/profile'), ['profile']);
  assert.deepEqual(resolveRouteChunksForHref('/multiplayer'), ['multiplayer']);
  assert.deepEqual(resolveRouteChunksForHref('/room?code=ABCD123456'), ['room']);
  assert.deepEqual(resolveRouteChunksForHref('/join?code=ABCD123456&t=tok'), ['join']);
  assert.deepEqual(resolveRouteChunksForHref('/auth/callback?ticket=abc'), ['auth-callback']);
  assert.deepEqual(
    resolveRouteChunksForHref('https://sheepshead.example/play?mode=academy#deal'),
    ['play', 'academy-bundle'],
  );
  assert.deepEqual(resolveRouteChunksForHref('https://sheepshead.example/settings?tab=rules'), [
    'settings',
  ]);
  assert.deepEqual(resolveRouteChunksForHref('http://localhost:8081/history'), ['history']);
  assert.deepEqual(resolveRouteChunksForHref('ftp://evil.example/settings'), []);
  assert.deepEqual(resolveRouteChunksForHref('play?mode=solo-bots'), ['play']);
  assert.deepEqual(resolveRouteChunksForHref(''), []);
  assert.deepEqual(resolveRouteChunksForHref('   '), []);
  assert.deepEqual(resolveRouteChunksForHref('/unknown-route'), []);
  assert.deepEqual(resolveRouteChunksForHref('mailto:test@example.com'), []);
  assert.deepEqual(resolveRouteChunksForHref('/settings?next=http://example.com'), ['settings']);
  assert.deepEqual(resolveRouteChunksForHref('//evil.example/settings'), []);
  assert.deepEqual(resolveRouteChunksForHref('javascript:alert(1)'), []);
  assert.deepEqual(resolveRouteChunksForHref('http://[::1'), []);
  assert.deepEqual(resolveRouteChunksForHref('foo://[bad'), []);
  assert.deepEqual(resolveRouteChunksForHref(null as unknown as string), []);
});

test('createRoutePreloader tracks loaded state and deduplicates concurrent loads', async () => {
  const { counts, handlers, loaders } = createSpyLoaders();
  const deferred = createDeferred();
  handlers.settings = () => deferred.promise;

  const preloader = createRoutePreloader(loaders);
  assert.equal(preloader.isChunkLoaded('settings'), false);
  assert.equal(preloader.areChunksLoaded(['settings', 'play']), false);

  preloader.markChunkLoaded('home');
  assert.equal(preloader.isChunkLoaded('home'), true);
  assert.equal(preloader.areChunksLoaded(['home', 'settings']), false);
  await preloader.preloadChunk('home');
  assert.equal(counts.home, 0);

  const p1 = preloader.preloadChunk('settings');
  const p2 = preloader.preloadChunk('settings');
  assert.equal(p1, p2);
  assert.equal(counts.settings, 1);

  deferred.resolve();
  await Promise.all([p1, p2]);
  assert.equal(preloader.isChunkLoaded('settings'), true);
  await preloader.preloadChunk('settings');
  assert.equal(counts.settings, 1);
});

test('preloadChunks loads unique unloaded chunks in parallel', async () => {
  const { counts, handlers, loaders } = createSpyLoaders();
  const dPlay = createDeferred();
  const dAcademy = createDeferred();
  handlers.play = () => dPlay.promise;
  handlers['academy-bundle'] = () => dAcademy.promise;

  const preloader = createRoutePreloader(loaders);
  preloader.markChunkLoaded('home');

  let settled = false;
  const load = preloader
    .preloadChunks(['home', 'play', 'academy-bundle', 'play'])
    .then(() => {
      settled = true;
    });

  // Both started in parallel immediately
  assert.equal(counts.home, 0);
  assert.equal(counts.play, 1);
  assert.equal(counts['academy-bundle'], 1);

  dPlay.resolve();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(settled, false);

  dAcademy.resolve();
  await load;
  assert.equal(settled, true);
  assert.equal(preloader.areChunksLoaded(['play', 'academy-bundle']), true);

  // Calling again when everything is loaded resolves synchronously/without re-calling loaders
  await preloader.preloadChunks(['play', 'academy-bundle']);
  assert.equal(counts.play, 1);
  assert.equal(counts['academy-bundle'], 1);

  // Already-loaded chunk inside a mixed array with unloaded chunk must NOT re-trigger
  await preloader.preloadChunks(['play', 'room']);
  assert.equal(counts.play, 1);
  assert.equal(counts.room, 1);
});

test('recovers from async rejection and synchronous throw without unhandled rejection', async () => {
  const { counts, handlers, loaders } = createSpyLoaders();
  handlers.profile = () => Promise.reject(new Error('network blip'));
  handlers.join = () => {
    throw new Error('sync loader error');
  };

  const preloader = createRoutePreloader(loaders);
  await preloader.preloadChunk('profile');
  assert.equal(preloader.isChunkLoaded('profile'), false);
  assert.equal(counts.profile, 1);

  handlers.profile = async () => undefined;
  await preloader.preloadChunk('profile');
  assert.equal(preloader.isChunkLoaded('profile'), true);
  assert.equal(counts.profile, 2);

  await preloader.preloadChunk('join');
  assert.equal(preloader.isChunkLoaded('join'), false);
  assert.equal(counts.join, 1);

  handlers.join = async () => undefined;
  await preloader.preloadChunk('join');
  assert.equal(preloader.isChunkLoaded('join'), true);
  assert.equal(counts.join, 2);
});

test('warmChunks warms sequentially, deduplicates queue, supports cancellation, and skips loaded', async () => {
  const { counts, handlers, loaders } = createSpyLoaders();
  const dNewGame = createDeferred();
  handlers['new-game'] = () => dNewGame.promise;

  const scheduled: (() => void)[] = [];
  const canceled: number[] = [];
  const scheduleNext = (run: () => void) => {
    const idx = scheduled.length;
    scheduled.push(run);
    return () => {
      canceled.push(idx);
    };
  };

  const preloader = createRoutePreloader(loaders);
  preloader.markChunkLoaded('home');
  const cancel = preloader.warmChunks(
    ['home', 'new-game', 'new-game', 'profile', 'room'],
    scheduleNext,
  );

  assert.equal(scheduled.length, 1);
  scheduled[0]();
  assert.equal(counts['new-game'], 1);
  assert.equal(counts.profile, 0);

  preloader.markChunkLoaded('profile');
  dNewGame.resolve();
  await new Promise((r) => setTimeout(r, 0));

  assert.equal(scheduled.length, 2);
  scheduled[1]();
  assert.equal(counts.profile, 0);
  assert.equal(scheduled.length, 3);

  cancel();
  assert.deepEqual(canceled, [2]);
  scheduled[2]();
  assert.equal(counts.room, 0);
});

test('warmChunks default scheduler runs via microtask and respects cancellation', async () => {
  const { counts, loaders } = createSpyLoaders();
  const preloader = createRoutePreloader(loaders);

  const cancelImmediate = preloader.warmChunks(['room', 'join']);
  cancelImmediate();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(counts.room, 0);
  assert.equal(counts.join, 0);

  const cancelLater = preloader.warmChunks(['room', 'join']);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(counts.room, 1);
  assert.equal(counts.join, 1);
  cancelLater();
});

test('warmChunks does not schedule next step if canceled while loader is in flight', async () => {
  const { counts, handlers, loaders } = createSpyLoaders();
  const deferred = createDeferred();
  handlers.play = () => deferred.promise;

  const scheduled: (() => void)[] = [];
  const preloader = createRoutePreloader(loaders);
  const cancel = preloader.warmChunks(['play', 'settings'], (run) => {
    scheduled.push(run);
    return () => {};
  });

  scheduled[0]();
  assert.equal(counts.play, 1);
  cancel();
  deferred.resolve();
  await new Promise((r) => setTimeout(r, 0));

  assert.equal(scheduled.length, 1);
  assert.equal(counts.settings, 0);
});

test('reset clears loaded and in-flight entries', async () => {
  const { counts, handlers, loaders } = createSpyLoaders();
  const first = createDeferred();
  handlers.play = () => first.promise;

  const preloader = createRoutePreloader(loaders);
  const inFlight = preloader.preloadChunk('play');
  preloader.markChunkLoaded('settings');
  preloader.reset();

  assert.equal(preloader.isChunkLoaded('play'), false);
  assert.equal(preloader.isChunkLoaded('settings'), false);

  handlers.play = async () => undefined;
  await preloader.preloadChunk('play');
  assert.equal(counts.play, 2);
  assert.equal(preloader.isChunkLoaded('play'), true);

  first.resolve();
  await inFlight;
});

test('createPreloadedNavigator commits synchronously on native, unknown hrefs, or loaded chunks', () => {
  const { counts, loaders } = createSpyLoaders();
  const preloader = createRoutePreloader(loaders);
  const events: string[] = [];

  const nativeNav = createPreloadedNavigator({
    preloader,
    resolveChunks: resolveRouteChunksForHref,
    isWeb: false,
    perform: (action: NavigationAction, href: string) => {
      events.push(`perform:${action}:${href}`);
    },
  });

  nativeNav.prefetchHref('/settings');
  assert.equal(counts.settings, 0);

  nativeNav.navigate('push', '/settings', {
    onBeforeNavigate: () => events.push('before'),
    onAfterNavigate: () => events.push('after'),
  });
  assert.deepEqual(events, ['before', 'perform:push:/settings', 'after']);
  assert.equal(counts.settings, 0);

  events.length = 0;
  preloader.markChunkLoaded('settings');
  const webNav = createPreloadedNavigator({
    preloader,
    resolveChunks: resolveRouteChunksForHref,
    isWeb: true,
    perform: (action: NavigationAction, href: string) => {
      events.push(`perform:${action}:${href}`);
    },
  });

  webNav.navigate('replace', '/settings?from=play', {
    onBeforeNavigate: () => events.push('before'),
    onAfterNavigate: () => events.push('after'),
  });
  assert.deepEqual(events, ['before', 'perform:replace:/settings?from=play', 'after']);
  assert.equal(counts.settings, 0);

  events.length = 0;
  webNav.navigate('dismissTo', '/unknown', {});
  assert.deepEqual(events, ['perform:dismissTo:/unknown']);
  webNav.prefetchHref('/unknown');
  assert.equal(counts.settings, 0);
});

test('createPreloadedNavigator awaits unloaded chunks and supersedes stale rapid taps', async () => {
  const { counts, handlers, loaders } = createSpyLoaders();
  const dSettings = createDeferred();
  const dPlay = createDeferred();
  const dAcademy = createDeferred();
  handlers.settings = () => dSettings.promise;
  handlers.play = () => dPlay.promise;
  handlers['academy-bundle'] = () => dAcademy.promise;

  const preloader = createRoutePreloader(loaders);
  const calls: string[] = [];
  const nav = createPreloadedNavigator({
    preloader,
    resolveChunks: resolveRouteChunksForHref,
    isWeb: true,
    perform: (action, href) => calls.push(`${action}:${href}`),
  });

  nav.prefetchHref('/settings?tab=rules');
  assert.equal(counts.settings, 1);

  nav.navigate('push', '/settings?tab=rules');
  nav.navigate('push', '/play?mode=academy&lesson=1-trump-power', {
    onBeforeNavigate: () => calls.push('before-academy'),
    onAfterNavigate: () => calls.push('after-academy'),
  });
  assert.equal(calls.length, 0);
  assert.equal(counts.play, 1);
  assert.equal(counts['academy-bundle'], 1);

  // Older settings request resolves first — must NOT navigate because academy superseded it
  dSettings.resolve();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls, []);

  // Only after BOTH play and academy-bundle resolve does navigation commit
  dPlay.resolve();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls, []);

  dAcademy.resolve();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls, [
    'before-academy',
    'push:/play?mode=academy&lesson=1-trump-power',
    'after-academy',
  ]);
});

test('createPreloadedNavigator cancelPending aborts an in-flight navigation', async () => {
  const { handlers, loaders } = createSpyLoaders();
  const dProfile = createDeferred();
  handlers.profile = () => dProfile.promise;

  const preloader = createRoutePreloader(loaders);
  const calls: string[] = [];
  const nav = createPreloadedNavigator({
    preloader,
    resolveChunks: resolveRouteChunksForHref,
    isWeb: true,
    perform: (action, href) => calls.push(`${action}:${href}`),
  });

  nav.navigate('push', '/profile');
  nav.cancelPending();
  dProfile.resolve();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls, []);
});

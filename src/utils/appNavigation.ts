import { router } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { loadAcademyBundle } from '../components/game/academyBundleCache';
import {
  type AppRouteChunkKey,
  createPreloadedNavigator,
  createRoutePreloader,
  type NavigateOptions,
  resolveRouteChunksForHref,
} from './routePreload';

export type { AppRouteChunkKey, NavigateOptions };

export const appRoutePreloader = createRoutePreloader<AppRouteChunkKey>({
  home: () => import('../app/index'),
  training: () => import('../app/training'),
  history: () => import('../app/history'),
  settings: () => import('../app/settings'),
  'new-game': () => import('../app/new-game'),
  play: () => import('../app/play'),
  'academy-bundle': () => loadAcademyBundle(),
  profile: () => import('../app/profile'),
  multiplayer: () => import('../app/multiplayer'),
  room: () => import('../app/room'),
  join: () => import('../app/join'),
  'auth-callback': () => import('../app/auth/callback'),
});

const appNavigator = createPreloadedNavigator<AppRouteChunkKey>({
  preloader: appRoutePreloader,
  resolveChunks: resolveRouteChunksForHref,
  isWeb: Platform.OS === 'web',
  perform: (action, href) => {
    if (action === 'push') {
      router.push(href as never, { inTransition: true });
    } else if (action === 'dismissTo') {
      router.dismissTo(href as never, { inTransition: true });
    } else if (action === 'navigate') {
      router.navigate(href as never, { inTransition: true });
    } else {
      router.replace(href as never, { inTransition: true });
    }
  },
});

function scheduleIdleStep(run: () => void): () => void {
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(() => run(), { timeout: 1500 });
    return () => {
      if (typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(id);
      }
    };
  }
  const timer = setTimeout(run, 600);
  return () => clearTimeout(timer);
}

export function pushRoute(href: string, options?: NavigateOptions): void {
  appNavigator.navigate('push', href, options);
}

export function replaceRoute(href: string, options?: NavigateOptions): void {
  appNavigator.navigate('replace', href, options);
}

export function dismissToRoute(href: string, options?: NavigateOptions): void {
  appNavigator.navigate('dismissTo', href, options);
}

export function cancelPendingNavigation(): void {
  appNavigator.cancelPending();
}

export function prefetchRoute(href: string): void {
  appNavigator.prefetchHref(href);
}

export function markRouteLoaded(key: AppRouteChunkKey): void {
  appRoutePreloader.markChunkLoaded(key);
}

export function warmRoutesOnIdle(
  activeKeys: readonly AppRouteChunkKey[],
  targetKeys: readonly AppRouteChunkKey[],
): () => void {
  if (Platform.OS !== 'web') {
    return () => {};
  }
  for (const key of activeKeys) {
    appRoutePreloader.markChunkLoaded(key);
  }
  return appRoutePreloader.warmChunks(targetKeys, scheduleIdleStep);
}

export function useWarmRoutes(
  activeKeys: readonly AppRouteChunkKey[],
  targetKeys: readonly AppRouteChunkKey[],
): void {
  const activeKeyId = activeKeys.join(',');
  const targetKeyId = targetKeys.join(',');
  useEffect(() => {
    if (Platform.OS !== 'web') {
      return undefined;
    }
    const active = activeKeyId ? (activeKeyId.split(',') as AppRouteChunkKey[]) : [];
    const targets = targetKeyId ? (targetKeyId.split(',') as AppRouteChunkKey[]) : [];
    return warmRoutesOnIdle(active, targets);
  }, [activeKeyId, targetKeyId]);
}

export function getPrefetchPressProps(href: string): {
  onPressIn: () => void;
  onHoverIn?: () => void;
} {
  const prefetch = () => {
    if (Platform.OS === 'web') {
      prefetchRoute(href);
    }
  };
  return {
    onPressIn: prefetch,
    onHoverIn: Platform.OS === 'web' ? prefetch : undefined,
  };
}

export interface OpenAuthSheetOptions {
  allowGuest?: boolean;
}

export function isOnlineAuthRoute(returnTo?: string): boolean {
  const trimmed = returnTo?.trim();
  if (!trimmed) return false;

  const hashIdx = trimmed.indexOf('#');
  const withoutHash = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
  const queryIdx = withoutHash.indexOf('?');
  const rawPath = queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash;
  const rawQuery = queryIdx >= 0 ? withoutHash.slice(queryIdx + 1) : '';
  const path = rawPath.toLowerCase().replace(/\/+$/, '');

  if (
    path === '/multiplayer' ||
    path.startsWith('/multiplayer/') ||
    path === '/join' ||
    path.startsWith('/join/') ||
    path === '/room' ||
    path.startsWith('/room/')
  ) {
    return true;
  }

  if (path === '/play' && rawQuery) {
    const params = new URLSearchParams(rawQuery);
    return params.get('mode')?.toLowerCase() === 'online-multiplayer';
  }

  return false;
}

export function shouldShowAuthSheetGuestOption(
  returnTo?: string,
  options?: OpenAuthSheetOptions,
): boolean {
  if (typeof options?.allowGuest === 'boolean') {
    return options.allowGuest;
  }
  return !isOnlineAuthRoute(returnTo);
}

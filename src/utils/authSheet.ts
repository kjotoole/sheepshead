export interface OpenAuthSheetOptions {
  allowGuest?: boolean;
}

export interface AuthSheetInsetsInput {
  isMobileSheet: boolean;
  insetTop: number;
  insetBottom: number;
  insetLeft: number;
  insetRight: number;
}

export interface AuthSheetLayoutPadding {
  overlayPaddingTop: number;
  overlayPaddingBottom: number;
  overlayPaddingLeft: number;
  overlayPaddingRight: number;
  sheetPaddingBottom: number;
  sheetPaddingLeft: number;
  sheetPaddingRight: number;
}

export function clampSafeAreaInset(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.ceil(value) : 0;
}

export function computeAuthSheetPadding(
  input: AuthSheetInsetsInput,
): AuthSheetLayoutPadding {
  const top = clampSafeAreaInset(input.insetTop);
  const bottom = clampSafeAreaInset(input.insetBottom);
  const left = clampSafeAreaInset(input.insetLeft);
  const right = clampSafeAreaInset(input.insetRight);

  if (input.isMobileSheet) {
    return {
      overlayPaddingTop: top + 16,
      overlayPaddingBottom: 0,
      overlayPaddingLeft: 0,
      overlayPaddingRight: 0,
      sheetPaddingBottom: 28 + bottom,
      sheetPaddingLeft: 24 + left,
      sheetPaddingRight: 24 + right,
    };
  }

  return {
    overlayPaddingTop: 16 + top,
    overlayPaddingBottom: 16 + bottom,
    overlayPaddingLeft: 16 + left,
    overlayPaddingRight: 16 + right,
    sheetPaddingBottom: 28,
    sheetPaddingLeft: 24,
    sheetPaddingRight: 24,
  };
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

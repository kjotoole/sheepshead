import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampSafeAreaInset,
  computeAuthSheetPadding,
  isOnlineAuthRoute,
  shouldShowAuthSheetGuestOption,
} from '../authSheet';

test('isOnlineAuthRoute returns true for multiplayer, join, and room routes', () => {
  assert.equal(isOnlineAuthRoute('/multiplayer'), true);
  assert.equal(isOnlineAuthRoute('/multiplayer/'), true);
  assert.equal(isOnlineAuthRoute('/multiplayer//'), true);
  assert.equal(isOnlineAuthRoute('/multiplayer?foo=1'), true);
  assert.equal(isOnlineAuthRoute('/multiplayer/nested'), true);
  assert.equal(isOnlineAuthRoute('/MULTIPLAYER'), true);
  assert.equal(isOnlineAuthRoute('  /multiplayer#section  '), true);
  assert.equal(isOnlineAuthRoute('/join'), true);
  assert.equal(isOnlineAuthRoute('/join/'), true);
  assert.equal(isOnlineAuthRoute('/join/invite'), true);
  assert.equal(isOnlineAuthRoute('/join?code=ABCDEFGHJK&t=tok'), true);
  assert.equal(isOnlineAuthRoute('/room'), true);
  assert.equal(isOnlineAuthRoute('/room/'), true);
  assert.equal(isOnlineAuthRoute('/room/lobby'), true);
  assert.equal(isOnlineAuthRoute('/room?code=ABCDEFGHJK'), true);
});

test('isOnlineAuthRoute returns true for /play with online-multiplayer mode only', () => {
  assert.equal(isOnlineAuthRoute('/play?mode=online-multiplayer&code=ABCDEFGHJK'), true);
  assert.equal(isOnlineAuthRoute('/play//?mode=online-multiplayer'), true);
  assert.equal(isOnlineAuthRoute('/play?mode=ONLINE-MULTIPLAYER'), true);
  assert.equal(isOnlineAuthRoute('/play?code=ABCDEFGHJK&mode=online-multiplayer#table'), true);
  assert.equal(isOnlineAuthRoute('/play?mode=solo-bots'), false);
  assert.equal(isOnlineAuthRoute('/play?code=ABCDEFGHJK'), false);
  assert.equal(isOnlineAuthRoute('/play'), false);
});

test('isOnlineAuthRoute returns false for non-online routes and empty inputs', () => {
  assert.equal(isOnlineAuthRoute('/'), false);
  assert.equal(isOnlineAuthRoute('/#top'), false);
  assert.equal(isOnlineAuthRoute('/profile'), false);
  assert.equal(isOnlineAuthRoute('/profile?mode=online-multiplayer'), false);
  assert.equal(isOnlineAuthRoute('/?mode=online-multiplayer'), false);
  assert.equal(isOnlineAuthRoute('?mode=online-multiplayer'), false);
  assert.equal(isOnlineAuthRoute('#top'), false);
  assert.equal(isOnlineAuthRoute('/history'), false);
  assert.equal(isOnlineAuthRoute('/history?mode=online'), false);
  assert.equal(isOnlineAuthRoute('/multiplayer-info'), false);
  assert.equal(isOnlineAuthRoute('/joined'), false);
  assert.equal(isOnlineAuthRoute('/rooms'), false);
  assert.equal(isOnlineAuthRoute(''), false);
  assert.equal(isOnlineAuthRoute('   '), false);
  assert.equal(isOnlineAuthRoute(undefined), false);
});

test('shouldShowAuthSheetGuestOption hides guest option by default for online routes', () => {
  assert.equal(shouldShowAuthSheetGuestOption('/multiplayer'), false);
  assert.equal(shouldShowAuthSheetGuestOption('/join?code=ABCDEFGHJK&t=tok'), false);
  assert.equal(shouldShowAuthSheetGuestOption('/room?code=ABCDEFGHJK'), false);
  assert.equal(shouldShowAuthSheetGuestOption('/play?mode=online-multiplayer'), false);
});

test('shouldShowAuthSheetGuestOption shows guest option by default for non-online routes', () => {
  assert.equal(shouldShowAuthSheetGuestOption('/'), true);
  assert.equal(shouldShowAuthSheetGuestOption('/profile'), true);
  assert.equal(shouldShowAuthSheetGuestOption('/history'), true);
  assert.equal(shouldShowAuthSheetGuestOption('/play?mode=solo-bots'), true);
  assert.equal(shouldShowAuthSheetGuestOption(undefined), true);
});

test('shouldShowAuthSheetGuestOption respects explicit allowGuest option override', () => {
  assert.equal(shouldShowAuthSheetGuestOption('/', { allowGuest: false }), false);
  assert.equal(shouldShowAuthSheetGuestOption('/multiplayer', { allowGuest: true }), true);
  assert.equal(shouldShowAuthSheetGuestOption('/', { allowGuest: true }), true);
  assert.equal(shouldShowAuthSheetGuestOption('/multiplayer', { allowGuest: false }), false);
  assert.equal(shouldShowAuthSheetGuestOption('/multiplayer', undefined), false);
  assert.equal(shouldShowAuthSheetGuestOption('/multiplayer', {}), false);
});

test('clampSafeAreaInset rounds up positive finite insets and clamps invalid values to 0', () => {
  assert.equal(clampSafeAreaInset(0), 0);
  assert.equal(clampSafeAreaInset(-12), 0);
  assert.equal(clampSafeAreaInset(Number.NaN), 0);
  assert.equal(clampSafeAreaInset(Number.POSITIVE_INFINITY), 0);
  assert.equal(clampSafeAreaInset(Number.NEGATIVE_INFINITY), 0);
  assert.equal(clampSafeAreaInset(24), 24);
  assert.equal(clampSafeAreaInset(48), 48);
  assert.equal(clampSafeAreaInset(47.2), 48);
  assert.equal(clampSafeAreaInset(0.1), 1);
});

test('computeAuthSheetPadding preserves default padding with zero insets', () => {
  assert.deepEqual(
    computeAuthSheetPadding({
      isMobileSheet: true,
      insetTop: 0,
      insetBottom: 0,
      insetLeft: 0,
      insetRight: 0,
    }),
    {
      overlayPaddingTop: 16,
      overlayPaddingBottom: 0,
      overlayPaddingLeft: 0,
      overlayPaddingRight: 0,
      sheetPaddingBottom: 28,
      sheetPaddingLeft: 24,
      sheetPaddingRight: 24,
    },
  );

  assert.deepEqual(
    computeAuthSheetPadding({
      isMobileSheet: false,
      insetTop: 0,
      insetBottom: 0,
      insetLeft: 0,
      insetRight: 0,
    }),
    {
      overlayPaddingTop: 16,
      overlayPaddingBottom: 16,
      overlayPaddingLeft: 16,
      overlayPaddingRight: 16,
      sheetPaddingBottom: 28,
      sheetPaddingLeft: 24,
      sheetPaddingRight: 24,
    },
  );
});

test('computeAuthSheetPadding applies mobile bottom and horizontal safe-area insets to the sheet', () => {
  // Android 3-button navigation bar (48dp bottom, 24dp status bar)
  assert.deepEqual(
    computeAuthSheetPadding({
      isMobileSheet: true,
      insetTop: 24,
      insetBottom: 48,
      insetLeft: 0,
      insetRight: 0,
    }),
    {
      overlayPaddingTop: 40,
      overlayPaddingBottom: 0,
      overlayPaddingLeft: 0,
      overlayPaddingRight: 0,
      sheetPaddingBottom: 76,
      sheetPaddingLeft: 24,
      sheetPaddingRight: 24,
    },
  );

  // Android gesture bar (24dp) and iOS home indicator (34dp)
  assert.equal(
    computeAuthSheetPadding({
      isMobileSheet: true,
      insetTop: 24,
      insetBottom: 24,
      insetLeft: 0,
      insetRight: 0,
    }).sheetPaddingBottom,
    52,
  );
  assert.equal(
    computeAuthSheetPadding({
      isMobileSheet: true,
      insetTop: 47,
      insetBottom: 34,
      insetLeft: 0,
      insetRight: 0,
    }).sheetPaddingBottom,
    62,
  );

  // Fractional & landscape left/right insets on mobile sheet
  assert.deepEqual(
    computeAuthSheetPadding({
      isMobileSheet: true,
      insetTop: 10.2,
      insetBottom: 47.2,
      insetLeft: 44,
      insetRight: 32.1,
    }),
    {
      overlayPaddingTop: 27,
      overlayPaddingBottom: 0,
      overlayPaddingLeft: 0,
      overlayPaddingRight: 0,
      sheetPaddingBottom: 76,
      sheetPaddingLeft: 68,
      sheetPaddingRight: 57,
    },
  );
});

test('computeAuthSheetPadding applies desktop insets to overlay and clamps invalid values', () => {
  assert.deepEqual(
    computeAuthSheetPadding({
      isMobileSheet: false,
      insetTop: 24,
      insetBottom: 34,
      insetLeft: 44,
      insetRight: 16.5,
    }),
    {
      overlayPaddingTop: 40,
      overlayPaddingBottom: 50,
      overlayPaddingLeft: 60,
      overlayPaddingRight: 33,
      sheetPaddingBottom: 28,
      sheetPaddingLeft: 24,
      sheetPaddingRight: 24,
    },
  );

  assert.deepEqual(
    computeAuthSheetPadding({
      isMobileSheet: true,
      insetTop: -10,
      insetBottom: Number.NaN,
      insetLeft: Number.POSITIVE_INFINITY,
      insetRight: Number.NEGATIVE_INFINITY,
    }),
    {
      overlayPaddingTop: 16,
      overlayPaddingBottom: 0,
      overlayPaddingLeft: 0,
      overlayPaddingRight: 0,
      sheetPaddingBottom: 28,
      sheetPaddingLeft: 24,
      sheetPaddingRight: 24,
    },
  );
});

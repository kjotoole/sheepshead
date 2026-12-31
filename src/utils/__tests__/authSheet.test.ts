import assert from 'node:assert/strict';
import test from 'node:test';
import {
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

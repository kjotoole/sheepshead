import assert from 'node:assert/strict';
import test from 'node:test';
import { createTabListKeyDownHandler, isImeComposingEvent } from '../webA11y';

function makeEvent(
  key: string,
  extra: Partial<{
    isComposing: boolean;
    keyCode: number;
    nativeEvent: { isComposing?: boolean; keyCode?: number };
    tabCount: number;
    currentTarget: unknown;
  }> = {},
) {
  let prevented = false;
  const focused: number[] = [];
  const tabs = Array.from({ length: extra.tabCount ?? 3 }, (_, i) => ({
    focus: () => focused.push(i),
  }));
  const queriedSelectors: string[] = [];
  const defaultTarget = {
    querySelectorAll: (selector: string) => {
      queriedSelectors.push(selector);
      return tabs;
    },
  };
  return {
    event: {
      key,
      isComposing: extra.isComposing,
      keyCode: extra.keyCode,
      nativeEvent: extra.nativeEvent,
      preventDefault: () => {
        prevented = true;
      },
      currentTarget: 'currentTarget' in extra ? extra.currentTarget : defaultTarget,
    },
    wasPrevented: () => prevented,
    focused,
    queriedSelectors,
  };
}

test('isImeComposingEvent detects composition via top-level and nativeEvent flags and keyCode 229', () => {
  assert.equal(isImeComposingEvent({ key: 'Enter' }), false);
  assert.equal(isImeComposingEvent({ key: 'Enter', isComposing: false, keyCode: 13 }), false);
  assert.equal(isImeComposingEvent({ key: 'Enter', nativeEvent: { isComposing: false, keyCode: 13 } }), false);
  assert.equal(isImeComposingEvent({ key: 'Enter', isComposing: true }), true);
  assert.equal(isImeComposingEvent({ key: 'Enter', keyCode: 229 }), true);
  assert.equal(isImeComposingEvent({ key: 'Enter', nativeEvent: { isComposing: true } }), true);
  assert.equal(isImeComposingEvent({ key: 'Enter', nativeEvent: { keyCode: 229 } }), true);
});

test('createTabListKeyDownHandler supports ArrowRight, ArrowLeft, Home, End with wrap-around and focus', () => {
  const tabs = ['cpu', 'decks', 'rules'] as const;

  const selected: string[] = [];
  const rightFromFirst = makeEvent('ArrowRight');
  createTabListKeyDownHandler(tabs, 'cpu', (k) => selected.push(k))(rightFromFirst.event);
  assert.equal(selected.at(-1), 'decks');
  assert.equal(rightFromFirst.wasPrevented(), true);
  assert.deepEqual(rightFromFirst.focused, [1]);
  assert.deepEqual(rightFromFirst.queriedSelectors, ['[role="tab"]']);

  const rightWrap = makeEvent('ArrowRight');
  createTabListKeyDownHandler(tabs, 'rules', (k) => selected.push(k))(rightWrap.event);
  assert.equal(selected.at(-1), 'cpu');
  assert.deepEqual(rightWrap.focused, [0]);

  const leftFromMiddle = makeEvent('ArrowLeft');
  createTabListKeyDownHandler(tabs, 'decks', (k) => selected.push(k))(leftFromMiddle.event);
  assert.equal(selected.at(-1), 'cpu');
  assert.deepEqual(leftFromMiddle.focused, [0]);

  const leftWrap = makeEvent('ArrowLeft');
  createTabListKeyDownHandler(tabs, 'cpu', (k) => selected.push(k))(leftWrap.event);
  assert.equal(selected.at(-1), 'rules');
  assert.deepEqual(leftWrap.focused, [2]);

  const homeEv = makeEvent('Home');
  createTabListKeyDownHandler(tabs, 'rules', (k) => selected.push(k))(homeEv.event);
  assert.equal(selected.at(-1), 'cpu');
  assert.deepEqual(homeEv.focused, [0]);

  const endEv = makeEvent('End');
  createTabListKeyDownHandler(tabs, 'cpu', (k) => selected.push(k))(endEv.event);
  assert.equal(selected.at(-1), 'rules');
  assert.deepEqual(endEv.focused, [2]);
});

test('createTabListKeyDownHandler handles unknown activeKey, empty tabs, IME events, and missing DOM methods', () => {
  const tabs = ['cpu', 'decks', 'rules'] as const;
  const selected: string[] = [];

  const rightUnknown = makeEvent('ArrowRight');
  createTabListKeyDownHandler(tabs, 'unknown' as (typeof tabs)[number], (k) => selected.push(k))(
    rightUnknown.event,
  );
  assert.equal(selected.at(-1), 'cpu');
  assert.deepEqual(rightUnknown.focused, [0]);

  const leftUnknown = makeEvent('ArrowLeft');
  createTabListKeyDownHandler(tabs, 'unknown' as (typeof tabs)[number], (k) => selected.push(k))(
    leftUnknown.event,
  );
  assert.equal(selected.at(-1), 'rules');
  assert.deepEqual(leftUnknown.focused, [2]);

  // Unhandled key
  const enterEv = makeEvent('Enter');
  createTabListKeyDownHandler(tabs, 'cpu', (k) => selected.push(k))(enterEv.event);
  assert.equal(enterEv.wasPrevented(), false);
  assert.equal(selected.length, 2);

  // Empty tabs
  const emptyEv = makeEvent('ArrowRight');
  createTabListKeyDownHandler([] as readonly string[], '', (k) => selected.push(k))(emptyEv.event);
  assert.equal(emptyEv.wasPrevented(), false);

  // IME composing blocks navigation (both top-level and nativeEvent)
  const imeTop = makeEvent('ArrowRight', { isComposing: true });
  createTabListKeyDownHandler(tabs, 'cpu', (k) => selected.push(k))(imeTop.event);
  assert.equal(imeTop.wasPrevented(), false);

  const imeNative = makeEvent('ArrowLeft', { nativeEvent: { keyCode: 229 } });
  createTabListKeyDownHandler(tabs, 'cpu', (k) => selected.push(k))(imeNative.event);
  assert.equal(imeNative.wasPrevented(), false);

  // Safe when currentTarget is null or lacks querySelectorAll or tab list shorter than expected
  const nullTarget = makeEvent('ArrowRight', { currentTarget: null });
  createTabListKeyDownHandler(tabs, 'cpu', (k) => selected.push(k))(nullTarget.event);
  assert.equal(selected.at(-1), 'decks');

  const plainTarget = makeEvent('End', { currentTarget: {} });
  createTabListKeyDownHandler(tabs, 'cpu', (k) => selected.push(k))(plainTarget.event);
  assert.equal(selected.at(-1), 'rules');

  const shortTabsTarget = makeEvent('End', { tabCount: 1 });
  createTabListKeyDownHandler(tabs, 'cpu', (k) => selected.push(k))(shortTabsTarget.event);
  assert.equal(selected.at(-1), 'rules');
  assert.deepEqual(shortTabsTarget.focused, []);

  // Safe when preventDefault is omitted on the event object
  let noPreventSelected = '';
  createTabListKeyDownHandler(tabs, 'cpu', (k) => {
    noPreventSelected = k;
  })({ key: 'ArrowRight' });
  assert.equal(noPreventSelected, 'decks');
});

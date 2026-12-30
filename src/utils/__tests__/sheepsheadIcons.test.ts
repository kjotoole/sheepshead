import assert from 'node:assert/strict';
import test from 'node:test';
import { ONLINE_REACTIONS } from '../../engine/online';
import { DARK_THEME, LIGHT_THEME } from '../../theme/colors';
import {
  getCoachModeIconName,
  getReactionIconName,
  getReactionIconTone,
  getSoundIconName,
  getTalkIconName,
  getThemeIconName,
  ICON_TONE_TOKEN_MAP,
  type IconTone,
  isSheepsheadIconName,
  resolveIconToneColor,
  SHEEPSHEAD_ICON_METADATA,
  SHEEPSHEAD_ICON_NAMES,
} from '../sheepsheadIcons';

const VALID_CATEGORIES = new Set([
  'navigation',
  'coach',
  'theme',
  'playback',
  'status',
  'reaction',
]);

test('icon registry has unique names and complete metadata', () => {
  const seen = new Set<string>();
  for (const name of SHEEPSHEAD_ICON_NAMES) {
    assert.equal(seen.has(name), false, `duplicate icon name: ${name}`);
    seen.add(name);
    assert.equal(isSheepsheadIconName(name), true);
    const meta = SHEEPSHEAD_ICON_METADATA[name];
    assert.ok(meta, `missing metadata for ${name}`);
    assert.equal(VALID_CATEGORIES.has(meta.category), true, `invalid category for ${name}`);
    assert.ok(meta.defaultLabel.trim().length > 0, `empty defaultLabel for ${name}`);
  }
  assert.equal(Object.keys(SHEEPSHEAD_ICON_METADATA).length, SHEEPSHEAD_ICON_NAMES.length);
  assert.equal(SHEEPSHEAD_ICON_NAMES.length, 53);
  assert.equal(isSheepsheadIconName('provider-google'), true);
  assert.equal(isSheepsheadIconName('provider-apple'), true);
  assert.equal(isSheepsheadIconName('provider-keycloak'), true);
  assert.equal(isSheepsheadIconName('close'), true);
  assert.equal(isSheepsheadIconName('home'), true);
  assert.equal(isSheepsheadIconName('chevron-down'), true);
  assert.equal(isSheepsheadIconName('play-cards'), true);
  assert.equal(isSheepsheadIconName('check'), true);
  assert.equal(isSheepsheadIconName('history'), true);
  assert.equal(isSheepsheadIconName('eye'), true);
  assert.equal(isSheepsheadIconName('eye-off'), true);
  assert.equal(isSheepsheadIconName('target'), true);
  assert.equal(isSheepsheadIconName('trash'), true);
});

test('isSheepsheadIconName rejects invalid inputs', () => {
  assert.equal(isSheepsheadIconName(''), false);
  assert.equal(isSheepsheadIconName('unknown-icon'), false);
  assert.equal(isSheepsheadIconName('__proto__'), false);
  assert.equal(isSheepsheadIconName(null), false);
  assert.equal(isSheepsheadIconName(undefined), false);
  assert.equal(isSheepsheadIconName(42), false);
});

test('every online reaction maps to a unique valid icon and tone', () => {
  const usedIcons = new Set<string>();
  const validTones = new Set(Object.keys(ICON_TONE_TOKEN_MAP));

  for (const rx of ONLINE_REACTIONS) {
    const icon = getReactionIconName(rx.id);
    assert.equal(isSheepsheadIconName(icon), true, `invalid reaction icon for ${rx.id}`);
    assert.equal(usedIcons.has(icon), false, `duplicate reaction icon ${icon}`);
    usedIcons.add(icon);
    assert.equal(SHEEPSHEAD_ICON_METADATA[icon].category, 'reaction');

    const tone = getReactionIconTone(rx.id);
    assert.equal(validTones.has(tone), true, `invalid tone for ${rx.id}`);
  }
  assert.equal(usedIcons.size, ONLINE_REACTIONS.length);
  assert.equal(getReactionIconTone('nice'), 'emerald');
  assert.equal(getReactionIconTone('schmear'), 'gold');
  assert.equal(getReactionIconTone('trump'), 'gold');
  assert.equal(getReactionIconTone('ouch'), 'danger');
  assert.equal(getReactionIconTone('oops'), 'teal');
  assert.equal(getReactionIconTone('cheers'), 'gold');
  assert.equal(getReactionIconTone('hurry'), 'secondary');
  assert.equal(getReactionIconTone('gg'), 'emerald');
});

test('mode, theme, sound, and table-talk icon helpers cover all branches', () => {
  assert.equal(getCoachModeIconName('coach'), 'coach-live');
  assert.equal(getCoachModeIconName('hints'), 'coach-hints');
  assert.equal(getCoachModeIconName('challenge'), 'coach-challenge');

  assert.equal(getThemeIconName('light'), 'theme-light');
  assert.equal(getThemeIconName('dark'), 'theme-dark');

  assert.equal(getSoundIconName(true), 'sound-on');
  assert.equal(getSoundIconName(false), 'sound-off');

  assert.equal(getTalkIconName(true), 'table-talk');
  assert.equal(getTalkIconName(false), 'table-talk-off');
});

test('resolveIconToneColor returns theme tokens in both DARK_THEME and LIGHT_THEME', () => {
  const tones = Object.keys(ICON_TONE_TOKEN_MAP) as IconTone[];
  for (const tone of tones) {
    const tokenKey = ICON_TONE_TOKEN_MAP[tone];
    const darkVal = resolveIconToneColor(tone, DARK_THEME);
    const lightVal = resolveIconToneColor(tone, LIGHT_THEME);
    assert.equal(darkVal, DARK_THEME[tokenKey]);
    assert.equal(lightVal, LIGHT_THEME[tokenKey]);
    assert.ok(darkVal.length > 0, `empty dark color for tone ${tone}`);
    assert.ok(lightVal.length > 0, `empty light color for tone ${tone}`);
  }
});

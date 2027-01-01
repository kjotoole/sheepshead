import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_HOUSE_RULES } from '../../engine/rules';
import {
  formatPresetDetail,
  formatPresetSummary,
  getCoachModeShortLabel,
} from '../newGamePreset';

test('getCoachModeShortLabel covers all coach modes', () => {
  assert.equal(getCoachModeShortLabel('coach'), 'Coach ON');
  assert.equal(getCoachModeShortLabel('hints'), 'Hints Only');
  assert.equal(getCoachModeShortLabel('challenge'), 'Challenge');
});

test('formatPresetSummary formats 5-player and 3-player variants accurately', () => {
  assert.equal(
    formatPresetSummary({
      ...DEFAULT_HOUSE_RULES,
      playerCount: 5,
      partnerRule: 'called-ace',
    }),
    '5-Player · Called Ace',
  );
  assert.equal(
    formatPresetSummary({
      ...DEFAULT_HOUSE_RULES,
      playerCount: 5,
      partnerRule: 'jack-of-diamonds',
    }),
    '5-Player · J♦',
  );
  assert.equal(
    formatPresetSummary({
      ...DEFAULT_HOUSE_RULES,
      playerCount: 3,
      partnerRule: 'called-ace',
    }),
    '3-Player · 1 vs. 2',
  );
});

test('formatPresetDetail composes all-pass, optional multipliers, and coach label', () => {
  assert.equal(
    formatPresetDetail(
      {
        ...DEFAULT_HOUSE_RULES,
        allPassRule: 'leasters',
        allowCracking: true,
        doubleOnTheBump: true,
      },
      'coach',
    ),
    'Leasters · Cracking · Double on Bump · Coach ON',
  );

  assert.equal(
    formatPresetDetail(
      {
        ...DEFAULT_HOUSE_RULES,
        allPassRule: 'doublers',
        allowCracking: false,
        doubleOnTheBump: false,
      },
      'hints',
    ),
    'Doublers · Hints Only',
  );

  assert.equal(
    formatPresetDetail(
      {
        ...DEFAULT_HOUSE_RULES,
        allPassRule: 'leasters',
        allowCracking: true,
        doubleOnTheBump: false,
      },
      'challenge',
    ),
    'Leasters · Cracking · Challenge',
  );

  assert.equal(
    formatPresetDetail(
      {
        ...DEFAULT_HOUSE_RULES,
        allPassRule: 'doublers',
        allowCracking: false,
        doubleOnTheBump: true,
      },
      'coach',
    ),
    'Doublers · Double on Bump · Coach ON',
  );

  assert.equal(
    formatPresetDetail(
      {
        ...DEFAULT_HOUSE_RULES,
        blitzRule: 'high-queens',
        allowNoAceNoFaceNoTrump: true,
      },
      'coach',
    ),
    'Leasters · Blitz (Q♣ Q♠) · Misdeal Rule · Coach ON',
  );

  assert.equal(
    formatPresetDetail(
      {
        ...DEFAULT_HOUSE_RULES,
        blitzRule: 'both-queens',
      },
      'hints',
    ),
    'Leasters · Blitz (High/Low) · Hints Only',
  );
});

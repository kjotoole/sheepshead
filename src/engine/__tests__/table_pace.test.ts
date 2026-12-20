import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultPlayers } from '../ai';
import { LocalMatchTransport } from '../matchController';
import { MatchCapabilities } from '../protocol';
import { DEFAULT_HOUSE_RULES } from '../rules';
import { SETTINGS_SCHEMA_VERSION, validatePersistedSettings } from '../settingsValidation';
import {
  ANIMATION_SPEED_ORDER,
  formatAnimationSpeedLabel,
  formatTrickPauseLabel,
  getNextAnimationSpeed,
  resolveTrickProgressionPolicy,
  TABLE_PACE_MS,
} from '../tablePace';

test('TABLE_PACE_MS orders fast < normal < relaxed with readable trick pauses', () => {
  assert.ok(TABLE_PACE_MS.fast.cpu < TABLE_PACE_MS.normal.cpu);
  assert.ok(TABLE_PACE_MS.normal.cpu < TABLE_PACE_MS.relaxed.cpu);
  assert.ok(TABLE_PACE_MS.fast.trick < TABLE_PACE_MS.normal.trick);
  assert.ok(TABLE_PACE_MS.normal.trick < TABLE_PACE_MS.relaxed.trick);
  assert.ok(TABLE_PACE_MS.fast.trick >= 600);
  assert.ok(TABLE_PACE_MS.normal.trick >= 1200);
  assert.ok(TABLE_PACE_MS.relaxed.trick >= 2000);
});

test('pace labels and speed cycling cover all options consistently', () => {
  assert.deepEqual(ANIMATION_SPEED_ORDER, ['fast', 'normal', 'relaxed']);
  assert.equal(formatAnimationSpeedLabel('fast'), 'Fast');
  assert.equal(formatAnimationSpeedLabel('normal'), 'Normal');
  assert.equal(formatAnimationSpeedLabel('relaxed'), 'Relaxed');
  assert.equal(formatTrickPauseLabel('fast'), '0.8s');
  assert.equal(formatTrickPauseLabel('normal'), '1.6s');
  assert.equal(formatTrickPauseLabel('relaxed'), '2.6s');

  assert.equal(getNextAnimationSpeed('fast'), 'normal');
  assert.equal(getNextAnimationSpeed('normal'), 'relaxed');
  assert.equal(getNextAnimationSpeed('relaxed'), 'fast');
});

test('resolveTrickProgressionPolicy supports auto and manual wait in solo CPU games', () => {
  const transport = new LocalMatchTransport(
    {
      mode: 'solo-bots',
      players: createDefaultPlayers(5, 'medium'),
      rules: DEFAULT_HOUSE_RULES,
      localSeats: [0],
    },
    0,
  );
  assert.equal(transport.capabilities.supportsManualTrickAdvance, true);
  assert.equal(transport.capabilities.isAuthoritativeRemote, false);

  const autoFast = resolveTrickProgressionPolicy({
    mode: 'solo-bots',
    capabilities: transport.capabilities,
    autoAdvanceTricks: true,
    animationSpeed: 'fast',
    autoPlay: false,
  });
  assert.deepEqual(autoFast, {
    canCustomizeProgression: true,
    shouldAutoAdvanceTrick: true,
    canSkipTrickWait: true,
    trickDelayMs: TABLE_PACE_MS.fast.trick,
  });

  const manual = resolveTrickProgressionPolicy({
    mode: 'solo-bots',
    capabilities: transport.capabilities,
    autoAdvanceTricks: false,
    animationSpeed: 'relaxed',
    autoPlay: false,
  });
  assert.deepEqual(manual, {
    canCustomizeProgression: true,
    shouldAutoAdvanceTrick: false,
    canSkipTrickWait: true,
    trickDelayMs: TABLE_PACE_MS.relaxed.trick,
  });

  const autoSimOverridesManual = resolveTrickProgressionPolicy({
    mode: 'solo-bots',
    capabilities: transport.capabilities,
    autoAdvanceTricks: false,
    animationSpeed: 'normal',
    autoPlay: true,
  });
  assert.equal(autoSimOverridesManual.shouldAutoAdvanceTrick, true);
  assert.equal(autoSimOverridesManual.trickDelayMs, TABLE_PACE_MS.normal.trick);
});

test('resolveTrickProgressionPolicy allows local pass-and-play customization without auto-sim override', () => {
  const transport = new LocalMatchTransport(
    {
      mode: 'pass-and-play',
      players: createDefaultPlayers(5, 'medium'),
      rules: DEFAULT_HOUSE_RULES,
      localSeats: [0, 1],
    },
    0,
  );
  assert.equal(transport.capabilities.supportsManualTrickAdvance, true);
  assert.equal(transport.capabilities.supportsAutoSim, false);

  const policy = resolveTrickProgressionPolicy({
    mode: 'pass-and-play',
    capabilities: transport.capabilities,
    autoAdvanceTricks: false,
    animationSpeed: 'relaxed',
    autoPlay: true,
  });
  assert.deepEqual(policy, {
    canCustomizeProgression: true,
    shouldAutoAdvanceTrick: false,
    canSkipTrickWait: true,
    trickDelayMs: TABLE_PACE_MS.relaxed.trick,
  });
});

test('resolveTrickProgressionPolicy always enforces auto-advance for online multiplayer', () => {
  const remoteCaps: MatchCapabilities = {
    supportsCoachLive: false,
    supportsAutoSim: false,
    supportsBotBanter: true,
    supportsManualTrickAdvance: false,
    isAuthoritativeRemote: true,
  };

  for (const speed of ANIMATION_SPEED_ORDER) {
    const byMode = resolveTrickProgressionPolicy({
      mode: 'online-multiplayer',
      capabilities: { ...remoteCaps, supportsManualTrickAdvance: true, isAuthoritativeRemote: false },
      autoAdvanceTricks: false,
      animationSpeed: speed,
      autoPlay: false,
    });
    assert.deepEqual(byMode, {
      canCustomizeProgression: false,
      shouldAutoAdvanceTrick: true,
      canSkipTrickWait: false,
      trickDelayMs: TABLE_PACE_MS.normal.trick,
    });

    const byCaps = resolveTrickProgressionPolicy({
      mode: 'solo-bots',
      capabilities: remoteCaps,
      autoAdvanceTricks: false,
      animationSpeed: speed,
      autoPlay: false,
    });
    assert.deepEqual(byCaps, {
      canCustomizeProgression: false,
      shouldAutoAdvanceTrick: true,
      canSkipTrickWait: false,
      trickDelayMs: TABLE_PACE_MS.normal.trick,
    });
  }
});

test('validatePersistedSettings migrates legacy autoAdvanceTricks default to true and respects v2 choices', () => {
  const fresh = validatePersistedSettings({});
  assert.ok(fresh);
  assert.equal(fresh.settingsVersion, SETTINGS_SCHEMA_VERSION);
  assert.equal(fresh.autoAdvanceTricks, true);

  const legacyFalse = validatePersistedSettings({ autoAdvanceTricks: false });
  assert.ok(legacyFalse);
  assert.equal(legacyFalse.settingsVersion, SETTINGS_SCHEMA_VERSION);
  assert.equal(legacyFalse.autoAdvanceTricks, true);

  const explicitManualV2 = validatePersistedSettings({
    settingsVersion: SETTINGS_SCHEMA_VERSION,
    autoAdvanceTricks: false,
    animationSpeed: 'relaxed',
  });
  assert.ok(explicitManualV2);
  assert.equal(explicitManualV2.settingsVersion, SETTINGS_SCHEMA_VERSION);
  assert.equal(explicitManualV2.autoAdvanceTricks, false);
  assert.equal(explicitManualV2.animationSpeed, 'relaxed');

  const invalidV2 = validatePersistedSettings({
    settingsVersion: SETTINGS_SCHEMA_VERSION,
    autoAdvanceTricks: 'manual',
  });
  assert.ok(invalidV2);
  assert.equal(invalidV2.autoAdvanceTricks, true);
});

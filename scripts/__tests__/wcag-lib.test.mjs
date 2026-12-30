import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildDesignSystemContrastAudit,
  compositeOver,
  contrastRatio,
  parseColor,
  parseThemeTokensFromSource,
  scanHardcodedUiColors,
  scanUiEmojiLiterals,
  validateThemeMetadataSync,
} from '../wcag-lib.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

describe('wcag-lib', () => {
  it('computes accurate contrast ratios including legacy vs unified green', () => {
    assert.equal(Number(contrastRatio('#FFFFFF', '#000000').toFixed(2)), 21);
    assert.equal(Number(contrastRatio('#FFFFFF', '#FFFFFF').toFixed(2)), 1);
    // Legacy active tab white-on-#81B64C failed WCAG AA 4.5:1
    assert.ok(contrastRatio('#FFFFFF', '#81B64C') < 4.5);
    // Unified Club Emerald active tab white-on-#1F7A4C passes WCAG AA 4.5:1
    assert.ok(contrastRatio('#FFFFFF', '#1F7A4C') >= 4.5);
  });

  it('supports alpha compositing over dark surfaces', () => {
    const tint = parseColor('rgba(52, 184, 114, 0.14)');
    const base = parseColor('#232824');
    assert.ok(tint && base);
    const eff = compositeOver(tint, base);
    assert.ok(contrastRatio('#6EE7A8', eff) >= 4.5);
  });

  it('flags hardcoded color drift in UI files while skipping comments and allowlisted art', () => {
    const result = scanHardcodedUiColors([
      { path: 'src/app/demo.tsx', content: '// #FF0000 comment\nconst s = { color: "#FF0000" };' },
      { path: 'src/components/ui/AppLogo.tsx', content: 'const c = "#123456";' },
    ]);
    assert.equal(result.passed, false);
    assert.equal(result.violations.length, 1);
    assert.equal(result.violations[0].literal, '#FF0000');
  });

  it('validates metadata and font sync', () => {
    const ok = validateThemeMetadataSync({
      theme: { bgDeep: '#161816', bgFelt: '#182C1E' },
      indexHtml: '<meta name="color-scheme" content="light dark" /><link href="/fonts/inter.woff2" />',
      manifestJson: { background_color: '#161816', theme_color: '#161816' },
      appJson: {
        expo: {
          userInterfaceStyle: 'automatic',
          backgroundColor: '#161816',
          web: { backgroundColor: '#161816', themeColor: '#161816' },
          android: { adaptiveIcon: { backgroundColor: '#182C1E' } },
          plugins: [['expo-font', { ios: { fonts: ['./assets/fonts/Inter.ttf'] } }]],
        },
      },
      publicFontFiles: ['inter.woff2'],
      assetFontFiles: ['Inter.ttf'],
    });
    assert.equal(ok.passed, true);

    const bad = validateThemeMetadataSync({
      theme: { bgDeep: '#161816', bgFelt: '#182C1E' },
      indexHtml: '<meta name="color-scheme" content="dark" />',
      manifestJson: { background_color: '#161816', theme_color: '#161816' },
      appJson: {
        expo: {
          userInterfaceStyle: 'dark',
          backgroundColor: '#161816',
          web: { backgroundColor: '#161816', themeColor: '#161816' },
          android: { adaptiveIcon: { backgroundColor: '#182C1E' } },
          plugins: [['expo-font', { ios: { fonts: [] } }]],
        },
      },
      publicFontFiles: [],
      assetFontFiles: [],
    });
    assert.equal(bad.passed, false);
    assert.ok(bad.errors.length >= 2);
  });

  it('detects failing token contrast in buildDesignSystemContrastAudit', () => {
    const bad = buildDesignSystemContrastAudit({
      bgDeep: '#161816',
      textMuted: '#333333',
    });
    assert.equal(bad.passed, false);
    assert.ok(bad.failures.length > 0);
  });

  it('flags standard UI emoji literals plus stray ★/↺ glyphs while allowing comments, suit symbols, and typography glyphs', () => {
    const result = scanUiEmojiLiterals([
      {
        path: 'src/app/clean.tsx',
        content: '// 🔊 ignored comment\n* 🃏 ignored jsdoc\nconst s = "♣ ♠ ♥ ♦ ← → ⇄ ✓ ✕ •";',
      },
      {
        path: 'src/app/dirty.tsx',
        content: 'const a = "🔊 Sound";\nconst b = "🃏 Deck";\nconst c = "⚠️ Warn";\nconst d = "⏸ ▶ ◀ 🂠 ★ ↺";',
      },
    ]);
    assert.equal(result.passed, false);
    assert.deepEqual(
      result.violations.map((v) => v.glyph),
      ['🔊', '🃏', '⚠', '⏸', '▶', '◀', '🂠', '★', '↺'],
    );
  });

  it('keeps active-turn tokens distinct from Picker gold and Partner emerald in both themes', () => {
    const colorsSource = fs.readFileSync(path.join(ROOT_DIR, 'src/theme/colors.ts'), 'utf8');
    for (const block of ['DARK_THEME', 'LIGHT_THEME']) {
      const theme = parseThemeTokensFromSource(colorsSource, block);
      assert.ok(theme.turnActive, `${block} must define turnActive`);
      assert.ok(theme.turnActiveText, `${block} must define turnActiveText`);
      assert.ok(theme.turnActiveSubtle, `${block} must define turnActiveSubtle`);
      assert.ok(theme.turnActiveBorder, `${block} must define turnActiveBorder`);
      assert.notEqual(
        theme.turnActive.toLowerCase(),
        theme.gold.toLowerCase(),
        `${block}.turnActive must differ from Picker gold`,
      );
      assert.notEqual(
        theme.turnActive.toLowerCase(),
        theme.accentEmerald.toLowerCase(),
        `${block}.turnActive must differ from Partner emerald`,
      );
      const audit = buildDesignSystemContrastAudit(theme);
      assert.equal(
        audit.passed,
        true,
        `${block} contrast audit failed: ${JSON.stringify(audit.failures)}`,
      );
    }
  });
});

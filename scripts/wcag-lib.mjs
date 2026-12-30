// Pure zero-dependency ESM WCAG 2.2 AA contrast & color-consistency validator library.

const HEX_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const RGBA_RE = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i;
const COLOR_LITERAL_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]+\)/g;
// Disallow OS-rendered emojis / pictographs and stray ★/↺ glyphs in UI files while allowing suit symbols (♣♠♥♦) and typography glyphs
const UI_EMOJI_RE = /(?![♣♠♥♦©®™])(?:\p{Extended_Pictographic}|[\u{1F0A0}-\u{1F0FF}\u2605\u21BA])/gu;

/**
 * Parse a CSS `#hex` or `rgb()/rgba()` color into `[r, g, b, a]` (0..255 RGB, 0..1 alpha).
 * @param {string} raw
 * @returns {[number, number, number, number] | null}
 */
export function parseColor(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  const hexMatch = HEX_RE.exec(s);
  if (hexMatch) {
    let h = hexMatch[1];
    if (h.length === 3) {
      h = h
        .split('')
        .map((c) => c + c)
        .join('');
    }
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return [r, g, b, a];
  }
  const rgbaMatch = RGBA_RE.exec(s);
  if (rgbaMatch) {
    return [
      Number(rgbaMatch[1]),
      Number(rgbaMatch[2]),
      Number(rgbaMatch[3]),
      rgbaMatch[4] === undefined ? 1 : Number(rgbaMatch[4]),
    ];
  }
  return null;
}

/**
 * Alpha-composite `top` over `bottom` in sRGB.
 * @param {[number, number, number, number]} top
 * @param {[number, number, number, number]} bottom
 * @returns {[number, number, number, number]}
 */
export function compositeOver(top, bottom) {
  const a = top[3] + bottom[3] * (1 - top[3]);
  if (a <= 0) return [0, 0, 0, 0];
  return [
    (top[0] * top[3] + bottom[0] * bottom[3] * (1 - top[3])) / a,
    (top[1] * top[3] + bottom[1] * bottom[3] * (1 - top[3])) / a,
    (top[2] * top[3] + bottom[2] * bottom[3] * (1 - top[3])) / a,
    a,
  ];
}

/**
 * WCAG 2.x relative luminance for an sRGB color.
 * @param {[number, number, number, number]} rgba
 * @returns {number}
 */
export function relativeLuminance([r, g, b]) {
  const channel = (v) => {
    const s = Math.max(0, Math.min(255, v)) / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/**
 * WCAG 2.x contrast ratio between two colors (1..21).
 * @param {string | [number, number, number, number]} fg
 * @param {string | [number, number, number, number]} bg
 * @returns {number}
 */
export function contrastRatio(fg, bg) {
  const fgRgba = typeof fg === 'string' ? parseColor(fg) : fg;
  const bgRgba = typeof bg === 'string' ? parseColor(bg) : bg;
  if (!fgRgba || !bgRgba) {
    throw new Error(`Invalid color(s) for contrastRatio: fg=${fg}, bg=${bg}`);
  }
  const effectiveFg = fgRgba[3] < 0.999 ? compositeOver(fgRgba, bgRgba) : fgRgba;
  const l1 = relativeLuminance(effectiveFg);
  const l2 = relativeLuminance(bgRgba);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Extract string color tokens from `export const DARK_THEME = { ... }` (or `LIGHT_THEME` / `THEME`)
 * in `src/theme/colors.ts`.
 * @param {string} tsSource
 * @param {'DARK_THEME' | 'LIGHT_THEME' | 'THEME'} [blockName]
 * @returns {Record<string, string>}
 */
export function parseThemeTokensFromSource(tsSource, blockName) {
  const names = blockName ? [blockName] : ['DARK_THEME', 'THEME'];
  let themeBlockMatch = null;
  for (const name of names) {
    const re = new RegExp(`export const ${name}(?:\\s*:\\s*[^=]+)?\\s*=\\s*\\{([\\s\\S]*?)\\}\\s*(?:as const)?;`, 'm');
    themeBlockMatch = re.exec(tsSource);
    if (themeBlockMatch) break;
  }
  if (!themeBlockMatch) {
    throw new Error(`Could not locate \`export const ${names.join(' / ')} = { ... }\` block`);
  }
  const tokens = {};
  const entryRe = /^\s*([A-Za-z0-9_]+)\s*:\s*['"]([^'"]+)['"]\s*,?/gm;
  let m;
  while ((m = entryRe.exec(themeBlockMatch[1])) !== null) {
    tokens[m[1]] = m[2];
  }
  return tokens;
}

/**
 * Extract `DARK_SUIT_TEXT_COLORS` from `src/engine/cards.ts`.
 * @param {string} tsSource
 * @returns {Record<string, string>}
 */
export function parseDarkSuitColorsFromSource(tsSource) {
  return parseSuitColorsBlock(tsSource, 'DARK_SUIT_TEXT_COLORS');
}

/**
 * Extract `LIGHT_SUIT_TEXT_COLORS` from `src/engine/cards.ts`.
 * @param {string} tsSource
 * @returns {Record<string, string>}
 */
export function parseLightSuitColorsFromSource(tsSource) {
  return parseSuitColorsBlock(tsSource, 'LIGHT_SUIT_TEXT_COLORS');
}

function parseSuitColorsBlock(tsSource, name) {
  const re = new RegExp(`export const ${name}[^=]*=\\s*\\{([\\s\\S]*?)\\};`, 'm');
  const match = re.exec(tsSource);
  if (!match) return {};
  const colors = {};
  const entryRe = /^\s*([A-Za-z0-9_]+)\s*:\s*['"]([^'"]+)['"]\s*,?/gm;
  let m;
  while ((m = entryRe.exec(match[1])) !== null) {
    colors[m[1]] = m[2];
  }
  return colors;
}

/**
 * Run the full WCAG 2.2 AA contrast audit against parsed THEME tokens and dark suit text colors.
 * @param {Record<string, string>} T
 * @param {Record<string, string>} [darkSuits]
 * @returns {{ passed: boolean, checks: Array<{ name: string, ratio: number, min: number, passed: boolean, fg: string, bg: string }>, failures: Array<object> }}
 */
export function buildDesignSystemContrastAudit(T, darkSuits = {}) {
  const checks = [];

  const add = (name, fgVal, bgVal, min) => {
    const ratio = contrastRatio(fgVal, bgVal);
    checks.push({
      name,
      fg: fgVal,
      bg: bgVal,
      min,
      ratio: Number(ratio.toFixed(2)),
      passed: ratio >= min,
    });
  };

  const addComposite = (name, fgVal, tintVal, baseVal, min) => {
    const tint = parseColor(tintVal);
    const base = parseColor(baseVal);
    if (!tint || !base) throw new Error(`Invalid tint/base in ${name}`);
    const effBg = compositeOver(tint, base);
    const ratio = contrastRatio(fgVal, effBg);
    checks.push({
      name,
      fg: fgVal,
      bg: `${tintVal} over ${baseVal}`,
      min,
      ratio: Number(ratio.toFixed(2)),
      passed: ratio >= min,
    });
  };

  // 1. All dark-surface text inks across all dark surfaces (>= 4.5:1)
  const darkSurfaces = ['bgDeep', 'bgInset', 'bgSurface', 'bgCard', 'bgCardElevated', 'bgFelt', 'bgFeltLight'];
  const darkInks = [
    'textPrimary',
    'textSecondary',
    'textMuted',
    'gold',
    'goldLight',
    'accentEmeraldText',
    'dangerText',
    'coachTealText',
    'turnActiveText',
  ];
  for (const s of darkSurfaces) {
    if (!T[s]) continue;
    for (const i of darkInks) {
      if (!T[i]) continue;
      add(`${i} on ${s}`, T[i], T[s], 4.5);
    }
    for (const [suit, col] of Object.entries(darkSuits)) {
      add(`suit.${suit} on ${s}`, col, T[s], 4.5);
    }
  }

  // 2. Solid action buttons, badges & light bubbles (>= 4.5:1)
  const solidPairs = [
    ['textOnAccent on actionPrimary', T.textOnAccent, T.actionPrimary, 4.5],
    ['actionPrimarySub on actionPrimary', T.actionPrimarySub, T.actionPrimary, 4.5],
    ['textOnAccent on actionPrimaryHover', T.textOnAccent, T.actionPrimaryHover, 4.5],
    ['textPrimary on secondaryBtn', T.textPrimary, T.secondaryBtn, 4.5],
    ['textPrimary on bgCardElevated', T.textPrimary, T.bgCardElevated, 4.5],
    ['textSecondary on bgCardElevated', T.textSecondary, T.bgCardElevated, 4.5],
    ['textSecondary on secondaryBtn', T.textSecondary, T.secondaryBtn, 4.5],
    ['textOnAccent on coachAction', T.textOnAccent, T.coachAction, 4.5],
    ['textOnAccent on coachActionLip', T.textOnAccent, T.coachActionLip, 4.5],
    ['coachActionSub on coachAction', T.coachActionSub, T.coachAction, 4.5],
    ['textOnAccent on dangerAction', T.textOnAccent, T.dangerAction, 4.5],
    ['textOnAccent on dangerActionLip', T.textOnAccent, T.dangerActionLip, 4.5],
    ['dangerActionSub on dangerAction', T.dangerActionSub, T.dangerAction, 4.5],
    ['textOnGold on goldAction', T.textOnGold, T.goldAction, 4.5],
    ['textOnGold on goldLight', T.textOnGold, T.goldLight, 4.5],
    ['textOnGold on gold', T.textOnGold, T.gold, 4.5],
    ['textOnAccent on coachBlue', T.textOnAccent, T.coachBlue, 4.5],
    ['textOnAccent on badgeNeutral', T.textOnAccent, T.badgeNeutral, 4.5],
    ['textOnAccent on badgeHostBg', T.textOnAccent, T.badgeHostBg, 4.5],
    ['textOnAccent on badgePlayBg', T.textOnAccent, T.badgePlayBg, 4.5],
    ['textOnGold on badgeDealerBg', T.textOnGold, T.badgeDealerBg, 4.5],
    ['textOnAccent on brandPlayBg', T.textOnAccent, T.brandPlayBg, 4.5],
    ['brandGoogleText on brandGoogleBg', T.brandGoogleText, T.brandGoogleBg, 4.5],
    ['brandGoogleBlue on brandGoogleBadgeBg', T.brandGoogleBlue, T.brandGoogleBadgeBg, 4.5],
    ['authSheetPillText on authSheetPillBg', T.authSheetPillText, T.authSheetPillBg, 4.5],
    ['textPrimary on authSheetBg', T.textPrimary, T.authSheetBg, 4.5],
    ['textSecondary on authSheetBg', T.textSecondary, T.authSheetBg, 4.5],
    ['textOnLight on surfaceLight', T.textOnLight, T.surfaceLight, 4.5],
    ['textMutedOnLight on surfaceLight', T.textMutedOnLight, T.surfaceLight, 4.5],
    ['actionPrimary on surfaceLight', T.actionPrimary, T.surfaceLight, 4.5],
  ];
  for (const [name, fg, bg, min] of solidPairs) {
    if (fg && bg) add(name, fg, bg, min);
  }

  // 3. Tinted surfaces composited over dark cards / felt (>= 4.5:1)
  const tintedPairs = [
    ['accentEmeraldText on accentEmeraldSubtle+bgCard', T.accentEmeraldText, T.accentEmeraldSubtle, T.bgCard, 4.5],
    ['textPrimary on accentEmeraldSubtle+bgCard', T.textPrimary, T.accentEmeraldSubtle, T.bgCard, 4.5],
    ['goldLight on goldSubtle+bgCard', T.goldLight, T.goldSubtle, T.bgCard, 4.5],
    ['goldLight on goldSubtle+bgFeltLight', T.goldLight, T.goldSubtle, T.bgFeltLight, 4.5],
    ['goldLight on warningSubtle+bgCard', T.goldLight, T.warningSubtle, T.bgCard, 4.5],
    ['accentEmeraldText on accentEmeraldSubtleStrong+bgFelt', T.accentEmeraldText, T.accentEmeraldSubtleStrong, T.bgFelt, 4.5],
    ['accentEmeraldText on accentEmeraldSubtleStrong+bgFeltLight', T.accentEmeraldText, T.accentEmeraldSubtleStrong, T.bgFeltLight, 4.5],
    ['dangerText on dangerSubtle+bgCard', T.dangerText, T.dangerSubtle, T.bgCard, 4.5],
    ['textPrimary on dangerSubtle+bgCard', T.textPrimary, T.dangerSubtle, T.bgCard, 4.5],
    ['coachTealText on coachSubtle+bgCard', T.coachTealText, T.coachSubtle, T.bgCard, 4.5],
    ['turnActiveText on turnActiveSubtle+bgCard', T.turnActiveText, T.turnActiveSubtle, T.bgCard, 4.5],
    ['goldLight on overlaySurface+bgFelt', T.goldLight, T.overlaySurface, T.bgFelt, 4.5],
    ['goldLight on overlaySurface+bgDeep', T.goldLight, T.overlaySurface, T.bgDeep, 4.5],
    ['accentEmeraldText on accentEmeraldSubtleStrong+bgCard', T.accentEmeraldText, T.accentEmeraldSubtleStrong, T.bgCard, 4.5],
    ['goldLight on goldSubtleStrong+bgCard', T.goldLight, T.goldSubtleStrong, T.bgCard, 4.5],
    ['goldLight on goldSubtleStrong+bgInset', T.goldLight, T.goldSubtleStrong, T.bgInset, 4.5],
    ['turnActiveText on turnActiveSubtle+bgFeltLight', T.turnActiveText, T.turnActiveSubtle, T.bgFeltLight, 4.5],
  ];
  for (const [name, fg, tint, base, min] of tintedPairs) {
    if (fg && tint && base) addComposite(name, fg, tint, base, min);
  }

  // 4. Non-text UI boundaries & focus indicators (WCAG 1.4.11 >= 3.0:1)
  const nonTextPairs = [
    ['borderInteractive on bgInset', T.borderInteractive, T.bgInset, 3.0],
    ['borderInteractive on bgCard', T.borderInteractive, T.bgCard, 3.0],
    ['accentEmerald on bgInset', T.accentEmerald, T.bgInset, 3.0],
    ['accentEmerald on bgCard', T.accentEmerald, T.bgCard, 3.0],
    ['gold focus ring on bgDeep', T.gold, T.bgDeep, 3.0],
    ['gold focus ring on bgCard', T.gold, T.bgCard, 3.0],
    ['gold focus ring on bgFeltLight', T.gold, T.bgFeltLight, 3.0],
    ['coachTeal on bgCard', T.coachTeal, T.bgCard, 3.0],
    ['turnActive ring on bgDeep', T.turnActive, T.bgDeep, 3.0],
    ['turnActive ring on bgCard', T.turnActive, T.bgCard, 3.0],
    ['turnActive ring on bgCardElevated', T.turnActive, T.bgCardElevated, 3.0],
    ['turnActive ring on bgFeltLight', T.turnActive, T.bgFeltLight, 3.0],
    ['authSheetPillBorder on authSheetBg', T.authSheetPillBorder, T.authSheetBg, 3.0],
  ];
  for (const [name, fg, bg, min] of nonTextPairs) {
    if (fg && bg) add(name, fg, bg, min);
  }

  const failures = checks.filter((c) => !c.passed);
  return {
    passed: failures.length === 0,
    checks,
    failures,
  };
}

const DEFAULT_ILLUSTRATION_ALLOWLIST = new Set([
  'src/components/avatars/PlayerAvatar.tsx',
  'src/components/cards/SvgCard.tsx',
  'src/components/cards/deckStyles.ts',
  'src/components/ui/AppLogo.tsx',
]);

/**
 * Scan UI source files for stray hardcoded `#hex` or `rgb/rgba(...)` color literals.
 * @param {Array<{ path: string, content: string }>} files
 * @param {Set<string>} [allowlist]
 * @returns {{ passed: boolean, violations: Array<{ path: string, line: number, literal: string }> }}
 */
export function scanHardcodedUiColors(files, allowlist = DEFAULT_ILLUSTRATION_ALLOWLIST) {
  const violations = [];
  for (const file of files) {
    const norm = file.path.replace(/\\/g, '/');
    if (allowlist.has(norm)) continue;
    const lines = file.content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^\s*\/\//.test(line) || /^\s*\*/.test(line)) continue;
      const matches = line.match(COLOR_LITERAL_RE);
      if (!matches) continue;
      for (const literal of matches) {
        violations.push({ path: norm, line: i + 1, literal });
      }
    }
  }
  return { passed: violations.length === 0, violations };
}

/**
 * Scan UI source files for standard OS-rendered emojis / pictographs (excluding playing-card suit symbols).
 * @param {Array<{ path: string, content: string }>} files
 * @returns {{ passed: boolean, violations: Array<{ path: string, line: number, glyph: string }> }}
 */
export function scanUiEmojiLiterals(files) {
  const violations = [];
  for (const file of files) {
    const norm = file.path.replace(/\\/g, '/');
    const lines = file.content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^\s*\/\//.test(line) || /^\s*\*/.test(line)) continue;
      const matches = line.match(UI_EMOJI_RE);
      if (!matches) continue;
      for (const glyph of matches) {
        violations.push({ path: norm, line: i + 1, glyph });
      }
    }
  }
  return { passed: violations.length === 0, violations };
}

/**
 * Validate color and font asset consistency across theme, HTML shell, manifest, and Expo config.
 * @param {{ theme: Record<string, string>, indexHtml: string, manifestJson: object, appJson: object, publicFontFiles: string[], assetFontFiles: string[] }} input
 * @returns {{ passed: boolean, errors: string[] }}
 */
export function validateThemeMetadataSync({
  theme,
  indexHtml,
  manifestJson,
  appJson,
  publicFontFiles,
  assetFontFiles,
}) {
  const errors = [];
  const bgDeep = (theme.bgDeep || '').toLowerCase();
  const bgFelt = (theme.bgFelt || '').toLowerCase();

  if (manifestJson?.background_color?.toLowerCase() !== bgDeep) {
    errors.push(`public/manifest.json background_color (${manifestJson?.background_color}) !== THEME.bgDeep (${theme.bgDeep})`);
  }
  if (manifestJson?.theme_color?.toLowerCase() !== bgDeep) {
    errors.push(`public/manifest.json theme_color (${manifestJson?.theme_color}) !== THEME.bgDeep (${theme.bgDeep})`);
  }
  if (appJson?.expo?.backgroundColor?.toLowerCase() !== bgDeep) {
    errors.push(`app.json expo.backgroundColor (${appJson?.expo?.backgroundColor}) !== THEME.bgDeep (${theme.bgDeep})`);
  }
  if (appJson?.expo?.web?.backgroundColor?.toLowerCase() !== bgDeep) {
    errors.push(`app.json expo.web.backgroundColor (${appJson?.expo?.web?.backgroundColor}) !== THEME.bgDeep (${theme.bgDeep})`);
  }
  if (appJson?.expo?.web?.themeColor?.toLowerCase() !== bgDeep) {
    errors.push(`app.json expo.web.themeColor (${appJson?.expo?.web?.themeColor}) !== THEME.bgDeep (${theme.bgDeep})`);
  }
  if (appJson?.expo?.android?.adaptiveIcon?.backgroundColor?.toLowerCase() !== bgFelt) {
    errors.push(`app.json expo.android.adaptiveIcon.backgroundColor (${appJson?.expo?.android?.adaptiveIcon?.backgroundColor}) !== THEME.bgFelt (${theme.bgFelt})`);
  }
  if (appJson?.expo?.userInterfaceStyle !== 'automatic') {
    errors.push(`app.json expo.userInterfaceStyle (${appJson?.expo?.userInterfaceStyle}) must be "automatic" to support system light/dark themes`);
  }
  const colorSchemeMeta = /<meta\s+name=["']color-scheme["']\s+content=["']([^"']+)["']/i.exec(indexHtml || '');
  const colorSchemeVal = (colorSchemeMeta?.[1] || '').toLowerCase();
  if (!colorSchemeVal.includes('light') || !colorSchemeVal.includes('dark')) {
    errors.push(`public/index.html <meta name="color-scheme"> ("${colorSchemeVal}") must include both "light" and "dark"`);
  }

  // Verify referenced web fonts exist in public/fonts/
  const pubSet = new Set(publicFontFiles);
  const woffRefs = [...indexHtml.matchAll(/\/fonts\/([A-Za-z0-9._-]+\.woff2)/g)].map((m) => m[1]);
  for (const ref of new Set(woffRefs)) {
    if (!pubSet.has(ref)) {
      errors.push(`public/index.html references missing font /fonts/${ref}`);
    }
  }

  // Verify referenced native fonts exist in assets/fonts/
  const assetSet = new Set(assetFontFiles);
  const fontPlugin = (appJson?.expo?.plugins || []).find((p) => Array.isArray(p) && p[0] === 'expo-font');
  if (!fontPlugin) {
    errors.push('app.json missing expo-font config plugin');
  } else {
    const pluginCfg = fontPlugin[1] || {};
    const ttfPaths = [
      ...(pluginCfg.ios?.fonts || []),
      ...(pluginCfg.android?.fonts || []).flatMap((f) => (f.fontDefinitions || []).map((d) => d.path)),
    ].filter(Boolean);
    for (const p of new Set(ttfPaths)) {
      const base = p.split('/').pop();
      if (!assetSet.has(base)) {
        errors.push(`app.json expo-font references missing font ${p}`);
      }
    }
  }

  return { passed: errors.length === 0, errors };
}

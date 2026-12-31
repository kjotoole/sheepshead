import { expect, test } from './fixtures';

interface RouteExpectation {
  path: string;
  expectedTitle: string;
  checkTargets?: boolean;
}

const DESKTOP_ROUTES: RouteExpectation[] = [
  { path: '/', expectedTitle: 'The Sheepshead Fold', checkTargets: true },
  { path: '/new-game', expectedTitle: 'New Game | The Sheepshead Fold', checkTargets: true },
  { path: '/history', expectedTitle: 'Game History | The Sheepshead Fold', checkTargets: true },
  { path: '/settings', expectedTitle: 'Settings | The Sheepshead Fold', checkTargets: true },
  { path: '/training', expectedTitle: 'Academy | The Sheepshead Fold', checkTargets: true },
  { path: '/multiplayer', expectedTitle: 'Play Online | The Sheepshead Fold', checkTargets: true },
  { path: '/history', expectedTitle: 'Game History | The Sheepshead Fold', checkTargets: true },
  { path: '/profile', expectedTitle: 'Profile | The Sheepshead Fold', checkTargets: true },
  { path: '/play', expectedTitle: 'Play | The Sheepshead Fold', checkTargets: false },
];

const MOBILE_ROUTES: RouteExpectation[] = [
  { path: '/', expectedTitle: 'The Sheepshead Fold', checkTargets: true },
  { path: '/new-game', expectedTitle: 'New Game | The Sheepshead Fold', checkTargets: true },
  { path: '/training', expectedTitle: 'Academy | The Sheepshead Fold', checkTargets: true },
  { path: '/history', expectedTitle: 'Game History | The Sheepshead Fold', checkTargets: true },
  { path: '/settings', expectedTitle: 'Settings | The Sheepshead Fold', checkTargets: true },
  { path: '/play', expectedTitle: 'Play | The Sheepshead Fold', checkTargets: false },
];

async function auditCurrentRoute(
  page: import('@playwright/test').Page,
  route: RouteExpectation,
  expectedColorScheme: 'light' | 'dark' = 'dark',
) {
  await page.goto(route.path, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('header, [role="banner"], main, [role="main"]', { timeout: 15_000 });
  await page.waitForTimeout(300);

  const report = await page.evaluate(
    ({ expectedTitle, checkTargets }) => {
      const parseRgba = (raw: string): [number, number, number, number] => {
        const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)/i.exec(raw);
        if (!m) return [0, 0, 0, 0];
        return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
      };

      const compositeOver = (
        top: [number, number, number, number],
        bottom: [number, number, number, number],
      ): [number, number, number, number] => {
        const a = top[3] + bottom[3] * (1 - top[3]);
        if (a <= 0) return [0, 0, 0, 0];
        return [
          (top[0] * top[3] + bottom[0] * bottom[3] * (1 - top[3])) / a,
          (top[1] * top[3] + bottom[1] * bottom[3] * (1 - top[3])) / a,
          (top[2] * top[3] + bottom[2] * bottom[3] * (1 - top[3])) / a,
          a,
        ];
      };

      const relLum = ([r, g, b]: [number, number, number, number]): number => {
        const ch = (v: number) => {
          const s = v / 255;
          return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        };
        return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
      };

      const contrastRatio = (
        fg: [number, number, number, number],
        bg: [number, number, number, number],
      ): number => {
        const l1 = relLum(fg);
        const l2 = relLum(bg);
        const hi = Math.max(l1, l2);
        const lo = Math.min(l1, l2);
        return (hi + 0.05) / (lo + 0.05);
      };

      const isVisible = (el: Element): boolean => {
        const htmlEl = el as HTMLElement;
        const rect = htmlEl.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return false;
        const cs = getComputedStyle(el);
        return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05;
      };

      const getEffectiveBg = (el: Element): [number, number, number, number] => {
        const layers: [number, number, number, number][] = [];
        let cur: Element | null = el;
        while (cur) {
          const bg = parseRgba(getComputedStyle(cur).backgroundColor);
          if (bg[3] > 0) layers.push(bg);
          if (bg[3] >= 0.999) break;
          cur = cur.parentElement;
        }
        const rootBg = parseRgba(getComputedStyle(document.documentElement).backgroundColor);
        let acc: [number, number, number, number] = rootBg[3] >= 0.999 ? rootBg : [22, 24, 22, 1];
        for (let i = layers.length - 1; i >= 0; i -= 1) {
          acc = compositeOver(layers[i], acc);
        }
        return acc;
      };

      const getEffectiveOpacity = (el: Element): number => {
        let opacity = 1;
        let cur: Element | null = el;
        while (cur) {
          opacity *= Number(getComputedStyle(cur).opacity || '1');
          cur = cur.parentElement;
        }
        return opacity;
      };

      const meta = {
        title: document.title,
        expectedTitle,
        colorScheme: getComputedStyle(document.documentElement).colorScheme,
        themeColorCount: document.querySelectorAll('meta[name="theme-color"]').length,
        colorSchemeMetaCount: document.querySelectorAll('meta[name="color-scheme"]').length,
        xUaCompatibleCount: document.querySelectorAll('meta[http-equiv="X-UA-Compatible"]').length,
        faviconIcoCount: document.querySelectorAll('link[rel="icon"][href="/favicon.ico"]').length,
        cspMeta: document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') || '',
      };

      const hasBanner = Boolean(document.querySelector('header, [role="banner"]'));
      const hasMain = Boolean(document.querySelector('main, [role="main"]'));

      // Headings (skip visually hidden? Keep them in hierarchy — visuallyHidden h1 IS an intentional heading!)
      const headingEls = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]'));
      const headingLevels = headingEls.map((el) => {
        const tag = el.tagName.toLowerCase();
        if (/^h[1-6]$/.test(tag)) return Number(tag[1]);
        return Number(el.getAttribute('aria-level') || '0');
      });
      const h1Count = headingLevels.filter((l) => l === 1).length;
      const skippedHeadings: string[] = [];
      for (let i = 1; i < headingLevels.length; i += 1) {
        if (headingLevels[i] > headingLevels[i - 1] + 1) {
          skippedHeadings.push(`${headingLevels[i - 1]} -> ${headingLevels[i]}`);
        }
      }

      // SVGs
      const badSvgs: string[] = [];
      for (const svg of Array.from(document.querySelectorAll('svg'))) {
        if (!isVisible(svg)) continue;
        if (svg.getAttribute('aria-hidden') === 'true' || svg.closest('[aria-hidden="true"]')) continue;
        const role = svg.getAttribute('role');
        const label = (svg.getAttribute('aria-label') || '').trim();
        if (role === 'img' && label.length > 0) continue;
        badSvgs.push(svg.outerHTML.slice(0, 120));
      }

      // Inputs
      const badInputs: string[] = [];
      for (const input of Array.from(document.querySelectorAll('input, textarea'))) {
        if (!isVisible(input)) continue;
        const id = input.getAttribute('id');
        const hasLabel =
          Boolean((input.getAttribute('aria-label') || '').trim()) ||
          Boolean((input.getAttribute('aria-labelledby') || '').trim()) ||
          Boolean(id && document.querySelector(`label[for="${CSS.escape(id)}"]`));
        if (!hasLabel) {
          badInputs.push(`unnamed input: ${input.outerHTML.slice(0, 100)}`);
        }
        const fontSize = parseFloat(getComputedStyle(input).fontSize || '0');
        if (fontSize < 16) {
          badInputs.push(`fontSize=${fontSize}px on ${id || input.tagName}`);
        }
      }

      // Nested controls inside role="switch"
      const nestedSwitchControls: string[] = [];
      for (const sw of Array.from(document.querySelectorAll('[role="switch"]'))) {
        const inner = sw.querySelectorAll('input, button, [role="button"], [role="checkbox"], [role="switch"]');
        if (inner.length > 0) {
          nestedSwitchControls.push(sw.getAttribute('aria-label') || sw.textContent?.slice(0, 40) || 'switch');
        }
      }

      // Target sizes (>= 24x24 WCAG 2.5.8)
      const tinyTargets: string[] = [];
      if (checkTargets) {
        const controls = Array.from(
          document.querySelectorAll('button, a[href], input, [role="button"], [role="tab"], [role="switch"]'),
        );
        for (const el of controls) {
          if (!isVisible(el)) continue;
          const rect = el.getBoundingClientRect();
          if (rect.width < 23.5 || rect.height < 23.5) {
            tinyTargets.push(
              `${el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 30) || el.tagName} (${Math.round(rect.width)}x${Math.round(rect.height)})`,
            );
          }
        }
      }

      // WCAG AA contrast & zero OS-emoji guard on visible non-SVG text nodes
      const lowContrast: string[] = [];
      const strayEmojis: string[] = [];
      const uiEmojiRe = /(?![♣♠♥♦©®™])(?:\p{Extended_Pictographic}|[\u{1F0A0}-\u{1F0FF}])/gu;
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        const text = (node.textContent || '').trim();
        const el = node.parentElement;
        if (text && el && !el.closest('svg') && el.tagName.toLowerCase() !== 'script' && el.tagName.toLowerCase() !== 'style') {
          const rect = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          const isVisuallyHidden = rect.width <= 1 && rect.height <= 1;
          const effOpacity = getEffectiveOpacity(el);
          if (
            !isVisuallyHidden &&
            rect.width > 0 &&
            rect.height > 0 &&
            cs.display !== 'none' &&
            cs.visibility !== 'hidden' &&
            effOpacity > 0.85
          ) {
            const emojiHits = text.match(uiEmojiRe);
            if (emojiHits) {
              strayEmojis.push(`"${text.slice(0, 32)}" -> ${emojiHits.join(' ')}`);
            }
            const rawFg = parseRgba(cs.color);
            const bg = getEffectiveBg(el);
            const fg = compositeOver(rawFg, bg);
            const ratio = contrastRatio(fg, bg);
            const fontSize = parseFloat(cs.fontSize || '14');
            const fontWeight = parseInt(cs.fontWeight || '400', 10);
            const isLarge = fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700);
            const threshold = isLarge ? 3.0 : 4.5;
            if (ratio < threshold) {
              lowContrast.push(
                `"${text.slice(0, 32)}" ratio=${ratio.toFixed(2)} (need ${threshold}) fg=${cs.color} bg=rgb(${Math.round(bg[0])},${Math.round(bg[1])},${Math.round(bg[2])})`,
              );
            }
          }
        }
        node = walker.nextNode();
      }

      return {
        meta,
        hasBanner,
        hasMain,
        h1Count,
        skippedHeadings,
        badSvgs,
        badInputs,
        nestedSwitchControls,
        tinyTargets,
        lowContrast,
        strayEmojis,
      };
    },
    { expectedTitle: route.expectedTitle, checkTargets: Boolean(route.checkTargets) },
  );

  expect(report.meta.title, `${route.path} title`).toBe(route.expectedTitle);
  expect(report.meta.colorScheme, `${route.path} (${expectedColorScheme}) colorScheme`).toBe(expectedColorScheme);
  expect(report.meta.themeColorCount, `${route.path} theme-color count`).toBe(1);
  expect(report.meta.colorSchemeMetaCount, `${route.path} color-scheme meta count`).toBe(1);
  expect(report.meta.xUaCompatibleCount, `${route.path} X-UA-Compatible count`).toBe(0);
  expect(report.meta.faviconIcoCount, `${route.path} favicon.ico count`).toBe(1);
  expect(report.meta.cspMeta, `${route.path} meta CSP base-uri`).toContain("base-uri 'none'");
  if (!route.path.startsWith('/play')) {
    expect(report.hasBanner, `${route.path} banner landmark`).toBe(true);
  }
  expect(report.hasMain, `${route.path} main landmark`).toBe(true);
  expect(report.h1Count, `${route.path} h1 count`).toBeGreaterThanOrEqual(1);
  expect(report.skippedHeadings, `${route.path} skipped headings`).toEqual([]);
  expect(report.badSvgs, `${route.path} unlabeled visible SVGs`).toEqual([]);
  expect(report.badInputs, `${route.path} input accessibility / font-size`).toEqual([]);
  expect(report.nestedSwitchControls, `${route.path} nested controls inside switch`).toEqual([]);
  expect(report.tinyTargets, `${route.path} targets smaller than 24x24`).toEqual([]);
  expect(report.lowContrast, `${route.path} WCAG AA contrast violations`).toEqual([]);
  expect(report.strayEmojis, `${route.path} OS-rendered emoji glyphs found`).toEqual([]);
}

test.describe('Web Best Practices', () => {
  test('desktop routes satisfy metadata, landmarks, headings, SVG, form, target size & AA contrast @smoke', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ colorScheme: 'dark' });
    for (const route of DESKTOP_ROUTES) {
      await auditCurrentRoute(page, route, 'dark');
    }
    await page.emulateMedia({ colorScheme: 'light' });
    for (const route of DESKTOP_ROUTES) {
      await auditCurrentRoute(page, route, 'light');
    }
  });

  test('mobile routes satisfy metadata, landmarks, headings, SVG, form, target size & AA contrast @smoke', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 384, height: 735 });
    await page.emulateMedia({ colorScheme: 'dark' });
    for (const route of MOBILE_ROUTES) {
      await auditCurrentRoute(page, route, 'dark');
    }
    await page.emulateMedia({ colorScheme: 'light' });
    for (const route of MOBILE_ROUTES) {
      await auditCurrentRoute(page, route, 'light');
    }
  });

  test('modal dialog sets aria-label, marks #root inert, traps focus, and restores on Escape @smoke', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/play', { waitUntil: 'domcontentloaded' });
    const menuBtn = page.getByTestId('play-menu-btn');
    await expect(menuBtn).toBeVisible({ timeout: 15_000 });
    await menuBtn.focus();
    await menuBtn.click();

    const dialog = page.locator('[role="dialog"]').last();
    await expect(dialog).toBeVisible({ timeout: 2_000 });
    const ariaLabel = await dialog.getAttribute('aria-label');
    expect((ariaLabel || '').trim().length).toBeGreaterThan(0);

    const openState = await page.evaluate(() => {
      const root = document.getElementById('root') as (HTMLElement & { inert?: boolean }) | null;
      const active = document.activeElement;
      const dialogs = document.querySelectorAll('[role="dialog"]');
      const lastDialog = dialogs[dialogs.length - 1];
      return {
        rootInert: Boolean(root?.inert),
        focusInDialog: Boolean(lastDialog && active && lastDialog.contains(active)),
      };
    });
    expect(openState.rootInert).toBe(true);
    expect(openState.focusInDialog).toBe(true);

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden({ timeout: 2_000 });

    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const root = document.getElementById('root') as (HTMLElement & { inert?: boolean }) | null;
            return {
              rootInert: Boolean(root?.inert),
              activeLabel: (document.activeElement?.getAttribute('aria-label') || '').toLowerCase(),
            };
          }),
        { timeout: 2_000 },
      )
      .toEqual({
        rootInert: false,
        activeLabel: expect.stringContaining('table menu'),
      });
  });

  test('PWA manifest and HTTP security headers meet best practices @smoke', async ({ request }) => {
    const manifestResp = await request.get('/manifest.json');
    expect(manifestResp.status()).toBe(200);
    expect(manifestResp.headers()['content-type'] || '').toContain('application/manifest+json');
    const manifest = (await manifestResp.json()) as {
      id?: string;
      scope?: string;
      lang?: string;
      dir?: string;
      categories?: string[];
      icons?: { purpose?: string }[];
    };
    expect(manifest.id).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.lang).toBe('en');
    expect(manifest.dir).toBe('ltr');
    expect(manifest.categories).toContain('games');
    for (const icon of manifest.icons || []) {
      expect(icon.purpose || '').not.toContain('any maskable');
    }

    const homeResp = await request.get('/');
    expect(homeResp.status()).toBe(200);
    const headers = homeResp.headers();
    expect(headers['content-security-policy'] || '').toContain("base-uri 'none'");
    expect(headers['cross-origin-opener-policy']).toBeTruthy();
    expect(headers['cross-origin-resource-policy']).toBeTruthy();
  });

  test('settings tablist supports ArrowRight, ArrowLeft, End, and Home keyboard navigation', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/settings', { waitUntil: 'domcontentloaded' });
    const tablist = page.locator('[role="tablist"]').first();
    await expect(tablist).toBeVisible({ timeout: 15_000 });
    const tabs = tablist.locator('[role="tab"]');
    await expect(tabs).toHaveCount(3);

    await tabs.nth(0).focus();
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');

    await page.keyboard.press('ArrowRight');
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(tabs.nth(1)).toBeFocused();

    await page.keyboard.press('ArrowLeft');
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
    await expect(tabs.nth(0)).toBeFocused();

    await page.keyboard.press('End');
    await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true');
    await expect(tabs.nth(2)).toBeFocused();

    await page.keyboard.press('Home');
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
    await expect(tabs.nth(0)).toBeFocused();
  });
});

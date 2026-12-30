import { AxeBuilder } from '@axe-core/playwright';
import type { Page, TestInfo } from '@playwright/test';
import { expect, test } from './fixtures';
import { seedHandResultModal, seedPartnerCallScreen } from './handResultFixture';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function assertNoAxeViolations(
  page: Page,
  scopeLabel: string,
  testInfo: TestInfo,
  options?: { includeSelector?: string },
) {
  let builder = new AxeBuilder({ page })
    .withTags(WCAG_TAGS)
    // RNW renders verbose aria-labels on card/card-list buttons that legitimately describe icons/suits
    .disableRules(['label-content-name-mismatch']);
  if (options?.includeSelector) {
    builder = builder.include(options.includeSelector);
  }
  const results = await builder.analyze();

  const summary = {
    scope: scopeLabel,
    url: page.url(),
    passes: results.passes.length,
    incomplete: results.incomplete.length,
    violationCount: results.violations.length,
    violations: results.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      description: v.description,
      helpUrl: v.helpUrl,
      nodes: v.nodes.map((n) => ({
        target: n.target,
        summary: n.failureSummary,
      })),
    })),
  };

  await testInfo.attach(`wcag-${scopeLabel.replace(/[^a-z0-9-]+/gi, '-').toLowerCase()}`, {
    contentType: 'application/json',
    body: JSON.stringify(summary),
  });

  const formatted = results.violations
    .map(
      (v) =>
        `[${v.impact ?? 'unknown'}] ${v.id}: ${v.description}\n` +
        v.nodes
          .slice(0, 5)
          .map((n) => `  - ${n.target.join(' ')} | ${(n.failureSummary || '').replace(/\s+/g, ' ').trim()}`)
          .join('\n'),
    )
    .join('\n');

  expect(
    results.violations,
    `WCAG 2.2 AA violations on "${scopeLabel}":\n${formatted}`,
  ).toEqual([]);
}

test.describe('WCAG 2.2 AA Automated Audit (axe-core)', () => {
  test('desktop routes and all Settings tabs pass WCAG 2.2 AA', async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.setViewportSize({ width: 1280, height: 800 });

    const routes = [
      { path: '/', label: 'desktop-lobby' },
      { path: '/new-game', label: 'desktop-new-game' },
      { path: '/training', label: 'desktop-training' },
      { path: '/multiplayer', label: 'desktop-multiplayer' },
      { path: '/history', label: 'desktop-history' },
      { path: '/profile', label: 'desktop-profile' },
      { path: '/play?mode=solo-bots', label: 'desktop-play' },
      { path: '/join?code=INVALID', label: 'desktop-join-invalid' },
    ];

    for (const r of routes) {
      await page.goto(r.path, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('header, [role="banner"], [role="main"]', { timeout: 15_000 });
      await page.waitForTimeout(300);
      await assertNoAxeViolations(page, r.label, testInfo);
    }

    // All 3 Settings tabs
    await page.goto('/settings', { waitUntil: 'domcontentloaded' });
    const tabs = page.getByRole('tablist').getByRole('tab');
    await expect(tabs).toHaveCount(3);
    const tabLabels = ['desktop-settings-bots', 'desktop-settings-decks', 'desktop-settings-rules'];
    for (let i = 0; i < 3; i++) {
      await tabs.nth(i).click();
      await page.waitForTimeout(200);
      await assertNoAxeViolations(page, tabLabels[i], testInfo);
    }
  });

  test('mobile routes and MobileTableMenuModal pass WCAG 2.2 AA', async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.setViewportSize({ width: 384, height: 735 });

    for (const r of [
      { path: '/', label: 'mobile-lobby' },
      { path: '/new-game', label: 'mobile-new-game' },
      { path: '/training', label: 'mobile-training' },
      { path: '/history', label: 'mobile-history' },
      { path: '/settings', label: 'mobile-settings' },
      { path: '/play?mode=solo-bots', label: 'mobile-play' },
    ]) {
      await page.goto(r.path, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('header, [role="banner"]', { timeout: 15_000 });
      await page.waitForTimeout(300);
      await assertNoAxeViolations(page, r.label, testInfo);
    }

    const menuBtn = page.getByRole('button', { name: /Open table menu/i });
    await expect(menuBtn).toBeVisible();
    await menuBtn.click();
    await expect(page.getByText('TABLE OPTIONS')).toBeVisible();
    await assertNoAxeViolations(page, 'mobile-table-menu-modal', testInfo, {
      includeSelector: '[role="dialog"]',
    });
  });

  test('QuickRulesModal and LeaveMatchModal pass WCAG 2.2 AA', async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/play?mode=solo-bots', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('button', { name: /rules/i }).first()).toBeVisible({ timeout: 15_000 });

    // QuickRulesModal
    await page.getByRole('button', { name: /rules/i }).first().click();
    await expect(page.locator('[role="dialog"]').last()).toBeVisible();
    await assertNoAxeViolations(page, 'modal-quick-rules', testInfo, {
      includeSelector: '[role="dialog"]',
    });
    await page.keyboard.press('Escape');

    // LeaveMatchModal (normal)
    await page.getByRole('button', { name: 'Leave or pause match' }).click();
    await expect(page.getByText('Leave the Table?')).toBeVisible();
    await assertNoAxeViolations(page, 'modal-leave-match', testInfo, {
      includeSelector: '[role="dialog"]',
    });

    // LeaveMatchModal (confirm abandon danger state)
    await page.getByRole('button', { name: /Abandon Match|End Match/i }).click();
    await expect(page.getByText(/Abandon This Match\?|End This Match\?/i)).toBeVisible();
    await assertNoAxeViolations(page, 'modal-leave-match-confirm-abandon', testInfo, {
      includeSelector: '[role="dialog"]',
    });
  });

  test('light theme desktop/mobile routes and Settings pass WCAG 2.2 AA', async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.setViewportSize({ width: 1280, height: 800 });

    for (const r of [
      { path: '/', label: 'light-desktop-lobby' },
      { path: '/new-game', label: 'light-desktop-new-game' },
      { path: '/training', label: 'light-desktop-training' },
      { path: '/multiplayer', label: 'light-desktop-multiplayer' },
      { path: '/profile', label: 'light-desktop-profile' },
      { path: '/play?mode=solo-bots', label: 'light-desktop-play' },
      { path: '/settings?tab=decks', label: 'light-desktop-settings-decks' },
    ]) {
      await page.goto(r.path, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('header, [role="banner"], [role="main"]', { timeout: 15_000 });
      await page.waitForTimeout(300);
      await assertNoAxeViolations(page, r.label, testInfo);
    }

    await page.setViewportSize({ width: 384, height: 735 });
    for (const r of [
      { path: '/', label: 'light-mobile-lobby' },
      { path: '/new-game', label: 'light-mobile-new-game' },
      { path: '/training', label: 'light-mobile-training' },
      { path: '/history', label: 'light-mobile-history' },
      { path: '/settings?tab=decks', label: 'light-mobile-settings-decks' },
      { path: '/play?mode=solo-bots', label: 'light-mobile-play' },
    ]) {
      await page.goto(r.path, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('header, [role="banner"]', { timeout: 15_000 });
      await page.waitForTimeout(300);
      await assertNoAxeViolations(page, r.label, testInfo);
    }
  });

  test('HandResultModal Summary and Coach Review tabs pass WCAG 2.2 AA on mobile', async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.setViewportSize({ width: 384, height: 735 });
    await seedHandResultModal(page, 'worst-case');
    await assertNoAxeViolations(page, 'modal-hand-result-summary-mobile', testInfo, {
      includeSelector: '[role="dialog"]',
    });

    await page.getByRole('tab', { name: /Coach Review/i }).click();
    await page.waitForTimeout(200);
    await assertNoAxeViolations(page, 'modal-hand-result-review-mobile', testInfo, {
      includeSelector: '[role="dialog"]',
    });
  });

  test('reflow at 320px, WCAG 1.4.12 text spacing, focus-visible, reduced motion, forced colors & fonts', async ({
    page,
  }, testInfo) => {
    // 1. Verify self-hosted fonts load cleanly under strict CSP
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[role="banner"]', { timeout: 15_000 });
    const loadedFonts = await page.evaluate(async () => {
      await document.fonts.ready;
      return Array.from(document.fonts)
        .filter((f) => f.status === 'loaded')
        .map((f) => f.family.replace(/['"]/g, ''));
    });
    expect(loadedFonts, 'Expected Inter to load').toContain('Inter');
    expect(loadedFonts, 'Expected Plus Jakarta Sans to load').toContain('Plus Jakarta Sans');

    // 2. WCAG 1.4.10 Reflow at 320x568
    await page.setViewportSize({ width: 320, height: 568 });
    for (const path of ['/', '/new-game', '/settings']) {
      await page.goto(path, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[role="banner"]', { timeout: 15_000 });
      await page.waitForTimeout(200);
      const { scrollWidth, innerWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(scrollWidth, `WCAG 1.4.10 reflow overflow on ${path}`).toBeLessThanOrEqual(innerWidth + 1);
    }

    // 3. WCAG 1.4.12 Text Spacing override
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[role="banner"]', { timeout: 15_000 });
    await page.addStyleTag({
      content:
        '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }',
    });
    await page.waitForTimeout(150);
    await assertNoAxeViolations(page, 'desktop-lobby-wcag-text-spacing', testInfo);

    // 4. WCAG 2.4.7 Focus Visible outline check
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[role="banner"]', { timeout: 15_000 });
    await page.keyboard.press('Tab');
    const focusStyle = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el) return null;
      const cs = getComputedStyle(el);
      return {
        tag: el.tagName,
        outlineStyle: cs.outlineStyle,
        outlineWidth: parseFloat(cs.outlineWidth || '0'),
      };
    });
    expect(focusStyle).not.toBeNull();
    expect(focusStyle!.outlineStyle).not.toBe('none');
    expect(focusStyle!.outlineWidth).toBeGreaterThanOrEqual(2);

    // 5. Reduced motion & forced-colors sanity check
    await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'active' });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[role="banner"]', { timeout: 15_000 });
    await expect(page.getByText('The Sheepshead Fold')).toBeVisible();
  });

  test('partner call 4-option buttons pass WCAG 2.2 AA in dark and light themes', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 384, height: 735 });

    for (const scheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await seedPartnerCallScreen(page);
      await assertNoAxeViolations(page, `mobile-partner-call-${scheme}`, testInfo);
    }
  });
});

import { expect, test } from './fixtures';

test.describe('Theme mode (system default, light, dark)', () => {
  test('defaults to Match System Theme and reacts live to OS preference @smoke', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme))
      .toBe('light');

    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme))
      .toBe('dark');
  });

  test('explicit Light/Dark choice overrides system theme and persists across reload', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/settings?tab=decks');

    const matchSwitch = page.getByRole('switch', { name: /Match System Theme/i });
    await expect(matchSwitch).toBeVisible({ timeout: 15_000 });
    await expect(matchSwitch).toHaveAttribute('aria-checked', 'true');

    // Explicitly pick Light while OS is Dark
    const lightBtn = page.getByRole('button', { name: /Light theme/i });
    await lightBtn.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(matchSwitch).toHaveAttribute('aria-checked', 'false');

    // Reload — explicit Light must persist despite Dark OS preference
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(page.getByRole('switch', { name: /Match System Theme/i })).toHaveAttribute(
      'aria-checked',
      'false',
    );

    // Explicitly pick Dark while OS is Light
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.getByRole('button', { name: /Dark theme/i }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    // Re-enable Match System Theme -> should immediately snap back to Light
    await page.getByRole('switch', { name: /Match System Theme/i }).click();
    await expect(page.getByRole('switch', { name: /Match System Theme/i })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });
});

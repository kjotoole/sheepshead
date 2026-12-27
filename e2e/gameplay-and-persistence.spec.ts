import { expect, test } from './fixtures';
import { seedHandResultModal } from './handResultFixture';

test.describe('Gameplay & match persistence', () => {
  test('launches solo match, saves to lobby, persists across reload, resumes, and abandons', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Play vs\. Bots/i }).click();

    await expect(page).toHaveURL(/\/play\?mode=solo-bots/);
    await expect(page.getByTestId('play-top-bar')).toBeVisible();
    await expect(page.getByTestId('play-felt-oval')).toBeVisible();
    await expect(page.getByTestId('play-hand-fan')).toBeVisible();

    // Open LeaveMatchModal and save & return to lobby
    await page.getByRole('button', { name: 'Leave or pause match' }).click();
    await expect(page.getByText('Leave the Table?')).toBeVisible();
    await page.getByRole('button', { name: /Save & Go to Lobby|Save/i }).first().click();

    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByText(/MATCH IN PROGRESS/i).last()).toBeVisible();

    // Reload lobby and verify AsyncStorage/localStorage persistence survived
    await page.reload();
    await expect(page.getByText(/MATCH IN PROGRESS/i).last()).toBeVisible();
    await expect(page.getByRole('button', { name: /Resume Match/i }).last()).toBeVisible();

    // Resume back into the saved match
    await page.getByRole('button', { name: /Resume Match/i }).last().click();
    await expect(page).toHaveURL(/\/play\?mode=solo-bots&resume=1/);
    await expect(page.getByTestId('play-felt-oval')).toBeVisible();

    // Return to lobby and abandon via AbandonMatchModal
    await page.getByRole('button', { name: 'Leave or pause match' }).click();
    await page.getByRole('button', { name: /Save & Go to Lobby|Save/i }).first().click();
    await expect(page.getByText(/MATCH IN PROGRESS/i).last()).toBeVisible();

    await page.getByRole('button', { name: 'Abandon saved match' }).last().click();
    await expect(page.getByText('Abandon Saved Match?')).toBeVisible();
    await page.getByRole('button', { name: 'Yes, Abandon' }).click();

    await expect(page.getByText(/MATCH IN PROGRESS/i)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Play vs\. Bots/i })).toBeVisible();
  });

  test('browser back in a bot game shows leave prompt without remounting', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Play vs\. Bots/i }).click();

    await expect(page).toHaveURL(/\/play\?mode=solo-bots/);
    await expect(page.getByTestId('play-top-bar')).toBeVisible();
    await expect(page.getByTestId('play-felt-oval')).toBeVisible();

    // Mark the mounted table DOM node so we can assert it never unmounts/remounts on Back.
    await page.evaluate(() => {
      const topBar = document.querySelector('[data-testid="play-top-bar"]');
      if (topBar instanceof HTMLElement) topBar.dataset.e2eTableInstance = 'original';
    });

    await page.waitForFunction(() => {
      const st = window.history.state;
      return Boolean(st && typeof st === 'object' && st['sheepshead-solo-guard']);
    });

    await page.goBack();
    await expect(page.getByText('Leave the Table?')).toBeVisible();
    await expect(page).toHaveURL(/\/play\?mode=solo-bots/);
    await expect(
      page.locator('[data-testid="play-top-bar"][data-e2e-table-instance="original"]'),
    ).toBeVisible();

    // Dismissing keeps the player at the table; pressing Back again re-opens the modal.
    await page.getByRole('button', { name: /Keep Playing/i }).click();
    await expect(page.getByText('Leave the Table?')).toHaveCount(0);

    await page.goBack();
    await expect(page.getByText('Leave the Table?')).toBeVisible();

    // Saving & returning to lobby unwinds the guard and returns cleanly to /.
    await page.getByRole('button', { name: /Save & Go to Lobby|Save/i }).first().click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByText(/MATCH IN PROGRESS/i).last()).toBeVisible();
  });

  test('returning from settings to bot game does not open leave modal, and subsequent back does', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Play vs\. Bots/i }).click();
    await expect(page).toHaveURL(/\/play\?mode=solo-bots/);
    await expect(page.getByTestId('play-top-bar')).toBeVisible();

    await page.waitForFunction(() => {
      const st = window.history.state;
      return Boolean(st && typeof st === 'object' && st['sheepshead-solo-guard']);
    });

    await page.getByRole('button', { name: /Settings/i }).click();
    await expect(page).toHaveURL(/\/settings/);

    // Returning via Settings Back should land cleanly on the table without opening LeaveMatchModal.
    await page.getByRole('button', { name: 'Go back' }).click();
    await expect(page).toHaveURL(/\/play\?mode=solo-bots/);
    await expect(page.getByTestId('play-top-bar')).toBeVisible();
    await expect(page.getByText('Leave the Table?')).toHaveCount(0);

    // Pressing browser Back afterward must still open LeaveMatchModal.
    await page.goBack();
    await expect(page.getByText('Leave the Table?')).toBeVisible();
    await expect(page).toHaveURL(/\/play\?mode=solo-bots/);
  });

  test('rapid double-back does not leave lobby rendered at /play URL', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Play vs\. Bots/i }).click();
    await expect(page).toHaveURL(/\/play\?mode=solo-bots/);
    await expect(page.getByTestId('play-top-bar')).toBeVisible();

    await page.waitForFunction(() => {
      const st = window.history.state;
      return Boolean(st && typeof st === 'object' && st['sheepshead-solo-guard']);
    });

    await page.evaluate(() => {
      window.history.back();
      window.history.back();
    });

    // Either the table stayed visible with the leave prompt at /play, OR history cleanly reached /.
    await expect
      .poll(async () => {
        const path = new URL(page.url()).pathname;
        const onTable = (await page.getByTestId('play-top-bar').count()) > 0;
        const leaveVisible = (await page.getByText('Leave the Table?').count()) > 0;
        if (path === '/' && !onTable) return 'clean-lobby';
        if (path === '/play' && onTable && leaveVisible) return 'guarded-table';
        return `desync:${path}:table=${onTable}:leave=${leaveVisible}`;
      })
      .toMatch(/^(clean-lobby|guarded-table)$/);
  });

  test('pressing Back on Coach Review keeps table mounted even if browser skips guard entry', async ({
    page,
  }) => {
    await seedHandResultModal(page, 'worst-case');
    await page.getByRole('button', { name: /Leave Table/i }).click();
    await page.getByRole('button', { name: /Save & Go to Lobby/i }).click();
    await expect(page).toHaveURL(/\/$/);

    await page.getByRole('button', { name: /Resume Match/i }).last().click();
    await expect(page.getByTestId('hand-result-modal')).toBeVisible();
    await page.getByRole('tab', { name: /Coach Review/i }).click();

    await page.waitForFunction(() => {
      const st = window.history.state;
      return Boolean(st && typeof st === 'object' && st['sheepshead-solo-guard']);
    });

    // Simulate a browser History Manipulation Intervention skipping past the guard entry straight to /.
    await page.evaluate(() => {
      window.history.go(-2);
    });

    await expect(page).toHaveURL(/\/play\?mode=solo-bots/);
    await expect(page.getByText('Leave the Table?')).toBeVisible();
    await expect(page.getByTestId('play-top-bar')).toBeVisible();
  });

  test('navigates to online play from lobby hero with no pass & play @smoke', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Play Online/i }).click();

    await expect(page).toHaveURL(/\/multiplayer/);
    await expect(page.getByText(/Private Online Table/i).first()).toBeVisible();
    await expect(page.getByText(/Table Bots/i).first()).toBeVisible();
    await expect(page.getByText(/Pass & Play/i)).toHaveCount(0);
  });
});

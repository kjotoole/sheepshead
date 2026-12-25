import { expect, test } from './fixtures';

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

  test('navigates to online play from lobby hero with no pass & play @smoke', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Play Online/i }).click();

    await expect(page).toHaveURL(/\/multiplayer/);
    await expect(page.getByText(/Private Online Table/i).first()).toBeVisible();
    await expect(page.getByText(/Adaptive Expert Online Bots/i).first()).toBeVisible();
    await expect(page.getByText(/Pass & Play/i)).toHaveCount(0);
  });
});

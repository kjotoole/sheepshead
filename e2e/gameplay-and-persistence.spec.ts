import { expect, test } from './fixtures';
import { seedHandResultModal } from './handResultFixture';
import { createDefaultPlayers } from '../src/engine/ai';
import { createSeededRng } from '../src/engine/cards';
import {
  ACTIVE_MATCH_SCHEMA_VERSION,
  isValidActiveMatchSnapshot,
  type ActiveMatchSnapshot,
} from '../src/engine/matchSession';
import { DEFAULT_HOUSE_RULES, startNewHand } from '../src/engine/rules';

test.describe('Gameplay & match persistence', () => {
  test('launches solo match, saves to lobby, persists across reload, resumes, and abandons', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByTestId('home-play-cta').click();
    await expect(page).toHaveURL(/\/new-game/);
    await page.getByRole('button', { name: /Play vs\. Bots/i }).click();

    await expect(page).toHaveURL(/\/play\?mode=solo-bots/);
    await expect(page.getByTestId('play-table-info')).toBeVisible();
    await expect(page.getByTestId('play-top-bar')).toHaveCount(0);
    await expect(page.getByTestId('play-felt-oval')).toBeVisible();
    await expect(page.getByTestId('play-hand-fan')).toBeVisible();

    // Open LeaveMatchModal via ⋯ menu and save & return to lobby
    await page.getByTestId('play-menu-btn').click();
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
    await page.getByTestId('play-menu-btn').click();
    await page.getByRole('button', { name: 'Leave or pause match' }).click();
    await page.getByRole('button', { name: /Save & Go to Lobby|Save/i }).first().click();
    await expect(page.getByText(/MATCH IN PROGRESS/i).last()).toBeVisible();

    await page.getByRole('button', { name: 'Abandon saved match' }).last().click();
    await expect(page.getByText('Abandon Saved Match?')).toBeVisible();
    await page.getByRole('button', { name: 'Yes, Abandon' }).click();

    await expect(page.getByText(/MATCH IN PROGRESS/i)).toHaveCount(0);
    await expect(page.getByTestId('home-play-cta')).toBeVisible();
  });

  test('browser back in a bot game shows leave prompt without remounting', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('home-play-cta').click();
    await expect(page).toHaveURL(/\/new-game/);
    await page.getByRole('button', { name: /Play vs\. Bots/i }).click();

    await expect(page).toHaveURL(/\/play\?mode=solo-bots/);
    await expect(page.getByTestId('play-table-info')).toBeVisible();
    await expect(page.getByTestId('play-felt-oval')).toBeVisible();

    // Mark the mounted table DOM node so we can assert it never unmounts/remounts on Back.
    await page.evaluate(() => {
      const tableInfo = document.querySelector('[data-testid="play-table-info"]');
      if (tableInfo instanceof HTMLElement) tableInfo.dataset.e2eTableInstance = 'original';
    });

    await page.waitForFunction(() => {
      const st = window.history.state;
      return Boolean(st && typeof st === 'object' && st['sheepshead-solo-guard']);
    });

    await page.goBack();
    await expect(page.getByText('Leave the Table?')).toBeVisible();
    await expect(page).toHaveURL(/\/play\?mode=solo-bots/);
    await expect(
      page.locator('[data-testid="play-table-info"][data-e2e-table-instance="original"]'),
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

  test('opening and dismissing table options menu on back does not show leave modal, and subsequent back does', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByTestId('home-play-cta').click();
    await expect(page).toHaveURL(/\/new-game/);
    await page.getByRole('button', { name: /Play vs\. Bots/i }).click();
    await expect(page).toHaveURL(/\/play\?mode=solo-bots/);
    await expect(page.getByTestId('play-table-info')).toBeVisible();

    await page.waitForFunction(() => {
      const st = window.history.state;
      return Boolean(st && typeof st === 'object' && st['sheepshead-solo-guard']);
    });

    await page.getByTestId('play-menu-btn').click();
    await expect(page.getByText('TABLE OPTIONS')).toBeVisible();

    // Pressing browser Back dismisses the Table Options modal without opening LeaveMatchModal.
    await page.goBack();
    await expect(page).toHaveURL(/\/play\?mode=solo-bots/);
    await expect(page.getByText('TABLE OPTIONS')).toHaveCount(0);
    await expect(page.getByTestId('play-table-info')).toBeVisible();
    await expect(page.getByText('Leave the Table?')).toHaveCount(0);

    // Pressing browser Back afterward must open LeaveMatchModal.
    await page.goBack();
    await expect(page.getByText('Leave the Table?')).toBeVisible();
    await expect(page).toHaveURL(/\/play\?mode=solo-bots/);
  });

  test('rapid double-back keeps player guarded at /play with leave modal', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('home-play-cta').click();
    await expect(page).toHaveURL(/\/new-game/);
    await page.getByRole('button', { name: /Play vs\. Bots/i }).click();
    await expect(page).toHaveURL(/\/play\?mode=solo-bots/);
    await expect(page.getByTestId('play-table-info')).toBeVisible();

    await page.waitForFunction(() => {
      const st = window.history.state;
      return Boolean(st && typeof st === 'object' && st['sheepshead-solo-guard']);
    });

    await page.evaluate(() => {
      window.history.back();
      window.history.back();
    });

    await expect
      .poll(async () => {
        const path = new URL(page.url()).pathname;
        const onTable = (await page.getByTestId('play-table-info').count()) > 0;
        const leaveVisible = (await page.getByText('Leave the Table?').count()) > 0;
        if (path === '/play' && onTable && leaveVisible) return 'guarded-table';
        return `desync:${path}:table=${onTable}:leave=${leaveVisible}`;
      })
      .toBe('guarded-table');
  });

  test('pressing Back on Coach Review and trick inspector keeps table mounted even if browser skips guard entry', async ({
    page,
  }) => {
    await seedHandResultModal(page, 'worst-case');
    await page.getByRole('button', { name: /Leave Table/i }).click();
    await page.getByRole('button', { name: /Save & Go to Lobby/i }).click();
    await expect(page).toHaveURL(/\/$/);
    await page.reload();
    await expect(page.getByText(/MATCH IN PROGRESS/i).last()).toBeVisible();

    await page.getByRole('button', { name: /Resume Match/i }).last().click();
    await expect(page.getByTestId('hand-result-modal')).toBeVisible();
    const reviewTab = page.getByRole('tab', { name: /Coach Review/i });
    await reviewTab.click();

    const scroll = page.getByTestId('hand-result-scroll');
    await expect
      .poll(() => scroll.evaluate((el) => el.scrollHeight > el.clientHeight))
      .toBe(true);
    const trickBtn = page.getByRole('button', { name: /Inspect Trick/i }).last();
    await trickBtn.scrollIntoViewIfNeeded();
    const savedScrollTop = await scroll.evaluate((el) => el.scrollTop);
    await trickBtn.click();
    await expect(page.getByRole('button', { name: 'Back to move list' })).toBeVisible();

    await page.waitForFunction(() => {
      const st = window.history.state;
      return Boolean(st && typeof st === 'object' && st['sheepshead-solo-guard']);
    });

    // Simulate a browser History Manipulation Intervention skipping past the guard entry straight to /.
    await page.evaluate(() => {
      window.history.go(-2);
    });

    await expect(page).toHaveURL(/\/play\?mode=solo-bots/);
    await expect(page.getByRole('button', { name: 'Back to move list' })).toHaveCount(0);
    await expect(reviewTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText('Leave the Table?')).toHaveCount(0);
    if (savedScrollTop > 40) {
      await expect
        .poll(() => scroll.evaluate((el) => el.scrollTop), { timeout: 3_000 })
        .toBeGreaterThan(Math.max(20, savedScrollTop - 60));
    }

    // Second skipped Back opens LeaveMatchModal instead of exiting to Lobby.
    await page.evaluate(() => {
      window.history.go(-2);
    });
    await expect(page).toHaveURL(/\/play\?mode=solo-bots/);
    await expect(page.getByText('Leave the Table?')).toBeVisible();
    await expect(page.getByTestId('play-table-info')).toBeVisible();
  });

  test('solo match stays resumable by default even after direct navigation back to lobby', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByTestId('home-play-cta').click();
    await expect(page).toHaveURL(/\/new-game/);
    await page.getByRole('button', { name: /Play vs\. Bots/i }).click();
    await expect(page).toHaveURL(/\/play\?mode=solo-bots/);
    await expect(page.getByTestId('play-table-info')).toBeVisible();

    // Immediately force navigation to / without going through LeaveMatchModal.
    await page.goto('/');
    await expect(page.getByText(/MATCH IN PROGRESS/i).last()).toBeVisible();
    await expect(page.getByRole('button', { name: /Resume Match/i }).last()).toBeVisible();
  });

  test('navigates to online play from lobby hero with no pass & play @smoke', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('home-play-cta').click();
    await expect(page).toHaveURL(/\/new-game/);
    await page.getByRole('button', { name: /Play Online/i }).click();

    await expect(page).toHaveURL(/\/multiplayer/);
    await expect(page.getByText(/Private Online Table/i).first()).toBeVisible();
    await expect(page.getByText(/Table Bots/i).first()).toBeVisible();
    await expect(page.getByText(/Pass & Play/i)).toHaveCount(0);
  });

  test('wraps long active match rules badge cleanly inside resume card on narrow mobile viewports', async ({
    page,
  }) => {
    const players = createDefaultPlayers(5);
    const rules = {
      ...DEFAULT_HOUSE_RULES,
      playerCount: 5 as const,
      partnerRule: 'called-ace' as const,
      allPassRule: 'leasters' as const,
      allowCracking: true,
      allowUnknown: true,
      doubleOnTheBump: true,
    };
    const state = startNewHand({
      handNumber: 1,
      dealerSeat: 4,
      players,
      rules,
      rng: createSeededRng(2026),
    });
    const snapshot: ActiveMatchSnapshot = {
      version: ACTIVE_MATCH_SCHEMA_VERSION,
      matchId: 'e2e_overflow_rules_badge_1',
      mode: 'solo-bots',
      localSeats: [0],
      viewerSeat: 0,
      state,
      handReviewEntries: [],
      lastMoveReview: null,
      suspectsState: { handNumber: 1, byViewer: {} },
      ratingChange: null,
      savedAt: Date.now(),
    };
    expect(isValidActiveMatchSnapshot(snapshot)).toBe(true);

    await page.addInitScript(
      ({ key, value }) => {
        localStorage.setItem(key, value);
      },
      { key: 'sheepshead_club_active_match_v1', value: JSON.stringify(snapshot) },
    );

    for (const vp of [
      { width: 360, height: 640 },
      { width: 384, height: 780 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto('/');

      const card = page.getByTestId('home-resume-card');
      const badge = page.getByTestId('home-resume-rules-badge');
      await expect(card).toBeVisible();
      await expect(badge).toBeVisible();
      await expect(badge).toContainText('Cracking On');
      await expect(badge).toContainText('Unknown On');
      await expect(badge).toContainText('Double on Bump');

      const cardBox = await card.boundingBox();
      const badgeBox = await badge.boundingBox();
      expect(cardBox).not.toBeNull();
      expect(badgeBox).not.toBeNull();
      expect(badgeBox!.x).toBeGreaterThanOrEqual(cardBox!.x - 1);
      expect(badgeBox!.x + badgeBox!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width + 1);

      const badgeOverflow = await badge.evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      }));
      expect(badgeOverflow.scrollWidth).toBeLessThanOrEqual(badgeOverflow.clientWidth + 1);

      const pageOverflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(pageOverflow.scrollWidth).toBeLessThanOrEqual(pageOverflow.innerWidth);
    }
  });
});

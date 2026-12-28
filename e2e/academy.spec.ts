import { expect, test } from './fixtures';
import { createDefaultPlayers } from '../src/engine/ai';
import { ACTIVE_MATCH_SCHEMA_VERSION, ActiveMatchSnapshot } from '../src/engine/matchSession';
import { DEFAULT_HOUSE_RULES, startNewHand } from '../src/engine/rules';

const ACTIVE_MATCH_STORAGE_KEY = 'sheepshead_club_active_match_v1';
const SETTINGS_STORAGE_KEY = 'sheepshead_club_settings_v1';

async function expectNoHorizontalOverflow(page: import('@playwright/test').Page, label: string) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth, `Horizontal overflow on ${label}`).toBeLessThanOrEqual(innerWidth + 1);
}

test.describe('Coach Academy live-table tutorial', () => {
  test('lobby launches live-table Academy with wrong-move guidance, manual trick advance, and persisted completion', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    const academyCard = page.getByRole('button', { name: /Coach Academy: 0 of 15 lessons completed/i });
    await expect(academyCard).toBeVisible();
    await academyCard.click();

    await expect(page).toHaveURL(/\/play\?mode=academy/);
    await expect(page.getByTestId('play-arena')).toBeVisible();
    await expect(page.getByTestId('play-felt-oval')).toBeVisible();
    await expect(page.getByTestId('play-hand-fan')).toBeVisible();
    await expect(page.getByTestId('academy-coach-panel')).toBeVisible();
    await expect(page.getByTestId('academy-lesson-selector')).toContainText('1/15');
    await expect(page.getByTestId('academy-coach-panel')).toContainText(/Play A.*to win 25 points!/i);

    await expectNoHorizontalOverflow(page, 'academy-desktop-lesson-1');

    // Measure felt oval baseline for zero-shift check
    const feltBefore = await page.getByTestId('play-felt-oval').boundingBox();
    expect(feltBefore).not.toBeNull();

    // Tap the wrong legal card (7♣) — Guided Mode intercepts & explains without advancing
    await page.getByRole('button', { name: /7 of Clubs/i }).click();
    await expect(page.getByTestId('academy-coach-panel')).toContainText('TRY AGAIN');
    await expect(page.getByTestId('academy-coach-panel')).toContainText(/7.*worth 0 pts/i);
    await expect(page.getByTestId('play-felt-oval')).toContainText('TRICK 1/6');

    // Measure felt oval after mistake nudge
    const feltAfterNudge = await page.getByTestId('play-felt-oval').boundingBox();
    expect(Math.round(feltAfterNudge!.y - feltBefore!.y)).toBe(0);
    expect(Math.round(feltAfterNudge!.height - feltBefore!.height)).toBe(0);

    // Tap Play Best (A♣) -> trick completes and waits manually for tap
    await page.getByRole('button', { name: /Play best move:/i }).click();
    await expect(page.getByTestId('academy-coach-panel')).toContainText('GREAT MOVE');
    await expect(page.getByTestId('play-felt-oval')).toContainText('Tap anywhere to continue');

    const feltTrickOver = await page.getByTestId('play-felt-oval').boundingBox();
    expect(Math.round(feltTrickOver!.y - feltBefore!.y)).toBe(0);
    expect(Math.round(feltTrickOver!.height - feltBefore!.height)).toBe(0);

    // Still on trick-over after waiting (manual progression)
    await page.waitForTimeout(1000);
    await expect(page.getByTestId('play-felt-oval')).toContainText('Tap anywhere to continue');

    // Advance Trick 1 via Space key and verify Trick 2 starts
    await page.keyboard.press('Space');
    await expect(page.getByTestId('play-felt-oval')).toContainText('TRICK 2/6');

    // Finish Lesson 1 using felt clicks / Space / Play Best until HandResultModal opens
    let advancedCount = 0;
    for (let step = 0; step < 100; step++) {
      const nextBtn = page.getByRole('button', { name: /Next: Trump Power/i });
      if (await nextBtn.isVisible().catch(() => false)) break;

      const tapAdvance = page.getByRole('button', { name: /Tap anywhere in trick area to continue/i });
      if (await tapAdvance.isVisible().catch(() => false)) {
        if (advancedCount % 2 === 0) {
          await tapAdvance.click({ position: { x: 10, y: 10 } });
        } else {
          await page.keyboard.press('Space');
        }
        advancedCount += 1;
        await page.waitForTimeout(150);
        continue;
      }

      const playBest = page.getByRole('button', { name: /Play (?:best|recommended) move:/i });
      if (await playBest.isVisible().catch(() => false)) {
        await playBest.click();
        await page.waitForTimeout(150);
        continue;
      }

      await page.waitForTimeout(250);
    }

    await expect(page.getByRole('button', { name: /Next: Trump Power/i })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/LESSON 1 COMPLETE/i)).toBeVisible();

    // Verify completion persisted in localStorage across reload
    await page.goto('/');
    await expect(page.getByRole('button', { name: /Coach Academy: 1 of 15 lessons completed/i })).toBeVisible();
  });

  test('curriculum modal switches to House Rules lessons (Leasters, Unknown, 3-Player) and renders cleanly on mobile', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 384, height: 735 });
    await page.goto('/training');

    await expect(page.getByTestId('play-arena')).toBeVisible();
    await expect(page.getByTestId('academy-lesson-selector')).toContainText('1/15');
    await expectNoHorizontalOverflow(page, 'academy-mobile-lesson-1');

    // Verify hand is not clipped at bottom
    const handBox = await page.getByTestId('play-hand-fan').boundingBox();
    expect(handBox).not.toBeNull();
    expect(handBox!.y + handBox!.height).toBeLessThanOrEqual(735 + 1);

    // Open curriculum modal and jump to Lesson 10 (Leasters)
    await page.getByTestId('academy-lesson-selector').click();
    await expect(page.getByText('Coach Academy Curriculum')).toBeVisible();
    await page.getByRole('button', { name: /Lesson 10: Leasters/i }).click();
    await expect(page.getByTestId('academy-lesson-selector')).toContainText('10/15');
    await expect(page.getByTestId('academy-coach-panel')).toContainText('Pass to play a Leaster!');

    // Jump to Lesson 14 (Unknown / Card Under)
    await page.getByTestId('academy-lesson-selector').click();
    await page.getByRole('button', { name: /Lesson 14: Unknown Ace & Card Under/i }).click();
    await expect(page.getByTestId('academy-lesson-selector')).toContainText('14/15');
    await expect(page.getByTestId('academy-coach-panel')).toContainText('Pick Up the Blind!');

    // Jump to Lesson 15 (3-Player mode: 10-card hand)
    await page.getByTestId('academy-lesson-selector').click();
    await page.getByRole('button', { name: /Lesson 15: 3-Player Sheepshead/i }).click();
    await expect(page.getByTestId('academy-lesson-selector')).toContainText('15/15');
    await expectNoHorizontalOverflow(page, 'academy-mobile-lesson-15');
    const handBox15 = await page.getByTestId('play-hand-fan').boundingBox();
    expect(handBox15).not.toBeNull();
    expect(handBox15!.y + handBox15!.height).toBeLessThanOrEqual(735 + 1);
  });

  test('Academy preserves an active saved Solo match untouched', async ({ page }) => {
    const players = createDefaultPlayers(5, 'hard');
    const gs = startNewHand({
      players,
      rules: DEFAULT_HOUSE_RULES,
      dealerSeat: 0,
      handNumber: 4,
      scores: [3, -1, 2, -2, -2],
    });
    const snapshot: ActiveMatchSnapshot = {
      version: ACTIVE_MATCH_SCHEMA_VERSION,
      matchId: 'academy-preserve-test',
      mode: 'solo-bots',
      localSeats: [0],
      viewerSeat: 0,
      state: gs,
      handReviewEntries: [],
      lastMoveReview: null,
      suspectsState: { handNumber: 4, byViewer: {} },
      ratingChange: null,
      savedAt: Date.now(),
    };

    await page.addInitScript(
      ({ matchKey, matchValue, settingsKey }) => {
        localStorage.setItem(matchKey, matchValue);
        localStorage.removeItem(settingsKey);
      },
      {
        matchKey: ACTIVE_MATCH_STORAGE_KEY,
        matchValue: JSON.stringify(snapshot),
        settingsKey: SETTINGS_STORAGE_KEY,
      },
    );

    await page.goto('/play?mode=academy&lesson=core-pick-bury-call');
    await expect(page.getByTestId('academy-lesson-selector')).toContainText('4/15');
    await page.getByRole('button', { name: /Pick Up Blind/i }).click();
    await expect(page.getByTestId('academy-coach-panel')).toContainText(/Bury 10.*& K/i);

    await page.goto('/');
    await expect(page.getByTestId('home-resume-card')).toBeVisible();
    await expect(page.getByTestId('home-resume-card')).toContainText('Hand #4');
  });
});

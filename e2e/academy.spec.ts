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

async function expectCoachTextNotTruncated(page: import('@playwright/test').Page, label: string) {
  const issues = await page.evaluate(() => {
    const panel = document.querySelector('[data-testid="academy-coach-panel"]') as HTMLElement | null;
    if (!panel) return ['Missing academy-coach-panel'];
    const problems: string[] = [];
    const elements = [panel, ...Array.from(panel.querySelectorAll('*'))] as HTMLElement[];
    for (const el of elements) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (el.getAttribute('aria-hidden') === 'true') continue;
      const text = (el.innerText || '').trim();
      if (!text) continue;
      if (style.webkitLineClamp && style.webkitLineClamp !== 'none') {
        problems.push(`Line clamp (${style.webkitLineClamp}) on: "${text.slice(0, 60)}"`);
      }
      const clipsX = style.overflowX === 'hidden' || style.overflowX === 'clip';
      const clipsY = style.overflowY === 'hidden' || style.overflowY === 'clip';
      if (clipsX && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1) {
        problems.push(`Clipped X (${el.scrollWidth}>${el.clientWidth}): "${text.slice(0, 60)}"`);
      }
      if (clipsY && el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 1) {
        problems.push(`Clipped Y (${el.scrollHeight}>${el.clientHeight}): "${text.slice(0, 60)}"`);
      }
      if (style.textOverflow === 'ellipsis' && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1) {
        problems.push(`Ellipsis overflow: "${text.slice(0, 60)}"`);
      }
    }
    return problems;
  });
  expect(issues, `Truncated coach text on ${label}: ${issues.join(' | ')}`).toEqual([]);
}

test.describe('Coach Academy live-table tutorial', () => {
  test('lobby launches live-table Academy forcing recommended card selection with tooltips, zero truncation, and persisted completion', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    const academyCard = page.getByRole('button', { name: /Coach Academy: 0 of 17 lessons completed/i });
    await expect(academyCard).toBeVisible();
    await academyCard.click();

    await expect(page).toHaveURL(/\/play\?mode=academy/);
    await expect(page.getByTestId('play-top-bar')).toHaveCount(0);
    await expect(page.getByTestId('play-table-info')).toBeVisible();
    await expect(page.getByTestId('play-contract-badge')).toBeVisible();
    await expect(page.getByTestId('play-arena')).toBeVisible();
    await expect(page.getByTestId('play-felt-oval')).toBeVisible();
    await expect(page.getByTestId('play-hand-fan')).toBeVisible();
    await expect(page.getByTestId('academy-coach-panel')).toBeVisible();
    await expect(page.getByTestId('academy-lesson-selector')).toContainText('1/17');
    await expect(page.getByTestId('academy-coach-panel')).toContainText(/Play A.*to win 25 points!/i);

    // No "Play Best" shortcut in Academy — learners must pick the card themselves
    await expect(page.getByRole('button', { name: /Play (?:best|recommended)/i })).toHaveCount(0);

    await expectNoHorizontalOverflow(page, 'academy-desktop-lesson-1');
    await expectCoachTextNotTruncated(page, 'academy-desktop-lesson-1-start');

    // Measure felt oval baseline for zero-shift check and confirm no overlap with opponents row
    const feltBefore = await page.getByTestId('play-felt-oval').boundingBox();
    expect(feltBefore).not.toBeNull();
    const opponentsBottom = await page.evaluate(() => {
      const felt = document.querySelector('[data-testid="play-felt-oval"]');
      const opponentsRow = felt?.parentElement?.parentElement?.previousElementSibling;
      return opponentsRow ? opponentsRow.getBoundingClientRect().bottom : 0;
    });
    expect(opponentsBottom, 'Opponents row must not overlap play-felt-oval').toBeLessThanOrEqual(
      feltBefore!.y + 1,
    );

    // Verify non-recommended card (7♣) is disabled while recommended card (A♣) is enabled
    const sevenClubs = page.getByRole('button', { name: /7 of Clubs/i });
    const aceClubs = page.getByRole('button', { name: /A of Clubs/i });
    await expect(sevenClubs).toHaveAttribute('aria-disabled', 'true');
    await expect(aceClubs).not.toHaveAttribute('aria-disabled', 'true');

    // Tap the blocked card (7♣) — does NOT play it and shows tooltip explaining why
    // ({ force: true } because Playwright refuses normal click on aria-disabled="true" elements)
    await sevenClubs.click({ force: true });
    await expect(page.getByTestId('illegal-play-tooltip')).toBeVisible();
    await expect(page.getByTestId('illegal-play-tooltip')).toContainText(/7.*worth 0 pts/i);
    await expect(page.getByTestId('play-felt-oval')).toContainText('TRICK 1/6');

    // Measure felt oval after blocked-card tooltip
    const feltAfterTooltip = await page.getByTestId('play-felt-oval').boundingBox();
    expect(Math.round(feltAfterTooltip!.y - feltBefore!.y)).toBe(0);
    expect(Math.round(feltAfterTooltip!.height - feltBefore!.height)).toBe(0);

    // Select the recommended card (A♣) directly -> trick completes and waits manually
    await aceClubs.click();
    await expect(page.getByTestId('academy-coach-panel')).toContainText('GREAT MOVE');
    await expect(page.getByTestId('play-felt-oval')).toContainText('Tap anywhere to continue');
    await expectCoachTextNotTruncated(page, 'academy-desktop-lesson-1-great-move');

    const feltTrickOver = await page.getByTestId('play-felt-oval').boundingBox();
    expect(Math.round(feltTrickOver!.y - feltBefore!.y)).toBe(0);
    expect(Math.round(feltTrickOver!.height - feltBefore!.height)).toBe(0);

    // Still on trick-over after waiting (manual progression)
    await page.waitForTimeout(1000);
    await expect(page.getByTestId('play-felt-oval')).toContainText('Tap anywhere to continue');

    // Advance Trick 1 via Space key and verify Trick 2 starts
    await page.keyboard.press('Space');
    await expect(page.getByTestId('play-felt-oval')).toContainText('TRICK 2/6');

    // Finish Lesson 1 by selecting the enabled recommended card directly each turn
    let advancedCount = 0;
    for (let step = 0; step < 120; step++) {
      const nextBtn = page.getByRole('button', { name: /Next: Trump Power/i });
      if (await nextBtn.isVisible().catch(() => false)) break;

      await expect(page.getByRole('button', { name: /Play (?:best|recommended)/i })).toHaveCount(0);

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

      const enabledCards = page
        .getByTestId('play-hand-fan')
        .locator('[role="button"]:not([aria-disabled="true"])');
      if ((await enabledCards.count()) > 0) {
        await enabledCards.first().click();
        await page.waitForTimeout(150);
        continue;
      }

      await page.waitForTimeout(250);
    }

    await expect(page.getByRole('button', { name: /Next: Trump Power/i })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/LESSON 1 COMPLETE/i)).toBeVisible();

    // Verify completion persisted in localStorage across reload
    await page.goto('/');
    await expect(page.getByRole('button', { name: /Coach Academy: 1 of 17 lessons completed/i })).toBeVisible();
  });

  test('Learn tab renders chapter-grouped lesson selector with highlighted bottom nav and launches selected lesson', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 384, height: 735 });
    await page.goto('/');

    const homeNav = page.getByTestId('home-bottom-nav');
    await expect(homeNav.getByTestId('bottom-nav-tab-home')).toHaveAttribute('aria-current', 'page');
    await homeNav.getByTestId('bottom-nav-tab-learn').click();

    await expect(page).toHaveURL(/\/training/);
    await expect(page.getByTestId('learn-progress-card')).toBeVisible();
    await expect(page.getByTestId('learn-curriculum-list')).toBeVisible();

    const learnNav = page.getByTestId('primary-bottom-nav');
    await expect(learnNav).toBeVisible();
    await expect(learnNav.getByTestId('bottom-nav-tab-learn')).toHaveAttribute('aria-current', 'page');
    await expect(learnNav.getByTestId('bottom-nav-tab-home')).not.toHaveAttribute('aria-current', 'page');

    // All 4 chapters and 17 lessons are selectable directly on Learn
    await expect(page.getByText(/CHAPTER 1 · TRICK-TAKING BASICS/i)).toBeVisible();
    await expect(page.getByText(/CHAPTER 2 · CORE SHEEPSHEAD RULES/i)).toBeVisible();
    await expect(page.getByText(/CHAPTER 3 · STRATEGY & TACTICS/i)).toBeVisible();
    await expect(page.getByText(/CHAPTER 4 · HOUSE RULES & MODES/i)).toBeVisible();
    await expect(page.locator('[data-testid^="academy-lesson-row-"]')).toHaveCount(17);

    await expectNoHorizontalOverflow(page, 'learn-curriculum-mobile');

    // Selecting Lesson 4 launches live Academy on Lesson 4
    await page.getByTestId('academy-lesson-row-core-pick-bury-call').click();
    await expect(page).toHaveURL(/\/play\?mode=academy&lesson=core-pick-bury-call/);
    await expect(page.getByTestId('academy-lesson-selector')).toContainText('4/17');
  });

  test('curriculum modal switches lessons, locks non-recommended bury cards with tooltips, and avoids truncation on mobile', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 384, height: 735 });
    await page.goto('/play?mode=academy');

    await expect(page.getByTestId('play-top-bar')).toHaveCount(0);
    await expect(page.getByTestId('play-table-info')).toBeVisible();
    await expect(page.getByTestId('play-contract-badge')).toBeVisible();
    await expect(page.getByTestId('play-arena')).toBeVisible();
    await expect(page.getByTestId('academy-lesson-selector')).toContainText('1/17');
    await expectNoHorizontalOverflow(page, 'academy-mobile-lesson-1');
    await expectCoachTextNotTruncated(page, 'academy-mobile-lesson-1');

    // Verify overflow menu in Academy matches top-bar-free design
    await page.getByRole('button', { name: /Open table menu/i }).click();
    await expect(page.getByText('TABLE OPTIONS')).toBeVisible();
    await expect(page.getByRole('button', { name: /All Academy Lessons/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Lesson Guide & Visual Aid/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Guided Mode/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Replay This Lesson/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Card Sound Effects:/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Back to Lobby/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Auto-Play:/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Quick Rules/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Full Settings/i })).toHaveCount(0);
    await page.getByRole('button', { name: 'Close menu' }).click();

    // Verify hand is not clipped at bottom
    const handBox = await page.getByTestId('play-hand-fan').boundingBox();
    expect(handBox).not.toBeNull();
    expect(handBox!.y + handBox!.height).toBeLessThanOrEqual(735 + 1);

    // Open Lesson 4 and verify Guided Mode locks non-recommended bury cards with tooltips
    await page.getByTestId('academy-lesson-selector').click();
    await expect(page.getByText('Coach Academy Curriculum')).toBeVisible();
    await page.getByRole('button', { name: /Lesson 4: Picking, Burying & Calling/i }).click();
    await expect(page.getByTestId('academy-lesson-selector')).toContainText('4/17');
    await page.getByRole('button', { name: /Pick Up Blind/i }).click();
    await expect(page.getByTestId('academy-coach-panel')).toContainText(/Bury 10.*& K/i);
    await expectCoachTextNotTruncated(page, 'academy-mobile-lesson-4-bury');

    const sevenHearts = page.getByRole('button', { name: /7 of Hearts/i });
    const tenSpades = page.getByRole('button', { name: /10 of Spades/i });
    const kingSpades = page.getByRole('button', { name: /K of Spades/i });
    await expect(sevenHearts).toHaveAttribute('aria-disabled', 'true');
    await expect(tenSpades).not.toHaveAttribute('aria-disabled', 'true');
    await expect(kingSpades).not.toHaveAttribute('aria-disabled', 'true');
    await sevenHearts.click({ force: true });
    await expect(page.getByTestId('illegal-play-tooltip')).toBeVisible();
    await expect(page.getByTestId('illegal-play-tooltip')).toContainText(/7/i);

    // Jump to Lesson 10 (Leasters)
    await page.getByTestId('academy-lesson-selector').click();
    await page.getByRole('button', { name: /Lesson 10: Leasters/i }).click();
    await expect(page.getByTestId('academy-lesson-selector')).toContainText('10/17');
    await expect(page.getByTestId('academy-coach-panel')).toContainText('Pass to play a Leaster!');
    await expectCoachTextNotTruncated(page, 'academy-mobile-lesson-10');

    // Jump to Lesson 14 (Unknown / Card Under)
    await page.getByTestId('academy-lesson-selector').click();
    await page.getByRole('button', { name: /Lesson 14: Unknown Ace & Card Under/i }).click();
    await expect(page.getByTestId('academy-lesson-selector')).toContainText('14/17');
    await expect(page.getByTestId('academy-coach-panel')).toContainText('Pick Up the Blind!');
    await expectCoachTextNotTruncated(page, 'academy-mobile-lesson-14');

    // Jump to Lesson 15 (3-Player mode: 10-card hand)
    await page.getByTestId('academy-lesson-selector').click();
    await page.getByRole('button', { name: /Lesson 15: 3-Player Sheepshead/i }).click();
    await expect(page.getByTestId('academy-lesson-selector')).toContainText('15/17');
    await expectNoHorizontalOverflow(page, 'academy-mobile-lesson-15');
    await expectCoachTextNotTruncated(page, 'academy-mobile-lesson-15');
    const handBox15 = await page.getByTestId('play-hand-fan').boundingBox();
    expect(handBox15).not.toBeNull();
    expect(handBox15!.y + handBox15!.height).toBeLessThanOrEqual(735 + 1);

    // Jump to Lesson 16 (Blitz: High & Low Queens)
    await page.getByTestId('academy-lesson-selector').click();
    await page.getByRole('button', { name: /Lesson 16: Blitz/i }).click();
    await expect(page.getByTestId('academy-lesson-selector')).toContainText('16/17');
    await expect(page.getByTestId('academy-coach-panel')).toContainText(/Blitz & Pick/i);
    await expect(page.getByRole('button', { name: /Blitz & Pick/i })).toBeVisible();
    await expectCoachTextNotTruncated(page, 'academy-mobile-lesson-16');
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
    await expect(page.getByTestId('academy-lesson-selector')).toContainText('4/17');
    await page.getByRole('button', { name: /Pick Up Blind/i }).click();
    await expect(page.getByTestId('academy-coach-panel')).toContainText(/Bury 10.*& K/i);

    await page.goto('/');
    await expect(page.getByTestId('home-resume-card')).toBeVisible();
    await expect(page.getByTestId('home-resume-card')).toContainText('Hand #4');
  });
});

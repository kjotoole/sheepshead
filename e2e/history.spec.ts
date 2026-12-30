import { expect, test } from './fixtures';

async function seedHistoryArchive(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    const now = Date.now();
    const rules5p = {
      playerCount: 5,
      partnerRule: 'called-ace',
      allPassRule: 'leasters',
      allowCracking: true,
      allowCallTen: true,
      allowUnknown: false,
      schneiderBonus: true,
      noTrickerBonus: true,
      doubleOnTheBump: false,
    };

    const card = (rank: string, suit: string) => {
      const trumpRanks: Record<string, number> = {
        'Q-clubs': 14,
        'Q-spades': 13,
        'Q-hearts': 12,
        'Q-diamonds': 11,
        'J-clubs': 10,
        'J-spades': 9,
        'J-hearts': 8,
        'J-diamonds': 7,
        'A-diamonds': 6,
        '10-diamonds': 5,
        'K-diamonds': 4,
        '9-diamonds': 3,
        '8-diamonds': 2,
        '7-diamonds': 1,
      };
      const id = `${rank}-${suit}`;
      const isTrump = id in trumpRanks;
      const pts: Record<string, number> = { A: 11, '10': 10, K: 4, Q: 3, J: 2, '9': 0, '8': 0, '7': 0 };
      const failOrd: Record<string, number> = { A: 6, '10': 5, K: 4, '9': 3, '8': 2, '7': 1 };
      return {
        id,
        suit,
        rank,
        isTrump,
        trumpOrder: isTrump ? trumpRanks[id] : 0,
        failOrder: isTrump ? 0 : failOrd[rank],
        points: pts[rank],
        effectiveSuit: isTrump ? 'trump' : suit,
      };
    };

    const players = [
      { seat: 0, name: 'You', isHuman: true, seatType: 'local-human', avatarId: 'human-classic', rating: 1200 },
      { seat: 1, name: 'Karl', isHuman: false, seatType: 'bot', avatarId: 'bot-karl', botId: 'karl', rating: 1200 },
      { seat: 2, name: 'Greta', isHuman: false, seatType: 'bot', avatarId: 'bot-greta', botId: 'greta', rating: 1200 },
      { seat: 3, name: 'Otto', isHuman: false, seatType: 'bot', avatarId: 'bot-otto', botId: 'otto', rating: 1200 },
      { seat: 4, name: 'Heidi', isHuman: false, seatType: 'bot', avatarId: 'bot-heidi', botId: 'heidi', rating: 1200 },
    ];

    // Valid unique 32-card deal (5 x 6 + 2 blind)
    const initialHands = [
      ['Q-clubs', 'J-clubs', 'A-diamonds', '10-hearts', '9-clubs', '7-spades'],
      ['Q-spades', 'J-spades', 'K-diamonds', 'A-clubs', '10-spades', '7-hearts'],
      ['Q-hearts', 'J-hearts', '9-diamonds', 'A-spades', 'K-clubs', '8-hearts'],
      ['Q-diamonds', 'J-diamonds', '8-diamonds', 'A-hearts', '10-clubs', '8-spades'],
      ['10-diamonds', '7-diamonds', 'K-spades', '9-spades', 'K-hearts', '9-hearts'],
    ];
    const initialBlind = ['8-clubs', '7-clubs'];

    const hand1Summary = {
      id: 'online_DEMO5_h1_s0',
      version: 1,
      mode: 'online-multiplayer',
      matchId: 'online_DEMO5',
      roomCode: 'DEMO5',
      handNumber: 1,
      completedAt: now - 120_000,
      rules: rules5p,
      viewerSeat: 0,
      viewerName: 'You',
      viewerRole: 'picker',
      players,
      dealerSeat: 4,
      pickerSeat: 0,
      partnerSeat: 2,
      goingAlone: false,
      isLeaster: false,
      isDoublerRedeal: false,
      calledCardId: 'A-spades',
      crackedBySeat: null,
      recracked: false,
      doublerMultiplier: 1,
      contractSummary: 'Called A♠',
      pickerPoints: 52,
      defenderPoints: 68,
      buryPoints: 10,
      multiplier: 1,
      viewerDelta: -2,
      viewerWon: false,
      viewerScoreAfter: -2,
      accuracy: 68,
      moveCounts: { best: 1, good: 0, mistake: 1, blunder: 0 },
      decisionCount: 2,
      coachHeadline: '68% accuracy—one key mistake on Trick 1.',
      syncedToServer: false,
    };

    const hand2Summary = {
      id: 'solo_match9_h2',
      version: 1,
      mode: 'solo-bots',
      matchId: 'solo_match9',
      handNumber: 2,
      completedAt: now - 360_000,
      rules: rules5p,
      viewerSeat: 0,
      viewerName: 'You',
      viewerRole: 'defender',
      players,
      dealerSeat: 0,
      pickerSeat: 1,
      partnerSeat: 3,
      goingAlone: false,
      isLeaster: false,
      isDoublerRedeal: false,
      calledCardId: 'A-clubs',
      crackedBySeat: null,
      recracked: false,
      doublerMultiplier: 1,
      contractSummary: 'Called A♣',
      pickerPoints: 48,
      defenderPoints: 72,
      buryPoints: 4,
      multiplier: 1,
      viewerDelta: 1,
      viewerWon: true,
      viewerScoreAfter: 1,
      accuracy: 94,
      moveCounts: { best: 2, good: 0, mistake: 0, blunder: 0 },
      decisionCount: 2,
      coachHeadline: 'Sharp precision (94% accuracy)!',
      syncedToServer: false,
    };

    const hand1Detail = {
      ...hand1Summary,
      initialHands,
      initialBlind,
      scoresBefore: [0, 0, 0, 0, 0],
      scoresAfter: [-2, 1, -1, 1, 1],
      actions: [
        { type: 'pick', seat: 0, pick: true },
        { type: 'bury', seat: 0, cardIds: ['10-hearts', '8-clubs'] },
        {
          type: 'call',
          seat: 0,
          option: { type: 'call', suit: 'spades', rank: 'A', cardId: 'A-spades' },
        },
        { type: 'crack', seat: 1, crack: false },
        { type: 'crack', seat: 2, crack: false },
        { type: 'crack', seat: 3, crack: false },
        { type: 'crack', seat: 4, crack: false },
        { type: 'play-card', seat: 0, cardId: 'Q-clubs' },
        { type: 'play-card', seat: 1, cardId: '7-hearts' },
        { type: 'play-card', seat: 2, cardId: '8-hearts' },
        { type: 'play-card', seat: 3, cardId: '8-diamonds' },
        { type: 'play-card', seat: 4, cardId: '7-diamonds' },
      ],
      buriedCardIds: ['10-hearts', '8-clubs'],
      result: {
        isLeaster: false,
        isDoublerRedeal: false,
        pickerWon: false,
        pickerPoints: 52,
        defenderPoints: 68,
        buryPoints: 10,
        pickerTricks: 2,
        defenderTricks: 4,
        multiplier: 1,
        reasons: ['Defenders reached 68 points'],
        seatDeltas: [-2, 1, -1, 1, 1],
        leasterWinnerSeats: [],
        leasterSeatPoints: [0, 0, 0, 0, 0],
        leasterSeatTricks: [0, 0, 0, 0, 0],
      },
      review: {
        seat: 0,
        accuracy: 68,
        counts: { best: 1, good: 0, mistake: 1, blunder: 0 },
        coachSummary: '68% accuracy—review your pick and opening lead.',
        entries: [
          {
            id: 'rev-pick',
            seat: 0,
            phase: 'picking',
            trickNumber: 0,
            playerActionLabel: 'Pick Blind',
            bestActionLabel: 'Pick Blind',
            classification: 'best',
            accuracyScore: 100,
            coachComment: 'Strong pick with Q♣ and J♣.',
          },
          {
            id: 'rev-t1',
            seat: 0,
            phase: 'playing',
            trickNumber: 1,
            playerActionLabel: 'Play Q♣',
            bestActionLabel: 'Play J♣',
            classification: 'mistake',
            accuracyScore: 52,
            coachComment: 'Save Q♣ for a later trump battle.',
            playContext: {
              playedCardId: 'Q-clubs',
              bestCardId: 'J-clubs',
              leadSeat: 0,
              leadEffectiveSuit: 'trump',
              playsBefore: [],
              winningPlayBefore: null,
              trickPointsBefore: 0,
              handBeforeIds: ['Q-clubs', 'J-clubs', 'A-diamonds', '9-clubs', '7-spades', '7-clubs'],
              legalPlayIds: ['Q-clubs', 'J-clubs', 'A-diamonds', '9-clubs', '7-spades', '7-clubs'],
              partnerRevealedBefore: false,
              pickerSeat: 0,
              partnerSeat: 2,
              goingAlone: false,
              isLeaster: false,
            },
          },
        ],
      },
    };

    // Guard card helper reference
    void card;

    localStorage.setItem(
      'sheepshead_club_hand_history_v1',
      JSON.stringify([hand1Summary, hand2Summary]),
    );
    localStorage.setItem(
      'sheepshead_club_hand_history_v1:item:online_DEMO5_h1_s0',
      JSON.stringify(hand1Detail),
    );
  });
}

test.describe('Game History & Hand Review', () => {
  test('archive filters, dashboard metrics, and interactive hand review work on desktop', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await seedHistoryArchive(page);

    await page.goto('/history', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Game History' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: /Back to Lobby|Go back/i })).toHaveCount(0);
    await expect(page.locator('[role="banner"] svg').first()).toBeVisible();
    await expect(page.getByText('AVG ACCURACY')).toBeVisible();
    await expect(page.getByTestId('history-card-online_DEMO5_h1_s0')).toBeVisible();
    await expect(page.getByTestId('history-card-solo_match9_h2')).toBeVisible();

    // Filter to Online tab
    await page.getByRole('tab', { name: 'Online' }).click();
    await expect(page.getByTestId('history-card-online_DEMO5_h1_s0')).toBeVisible();
    await expect(page.getByTestId('history-card-solo_match9_h2')).toHaveCount(0);

    // Filter to Has Mistakes
    await page.getByRole('button', { name: /Has Mistakes/i }).click();
    await expect(page.getByTestId('history-card-online_DEMO5_h1_s0')).toBeVisible();

    // Open Hand Review
    await page.getByTestId('history-card-online_DEMO5_h1_s0').click();
    await expect(page.getByRole('heading', { name: /Online · Hand #1/i })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('KEY MOMENTS')).toBeVisible();
    await expect(page.getByText('COACH INSIGHT')).toBeVisible();

    // Toggle Show All Hands (X-ray)
    await page.getByRole('switch', { name: /Show all hands/i }).click();
    await expect(page.getByTestId('replay-xray-seat-1')).toBeVisible();

    // Playback Prev / Next buttons
    const prevBtn = page.getByRole('button', { name: 'Previous step' });
    const nextBtn = page.getByRole('button', { name: 'Next step' });
    await prevBtn.click();
    await nextBtn.click();

    // Switch Analysis tabs
    await page.getByRole('tab', { name: 'All Tricks' }).click();
    await expect(page.getByText('Trick 1', { exact: true })).toBeVisible();

    await page.getByRole('tab', { name: 'Score & Deal' }).click();
    await expect(page.getByText('SCORE BREAKDOWN')).toBeVisible();
    await expect(page.getByText('DEALT HANDS (ALL SEATS)')).toBeVisible();

    // Two-step Remove from History confirmation (cancel keeps the hand)
    await page.getByRole('button', { name: 'Remove this hand from history' }).click();
    await expect(page.getByText('Remove this hand permanently?')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('button', { name: 'Remove this hand from history' })).toBeVisible();

    // Back to history & no horizontal overflow
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);
    await page.getByRole('button', { name: 'Back to Game History' }).click();
    await expect(page.getByRole('heading', { name: 'Game History' })).toBeVisible();
  });

  test('history archive and review fit cleanly on mobile (384x735) with zero horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 384, height: 735 });
    await seedHistoryArchive(page);

    await page.goto('/history', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Game History' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: /Back to Lobby|Go back/i })).toHaveCount(0);
    await expect(page.locator('[role="banner"] svg').first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);

    await page.getByTestId('history-card-online_DEMO5_h1_s0').click();
    await expect(page.getByRole('heading', { name: /Online · Hand #1/i })).toBeVisible({ timeout: 10_000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
  });
});

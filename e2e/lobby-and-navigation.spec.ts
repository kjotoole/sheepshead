import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from './fixtures';
import { makePersonality } from '../src/engine/ai';
import { BOT_CATALOG, FALLBACK_BOT_ALTERNATE_NAMES, getOnlineExpertBotProfiles } from '../src/engine/bots';
import { getCard } from '../src/engine/cards';
import { ONLINE_BOT_DELAY_MS, ONLINE_TRICK_PAUSE_MS } from '../src/engine/online';
import {
  createEmptyCareerStats,
  createInitialProfileStore,
  PROFILE_STORE_STORAGE_KEY,
  validateUserProfile,
} from '../src/engine/profiles';
import { startNewHand } from '../src/engine/rules';
import { CardId, PlayerConfig } from '../src/engine/types';

const APP_VERSION = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../package.json'), 'utf8'),
).version as string;

function makeSeededProfile(sub: string, name: string, email: string) {
  const safeId = `google_${sub.replace(/[^a-zA-Z0-9]/g, '').padEnd(16, '0').slice(0, 24)}`;
  const profile = validateUserProfile({
    id: safeId,
    kind: 'registered',
    displayName: name,
    email,
    linkedAccounts: [
      {
        provider: 'google',
        providerAccountId: sub,
        email,
        displayName: name,
        linkedAt: Date.now(),
        verified: true,
      },
    ],
    stats: createEmptyCareerStats(),
    createdAt: Date.now(),
    lastActiveAt: Date.now(),
    syncVersion: 1,
  });
  if (!profile) throw new Error(`Invalid fixture profile for ${sub}`);
  return profile;
}

test.describe('Lobby, navigation & API health', () => {
  test('lobby renders cleanly with quick controls @smoke', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('The Sheepshead Fold')).toBeVisible();
    await expect(page.getByTestId('home-play-cta')).toBeVisible();
    await expect(page.getByTestId('home-play-cta')).toContainText('Play');
    const bottomNav = page.getByTestId('home-bottom-nav');
    await expect(bottomNav).toBeVisible();
    await expect(bottomNav.getByRole('button', { name: 'Home' })).toBeVisible();
    await expect(bottomNav.getByRole('button', { name: 'Learn' })).toBeVisible();
    await expect(bottomNav.getByRole('button', { name: 'History' })).toBeVisible();
    await expect(bottomNav.getByRole('button', { name: 'Settings' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Table size:/i })).toBeVisible();
    await expect(page.getByRole('switch', { name: /Sound/i })).toBeVisible();
    await expect(page.getByRole('switch', { name: /Table talk/i })).toBeVisible();
    const versionFooter = page.getByTestId('lobby-version-footer');
    await expect(versionFooter).toBeVisible();
    await expect(versionFooter).toContainText(`Client v${APP_VERSION}`);
    await expect(versionFooter).toContainText(`Server v${APP_VERSION}`);
    await expect(page.getByText('ACTIVE BOT TABLE')).toHaveCount(0);
  });

  test('bottom navigation persists and highlights active tab across Home, Learn, History, and Settings', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 384, height: 735 });
    await page.goto('/');

    const homeNav = page.getByTestId('home-bottom-nav');
    await expect(homeNav).toBeVisible();
    await expect(homeNav.getByTestId('bottom-nav-tab-home')).toHaveAttribute('aria-current', 'page');

    // Home -> Learn
    await homeNav.getByTestId('bottom-nav-tab-learn').click();
    await expect(page).toHaveURL(/\/training/);
    const nav = page.getByTestId('primary-bottom-nav');
    await expect(nav).toBeVisible();
    await expect(nav.getByTestId('bottom-nav-tab-learn')).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByTestId('bottom-nav-tab-home')).not.toHaveAttribute('aria-current', 'page');
    const trainingBanner = await page.getByRole('banner').boundingBox();
    expect(trainingBanner).not.toBeNull();

    // Learn -> History
    await nav.getByTestId('bottom-nav-tab-history').click();
    await expect(page).toHaveURL(/\/history/);
    await expect(nav).toBeVisible();
    await expect(nav.getByTestId('bottom-nav-tab-history')).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByTestId('bottom-nav-tab-learn')).not.toHaveAttribute('aria-current', 'page');
    const historyBanner = await page.getByRole('banner').boundingBox();
    expect(historyBanner).not.toBeNull();
    expect(Math.abs(historyBanner!.height - trainingBanner!.height)).toBeLessThanOrEqual(2);

    // History -> Settings
    await nav.getByTestId('bottom-nav-tab-settings').click();
    await expect(page).toHaveURL(/\/settings/);
    await expect(nav).toBeVisible();
    await expect(nav.getByTestId('bottom-nav-tab-settings')).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByTestId('bottom-nav-tab-history')).not.toHaveAttribute('aria-current', 'page');
    const settingsBanner = await page.getByRole('banner').boundingBox();
    expect(settingsBanner).not.toBeNull();
    expect(Math.abs(settingsBanner!.height - trainingBanner!.height)).toBeLessThanOrEqual(2);

    // Settings -> Home
    await nav.getByTestId('bottom-nav-tab-home').click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId('home-bottom-nav').getByTestId('bottom-nav-tab-home')).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  test('disables /_sitemap and renders branded not-found page without leaking query params', async ({
    page,
  }) => {
    await page.goto('/_sitemap');
    await expect(page.getByRole('heading', { name: /couldn't find that page/i })).toBeVisible();
    await expect(page.getByText('PAGE NOT FOUND')).toBeVisible();
    await expect(page.getByTestId('expo-router-sitemap')).toHaveCount(0);
    await expect(page.getByText(/sitemap/i)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Back to Lobby' })).toBeVisible();

    await page.goto('/nonexistent-table-route?code=secret-oauth-code-123');
    await expect(page.getByRole('heading', { name: /couldn't find that page/i })).toBeVisible();
    await expect(page.getByText(/Unmatched Route/i)).toHaveCount(0);
    await expect(page.getByText(/sitemap/i)).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText('secret-oauth-code-123');

    await page.getByRole('button', { name: 'Back to Lobby' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId('home-play-cta')).toBeVisible();
  });

  test('prominent Play dock opens Chess.com-style New Game hub with expandable preset and uniform modes', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByTestId('home-play-cta').click();

    await expect(page).toHaveURL(/\/new-game/);
    await expect(page.getByRole('heading', { name: 'New Game' })).toBeVisible();
    await expect(page.getByTestId('new-game-start-btn')).toBeVisible();
    await expect(page.getByTestId('new-game-online-btn')).toBeVisible();
    await expect(page.getByTestId('new-game-bots-btn')).toBeVisible();
    await expect(page.getByTestId('new-game-academy-btn')).toBeVisible();
    await expect(page.getByTestId('new-game-rules-btn')).toBeVisible();

    // Expand quick-start preset selector and toggle table settings
    const presetToggle = page.getByTestId('new-game-preset-toggle');
    await expect(presetToggle).toHaveAttribute('aria-expanded', 'false');
    await presetToggle.click();
    await expect(presetToggle).toHaveAttribute('aria-expanded', 'true');
    const panel = page.getByTestId('new-game-preset-panel');
    await expect(panel).toBeVisible();
    await panel.getByRole('button', { name: /Jack of Diamonds/i }).click();
    await expect(presetToggle).toContainText('5-Player');
    await panel.getByRole('button', { name: '3-Player' }).click();
    await expect(presetToggle).toContainText('3-Player');
    await panel.getByRole('button', { name: '5-Player' }).click();
    await panel.getByRole('button', { name: 'Called Ace' }).click();
    await presetToggle.click();
    await expect(presetToggle).toHaveAttribute('aria-expanded', 'false');

    // Play Online entry opens /multiplayer cleanly
    await page.getByTestId('new-game-online-btn').click();
    await expect(page).toHaveURL(/\/multiplayer/);
  });

  test('quick toggle pills update state and persist across reload', async ({ page }) => {
    await page.goto('/');

    const seatsBtn = page.getByRole('button', { name: /Table size:/i });
    await expect(seatsBtn).toContainText('5-Player');
    await seatsBtn.click();
    await expect(seatsBtn).toContainText('3-Player');

    const soundSwitch = page.getByRole('switch', { name: /Sound/i });
    const initialSoundLabel = (await soundSwitch.getAttribute('aria-label')) || '';
    const wasSoundOn = /Sound on/i.test(initialSoundLabel);
    await soundSwitch.click();
    await expect(soundSwitch).toHaveAttribute(
      'aria-label',
      wasSoundOn ? /Sound off/i : /Sound on/i,
    );

    const talkSwitch = page.getByRole('switch', { name: /Table talk/i });
    const initialTalkLabel = (await talkSwitch.getAttribute('aria-label')) || '';
    const wasTalkOn = /Table talk on/i.test(initialTalkLabel);
    await talkSwitch.click();
    await expect(talkSwitch).toHaveAttribute(
      'aria-label',
      wasTalkOn ? /Table talk off/i : /Table talk on/i,
    );

    await page.reload();
    await expect(page.getByRole('button', { name: /Table size:/i })).toContainText('3-Player');
    await expect(page.getByRole('switch', { name: /Sound/i })).toHaveAttribute(
      'aria-label',
      wasSoundOn ? /Sound off/i : /Sound on/i,
    );
    await expect(page.getByRole('switch', { name: /Table talk/i })).toHaveAttribute(
      'aria-label',
      wasTalkOn ? /Table talk off/i : /Table talk on/i,
    );
  });

  test('navigates across settings tabs, training, profile, multiplayer, and join @smoke', async ({
    page,
  }) => {
    await page.goto('/settings');
    const tabs = page.getByRole('tablist');
    await expect(tabs).toBeVisible();
    await expect(tabs.getByRole('tab')).toHaveCount(3);
    await expect(page.getByRole('button', { name: /Go back|Back to Lobby/i })).toHaveCount(0);
    await expect(page.locator('[role="banner"] svg').first()).toBeVisible();
    await expect(page.getByRole('button', { name: /^(Play|Resume)\s*→$/i })).toHaveCount(0);

    await tabs.getByRole('tab').nth(1).click();
    await expect(page.getByText(/4-Color|2-Color/i).first()).toBeVisible();

    await tabs.getByRole('tab').nth(2).click();
    await expect(page.getByText(/Auto-Advance|Leasters|Doublers/i).first()).toBeVisible();

    await expect(page.getByTestId('version-info-card')).toBeVisible();
    await expect(page.getByTestId('client-version-value')).toContainText(`v${APP_VERSION}`);
    await expect(page.getByTestId('server-version-value')).toContainText(`v${APP_VERSION}`);

    await page.goto('/training');
    await expect(page.getByText(/Academy|Lesson/i).first()).toBeVisible();

    await page.goto('/profile');
    await expect(page.getByText(/Guest/i).first()).toBeVisible();

    await page.goto('/multiplayer');
    await expect(page.getByText(/Play Online/i).first()).toBeVisible();
    await expect(page.getByText(/Private Online Table/i).first()).toBeVisible();
    await expect(page.getByText(/Table Bots/i).first()).toBeVisible();
    await expect(page.getByText(/Pass & Play/i)).toHaveCount(0);

    await page.goto('/join');
    await expect(page.getByText(/INVITE UNAVAILABLE|missing a valid room code/i).first()).toBeVisible();
  });

  test('same-origin health and auth endpoints respond 200 JSON @smoke', async ({ page }) => {
    await page.goto('/');

    const healthRes = await page.evaluate(async () => {
      const r = await fetch('/health');
      return { status: r.status, body: await r.text() };
    });
    expect(healthRes.status).toBe(200);
    const trimmedHealth = healthRes.body.trim();
    const healthJson = (() => {
      try {
        return JSON.parse(trimmedHealth) as { ok?: boolean };
      } catch {
        return null;
      }
    })();
    expect(trimmedHealth === 'ok' || healthJson?.ok === true).toBe(true);

    const apiHealth = await page.evaluate(async () => {
      const r = await fetch('/api/health');
      return { status: r.status, body: await r.json().catch(() => null) };
    });
    expect(apiHealth.status).toBe(200);
    expect(apiHealth.body).toMatchObject({ ok: true, service: 'sheepshead-auth-api' });

    const authConfig = await page.evaluate(async () => {
      const r = await fetch('/api/auth/config');
      return { status: r.status, body: await r.json().catch(() => null) };
    });
    expect(authConfig.status).toBe(200);

    const versionRes = await page.evaluate(async () => {
      const r = await fetch('/api/v1/version');
      return { status: r.status, body: await r.json().catch(() => null) };
    });
    expect(versionRes.status).toBe(200);
    expect(versionRes.body).toMatchObject({ ok: true, apiVersion: 1, serverVersion: APP_VERSION });
    expect(authConfig.status).toBe(200);
    expect(authConfig.body).toMatchObject({ ok: true, authEngine: 'authjs' });

    const authProviders = await page.evaluate(async () => {
      const r = await fetch('/api/auth/providers');
      return { status: r.status, body: await r.json().catch(() => null) };
    });
    expect(authProviders.status).toBe(200);
    expect(typeof authProviders.body).toBe('object');

    const authCsrf = await page.evaluate(async () => {
      const r = await fetch('/api/auth/csrf');
      return { status: r.status, body: await r.json().catch(() => null) };
    });
    expect(authCsrf.status).toBe(200);
    expect(typeof authCsrf.body?.csrfToken).toBe('string');

    const authSession = await page.evaluate(async () => {
      const r = await fetch('/api/auth/me');
      return { status: r.status, body: await r.json().catch(() => null) };
    });
    expect(authSession.status).toBe(200);
    expect(typeof authSession.body?.authenticated).toBe('boolean');

    const assetLinks = await page.evaluate(async () => {
      const r = await fetch('/.well-known/assetlinks.json');
      return {
        status: r.status,
        contentType: r.headers.get('content-type') || '',
        body: await r.json().catch(() => null),
      };
    });
    expect(assetLinks.status).toBe(200);
    expect(assetLinks.contentType).toContain('application/json');
    expect(assetLinks.body?.[0]?.target?.package_name).toBe('dev.otoole.sheepshead');
    expect(assetLinks.body?.[0]?.target?.sha256_cert_fingerprints?.[0]).toMatch(
      /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/,
    );
  });

  test('exiting an online table cleans up the history guard so Back does not show Table Unavailable', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByTestId('home-play-cta').click();
    await expect(page).toHaveURL(/\/new-game/);
    await page.getByRole('button', { name: /Play Online/i }).click();
    await expect(page).toHaveURL(/\/multiplayer/);

    await page.goto('/play?mode=online-multiplayer&code=ABCD1234EF');
    await expect(page.getByText('Table Unavailable')).toBeVisible();
    await page.getByRole('button', { name: /Back to Play Online/i }).click();
    await expect(page).toHaveURL(/\/multiplayer/);

    await page.goBack();
    await expect(page).not.toHaveURL(/\/play\?mode=online-multiplayer/);
    await expect(page.getByText('Table Unavailable')).toHaveCount(0);
  });

  test('browser back in a newly started online game shows leave prompt without remounting', async ({
    page,
  }) => {
    const roomCode = 'ABCDEFGHJK';
    const baseStore = createInitialProfileStore();
    const profile = validateUserProfile({
      id: 'e2e_back_guard_user',
      kind: 'registered',
      displayName: 'Host Player',
      email: 'host@example.com',
      createdAt: Date.now(),
      lastActiveAt: Date.now(),
      linkedAccounts: [
        {
          provider: 'google',
          providerAccountId: 'e2e-back-guard-user',
          displayName: 'Host Player',
          email: 'host@example.com',
          linkedAt: Date.now(),
          verified: true,
        },
      ],
      stats: createEmptyCareerStats(),
      syncVersion: 1,
    })!;
    const seededStore = {
      ...baseStore,
      activeProfileId: profile.id,
      profiles: [...baseStore.profiles, profile],
    };

    const rules = {
      playerCount: 5 as const,
      partnerRule: 'called-ace' as const,
      allPassRule: 'leasters' as const,
      allowCracking: true,
      blitzRule: 'none' as const,
      allowNoAceNoFaceNoTrump: false,
      doubleOnTheBump: true,
      allowCallTen: true,
      allowUnknown: true,
      schneiderBonus: true,
      noTrickerBonus: true,
    };
    const expertBots = getOnlineExpertBotProfiles().slice(0, 4);
    const defaultPersonality = makePersonality('balanced', 'hard');
    const players: PlayerConfig[] = [
      {
        seat: 0,
        name: 'Host Player',
        avatar: '🧑',
        avatarId: 'human-classic',
        isHuman: true,
        personality: defaultPersonality,
        rating: 1200,
      },
      ...expertBots.map((bot, idx) => ({
        seat: idx + 1,
        name: bot.name,
        avatar: '🃏',
        avatarId: bot.avatarId,
        isHuman: false,
        personality: bot.personality,
        playStyleLabel: bot.playstyleLabel,
      })),
    ];
    const seats = players.map((p, i) => ({
      seat: i,
      occupied: i === 0,
      seatType: i === 0 ? 'remote-human' : 'bot',
      userId: i === 0 ? profile.id : null,
      displayName: p.name,
      avatarId: p.avatarId,
      rating: p.rating,
      isHost: i === 0,
      isReady: true,
      isYou: i === 0,
      hasPlayBadge: false,
      connectionStatus: 'connected',
      replacedByBot: false,
    }));

    const makeView = (status: 'waiting' | 'playing') => {
      const now = Date.now();
      if (status === 'waiting') {
        return {
          roomCode,
          status: 'waiting',
          version: 1,
          hostSeat: 0,
          viewerSeat: 0,
          rules,
          turnTimerSeconds: 30,
          turnDeadlineAt: null,
          trickAdvanceAt: null,
          nextTickAt: null,
          serverNow: now,
          inviteToken: 'tok_1234567890123456',
          seats,
          eventSeq: 0,
          recentEvents: [],
          game: null,
        };
      }
      const gs = startNewHand({
        players,
        rules,
        handNumber: 1,
        dealerSeat: 0,
        scores: [0, 0, 0, 0, 0],
      });
      return {
        roomCode,
        status: 'playing',
        version: 2,
        hostSeat: 0,
        viewerSeat: 0,
        rules,
        turnTimerSeconds: 30,
        turnDeadlineAt: now + 30000,
        trickAdvanceAt: null,
        nextTickAt: null,
        serverNow: now,
        inviteToken: 'tok_1234567890123456',
        seats,
        eventSeq: 2,
        recentEvents: [
          { seq: 1, handNumber: 1, type: 'pass', seat: 1, at: now - 1000, summary: 'Otto passed' },
          { seq: 2, handNumber: 1, type: 'pass', seat: 2, at: now - 500, summary: 'Marge passed' },
        ],
        game: {
          ...gs,
          hands: [gs.hands[0], [], [], [], []],
          bury: [],
          blind: [],
          handCounts: gs.hands.map((h) => h.length),
          blindCount: gs.blind.length,
          partnerSeatKnown: null,
          myDealtHandIds: gs.hands[0].map((c) => c.id),
          legalPlayIds: [],
          illegalPlayReasons: {},
          callableOptions: [],
        },
      };
    };

    let roomStatus: 'waiting' | 'playing' = 'waiting';
    let initialStateFetches = 0;

    await page.addInitScript(
      ({ key, value }) => {
        localStorage.setItem(key, value);
      },
      { key: PROFILE_STORE_STORAGE_KEY, value: JSON.stringify(seededStore) },
    );

    await page.route('**/api/**', async (route) => {
      const url = new URL(route.request().url());
      const p = url.pathname;
      const m = route.request().method();
      if (p.endsWith('/rooms/mine')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ rooms: [] }),
        });
      }
      if (p.endsWith('/rooms') && m === 'POST') {
        roomStatus = 'waiting';
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(makeView('waiting')),
        });
      }
      if (p.endsWith(`/rooms/${roomCode}/start`) && m === 'POST') {
        roomStatus = 'playing';
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(makeView('playing')),
        });
      }
      if (p.endsWith(`/rooms/${roomCode}`) && m === 'GET') {
        const sinceVersion = url.searchParams.get('sinceVersion');
        if (sinceVersion === null && roomStatus === 'playing') {
          initialStateFetches += 1;
        }
        if (sinceVersion !== null && roomStatus === 'playing') {
          await new Promise((r) => setTimeout(r, 1500));
          return route
            .fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                unchanged: true,
                version: 2,
                serverNow: Date.now(),
                turnDeadlineAt: Date.now() + 30000,
                trickAdvanceAt: null,
                nextTickAt: null,
                seats,
              }),
            })
            .catch(() => {});
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(makeView(roomStatus)),
        });
      }
      if (p.endsWith(`/rooms/${roomCode}/leave`) && m === 'POST') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, closed: true }),
        });
      }
      if (p.endsWith('/auth/session') || p.endsWith('/auth/me')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ authenticated: false }),
        });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });

    await page.goto('/');
    await page.getByTestId('home-play-cta').click();
    await expect(page).toHaveURL(/\/new-game/);
    await page.getByRole('button', { name: /Play Online/i }).click();
    await expect(page).toHaveURL(/\/multiplayer/);

    await page.getByRole('button', { name: /Create Table/i }).click();
    await expect(page).toHaveURL(/\/room\?code=ABCDEFGHJK/);

    await page.getByRole('button', { name: /Start Game/i }).click();
    await expect(page).toHaveURL(/\/play\?mode=online-multiplayer&code=ABCDEFGHJK/);
    await expect(page.getByTestId('play-table-info')).toBeVisible();
    await expect(page.getByTestId('play-top-bar')).toHaveCount(0);

    // Floating chat opens popover with 0px resize/shift on feltOval and hand fan
    const chatToggle = page.getByTestId('floating-chat-toggle');
    await expect(chatToggle).toBeVisible();
    const feltBeforeChat = await page.getByTestId('play-felt-oval').boundingBox();
    const handBeforeChat = await page.getByTestId('play-hand-fan').boundingBox();
    await chatToggle.click();
    await expect(page.getByTestId('floating-chat-popover')).toBeVisible();
    const feltDuringChat = await page.getByTestId('play-felt-oval').boundingBox();
    const handDuringChat = await page.getByTestId('play-hand-fan').boundingBox();
    expect(Math.abs(feltDuringChat!.y - feltBeforeChat!.y)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(feltDuringChat!.height - feltBeforeChat!.height)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(handDuringChat!.y - handBeforeChat!.y)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(handDuringChat!.height - handBeforeChat!.height)).toBeLessThanOrEqual(0.5);
    await page.getByRole('button', { name: 'Close reactions menu' }).click();
    await expect(page.getByTestId('floating-chat-popover')).toHaveCount(0);

    // Mark the mounted table DOM node so we can assert it never unmounts/remounts on Back.
    await page.evaluate(() => {
      const tableInfo = document.querySelector('[data-testid="play-table-info"]');
      if (tableInfo instanceof HTMLElement) tableInfo.dataset.e2eTableInstance = 'original';
    });
    const fetchesBeforeBack = initialStateFetches;

    await page.waitForFunction(
      (key) => Boolean(window.history.state && window.history.state[key]),
      `sheepshead-online-guard-${roomCode}`,
    );

    await page.goBack();
    await expect(page.getByTestId('leave-online-modal')).toBeVisible();
    await expect(page).toHaveURL(/\/play\?mode=online-multiplayer&code=ABCDEFGHJK/);
    await expect(
      page.locator('[data-testid="play-table-info"][data-e2e-table-instance="original"]'),
    ).toBeVisible();
    expect(initialStateFetches).toBe(fetchesBeforeBack);

    // Dismissing keeps the player at the table; pressing Back again re-opens the modal.
    await page.getByRole('button', { name: /Keep Playing/i }).click();
    await expect(page.getByTestId('leave-online-modal')).toHaveCount(0);

    await page.goBack();
    await expect(page.getByTestId('leave-online-modal')).toBeVisible();

    // Confirming Leave exits cleanly to /multiplayer.
    await page.getByTestId('leave-online-modal').getByRole('button', { name: /^Leave Table$/i }).click();
    await expect(page).toHaveURL(/\/multiplayer/);

    // A single Back press from /multiplayer returns to /new-game (no duplicate /multiplayer entry).
    await page.getByRole('button', { name: /Back to Lobby/i }).click();
    await expect(page).toHaveURL(/\/new-game/);
    await page.getByRole('button', { name: 'Go back' }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test('creating and leaving an online room returns to main menu in a single back press', async ({
    page,
  }) => {
    const roomCode = 'MNPQRSTVWX';
    const baseStore = createInitialProfileStore();
    const profile = makeSeededProfile('e2e-room-leave-user', 'Room Host', 'roomhost@example.com');
    const seededStore = {
      ...baseStore,
      activeProfileId: profile.id,
      profiles: [...baseStore.profiles, profile],
    };

    const rules = {
      playerCount: 5 as const,
      partnerRule: 'called-ace' as const,
      allPassRule: 'leasters' as const,
      allowCracking: true,
      blitzRule: 'none' as const,
      allowNoAceNoFaceNoTrump: false,
      doubleOnTheBump: true,
      allowCallTen: true,
      allowUnknown: true,
      schneiderBonus: true,
      noTrickerBonus: true,
    };
    const waitingView = {
      roomCode,
      status: 'waiting',
      version: 1,
      hostSeat: 0,
      viewerSeat: 0,
      rules,
      turnTimerSeconds: 30,
      turnDeadlineAt: null,
      trickAdvanceAt: null,
      nextTickAt: null,
      serverNow: Date.now(),
      inviteToken: 'tok_abcdefghijklmnop',
      seats: [0, 1, 2, 3, 4].map((seat) => ({
        seat,
        occupied: seat === 0,
        seatType: seat === 0 ? 'remote-human' : 'bot',
        userId: seat === 0 ? profile.id : null,
        displayName: seat === 0 ? 'Room Host' : `Bot ${seat}`,
        avatarId: 'human-classic',
        rating: 1200,
        isHost: seat === 0,
        isReady: true,
        isYou: seat === 0,
        hasPlayBadge: false,
        connectionStatus: 'connected',
        replacedByBot: false,
      })),
      eventSeq: 0,
      recentEvents: [],
      game: null,
    };

    await page.addInitScript(
      ({ key, value }) => {
        localStorage.setItem(key, value);
      },
      { key: PROFILE_STORE_STORAGE_KEY, value: JSON.stringify(seededStore) },
    );

    await page.route('**/api/**', async (route) => {
      const url = new URL(route.request().url());
      const p = url.pathname;
      const m = route.request().method();
      if (p.endsWith('/rooms/mine')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ rooms: [] }) });
      }
      if (p.endsWith('/rooms') && m === 'POST') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(waitingView) });
      }
      if (p.endsWith(`/rooms/${roomCode}`) && m === 'GET') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(waitingView) });
      }
      if (p.endsWith(`/rooms/${roomCode}/leave`) && m === 'POST') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, closed: true }) });
      }
      if (p.endsWith('/auth/session') || p.endsWith('/auth/me')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ authenticated: false }) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });

    await page.goto('/');
    await page.getByTestId('home-play-cta').click();
    await expect(page).toHaveURL(/\/new-game/);
    await page.getByRole('button', { name: /Play Online/i }).click();
    await expect(page).toHaveURL(/\/multiplayer/);

    await page.getByRole('button', { name: /Create Table/i }).click();
    await expect(page).toHaveURL(/\/room\?code=MNPQRSTVWX/);

    // Leave table via "Leave Table" button -> /multiplayer
    await page.getByText('Leave Table').click();
    await expect(page).toHaveURL(/\/multiplayer/);

    // Single click on "← Lobby" returns cleanly to /new-game, then Back to /.
    await page.getByRole('button', { name: /Back to Lobby/i }).click();
    await expect(page).toHaveURL(/\/new-game/);

    // Repeat with browser Back button to verify browser history stack has no duplicate /multiplayer entry.
    await page.getByRole('button', { name: /Play Online/i }).click();
    await expect(page).toHaveURL(/\/multiplayer/);

    await page.getByRole('button', { name: /Create Table/i }).click();
    await expect(page).toHaveURL(/\/room\?code=MNPQRSTVWX/);

    await page.getByRole('button', { name: /Back to Tables/i }).click();
    await expect(page).toHaveURL(/\/multiplayer/);

    await page.goBack();
    await expect(page).toHaveURL(/\/new-game/);
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
  });

  test('removes bot roster customization from settings and randomly assigns valid unique bots at the table', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/settings');

    // Profile tab shows Your Player Profile, with zero bot roster / customization UI
    await expect(page.getByText('Your Player Profile')).toBeVisible();
    await expect(page.getByText(/Active Table Lineup/i)).toHaveCount(0);
    await expect(page.getByText(/Bot Roster/i)).toHaveCount(0);
    await expect(page.getByText('SEAT 2', { exact: true })).toHaveCount(0);
    await expect(page.getByText(/Fine-Tune/i)).toHaveCount(0);
    await expect(page.getByText(/Risk Appetite/i)).toHaveCount(0);
    await expect(page.getByText(/Go-Alone Tendency/i)).toHaveCount(0);

    // Launch Solo vs. Bots and verify 4 unique valid bot names and hidden personality labels
    const allowedBotNames = new Set<string>();
    for (const bot of BOT_CATALOG) {
      allowedBotNames.add(bot.name);
      for (const alt of bot.alternateNames) allowedBotNames.add(alt);
    }
    for (const fb of FALLBACK_BOT_ALTERNATE_NAMES) allowedBotNames.add(fb);

    await page.goto('/play?mode=solo-bots');
    await expect(page.getByTestId('play-table-info')).toBeVisible();
    await expect(page.getByText('Mauerer', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Balanced', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Aggressive', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Schmearer', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Trump Boss', { exact: true })).toHaveCount(0);

    const seatNames = await page.evaluate((allowed) => {
      const main = document.querySelector('[role="main"]');
      if (!main) return [];
      const botBadges = Array.from(main.querySelectorAll('div')).filter(
        (el) => el.childElementCount === 0 && el.textContent?.trim() === 'BOT',
      );
      return botBadges.map((badge) => {
        const plate = badge.parentElement?.parentElement?.parentElement;
        const leafTexts = plate
          ? Array.from(plate.querySelectorAll('div'))
              .filter((el) => el.childElementCount === 0)
              .map((el) => (el.textContent || '').trim())
          : [];
        return leafTexts.find((t) => allowed.includes(t)) || leafTexts.join(' ');
      });
    }, Array.from(allowedBotNames));
    expect(seatNames.length).toBe(4);
    for (const name of seatNames) {
      expect(
        allowedBotNames.has(name),
        `Unexpected bot name at table: "${name}"`,
      ).toBe(true);
    }
    expect(new Set(seatNames.map((n) => n.toLowerCase())).size).toBe(4);
    await expect(page.getByText(/\(\d+\)/)).toHaveCount(0);
  });

  test('online table defers +16 score and trick totals until final trick cards finish replaying', async ({
    page,
  }) => {
    const roomCode = 'R2P4Y7T8S9';
    const baseStore = createInitialProfileStore();
    const profile = makeSeededProfile('e2e-replay-score-user', 'Host Player', 'replay@example.com');
    const seededStore = {
      ...baseStore,
      activeProfileId: profile.id,
      profiles: [...baseStore.profiles, profile],
    };

    const rules = {
      playerCount: 5 as const,
      partnerRule: 'called-ace' as const,
      allPassRule: 'leasters' as const,
      allowCracking: true,
      blitzRule: 'none' as const,
      allowNoAceNoFaceNoTrump: false,
      doubleOnTheBump: true,
      allowCallTen: true,
      allowUnknown: true,
      schneiderBonus: true,
      noTrickerBonus: true,
    };
    const expertBots = getOnlineExpertBotProfiles().slice(0, 4);
    const defaultPersonality = makePersonality('balanced', 'hard');
    const players: PlayerConfig[] = [
      {
        seat: 0,
        name: 'Host Player',
        avatar: '🧑',
        avatarId: 'human-classic',
        isHuman: true,
        seatType: 'remote-human',
        personality: defaultPersonality,
        rating: 1200,
      },
      ...expertBots.map((bot, idx) => ({
        seat: idx + 1,
        name: bot.name,
        avatar: '🃏',
        avatarId: bot.avatarId,
        isHuman: false,
        seatType: 'bot' as const,
        personality: bot.personality,
        playStyleLabel: bot.playstyleLabel,
      })),
    ];
    const seats = players.map((p, i) => ({
      seat: i,
      occupied: true,
      seatType: i === 0 ? 'remote-human' : 'bot',
      userId: i === 0 ? profile.id : null,
      displayName: p.name,
      avatarId: p.avatarId,
      rating: p.rating ?? 1200,
      isHost: i === 0,
      isReady: true,
      isYou: i === 0,
      hasPlayBadge: false,
      connectionStatus: 'connected',
      readyForNextHand: false,
    }));

    const baseGs = startNewHand({
      players,
      rules,
      handNumber: 1,
      dealerSeat: 4,
      scores: [0, 0, 0, 0, 0],
    });

    const trick6Lead = { seat: 1, card: getCard('A-clubs') };
    const viewerCard = getCard('Q-clubs');
    const bot2Card = getCard('10-clubs');
    const bot3Card = getCard('K-clubs');
    const bot4Card = getCard('9-clubs');

    const completedTricks1To5 = [
      { number: 1, leadSeat: 0, leadEffectiveSuit: 'clubs' as const, plays: [{ seat: 0, card: getCard('J-clubs') }], winnerSeat: 0, points: 25 },
      { number: 2, leadSeat: 0, leadEffectiveSuit: 'spades' as const, plays: [{ seat: 0, card: getCard('A-spades') }], winnerSeat: 0, points: 20 },
      { number: 3, leadSeat: 0, leadEffectiveSuit: 'hearts' as const, plays: [{ seat: 0, card: getCard('A-hearts') }], winnerSeat: 1, points: 20 },
      { number: 4, leadSeat: 1, leadEffectiveSuit: 'trump' as const, plays: [{ seat: 0, card: getCard('Q-spades') }], winnerSeat: 2, points: 15 },
      { number: 5, leadSeat: 2, leadEffectiveSuit: 'trump' as const, plays: [{ seat: 0, card: getCard('J-spades') }], winnerSeat: 3, points: 12 },
    ];
    const trick6FullPlays = [
      trick6Lead,
      { seat: 0, card: viewerCard },
      { seat: 2, card: bot2Card },
      { seat: 3, card: bot3Card },
      { seat: 4, card: bot4Card },
    ];
    const trick6Points = trick6FullPlays.reduce((s, p) => s + p.card.points, 0);

    const beforeActionView = {
      roomCode,
      status: 'playing',
      version: 10,
      hostSeat: 0,
      viewerSeat: 0,
      rules,
      turnTimerSeconds: 60,
      turnDeadlineAt: Date.now() + 60000,
      trickAdvanceAt: null,
      nextTickAt: null,
      serverNow: Date.now(),
      seats,
      readyNextHandCount: 0,
      humanCount: 1,
      eventSeq: 10,
      recentEvents: [],
      viewerPrivate: {
        legalPlayIds: [viewerCard.id as CardId],
        illegalPlayReasons: {},
        callableOptions: [],
      },
      game: {
        ...baseGs,
        phase: 'playing' as const,
        turnSeat: 0,
        pickerSeat: 0,
        partnerSeat: 1,
        partnerRevealed: true,
        goingAlone: false,
        calledCard: { suit: 'clubs' as const, rank: 'A' as const, cardId: 'A-clubs' as const },
        calledPartnerCardId: 'A-clubs' as const,
        hands: [[viewerCard], [], [], [], []],
        handCounts: [1, 0, 1, 1, 1],
        blind: [],
        blindCount: 0,
        buried: [getCard('A-diamonds'), getCard('10-diamonds')],
        buriedCount: 2,
        scores: [0, 0, 0, 0, 0],
        trickPoints: [45, 20, 15, 12, 0],
        trickCounts: [2, 1, 1, 1, 0],
        completedTricks: completedTricks1To5,
        currentTrick: {
          number: 6,
          leadSeat: 1,
          leadEffectiveSuit: 'clubs' as const,
          plays: [trick6Lead],
          winnerSeat: null,
          points: trick6Lead.card.points,
        },
        lastHandResult: null,
        actionLog: [{ id: 'l1', text: 'Trick 6 in progress', seat: 1 }],
      },
    };

    const afterActionView = {
      ...beforeActionView,
      version: 11,
      turnDeadlineAt: null,
      serverNow: Date.now(),
      eventSeq: 15,
      // Even if a stale/rogue payload included review fields, live OnlineTableView must not expose them
      completedHandId: `online_${roomCode}_h1_s0_test`,
      completedHandReview: {
        seat: 0,
        accuracy: 92,
        counts: { best: 1, good: 0, mistake: 0, blunder: 0 },
        coachSummary: 'Should never render during a live online game.',
        entries: [
          {
            id: 'rev-live-leak',
            seat: 0,
            phase: 'playing',
            trickNumber: 6,
            playerActionLabel: 'Play Q♣',
            bestActionLabel: 'Play Q♣',
            classification: 'best',
            accuracyScore: 100,
            coachComment: 'Hidden during live online game.',
          },
        ],
      },
      recentEvents: [
        { seq: 11, handNumber: 1, phase: 'playing', type: 'play-card', seat: 0, card: viewerCard, trickNumber: 6, leadSeat: 1, partnerRevealed: true, delayMs: 0 },
        { seq: 12, handNumber: 1, phase: 'playing', type: 'play-card', seat: 2, card: bot2Card, trickNumber: 6, leadSeat: 1, partnerRevealed: true, delayMs: ONLINE_BOT_DELAY_MS },
        { seq: 13, handNumber: 1, phase: 'playing', type: 'play-card', seat: 3, card: bot3Card, trickNumber: 6, leadSeat: 1, partnerRevealed: true, delayMs: ONLINE_BOT_DELAY_MS },
        { seq: 14, handNumber: 1, phase: 'trick-over', type: 'play-card', seat: 4, card: bot4Card, trickNumber: 6, leadSeat: 1, winnerSeat: 0, trickPoints: trick6Points, partnerRevealed: true, delayMs: ONLINE_BOT_DELAY_MS },
        { seq: 15, handNumber: 1, phase: 'hand-over', type: 'advance-trick', trickNumber: 6, partnerRevealed: true, delayMs: ONLINE_TRICK_PAUSE_MS },
      ],
      viewerPrivate: { legalPlayIds: [], illegalPlayReasons: {}, callableOptions: [] },
      game: {
        ...beforeActionView.game,
        phase: 'hand-over' as const,
        turnSeat: 0,
        hands: [[], [], [], [], []],
        handCounts: [0, 0, 0, 0, 0],
        scores: [16, -4, -4, -4, -4],
        trickPoints: [45 + trick6Points, 20, 15, 12, 0],
        trickCounts: [3, 1, 1, 1, 0],
        completedTricks: [
          ...completedTricks1To5,
          {
            number: 6,
            leadSeat: 1,
            leadEffectiveSuit: 'clubs' as const,
            plays: trick6FullPlays,
            winnerSeat: 0,
            points: trick6Points,
          },
        ],
        currentTrick: {
          number: 6,
          leadSeat: 1,
          leadEffectiveSuit: 'clubs' as const,
          plays: trick6FullPlays,
          winnerSeat: 0,
          points: trick6Points,
        },
        lastHandResult: {
          isLeaster: false,
          isDoublerRedeal: false,
          pickerWon: true,
          pickerPoints: 86 + trick6Points,
          defenderPoints: 27,
          buryPoints: 21,
          pickerTricks: 4,
          defenderTricks: 2,
          multiplier: 4,
          reasons: ['Picker won (Schneider)', 'Doubler stakes (2x)'],
          seatDeltas: [16, -4, -4, -4, -4],
          leasterWinnerSeats: [],
          leasterSeatPoints: [],
          leasterSeatTricks: [],
        },
      },
    };

    await page.addInitScript(
      ({ key, value }) => {
        localStorage.setItem(key, value);
      },
      { key: PROFILE_STORE_STORAGE_KEY, value: JSON.stringify(seededStore) },
    );

    await page.route('**/api/**', async (route) => {
      const url = new URL(route.request().url());
      const p = url.pathname;
      const m = route.request().method();
      if (p.endsWith(`/rooms/${roomCode}/action`) && m === 'POST') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(afterActionView),
        });
      }
      if (p.endsWith(`/rooms/${roomCode}`) && m === 'GET') {
        const sinceVersion = url.searchParams.get('sinceVersion');
        if (sinceVersion !== null) {
          await new Promise((r) => setTimeout(r, 8000));
          return route
            .fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                unchanged: true,
                version: Number(sinceVersion),
                serverNow: Date.now(),
                turnDeadlineAt: null,
                trickAdvanceAt: null,
                nextTickAt: null,
                seats,
              }),
            })
            .catch(() => {});
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(beforeActionView),
        });
      }
      if (p.endsWith('/auth/session') || p.endsWith('/auth/me')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ authenticated: false }),
        });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });

    await page.goto(`/play?mode=online-multiplayer&code=${roomCode}`);
    await expect(page.getByTestId('play-human-zone')).toBeVisible();
    await expect(page.getByTestId('play-human-zone')).toContainText('2T·45p');

    // Play the final card (Q of clubs) to trigger the batched bot chain -> hand-over (+16).
    await page.getByRole('button', { name: /Q of clubs/i }).click();

    // Immediately while bots are still replaying on the table, NO premature +16 or 3T total may appear.
    await expect(page.getByTestId('hand-result-modal')).toHaveCount(0);
    await expect(page.getByTestId('play-human-zone')).not.toContainText('+16');
    await expect(page.getByTestId('play-human-zone')).toContainText('2T·45p');

    // Once every bot card and trick sweep have played out, scores update and the result modal opens.
    await expect(page.getByTestId('hand-result-modal')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('play-human-zone')).toContainText('+16');
    await expect(page.getByTestId('play-human-zone')).toContainText(`3T·${45 + trick6Points}p`);
    // Live online hand-over modal must NEVER expose Coach Review or Full Replay.
    await expect(page.getByRole('tab', { name: /Coach Review/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Full Replay/i })).toHaveCount(0);
    await expect(page.getByText(/Hand Accuracy/i)).toHaveCount(0);
  });

  test('auth sheet shows Continue as Guest on lobby but hides it for online play and invite sign-in', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByTestId('lobby-login-btn').click();
    const sheet = page.getByTestId('auth-sheet-modal');
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTestId('auth-provider-google')).toBeVisible();
    await expect(sheet.getByTestId('auth-provider-apple')).toBeVisible();
    await expect(sheet.getByTestId('auth-continue-guest')).toBeVisible();
    await sheet.getByTestId('auth-continue-guest').click();
    await expect(sheet).toHaveCount(0);

    await page.goto('/multiplayer');
    await page.getByRole('button', { name: /Sign in to Play Online/i }).click();
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTestId('auth-provider-google')).toBeVisible();
    await expect(sheet.getByTestId('auth-provider-apple')).toBeVisible();
    await expect(sheet.getByTestId('auth-continue-guest')).toHaveCount(0);
    await expect(sheet.getByText('OR', { exact: true })).toHaveCount(0);
    await sheet.getByTestId('auth-sheet-close').click();
    await expect(sheet).toHaveCount(0);

    await page.goto('/join?code=ABCDEFGHJK');
    await page.getByRole('button', { name: /Sign in to Join/i }).click();
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTestId('auth-provider-google')).toBeVisible();
    await expect(sheet.getByTestId('auth-provider-apple')).toBeVisible();
    await expect(sheet.getByTestId('auth-continue-guest')).toHaveCount(0);
    await expect(sheet.getByText('OR', { exact: true })).toHaveCount(0);
    await sheet.getByTestId('auth-sheet-close').click();
    await expect(sheet).toHaveCount(0);
  });
});

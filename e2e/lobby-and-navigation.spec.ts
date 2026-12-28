import { expect, test } from './fixtures';
import { makePersonality } from '../src/engine/ai';
import { getOnlineExpertBotProfiles } from '../src/engine/bots';
import {
  PROFILE_STORE_STORAGE_KEY,
  createInitialProfileStore,
  createProfileFromGoogleIdentity,
} from '../src/engine/profiles';
import { startNewHand } from '../src/engine/rules';
import { PlayerConfig } from '../src/engine/types';

test.describe('Lobby, navigation & API health', () => {
  test('lobby renders cleanly with quick controls @smoke', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('The Sheepshead Fold')).toBeVisible();
    await expect(page.getByRole('button', { name: /Play Online/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Play vs\. Bots/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Table size:/i })).toBeVisible();
    await expect(page.getByRole('switch', { name: /Sound/i })).toBeVisible();
    await expect(page.getByRole('switch', { name: /Table talk/i })).toBeVisible();
    const versionFooter = page.getByTestId('lobby-version-footer');
    await expect(versionFooter).toBeVisible();
    await expect(versionFooter).toContainText('Client v1.0.0');
    await expect(versionFooter).toContainText('Server v1.0.0');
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
    await expect(page.getByRole('button', { name: 'Go back' })).toBeVisible();

    await tabs.getByRole('tab').nth(1).click();
    await expect(page.getByText(/4-Color|2-Color/i).first()).toBeVisible();

    await tabs.getByRole('tab').nth(2).click();
    await expect(page.getByText(/Auto-Advance|Leasters|Doublers/i).first()).toBeVisible();

    await expect(page.getByTestId('version-info-card')).toBeVisible();
    await expect(page.getByTestId('client-version-value')).toContainText('v1.0.0');
    await expect(page.getByTestId('server-version-value')).toContainText('v1.0.0');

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
    expect(versionRes.body).toMatchObject({ ok: true, apiVersion: 1, serverVersion: '1.0.0' });
    expect(authConfig.status).toBe(200);
    expect(authConfig.body).toMatchObject({ ok: true });

    const authSession = await page.evaluate(async () => {
      const r = await fetch('/api/auth/session');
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
    const profile = createProfileFromGoogleIdentity({
      sub: 'e2e-back-guard-user',
      name: 'Host Player',
      email: 'host@example.com',
      verified: true,
    });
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
      allowBlitz: false,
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
      if (p.endsWith('/auth/session')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ authenticated: false }),
        });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });

    await page.goto('/');
    await page.getByRole('button', { name: /Play Online/i }).click();
    await expect(page).toHaveURL(/\/multiplayer/);

    await page.getByRole('button', { name: /Create Table/i }).click();
    await expect(page).toHaveURL(/\/room\?code=ABCDEFGHJK/);

    await page.getByRole('button', { name: /Start Game/i }).click();
    await expect(page).toHaveURL(/\/play\?mode=online-multiplayer&code=ABCDEFGHJK/);
    await expect(page.getByTestId('play-top-bar')).toBeVisible();

    // Mark the mounted table DOM node so we can assert it never unmounts/remounts on Back.
    await page.evaluate(() => {
      const topBar = document.querySelector('[data-testid="play-top-bar"]');
      if (topBar instanceof HTMLElement) topBar.dataset.e2eTableInstance = 'original';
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
      page.locator('[data-testid="play-top-bar"][data-e2e-table-instance="original"]'),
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

    // A single Back press from /multiplayer should return straight to the main menu (no duplicate /multiplayer entry).
    await page.getByRole('button', { name: /Back to Lobby/i }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test('creating and leaving an online room returns to main menu in a single back press', async ({
    page,
  }) => {
    const roomCode = 'MNPQRSTVWX';
    const baseStore = createInitialProfileStore();
    const profile = createProfileFromGoogleIdentity({
      sub: 'e2e-room-leave-user',
      name: 'Room Host',
      email: 'roomhost@example.com',
      verified: true,
    });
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
      allowBlitz: false,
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
      if (p.endsWith('/auth/session')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ authenticated: false }) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });

    await page.goto('/');
    await page.getByRole('button', { name: /Play Online/i }).click();
    await expect(page).toHaveURL(/\/multiplayer/);

    await page.getByRole('button', { name: /Create Table/i }).click();
    await expect(page).toHaveURL(/\/room\?code=MNPQRSTVWX/);

    // Leave table via "Leave Table" button -> /multiplayer
    await page.getByText('Leave Table').click();
    await expect(page).toHaveURL(/\/multiplayer/);

    // Single click on "← Lobby" returns straight to main menu (/).
    await page.getByRole('button', { name: /Back to Lobby/i }).click();
    await expect(page).toHaveURL(/\/$/);

    // Repeat with browser Back button to verify browser history stack has no duplicate /multiplayer entry.
    await page.getByRole('button', { name: /Play Online/i }).click();
    await expect(page).toHaveURL(/\/multiplayer/);

    await page.getByRole('button', { name: /Create Table/i }).click();
    await expect(page).toHaveURL(/\/room\?code=MNPQRSTVWX/);

    await page.getByRole('button', { name: /Back to Tables/i }).click();
    await expect(page).toHaveURL(/\/multiplayer/);

    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
  });

  test('hides bot personalities at the table, removes fine-tune UI, and uses alternate names for duplicate bots', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/settings');

    // No Fine-Tune customization section or sliders
    await expect(page.getByText(/Fine-Tune/i)).toHaveCount(0);
    await expect(page.getByText(/Risk Appetite/i)).toHaveCount(0);
    await expect(page.getByText(/Go-Alone Tendency/i)).toHaveCount(0);

    // Assign Otto Krueger to Seat 2 and Seat 3 (default has Otto in Seat 4 too -> Otto, Oskar, Ernst)
    await page.getByText('SEAT 2', { exact: true }).click();
    await page.getByText('Otto Krueger').click();
    await page.getByText('SEAT 3', { exact: true }).click();
    await page.getByText('Otto Krueger').click();

    await expect(page.getByText('Otto (1)')).toHaveCount(0);
    await expect(page.getByText('Otto (2)')).toHaveCount(0);
    await expect(page.getByText('Oskar', { exact: true }).first()).toBeVisible();

    // Launch Solo vs. Bots and verify names & hidden personality labels
    await page.goto('/play?mode=solo-bots');
    await expect(page.getByTestId('play-top-bar')).toBeVisible();
    await expect(page.getByText('Otto', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Oskar', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Otto (1)')).toHaveCount(0);
    await expect(page.getByText('Otto (2)')).toHaveCount(0);
    await expect(page.getByText('Mauerer', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Balanced', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Aggressive', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Schmearer', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Trump Boss', { exact: true })).toHaveCount(0);
  });
});

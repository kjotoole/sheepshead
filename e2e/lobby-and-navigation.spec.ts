import { expect, test } from './fixtures';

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
    await expect(page.getByText(/Adaptive Expert Online Bots/i).first()).toBeVisible();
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
});

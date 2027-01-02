import { expect, test } from './fixtures';

const KEYCLOAK_USER = process.env.TEST_KEYCLOAK_USERNAME || 'bob';
const KEYCLOAK_PASS = process.env.TEST_KEYCLOAK_PASSWORD || 'sheepshead-test-pass';

test.describe('Auth.js + Keycloak E2E authentication flow', () => {
  test('opens AuthSheetModal with unaltered Google & Apple buttons, signs in via Keycloak, persists session, updates profile, creates online room, and signs out', async ({
    page,
    request,
  }) => {
    const cfgResp = await request.get('/api/auth/config');
    expect(cfgResp.status()).toBe(200);
    const cfg = (await cfgResp.json()) as {
      authEngine?: string;
      providers?: { keycloak?: boolean };
    };
    expect(cfg.authEngine).toBe('authjs');
    test.skip(!cfg.providers?.keycloak, 'Keycloak test provider is disabled in this environment');

    // 1. Open Lobby as Guest & launch the sleek AuthSheetModal
    await page.goto('/');
    const loginBtn = page.getByTestId('lobby-login-btn');
    await expect(loginBtn).toBeVisible();
    await loginBtn.click();

    const sheet = page.getByTestId('auth-sheet-modal');
    await expect(sheet).toBeVisible();
    await expect(sheet.getByText('Log in or sign up')).toBeVisible();
    await expect(sheet.getByTestId('auth-provider-google')).toBeVisible();
    await expect(sheet.getByTestId('auth-provider-apple')).toBeVisible();
    await expect(sheet.getByTestId('auth-provider-keycloak')).toBeVisible();

    // 2. Initiate Auth.js Keycloak OIDC flow inside a same-origin popup
    const historyLengthBefore = await page.evaluate(() => window.history.length);
    const popupPromise = page.waitForEvent('popup');
    await sheet.getByTestId('auth-provider-keycloak').click();
    const popup = await popupPromise;
    await popup.waitForURL(/\/realms\/.*\/protocol\/openid-connect\/auth/, { timeout: 15_000 });

    // 3. Submit Keycloak login form inside popup using official Auth.js guide selectors
    await popup.locator('#username').fill(KEYCLOAK_USER);
    await popup.locator('#password').fill(KEYCLOAK_PASS);
    await popup.locator('#kc-login').click();

    // 4. Verify popup closes automatically and main page authenticates without ever leaving the app
    await expect.poll(() => popup.isClosed(), { timeout: 15_000 }).toBe(true);
    await expect(page).not.toHaveURL(/\/realms\//, { timeout: 15_000 });
    await page.waitForFunction(async () => {
      const r = await fetch('/api/auth/me', { credentials: 'include' });
      const data = await r.json();
      return data?.authenticated === true;
    });
    await expect(sheet).toBeHidden({ timeout: 10_000 });

    // Popup sign-in must NOT pollute the main window's history stack with the IdP page
    const historyLengthAfter = await page.evaluate(() => window.history.length);
    expect(historyLengthAfter).toBe(historyLengthBefore);

    const sessionData = await page.evaluate(async () => {
      const r = await fetch('/api/auth/session', { credentials: 'include' });
      return r.json();
    });
    expect(sessionData?.user?.email).toBe('bob@sheepshead.test');

    // 5. Session persists across reload
    await page.reload();
    await expect(page.getByTestId('lobby-login-btn')).toHaveCount(0);

    // 6. Profile page displays KEYCLOAK VERIFIED and syncs name changes
    await page.goto('/profile');
    await expect(page.getByText('KEYCLOAK VERIFIED')).toBeVisible();
    const nameInput = page.locator('#profile-display-name');
    await expect(nameInput).toBeVisible();
    await nameInput.fill('BobCheesehead');
    await nameInput.blur();
    await page.waitForFunction(async () => {
      const r = await fetch('/api/profile', { credentials: 'include' });
      const data = await r.json();
      return data?.profile?.displayName === 'BobCheesehead';
    });

    // 7. Create a private online table while signed in via Auth.js
    await page.goto('/multiplayer');
    await expect(page.getByRole('button', { name: /Create Table/i })).toBeVisible();
    await page.getByRole('button', { name: /Create Table/i }).click();
    await expect(page).toHaveURL(/\/room\?code=/, { timeout: 15_000 });

    // 8. Sign out and verify Auth.js session is revoked
    await page.goto('/profile');
    await page.getByRole('button', { name: /Sign out and switch to Guest/i }).click();
    await page.waitForFunction(async () => {
      const r = await fetch('/api/auth/session', { credentials: 'include' });
      const data = await r.json();
      return data === null;
    });
    const profileAfterLogout = await page.request.get('/api/profile');
    expect(profileAfterLogout.status()).toBe(401);
    await expect(page.getByText('Remembered Profiles on This Device')).toHaveCount(0);
    const leakedEmailInStorage = await page.evaluate(() => {
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        const v = k ? window.localStorage.getItem(k) : null;
        if (v && v.includes('bob@sheepshead.test')) return true;
      }
      return false;
    });
    expect(leakedEmailInStorage).toBe(false);
  });

  test('popup-blocked redirect fallback guards browser Back from returning to IdP', async ({
    page,
    request,
  }) => {
    const cfgResp = await request.get('/api/auth/config');
    const cfg = (await cfgResp.json()) as { providers?: { keycloak?: boolean } };
    test.skip(!cfg.providers?.keycloak, 'Keycloak test provider is disabled in this environment');

    // Simulate iOS standalone / popup-blocked browser so top-level redirect fallback runs
    await page.addInitScript(() => {
      window.open = () => null;
    });

    await page.goto('/profile');
    await expect(page.getByTestId('profile-provider-keycloak')).toBeVisible();
    await page.getByTestId('profile-provider-keycloak').click();
    await page.waitForURL(/\/realms\/.*\/protocol\/openid-connect\/auth/, { timeout: 15_000 });

    await page.locator('#username').fill(KEYCLOAK_USER);
    await page.locator('#password').fill(KEYCLOAK_PASS);
    await page.locator('#kc-login').click();

    await expect(page).not.toHaveURL(/\/realms\//, { timeout: 15_000 });
    await expect(page).not.toHaveURL(/authReturn=/);
    await page.waitForFunction(async () => {
      const r = await fetch('/api/auth/me', { credentials: 'include' });
      const data = await r.json();
      return data?.authenticated === true;
    });
    await expect(page.getByText('KEYCLOAK VERIFIED')).toBeVisible();

    // Pressing Back from /profile after redirect sign-in must land on Lobby ('/'), never IdP
    await page.goBack();
    await expect(page).not.toHaveURL(/\/realms\//);
    await expect(page).toHaveURL(/\/$/);
  });

  test('Firefox Mobile PWA uses in-place redirect (never window.open / /auth/callback) and guards Back across replaceRoute and deep navigation', async ({
    browser,
    request,
  }, testInfo) => {
    const cfgResp = await request.get('/api/auth/config');
    const cfg = (await cfgResp.json()) as { providers?: { keycloak?: boolean } };
    test.skip(!cfg.providers?.keycloak, 'Keycloak test provider is disabled in this environment');

    const baseURL = testInfo.project.use.baseURL || 'http://127.0.0.1:4173';
    const context = await browser.newContext({
      baseURL,
      viewport: { width: 384, height: 735 },
      userAgent: 'Mozilla/5.0 (Android 15; Mobile; rv:149.0) Gecko/149.0 Firefox/149.0',
      hasTouch: true,
      isMobile: testInfo.project.name !== 'firefox',
    });
    const page = await context.newPage();

    try {
      await page.addInitScript(() => {
        (window as unknown as { __windowOpenCalls: number }).__windowOpenCalls = 0;
        const origOpen = window.open.bind(window);
        window.open = ((...args: Parameters<typeof window.open>) => {
          (window as unknown as { __windowOpenCalls: number }).__windowOpenCalls += 1;
          return origOpen(...args);
        }) as typeof window.open;
        const origMatchMedia = window.matchMedia.bind(window);
        window.matchMedia = ((query: string) => {
          if (query === '(display-mode: standalone)') {
            return {
              matches: true,
              media: query,
              onchange: null,
              addListener() {},
              removeListener() {},
              addEventListener() {},
              removeEventListener() {},
              dispatchEvent: () => false,
            } as MediaQueryList;
          }
          return origMatchMedia(query);
        }) as typeof window.matchMedia;
      });

      await page.goto('/profile');
      await expect(page.getByTestId('profile-provider-keycloak')).toBeVisible();
      await page.getByTestId('profile-provider-keycloak').click();

      // Must navigate in-place to Keycloak — NEVER open a popup/Custom Tab or /auth/callback
      await page.waitForURL(/\/realms\/.*\/protocol\/openid-connect\/auth/, { timeout: 15_000 });
      await page.locator('#username').fill(KEYCLOAK_USER);
      await page.locator('#password').fill(KEYCLOAK_PASS);
      await page.locator('#kc-login').click();

      await expect(page).not.toHaveURL(/\/realms\//, { timeout: 15_000 });
      await expect(page).not.toHaveURL(/\/auth\/callback/);
      await expect(page).not.toHaveURL(/authReturn=/);
      await expect(page.getByText('KEYCLOAK VERIFIED')).toBeVisible({ timeout: 15_000 });
      const openCalls = await page.evaluate(
        () => (window as unknown as { __windowOpenCalls: number }).__windowOpenCalls,
      );
      expect(openCalls).toBe(0);

      // (a) Immediate 0-tap Back from /profile lands on Lobby ('/'), never IdP
      await page.goBack();
      await expect(page).not.toHaveURL(/\/realms\//);
      await expect(page).toHaveURL(/\/$/);

      // (b) Second Back on Lobby stays on Lobby, never IdP
      await page.goBack();
      await expect(page).not.toHaveURL(/\/realms\//);
      await expect(page).toHaveURL(/\/$/);

      // (c) In-app nav (/ -> /settings [push] -> /training [replace]) pops to /, then stops at /
      await page.getByTestId('home-bottom-nav').getByTestId('bottom-nav-tab-settings').click();
      await expect(page).toHaveURL(/\/settings/);
      await page.getByTestId('primary-bottom-nav').getByTestId('bottom-nav-tab-learn').click();
      await expect(page).toHaveURL(/\/training/);

      await page.goBack();
      await expect(page).not.toHaveURL(/\/realms\//);
      await expect(page).toHaveURL(/\/$/);
      await page.goBack();
      await expect(page).not.toHaveURL(/\/realms\//);
      await expect(page).toHaveURL(/\/$/);

      // (d) In-app Back button on /profile (replaceRoute('/')) preserves floor guard
      await page.goto('/profile');
      await expect(page.getByText('KEYCLOAK VERIFIED')).toBeVisible({ timeout: 15_000 });
      await page.getByRole('button', { name: 'Back to Lobby' }).click();
      await expect(page).toHaveURL(/\/$/);
      await page.goBack();
      await expect(page).not.toHaveURL(/\/realms\//);
      await expect(page).toHaveURL(/\/$/);
    } finally {
      await context.close();
    }
  });

  test('secondary user can delete their account permanently across Auth.js and game tables', async ({
    page,
    request,
  }) => {
    const cfgResp = await request.get('/api/auth/config');
    const cfg = (await cfgResp.json()) as { providers?: { keycloak?: boolean } };
    test.skip(!cfg.providers?.keycloak, 'Keycloak test provider is disabled in this environment');

    await page.goto('/profile');
    await expect(page.getByTestId('profile-provider-keycloak')).toBeVisible();
    const popupPromise = page.waitForEvent('popup');
    await page.getByTestId('profile-provider-keycloak').click();
    const popup = await popupPromise;
    await popup.waitForURL(/\/realms\/.*\/protocol\/openid-connect\/auth/, { timeout: 15_000 });

    await popup.locator('#username').fill('alice');
    await popup.locator('#password').fill('sheepshead-test-pass');
    await popup.locator('#kc-login').click();

    await expect.poll(() => popup.isClosed(), { timeout: 15_000 }).toBe(true);
    await page.waitForFunction(async () => {
      const r = await fetch('/api/auth/me', { credentials: 'include' });
      const data = await r.json();
      return data?.authenticated === true;
    });

    await page.goto('/profile');
    await expect(page.getByText('KEYCLOAK VERIFIED')).toBeVisible();
    await page.getByRole('button', { name: /Delete Account/i }).click();
    await page.getByRole('button', { name: /Delete Forever/i }).click();

    await page.waitForFunction(async () => {
      const r = await fetch('/api/auth/me', { credentials: 'include' });
      const data = await r.json();
      return data?.authenticated === false;
    });
    const statusAfterDelete = await page.request.get('/api/profile');
    expect(statusAfterDelete.status()).toBe(401);
  });
});

test.describe('Web popup OAuth start URL regression', () => {
  test('Google and Apple sign-in open /api/auth/web-start directly instead of about:blank', async ({
    page,
    request,
  }) => {
    const cfgResp = await request.get('/api/auth/config');
    expect(cfgResp.status()).toBe(200);
    const cfg = (await cfgResp.json()) as {
      providers?: { google?: boolean; apple?: boolean; keycloak?: boolean };
    };
    test.skip(
      !cfg.providers?.google && !cfg.providers?.apple && !cfg.providers?.keycloak,
      'No OAuth provider configured in this environment',
    );

    await page.addInitScript(() => {
      const openedUrls: string[] = [];
      (window as unknown as { __openedAuthUrls: string[] }).__openedAuthUrls = openedUrls;
      window.open = ((url?: string | URL) => {
        openedUrls.push(String(url ?? ''));
        const fakePopup = {
          closed: false,
          close() {
            fakePopup.closed = true;
          },
          location: { replace() {} },
        };
        return fakePopup as unknown as Window;
      }) as typeof window.open;
    });

    await page.goto('/profile');

    const providersToCheck: { key: 'google' | 'apple' | 'keycloak'; testId: string }[] = [];
    if (cfg.providers?.google) {
      providersToCheck.push({ key: 'google', testId: 'profile-provider-google' });
    }
    if (cfg.providers?.apple) {
      providersToCheck.push({ key: 'apple', testId: 'profile-provider-apple' });
    }
    if (cfg.providers?.keycloak) {
      providersToCheck.push({ key: 'keycloak', testId: 'profile-provider-keycloak' });
    }

    for (const provider of providersToCheck) {
      await page.reload();
      await expect(page.getByTestId(provider.testId)).toBeVisible();
      await page.getByTestId(provider.testId).click();

      await page.waitForFunction(
        () => ((window as unknown as { __openedAuthUrls?: string[] }).__openedAuthUrls?.length ?? 0) > 0,
      );
      const openedUrls = await page.evaluate(
        () => (window as unknown as { __openedAuthUrls: string[] }).__openedAuthUrls,
      );
      expect(openedUrls.length).toBeGreaterThan(0);
      const startUrl = openedUrls[0];
      expect(startUrl).not.toBe('');
      expect(startUrl.toLowerCase()).not.toBe('about:blank');
      expect(startUrl).toContain(`/api/auth/web-start?provider=${provider.key}`);

      if (provider.key === 'keycloak') {
        const startResp = await page.request.get(startUrl, { maxRedirects: 0 });
        expect(startResp.status()).toBe(302);
        expect(startResp.headers()['cross-origin-opener-policy']).toBe('same-origin-allow-popups');
        expect(startResp.headers().location).toMatch(/\/realms\/.*\/protocol\/openid-connect\/auth/);
      }
    }
  });
});

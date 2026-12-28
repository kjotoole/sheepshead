import { HtmlValidate } from 'html-validate';
import stylelint from 'stylelint';
import { expect, test } from './fixtures';

const STYLELINT_CONFIG = '.stylelintrc.json';

const RUNTIME_HTML_VALIDATE = new HtmlValidate({
  extends: ['html-validate:recommended', 'html-validate:document'],
  rules: {
    'doctype-style': 'off',
    'void-style': 'off',
    'no-trailing-whitespace': 'off',
    'require-sri': ['error', { target: 'crossorigin' }],
    'no-inline-style': 'off',
    'attribute-empty-style': 'off',
    'attribute-boolean-style': 'off',
    'prefer-native-element': 'off',
    'no-redundant-role': 'off',
    'element-permitted-content': 'off',
    'no-implicit-input-type': 'off',
  },
});

const RNW_STYLELINT_CONFIG = {
  rules: {
    'color-no-invalid-hex': true,
    'unit-no-unknown': true,
    'function-calc-no-unspaced-operator': true,
    'function-linear-gradient-no-nonstandard-direction': true,
  },
};

const DESKTOP_ROUTES = [
  '/',
  '/settings',
  '/training',
  '/multiplayer',
  '/profile',
  '/play?mode=solo-bots',
  '/join?code=INVALID',
];

const MOBILE_ROUTES = ['/', '/settings', '/play?mode=solo-bots'];

async function validateCurrentPageMarkup(
  page: import('@playwright/test').Page,
  label: string,
  route: string,
) {
  await page.goto(route, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('header, [role="banner"], [role="main"]', { timeout: 15_000 });
  await page.waitForTimeout(250);

  const snapshot = await page.evaluate(() => ({
    html: '<!doctype html>\n' + document.documentElement.outerHTML,
    styles: Array.from(document.querySelectorAll('style')).map((el, idx) => ({
      id: el.id || `inline-style-${idx}`,
      css: el.textContent || '',
    })),
  }));

  const htmlReport = await RUNTIME_HTML_VALIDATE.validateString(snapshot.html, `${label}.html`);
  const htmlErrors = htmlReport.results
    .flatMap((r) => r.messages)
    .filter((m) => m.severity === 2)
    .map((m) => `[${m.ruleId}] ${m.line}:${m.column} ${m.message}`);

  expect(htmlErrors, `Runtime HTML validation errors on ${label} (${route}):\n${htmlErrors.join('\n')}`).toEqual([]);

  const cssErrors: string[] = [];
  for (const style of snapshot.styles) {
    if (!style.css.trim()) continue;
    const isRnw = style.id === 'react-native-stylesheet';
    const res = await stylelint.lint(
      isRnw
        ? { code: style.css, codeFilename: `${label}-${style.id}.css`, config: RNW_STYLELINT_CONFIG }
        : { code: style.css, codeFilename: `${label}-${style.id}.css`, configFile: STYLELINT_CONFIG },
    );
    for (const r of res.results) {
      for (const w of r.warnings) {
        if (w.severity === 'error') {
          cssErrors.push(`${style.id}:${w.line}:${w.column} [${w.rule}] ${w.text}`);
        }
      }
    }
  }

  expect(cssErrors, `Runtime CSS validation errors on ${label} (${route}):\n${cssErrors.join('\n')}`).toEqual([]);
}

test.describe('Runtime HTML & CSS Validation', () => {
  test('desktop routes render valid HTML and CSS', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    for (const route of DESKTOP_ROUTES) {
      await validateCurrentPageMarkup(page, `desktop-${route}`, route);
    }
  });

  test('mobile routes render valid HTML and CSS', async ({ page }) => {
    await page.setViewportSize({ width: 384, height: 735 });
    for (const route of MOBILE_ROUTES) {
      await validateCurrentPageMarkup(page, `mobile-${route}`, route);
    }
  });
});

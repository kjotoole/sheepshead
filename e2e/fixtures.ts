import { test as base, expect } from '@playwright/test';
import { applyE2EMutant } from './mutants';

export interface E2EFixtures {
  consoleErrors: string[];
  pageErrors: string[];
}

function isIgnorableConsoleError(text: string): boolean {
  // Ignore benign external avatar/font network errors when offline or blocked, never ignore app errors.
  return (
    text.includes('favicon.ico') ||
    text.includes('status of 404 (Not Found)') && text.includes('favicon')
  );
}

export const test = base.extend<E2EFixtures>({
  consoleErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          const text = msg.text();
          if (!isIgnorableConsoleError(text)) {
            errors.push(text);
          }
        }
      });
      await use(errors);
      expect(errors, `Unexpected console.error messages:\n${errors.join('\n')}`).toEqual([]);
    },
    { auto: true },
  ],

  pageErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (err) => {
        errors.push(err.message || String(err));
      });
      await use(errors);
      expect(errors, `Unexpected uncaught page errors:\n${errors.join('\n')}`).toEqual([]);
    },
    { auto: true },
  ],

  page: async ({ page }, use) => {
    await applyE2EMutant(page, process.env.E2E_MUTANT);
    await use(page);
  },
});

export { expect };

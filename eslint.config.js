// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: [
      'dist/*',
      '.test-dist/*',
      '.server-dist/*',
      '.android-export-check/*',
      '.ios-export-check/*',
      '.stryker-tmp/*',
      '.playwright-tmp/*',
      'playwright-report/*',
      'test-results/*',
      'reports/*',
    ],
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/__tests__/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'CallExpression[callee.property.name=/^(toSorted|toReversed|toSpliced|findLast|findLastIndex|groupBy|fromAsync|withResolvers)$/]',
          message:
            'Avoid ES2023+ methods unsupported on Android Hermes (use [...arr].sort(), [...arr].reverse(), manual loops, etc.).',
        },
        {
          selector: 'CallExpression[callee.name="structuredClone"]',
          message:
            'Avoid structuredClone in app code — not supported on older Android Hermes runtimes.',
        },
      ],
    },
  },
  {
    files: ['scripts/**/*.mjs', 'server/**/*.mjs'],
    languageOptions: {
      globals: {
        Buffer: 'readonly',
        console: 'readonly',
        fetch: 'readonly',
        performance: 'readonly',
        process: 'readonly',
        URL: 'readonly',
      },
    },
  },
  {
    files: ['e2e/**/*.ts', 'playwright.config.ts', 'perf/**/*.ts', 'playwright.perf.config.ts'],
    rules: {
      'react-hooks/rules-of-hooks': 'off',
    },
    languageOptions: {
      globals: {
        console: 'readonly',
        document: 'readonly',
        fetch: 'readonly',
        performance: 'readonly',
        process: 'readonly',
        setInterval: 'readonly',
        setTimeout: 'readonly',
        window: 'readonly',
        MutationObserver: 'readonly',
        PerformanceObserver: 'readonly',
      },
    },
  },
  {
    files: ['perf/**/*.mjs'],
    languageOptions: {
      globals: {
        Buffer: 'readonly',
        console: 'readonly',
        fetch: 'readonly',
        performance: 'readonly',
        process: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        URL: 'readonly',
      },
    },
  },
]);

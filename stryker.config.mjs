/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  packageManager: 'npm',
  testRunner: 'command',
  commandRunner: {
    command: 'npm run test:mutation-target',
  },
  mutate: [
    'src/engine/online.ts',
    'server/roomService.mjs',
    'server/webSecurity.mjs',
    'src/utils/webA11y.ts',
  ],
  reporters: ['clear-text', 'progress', 'json'],
  jsonReporter: {
    fileName: 'reports/mutation/mutation.json',
  },
  coverageAnalysis: 'off',
  concurrency: 2,
  timeoutMS: 30_000,
  thresholds: {
    high: 80,
    low: 60,
    break: null,
  },
};

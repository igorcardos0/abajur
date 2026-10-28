import { browser } from '@escritorio/config/eslint';

export default [
  ...browser(import.meta.dirname),
  {
    // Electron main process of the measurement windows (test/electron/main.mjs) runs in Node.
    files: ['test/**/*.mjs'],
    languageOptions: { globals: { process: 'readonly' } },
  },
];

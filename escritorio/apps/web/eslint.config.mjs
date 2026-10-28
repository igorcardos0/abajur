import { next } from '@escritorio/config/eslint';

const config = [
  ...next(import.meta.dirname),
  {
    // Trust boundary (SEC-009, pedido P2 da O1-BE-02a): only the scene store (events from the IPC, already masked by the
    // main) and the fixture adapter may mark an event as redacted. Anywhere else, an unmasked event must not reach the
    // reducer or the metrics.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/lib/scene/store.ts', 'src/lib/fixtures/**', 'src/**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@escritorio/core/trusted',
              message: 'Só src/lib/scene/store.ts e src/lib/fixtures/** marcam eventos como mascarados (SEC-009).',
            },
          ],
        },
      ],
    },
  },
];

export default config;

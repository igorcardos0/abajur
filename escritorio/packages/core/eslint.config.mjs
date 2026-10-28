import { node } from '@escritorio/config/eslint';

export default [
  ...node(import.meta.dirname),
  {
    // SEC-009: production code of core never trusts an event by hand; only the redact engine marks events, and the
    // trust boundary (src/redacted.ts) is for the store/IPC/fixtures callers outside the package and for tests.
    files: ['src/**/*.ts'],
    ignores: [
      'src/**/*.test.ts',
      'src/**/*.bench.ts',
      'src/**/test-utils/**',
      'src/ports.ts',
      'src/redacted.ts',
      'src/trusted.ts',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'CallExpression[callee.name=/^(assumeRedacted|trustRedacted|markRedacted)$/]',
          message:
            'SEC-009: só o redact (src/redact/index.ts) marca eventos; não confie em evento à mão no core.',
        },
        {
          selector: "TSAsExpression > TSTypeReference[typeName.name='RedactedEvent']",
          message: 'SEC-009: um cast não verifica o evento; use redactNormalizedEvent.',
        },
      ],
    },
  },
  {
    files: ['src/redact/index.ts'],
    rules: { 'no-restricted-syntax': 'off' },
  },
];

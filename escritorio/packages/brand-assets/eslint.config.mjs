import { node } from '@escritorio/config/eslint';

// The package code in src/ is consumed by the renderer and the office engine: pure TypeScript, no Node APIs,
// no DOM and no runtime dependencies (tests are exempt: they read the files on disk).
const PURE_SOURCES = {
  files: ['src/**/*.ts'],
  ignores: ['src/**/*.test.ts'],
  rules: {
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          { group: ['node:*'], message: 'src/ must not use Node APIs (pure compositor).' },
          {
            group: [
              'fs',
              'path',
              'os',
              'url',
              'child_process',
              'crypto',
              'buffer',
              'stream',
              'util',
            ],
            message: 'src/ must not use Node APIs (pure compositor).',
          },
          {
            group: ['pngjs', '@resvg/*', 'svgo', 'ajv', 'ajv/*', 'prettier', 'vitest'],
            message: 'src/ has no runtime dependencies: tooling belongs in scripts/.',
          },
        ],
      },
    ],
    'no-restricted-globals': [
      'error',
      { name: 'process', message: 'src/ is pure: no Node globals.' },
      { name: 'Buffer', message: 'src/ is pure: no Node globals.' },
      { name: 'window', message: 'src/ is pure: no DOM.' },
      { name: 'document', message: 'src/ is pure: no DOM.' },
    ],
  },
};

export default [...node(import.meta.dirname), PURE_SOURCES];

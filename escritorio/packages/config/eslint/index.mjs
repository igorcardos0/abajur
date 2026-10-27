// Shared ESLint flat config presets for the Escritorio monorepo.
// Each package calls one preset with its own directory so typed linting (projectService) finds its tsconfig:
//   import { node } from '@escritorio/config/eslint';
//   export default node(import.meta.dirname);
import js from '@eslint/js';
import nextCoreWebVitals from 'eslint-config-next/core-web-vitals';
import nextTypescript from 'eslint-config-next/typescript';
import prettier from 'eslint-config-prettier/flat';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const IGNORES = globalIgnores([
  '**/node_modules/',
  '**/dist/',
  '**/out/',
  '**/release/',
  '**/.next/',
  '**/.turbo/',
  '**/coverage/',
  '**/next-env.d.ts',
]);

/**
 * TypeScript rules shared by every preset (type-aware).
 * @param {string} rootDir Absolute directory of the package (use `import.meta.dirname`).
 */
function typescriptLayer(rootDir) {
  return [
    js.configs.recommended,
    tseslint.configs.strictTypeChecked,
    tseslint.configs.stylisticTypeChecked,
    {
      languageOptions: {
        parserOptions: {
          projectService: true,
          tsconfigRootDir: rootDir,
        },
      },
      linterOptions: {
        reportUnusedDisableDirectives: 'error',
      },
      rules: {
        '@typescript-eslint/consistent-type-imports': [
          'error',
          { fixStyle: 'inline-type-imports' },
        ],
        '@typescript-eslint/no-import-type-side-effects': 'error',
        '@typescript-eslint/no-unused-vars': [
          'error',
          { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
        ],
        eqeqeq: ['error', 'always', { null: 'ignore' }],
        'no-console': ['error', { allow: ['warn', 'error'] }],
      },
    },
    {
      // Plain JavaScript config files are not part of any tsconfig: lint them without type information.
      files: ['**/*.{js,mjs,cjs}'],
      extends: [tseslint.configs.disableTypeChecked],
    },
  ];
}

/**
 * Base preset: TypeScript strict + type-aware rules, no environment globals.
 * @param {string} rootDir Absolute directory of the package (use `import.meta.dirname`).
 */
export function base(rootDir) {
  return defineConfig(IGNORES, ...typescriptLayer(rootDir), prettier);
}

/**
 * Node preset: base + Node.js globals (Electron main process, hooks, db, domain, config files).
 * @param {string} rootDir Absolute directory of the package (use `import.meta.dirname`).
 */
export function node(rootDir) {
  return defineConfig(
    IGNORES,
    ...typescriptLayer(rootDir),
    { languageOptions: { globals: { ...globals.node } } },
    prettier,
  );
}

/**
 * Browser preset: base + browser globals (code that runs in the renderer without Next.js).
 * @param {string} rootDir Absolute directory of the package (use `import.meta.dirname`).
 */
export function browser(rootDir) {
  return defineConfig(
    IGNORES,
    ...typescriptLayer(rootDir),
    { languageOptions: { globals: { ...globals.browser } } },
    prettier,
  );
}

/**
 * Next.js preset: eslint-config-next (core-web-vitals + typescript) + base + browser globals.
 * @param {string} rootDir Absolute directory of the Next.js app (use `import.meta.dirname`).
 */
export function next(rootDir) {
  return defineConfig(
    IGNORES,
    ...nextCoreWebVitals,
    ...nextTypescript,
    ...typescriptLayer(rootDir),
    {
      languageOptions: { globals: { ...globals.browser } },
      settings: { next: { rootDir } },
    },
    {
      // Config files of the app run in Node.
      files: ['*.config.{ts,mjs,js}'],
      languageOptions: { globals: { ...globals.node } },
    },
    prettier,
  );
}

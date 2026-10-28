// SEC-044 (renderer half): importing `assumeRedacted` from the core is a lint error everywhere in apps/web, and `trustRedacted`
// stays confined to the scene store, the fixtures and the tests (SEC-009). It runs the blocks of eslint.trust-boundary.mjs, the
// same ones eslint.config.mjs uses, on snippets (the type-aware setup of the whole config takes about a minute).
import path from 'node:path';

import { Linter } from 'eslint';
import { describe, expect, it } from 'vitest';

import { trustBoundary } from '../../eslint.trust-boundary.mjs';

const WEB = path.resolve(import.meta.dirname, '..', '..');
const linter = new Linter({ cwd: WEB, configType: 'flat' });

function restrictedImports(code: string, filename: string): string[] {
  return linter
    .verify(code, trustBoundary as unknown as Linter.Config[], { filename })
    .filter((message) => message.ruleId === 'no-restricted-imports')
    .map((message) => message.message);
}

/** Every message of the boundary (static imports and the `import()`/`require` doors); a parse error counts too. */
function boundaryMessages(code: string, filename: string): string[] {
  return linter
    .verify(code, trustBoundary as unknown as Linter.Config[], { filename })
    .filter(
      (m) =>
        m.ruleId === 'no-restricted-imports' ||
        m.ruleId === 'no-restricted-syntax' ||
        m.fatal === true,
    )
    .map((m) => m.message);
}

const ASSUME =
  "import { assumeRedacted } from '@escritorio/core';\nexport const x = assumeRedacted;\n";
const TRUST =
  "import { trustRedacted } from '@escritorio/core/trusted';\nexport const x = trustRedacted;\n";

describe('trust boundary of masked events (lint)', () => {
  it('refuses assumeRedacted in a component, in the scene store, in the fixtures and in a test', () => {
    for (const file of [
      'src/components/untrusted/plain-text.tsx',
      'src/lib/scene/store.ts',
      'src/lib/fixtures/world.ts',
      'src/lib/scene/store.test.ts',
    ]) {
      const messages = restrictedImports(ASSUME, file);
      expect(messages, file).toHaveLength(1);
      expect(messages[0], file).toContain('assumeRedacted');
    }
  });

  it('allows other imports of the core entry point', () => {
    const code =
      "import { AGENT_STATUSES } from '@escritorio/core';\nexport const x = AGENT_STATUSES;\n";
    expect(restrictedImports(code, 'src/components/untrusted/plain-text.tsx')).toEqual([]);
  });

  // SEC-056: the doors around the named imports (cases 8 to 12 of sec044-lint-variants.txt of the security review).
  it('refuses a dynamic import() or a require of the trusted subpath in a component, and allows it in the store', () => {
    const dynamicImport = "export const x = () => import('@escritorio/core/trusted');\n";
    const required = "export const x = require('@escritorio/core/trusted');\n";
    for (const code of [dynamicImport, required]) {
      expect(boundaryMessages(code, 'src/components/untrusted/plain-text.tsx'), code).toHaveLength(
        1,
      );
      expect(boundaryMessages(code, 'src/lib/scene/store.ts'), code).toEqual([]);
    }
  });

  it('refuses any path into the source of the core, everywhere (deep subpath and relative paths)', () => {
    for (const specifier of [
      '@escritorio/core/src/trusted.ts',
      '../../../../packages/core/src/trusted.ts',
      '../../../../packages/core/src/redacted.ts',
    ]) {
      const named = `import { markRedacted } from '${specifier}';\nexport const x = markRedacted;\n`;
      const dynamic = `export const x = () => import('${specifier}');\n`;
      for (const file of [
        'src/components/untrusted/plain-text.tsx',
        'src/lib/scene/store.ts',
        'src/lib/scene/store.test.ts',
      ]) {
        expect(boundaryMessages(named, file), `${specifier} in ${file}`).toHaveLength(1);
        expect(boundaryMessages(dynamic, file), `import() ${specifier} in ${file}`).toHaveLength(1);
      }
    }
    // The package entry points stay allowed, statically and dynamically.
    const fine =
      "export const x = () => import('@escritorio/core/redact');\nimport { AGENT_STATUSES } from '@escritorio/core';\nexport const y = AGENT_STATUSES;\n";
    expect(boundaryMessages(fine, 'src/components/untrusted/plain-text.tsx')).toEqual([]);
  });

  it('keeps trustRedacted to the scene store, the fixtures and the tests', () => {
    expect(restrictedImports(TRUST, 'src/components/untrusted/plain-text.tsx')).toHaveLength(1);
    expect(restrictedImports(TRUST, 'src/lib/scene/store.ts')).toEqual([]);
    expect(restrictedImports(TRUST, 'src/lib/fixtures/world.ts')).toEqual([]);
    expect(restrictedImports(TRUST, 'src/lib/scene/units.test.tsx')).toEqual([]);
  });
});

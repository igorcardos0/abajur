/**
 * Validates event fixtures against the contract and their expected aggregates.
 *
 *   node tests/fixtures/generator/validate.ts [files.jsonl...]
 *
 * Default: the three versioned fixtures of tests/fixtures/events. Each `<name>.jsonl` is checked against
 * `<name>.expected.json` next to it. Exit code 1 on any failure; messages show line and reason, never payloads.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkFixture } from './check.ts';
import type { FixtureSummary } from './summary.ts';

const EVENTS = fileURLToPath(new URL('../events/', import.meta.url));
const DEFAULT_FIXTURES = ['landing-pequena', 'produto-medio', 'com-erro-e-correcao'].map(
  (n) => `${EVENTS}${n}.jsonl`,
);

function main(): void {
  const files =
    process.argv.length > 2 ? process.argv.slice(2).map((f) => resolve(f)) : DEFAULT_FIXTURES;
  let failed = 0;
  for (const file of files) {
    const expectedPath = file.replace(/\.jsonl$/, '.expected.json');
    if (!existsSync(file) || !existsSync(expectedPath)) {
      process.stdout.write(`FALHOU ${file}: arquivo ou .expected.json ausente\n`);
      failed += 1;
      continue;
    }
    const expected = JSON.parse(readFileSync(expectedPath, 'utf8')) as FixtureSummary;
    const result = checkFixture(readFileSync(file, 'utf8'), expected);
    if (result.errors.length === 0) {
      process.stdout.write(
        `OK ${file}: ${String(result.events.length)} eventos válidos; agregados iguais ao esperado\n`,
      );
    } else {
      failed += 1;
      process.stdout.write(`FALHOU ${file}: ${String(result.errors.length)} problema(s)\n`);
      for (const e of result.errors) process.stdout.write(`  - ${e}\n`);
    }
  }
  process.exitCode = failed === 0 ? 0 : 1;
}

main();

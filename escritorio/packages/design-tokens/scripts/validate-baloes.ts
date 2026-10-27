// Validates docs/design/ux/baloes.json against docs/design/ux/baloes.schema.json (JSON Schema 2020-12, ajv strict)
// and prints the result. Exit code 1 when invalid. Used as evidence and by src/baloes.test.ts.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_DIR } from './lib/build-outputs.ts';
import { validateBaloes } from './lib/baloes-schema.ts';

const dataPath = join(REPO_DIR, 'docs', 'design', 'ux', 'baloes.json');
const result = validateBaloes(JSON.parse(readFileSync(dataPath, 'utf8')));
if (result.valid) {
  console.warn(
    `baloes.json válido (${String(result.rules)} regras, ${String(result.examples)} exemplos)`,
  );
} else {
  console.error('baloes.json inválido:');
  for (const error of result.errors) console.error(`  ${error}`);
  process.exitCode = 1;
}

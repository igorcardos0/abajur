// Validates every data file of the pixel-art kit (pixel/**/*.json) against pixel/schema.json with ajv (strict,
// JSON Schema 2020-12) and prints a Markdown table. Exits with code 1 on any error.
// Usage: node scripts/validate-pixel.ts

import { validateAll } from './lib/pixel-validate.ts';

const results = validateAll();
const rows = ['| Arquivo | $defs | Bytes | Resultado |', '|---|---|---:|---|'];
for (const r of results) {
  rows.push(
    `| pixel/${r.file} | ${r.def ?? '—'} | ${String(r.bytes)} | ${r.errors.length === 0 ? 'válido' : r.errors.join('; ')} |`,
  );
}
const bad = results.filter((r) => r.errors.length > 0).length;
process.stdout.write(`${rows.join('\n')}\n`);
process.stdout.write(
  `${String(results.length)} arquivos, ${String(results.length - bad)} válidos, ${String(bad)} com erro\n`,
);
process.stdout.write(bad === 0 ? 'OK\n' : 'FALHA\n');
if (bad > 0) process.exitCode = 1;

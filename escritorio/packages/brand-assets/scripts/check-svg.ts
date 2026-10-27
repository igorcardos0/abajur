// Verifies every SVG in logos/: viewBox "0 0 w h", no transform, no <text>, no editor metadata, no empty
// groups, crispEdges, integer coordinates and SVGO fixed point. Exits with code 1 on any problem.
// Usage: node scripts/check-svg.ts

import { checkSvg, EXPECTED_LOGOS, listLogoFiles } from './lib/svg-check.ts';

const files = listLogoFiles();
const rows = ['| Arquivo | viewBox | Bytes | Resultado |', '|---|---|---:|---|'];
let ok = true;
for (const file of files) {
  const r = checkSvg(file);
  if (r.problems.length > 0) ok = false;
  rows.push(
    `| ${file} | ${r.viewBox} | ${String(r.bytes)} | ${r.problems.length === 0 ? 'ok' : r.problems.join('; ')} |`,
  );
}
const missing = EXPECTED_LOGOS.filter((f) => !files.includes(f));
if (missing.length > 0) ok = false;
process.stdout.write(`${rows.join('\n')}\n`);
process.stdout.write(
  missing.length > 0
    ? `FALTAM: ${missing.join(', ')}\n`
    : `${String(files.length)} SVGs, todos esperados presentes\n`,
);
process.stdout.write(ok ? 'OK\n' : 'FALHA\n');
if (!ok) process.exitCode = 1;

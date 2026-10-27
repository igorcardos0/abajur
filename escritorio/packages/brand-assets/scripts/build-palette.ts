// Generates palette/palette.json (W3C DTCG 2025.10) and palette/palette-analysis.json from palette-spec.ts,
// then prints the analysis as Markdown tables (contrast, ΔE matrices, color-vision simulations).
// Usage: node scripts/build-palette.ts [--markdown]

import { readFileSync } from 'node:fs';
import {
  baseTones,
  buildPalette,
  contrastTable,
  cvdReport,
  deltaMatrix,
  type DeltaMatrix,
  type PaletteJson,
} from './lib/palette-build.ts';
import { pkgPath, writeJson } from './lib/io.ts';

const paletteFile = pkgPath('palette', 'palette.json');
const analysisFile = pkgPath('palette', 'palette-analysis.json');

await writeJson(paletteFile, buildPalette());
const palette = JSON.parse(readFileSync(paletteFile, 'utf8')) as PaletteJson;

const contrast = contrastTable(palette);
const areas = baseTones(palette, 'area');
const statuses = baseTones(palette, 'status');
const areaDelta = deltaMatrix(areas.ids, areas.hex);
const statusDelta = deltaMatrix(statuses.ids, statuses.hex);
const areaCvd = cvdReport(areas.ids, areas.hex);
const statusCvd = cvdReport(statuses.ids, statuses.hex);

await writeJson(analysisFile, {
  $description:
    'Análise da paleta gerada por scripts/build-palette.ts: contraste WCAG 2.2 dos pares documentados, ΔE OKLab entre tons-base (400) e simulações de daltonismo (Machado et al. 2009, severidade 1,0).',
  contrast,
  deltaE: { area: areaDelta, status: statusDelta },
  cvd: { area: areaCvd, status: statusCvd },
});

const fmt = (n: number) => n.toFixed(2).replace('.', ',');
const fmt3 = (n: number) => n.toFixed(3).replace('.', ',');

function matrixMd(m: DeltaMatrix): string {
  const head = `| | ${m.ids.join(' | ')} |\n|---|${m.ids.map(() => '---:').join('|')}|`;
  const rows = m.ids.map(
    (id, i) =>
      `| **${id}** | ${(m.matrix[i] ?? []).map((v, j) => (i === j ? '—' : fmt3(v))).join(' | ')} |`,
  );
  return [head, ...rows, '', `Mínimo: **${m.min.a} × ${m.min.b} = ${fmt3(m.min.value)}**`].join(
    '\n',
  );
}

const lines: string[] = [];
lines.push('## Contraste WCAG 2.2 (pares documentados)', '');
lines.push(
  '| Grupo | Uso | Frente | Fundo | Razão | Alvo | Resultado |',
  '|---|---|---|---|---:|---:|---|',
);
for (const r of contrast) {
  lines.push(
    `| ${r.group} | ${r.use} | \`${r.fg}\` ${r.fgHex} | \`${r.bg}\` ${r.bgHex} | ${fmt(r.ratio)}:1 | ${fmt(r.target)} | ${r.pass ? '' : '**'}${r.verdict}${r.pass ? '' : '**'} |`,
  );
}
const failing = contrast.filter((r) => !r.pass);
lines.push('', `Pares: ${String(contrast.length)} · abaixo do alvo: ${String(failing.length)}`, '');
lines.push('## ΔE OKLab entre as áreas (tom-base 400)', '', matrixMd(areaDelta), '');
lines.push('## ΔE OKLab entre os estados (tom-base 400)', '', matrixMd(statusDelta), '');
for (const [title, reports] of [
  ['áreas', areaCvd],
  ['estados', statusCvd],
] as const) {
  lines.push(`## Simulação de daltonismo — ${title}`, '');
  lines.push(
    '| Simulação | Par mais próximo | Colapsam (ΔE < 0,04) | Próximos (0,04–0,08) |',
    '|---|---|---|---|',
  );
  for (const r of reports) {
    const list = (xs: { a: string; b: string; value: number }[]) =>
      xs.length === 0 ? '—' : xs.map((x) => `${x.a}×${x.b} (${fmt3(x.value)})`).join(', ');
    lines.push(
      `| ${r.kind} | ${r.min.a}×${r.min.b} (${fmt3(r.min.value)}) | ${list(r.collapsing)} | ${list(r.close)} |`,
    );
  }
  lines.push('');
}

process.stdout.write(`${lines.join('\n')}\n`);
process.stdout.write(
  `\npalette.json e palette-analysis.json gravados. Mínimo ΔE áreas = ${fmt3(areaDelta.min.value)} (${areaDelta.min.a}×${areaDelta.min.b}).\n`,
);

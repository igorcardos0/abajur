// Helpers over docs/design/ux/*.md: extracts the microcopy tables, builds docs/design/ux/microcopy.md and lists the
// token references of the specs. Used by scripts/ux-microcopy.ts and by src/ux-docs.test.ts.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_DIR } from './build-outputs.ts';

export const UX_DIR = join(REPO_DIR, 'docs', 'design', 'ux');
export const MICROCOPY_FILE = join(UX_DIR, 'microcopy.md');

/** Spec files in reading order (microcopy.md is generated from them). */
export const SPEC_FILES = [
  'README.md',
  'predio.md',
  'escritorio.md',
  'painel-agente.md',
  'replay.md',
  'metricas.md',
  'console-sessao.md',
  'novo-projeto.md',
  'configuracoes.md',
  'confirmacoes.md',
  'notificacoes.md',
] as const;

export interface MicrocopyEntry {
  key: string;
  text: string;
  file: string;
}

const ROW = /^\|\s*`([a-z][a-z0-9-]*(?:\.[A-Za-z0-9_-]+)+)`\s*\|\s*(.*?)\s*\|\s*$/;

/** Rows `| \`chave\` | texto |` inside sections whose heading mentions "Microcopy" (and their sub-sections). */
export function extractMicrocopy(file: string, markdown: string): MicrocopyEntry[] {
  const entries: MicrocopyEntry[] = [];
  let inside = false;
  let level = 0;
  for (const line of markdown.split('\n')) {
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const depth = heading[1]?.length ?? 0;
      if (/microcopy/i.test(heading[2] ?? '')) {
        inside = true;
        level = depth;
      } else if (inside && depth <= level) {
        inside = false;
      }
      continue;
    }
    if (!inside) continue;
    const row = ROW.exec(line);
    if (row?.[1] !== undefined && row[2] !== undefined) {
      entries.push({ key: row[1], text: row[2], file });
    }
  }
  return entries;
}

export function readSpec(file: string): string {
  return readFileSync(join(UX_DIR, file), 'utf8');
}

export function allMicrocopy(): MicrocopyEntry[] {
  return SPEC_FILES.flatMap((file) => extractMicrocopy(file, readSpec(file)));
}

export function uxMarkdownFiles(): string[] {
  return readdirSync(UX_DIR).filter((f) => f.endsWith('.md'));
}

/** Builds microcopy.md (all strings by key, grouped by spec). */
export function buildMicrocopyDoc(entries: MicrocopyEntry[] = allMicrocopy()): string {
  const byFile = new Map<string, MicrocopyEntry[]>();
  for (const e of entries) byFile.set(e.file, [...(byFile.get(e.file) ?? []), e]);
  const lines = [
    '# Microcopy (todas as strings por chave)',
    '',
    '> Gerado por `pnpm --filter @escritorio/design-tokens microcopy` a partir das tabelas "Microcopy" das specs.',
    '> Não edite aqui: mude a spec e rode o script. O teste `src/ux-docs.test.ts` falha se este arquivo estiver',
    '> desatualizado ou se uma chave aparecer com textos diferentes.',
    '',
    '- Idioma: PT-BR, tom do guia de marca §3. `{app}` = nome do app (provisório: "Abajur").',
    '- Placeholders entre chaves; plurais em ICU MessageFormat (`{n, plural, one {…} other {…}}`) com `Intl.PluralRules("pt-BR")`.',
    '- Os textos dos balões da cena ficam em `baloes.json` (dicionário próprio, até 28 caracteres).',
    '- Os textos `confirm.*` são modelos do processo principal (diálogos nativos).',
    `- Total: **${String(entries.length)}** chaves.`,
    '',
  ];
  for (const [file, list] of byFile) {
    lines.push(`## ${file}`, '', '| Chave | Texto |', '|---|---|');
    for (const e of list) lines.push(`| \`${e.key}\` | ${e.text} |`);
    lines.push('');
  }
  return lines.join('\n');
}

/** Backticked token references in a spec (`color.fg.primary`, `button.*`). */
export function tokenReferences(markdown: string, groups: ReadonlySet<string>): string[] {
  const refs: string[] = [];
  for (const match of markdown.matchAll(/`([a-z][a-z0-9-]*(?:\.[a-z0-9*-]+)+)`/g)) {
    const ref = match[1] ?? '';
    const head = ref.split('.')[0] ?? '';
    if (groups.has(head)) refs.push(ref);
  }
  return refs;
}

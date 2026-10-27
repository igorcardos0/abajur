import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readTokensJson } from '../scripts/lib/build-outputs.ts';
import {
  allMicrocopy,
  buildMicrocopyDoc,
  MICROCOPY_FILE,
  readSpec,
  tokenReferences,
  UX_DIR,
  uxMarkdownFiles,
} from '../scripts/lib/ux-docs.ts';
import { cssVar } from './index.ts';

const DELIVERABLES = [
  'README.md',
  'fluxos.md',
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
  'componentes.md',
  'microcopy.md',
  'baloes.md',
  'baloes.json',
  'baloes.schema.json',
  'acessibilidade.md',
];

const SCREENS = [
  'predio.md',
  'escritorio.md',
  'painel-agente.md',
  'replay.md',
  'metricas.md',
  'console-sessao.md',
  'novo-projeto.md',
  'configuracoes.md',
];

const tree = readTokensJson() as Record<string, Record<string, unknown>>;
const groupNames = (layer: string): string[] =>
  Object.keys(tree[layer] ?? {}).filter((k) => !k.startsWith('$'));
const TOKEN_GROUPS = new Set([...groupNames('semantic'), ...groupNames('component')]);
const PATHS = Object.keys(cssVar);

function escapeRegex(text: string): string {
  return text.replace(/[.+?^${}()|[\]\\]/g, (ch) => `\\${ch}`);
}

/** A token path, or a pattern with `*` (`button.*`, `chip.neutral-*`, `color.feedback.*.soft.*`). */
function exists(ref: string): boolean {
  const path = ref.startsWith('motion-reduced.') ? ref.replace('motion-reduced.', 'motion.') : ref;
  if (!path.includes('*')) return PATHS.includes(path);
  const pattern = new RegExp(
    `^${path
      .split('*')
      .map((part) => escapeRegex(part))
      .join('[a-z0-9.-]*')}$`,
  );
  return PATHS.some((p) => pattern.test(p));
}

describe('docs/design/ux', () => {
  it('has every deliverable of the briefing (16 entries)', () => {
    expect(DELIVERABLES.filter((f) => !existsSync(join(UX_DIR, f)))).toEqual([]);
  });

  it('every screen spec has wireframes for the 3 bands and the required sections', () => {
    for (const file of SCREENS) {
      const md = readSpec(file);
      for (const band of [/compacta/i, /padrão/i, /ampla/i]) {
        expect(md, `${file}: ${String(band)}`).toMatch(band);
      }
      for (const section of [
        'Estados',
        'Microcopy',
        'Acessibilidade',
        'Movimento',
        'Som',
        'Tokens',
      ]) {
        expect(md, `${file}: ${section}`).toMatch(new RegExp(`^#{2,3} .*${section}`, 'm'));
      }
      for (const state of [/Carregando/, /[Vv]azio/, /[Ee]rro/, /[Aa]tivo/]) {
        expect(md, `${file}: ${String(state)}`).toMatch(state);
      }
    }
  });

  it('uses only semantic/component tokens that exist (no primitive, no hex)', () => {
    const problems: string[] = [];
    for (const file of uxMarkdownFiles()) {
      const md = readSpec(file);
      for (const ref of tokenReferences(md, TOKEN_GROUPS)) {
        if (!exists(ref)) problems.push(`${file}: unknown token ${ref}`);
      }
      const primitive = md.match(
        /`(primitive\.[^`]*|(neutral|primary|phosphor|night)\.\d{2,3}|(area|status)\.[a-z-]+\.\d{2,3})`/g,
      );
      if (primitive) problems.push(`${file}: primitive reference ${primitive.join(', ')}`);
      const hex = md.match(/(^|[^\w&])#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?\b/g);
      if (hex) problems.push(`${file}: hex ${hex.join(', ')}`);
    }
    expect(problems).toEqual([]);
  });

  it('microcopy.md is generated from the specs (run `pnpm --filter @escritorio/design-tokens microcopy`)', () => {
    expect(readFileSync(MICROCOPY_FILE, 'utf8')).toBe(buildMicrocopyDoc());
  });

  it('has no microcopy key with two different texts and follows the basic voice rules', () => {
    const seen = new Map<string, string>();
    const problems: string[] = [];
    for (const e of allMicrocopy()) {
      const previous = seen.get(e.key);
      if (previous !== undefined && previous !== e.text) problems.push(`${e.key}: two texts`);
      seen.set(e.key, e.text);
      if (e.text.includes('...')) problems.push(`${e.key}: "..." instead of "…"`);
      if (/lorem/i.test(e.text)) problems.push(`${e.key}: lorem`);
      if (/\bOps\b|!!/.test(e.text)) problems.push(`${e.key}: tone`);
      if (e.text.includes('!') && !/entregue!|concluída!/.test(e.text)) {
        problems.push(`${e.key}: exclamation`);
      }
      if (/\p{Extended_Pictographic}/u.test(e.text)) problems.push(`${e.key}: emoji`);
    }
    expect(problems).toEqual([]);
    expect(seen.size).toBeGreaterThan(500);
  });

  it('never specifies presentation mode or image omission (ADR-009 REC-21/REC-22)', () => {
    // Mentions are allowed only to say that the feature does not exist.
    for (const file of uxMarkdownFiles()) {
      const lines = readSpec(file)
        .split('\n')
        .filter((l) =>
          /modo apresenta|imagem omitida|omiss[aã]o de imagens|omitir imagens/i.test(l),
        )
        .filter((l) => !/não (existe|há|especific)|fora de escopo/i.test(l));
      expect(lines, file).toEqual([]);
    }
  });

  it('never offers bypassPermissions as an option', () => {
    for (const file of ['novo-projeto.md', 'console-sessao.md']) {
      const md = readSpec(file);
      const mentions = md.match(/bypassPermissions/g) ?? [];
      expect(mentions.length, file).toBeLessThanOrEqual(1);
      expect(md).toMatch(/bypassPermissions[^\n]*(não é oferecido|não existe)/);
    }
  });
});

import { describe, expect, it } from 'vitest';
import { readTokensJson, resolvePublicTokens } from '../scripts/lib/build-outputs.ts';
import { AREA_IDS, color, cssVar, cssVarRef, STATUS_IDS, typography } from './index.ts';

interface Leaf {
  path: string;
  type: string | undefined;
  value: unknown;
}

const REF = /\{([^{}]+)\}/g;

/** Walks the DTCG tree; `$type` is inherited from the nearest group (DTCG 2025.10 §6). */
function leaves(node: Record<string, unknown>, path: string[] = [], inherited?: string): Leaf[] {
  const own = typeof node.$type === 'string' ? node.$type : inherited;
  if ('$value' in node) return [{ path: path.join('.'), type: own, value: node.$value }];
  return Object.entries(node)
    .filter(([key]) => !key.startsWith('$'))
    .flatMap(([key, child]) =>
      typeof child === 'object' && child !== null
        ? leaves(child as Record<string, unknown>, [...path, key], own)
        : [],
    );
}

function references(value: unknown): string[] {
  if (typeof value === 'string') return [...value.matchAll(REF)].map((m) => m[1] ?? '');
  if (Array.isArray(value)) return value.flatMap(references);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(references);
  return [];
}

const tree = readTokensJson() as Record<string, unknown>;
const all = leaves(tree);
const byPath = new Map(all.map((l) => [l.path, l]));

describe('tokens.json structure (DTCG, three layers)', () => {
  it('has only the primitive, semantic and component layers', () => {
    const roots = Object.keys(tree).filter((k) => !k.startsWith('$'));
    expect(roots).toEqual(['primitive', 'semantic', 'component']);
  });

  it('gives every token a $type (own or inherited)', () => {
    expect(all.filter((l) => l.type === undefined).map((l) => l.path)).toEqual([]);
  });

  it('resolves every reference to an existing token', () => {
    const broken = all.flatMap((l) =>
      references(l.value)
        .filter((ref) => !byPath.has(ref))
        .map((ref) => `${l.path} → {${ref}}`),
    );
    expect(broken).toEqual([]);
  });

  it('keeps the layers in order: semantic → primitive/semantic, component → primitive/semantic, never upwards', () => {
    const wrong = all.flatMap((l) => {
      const layer = l.path.split('.')[0];
      return references(l.value)
        .filter((ref) => {
          const target = ref.split('.')[0];
          if (layer === 'primitive') return target !== 'primitive';
          if (layer === 'semantic') return target === 'component';
          return false;
        })
        .map((ref) => `${l.path} → {${ref}}`);
    });
    expect(wrong).toEqual([]);
  });

  it('has no literal colors outside primitive: semantic colors alias primitives, component colors alias semantic', () => {
    const literal = all.filter(
      (l) => l.type === 'color' && !l.path.startsWith('primitive.') && typeof l.value !== 'string',
    );
    expect(literal.map((l) => l.path)).toEqual([]);
    const componentToPrimitive = all.filter(
      (l) =>
        l.type === 'color' &&
        l.path.startsWith('component.') &&
        references(l.value).some((ref) => ref.startsWith('primitive.')),
    );
    expect(componentToPrimitive.map((l) => l.path)).toEqual([]);
  });

  it('has a semantic family for each of the 10 areas and 8 states with the full role set', () => {
    const roles = [
      'text',
      'base',
      'shade',
      'soft.bg',
      'soft.text',
      'soft.border',
      'solid.bg',
      'solid.bg-hover',
      'solid.text',
    ];
    for (const id of AREA_IDS)
      for (const role of roles)
        expect(byPath.has(`semantic.color.area.${id}.${role}`), `${id}.${role}`).toBe(true);
    for (const id of STATUS_IDS)
      for (const role of roles)
        expect(byPath.has(`semantic.color.status.${id}.${role}`), `${id}.${role}`).toBe(true);
    for (const id of AREA_IDS) expect(byPath.has(`semantic.color.chart.area.${id}`)).toBe(true);
  });

  it('defines reduced-motion values for every semantic.motion token (same names)', () => {
    const motion = all
      .filter((l) => l.path.startsWith('semantic.motion.'))
      .map((l) => l.path.slice('semantic.motion.'.length));
    const reduced = all
      .filter((l) => l.path.startsWith('semantic.motion-reduced.'))
      .map((l) => l.path.slice('semantic.motion-reduced.'.length));
    expect(reduced.sort()).toEqual(motion.sort());
  });

  it('is dark-only in v1 (no light theme group)', () => {
    expect(all.some((l) => /(^|\.)(light|theme-light)(\.|$)/.test(l.path))).toBe(false);
  });

  it('keeps the shared contract numbers: balloon ≤ 28 characters, badge ≤ 10, pause warning, approve delay 700 ms', async () => {
    const tokens = await resolvePublicTokens();
    const get = (p: string): unknown => tokens.find((t) => t.path === p)?.raw;
    expect(get('speech-balloon.max-chars')).toBe(28);
    expect(get('name-badge.max-chars')).toBe(10);
    expect(get('permission-card.approve-delay')).toEqual({ value: 700, unit: 'ms' });
    expect(get('motion.pulse.opacity-min')).toBe(0.6);
    expect(get('motion.duration.pulse')).toEqual({ value: 1600, unit: 'ms' });
  });
});

describe('generated TS module', () => {
  it('exports only semantic and component tokens, with hex and 0xRRGGBB colors', () => {
    expect(Object.keys(cssVar).some((k) => k.startsWith('primitive'))).toBe(false);
    expect(color['color.surface.app']).toEqual({
      hex: '#18120e',
      number: 0x18120e,
      alpha: 1,
      css: '#18120e',
    });
    expect(color['color.accent.fill'].number).toBe(0xe39200);
    expect(cssVarRef('color.fg.primary')).toBe('var(--esc-color-fg-primary)');
    expect(typography['typography.body']).toMatchObject({ fontSizePx: 14, fontWeight: 400 });
    expect(typography['typography.body'].fontFamily[0]).toBe('IBM Plex Sans');
  });
});

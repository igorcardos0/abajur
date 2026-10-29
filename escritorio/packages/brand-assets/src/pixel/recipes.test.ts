// Uniqueness and determinism of the 41 recipes (33 until R29, + the 4 of the video area and the 4 of social) (docs/design/pixel-art.md §6).

import { describe, expect, it } from 'vitest';
import { composeCharacterFrame, composePortrait } from './character.ts';
import { accessoryData, hairData, paletteData, recipeData } from './data.ts';
import { opaqueBounds } from './image.ts';
import {
  badgeLabelFor,
  fnv1a32,
  isTeamAgent,
  recipeFor,
  TEAM_AGENTS,
  visitorRecipe,
} from './recipes.ts';
import type { Recipe } from './types.ts';

/** Contract table of the badges (shared with design-ux-ui). */
const BADGES: Record<string, string> = {
  techlead: 'TechLead',
  'lead-frontend': 'Frontend',
  'frontend-ui': 'UI',
  'frontend-performance-seo': 'Perf/SEO',
  'frontend-cro-analytics': 'CRO',
  'lead-backend': 'Backend',
  'backend-api': 'API',
  'backend-dados-cache': 'Cache',
  'backend-async-integracoes': 'Async',
  'lead-dados': 'Dados',
  'dados-modelagem': 'Modelagem',
  'dados-pipelines': 'Pipelines',
  'dados-warehouse-qualidade': 'Warehouse',
  'lead-infra': 'Infra',
  'infra-iac-cloud': 'IaC/Cloud',
  'infra-kubernetes-escala': 'K8s',
  'infra-cicd-observabilidade': 'CI/CD',
  'lead-design': 'Design',
  'design-marca-artes': 'Marca',
  'design-icones-fontes': 'Ícones',
  'design-ux-ui': 'UX/UI',
  'lead-qa': 'QA',
  'qa-unit-integracao': 'Unit',
  'qa-e2e-visual-a11y': 'E2E/A11y',
  'qa-performance-carga': 'Carga',
  'lead-seguranca': 'Segurança',
  'seguranca-codigo': 'Código',
  'seguranca-auth-dados': 'Auth',
  'seguranca-infra-supplychain': 'Supply',
  'lead-mobile': 'Mobile',
  'mobile-app': 'App',
  'mobile-dados-offline': 'Offline',
  'mobile-release-eas': 'Release',
  'lead-video': 'Vídeo',
  'video-editor': 'Editor',
  'video-finalizador': 'FFmpeg',
  'video-motion-designer': 'Motion',
  'lead-social': 'Social',
  'social-estrategista': 'Estratégia',
  'social-redator': 'Redator',
  'social-designer': 'Designer',
};

const accKey = (r: Recipe) => [...r.accessories].sort().join('+');
const headSilhouette = (r: Recipe) =>
  `${hairData.styles[r.hairStyle]?.silhouette ?? '?'}|${r.accessories
    .filter((a) => {
      const acc = accessoryData.accessories[a];
      return acc !== undefined && acc.silhouette && acc.layer === 'head';
    })
    .sort()
    .join('+')}`;

function pixelDistance(a: string, b: string): number {
  const fa = composeCharacterFrame(a, 'idle', 'SE', 0).data;
  const fb = composeCharacterFrame(b, 'idle', 'SE', 0).data;
  let d = 0;
  for (let i = 0; i < fa.length; i += 4) {
    if (
      fa[i] !== fb[i] ||
      fa[i + 1] !== fb[i + 1] ||
      fa[i + 2] !== fb[i + 2] ||
      fa[i + 3] !== fb[i + 3]
    )
      d++;
  }
  return d;
}

describe('recipes of the 41', () => {
  const entries = TEAM_AGENTS.map((n) => [n, recipeFor(n)] as const);

  it('has exactly the 41 team agents with the contract badge labels (≤ 10 characters)', () => {
    expect([...TEAM_AGENTS].sort()).toEqual(Object.keys(BADGES).sort());
    for (const [n, r] of entries) {
      expect(r.badgeLabel, n).toBe(BADGES[n]);
      expect(Array.from(r.badgeLabel).length).toBeLessThanOrEqual(10);
    }
    expect(badgeLabelFor('frontend-ui', 2)).toBe('UI·2');
    expect(badgeLabelFor('general-purpose')).toBe('Visitante');
  });

  it('references existing skin tones, hair styles and colors, outfits, pants and accessories (hair-compatible)', () => {
    for (const [n, r] of entries) {
      expect(paletteData.ramps.skin[r.skin], n).toBeDefined();
      expect(paletteData.ramps.hair[r.hairColor], n).toBeDefined();
      expect(hairData.styles[r.hairStyle], n).toBeDefined();
      const groups = new Set<string>();
      for (const a of r.accessories) {
        const acc = accessoryData.accessories[a];
        expect(acc, `${n}: ${a}`).toBeDefined();
        expect(acc?.incompatibleHair ?? [], `${n}: ${a} over ${r.hairStyle}`).not.toContain(
          r.hairStyle,
        );
        expect(
          groups.has(acc?.group ?? ''),
          `${n}: two accessories of group ${acc?.group ?? ''}`,
        ).toBe(false);
        groups.add(acc?.group ?? '');
      }
    }
  });

  it('every pair of the team is different and differs in ≥ 2 of {area, hair style, hair color, skin, accessories}', () => {
    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        const [na, a] = entries[i] ?? ['', recipeFor('x')];
        const [nb, b] = entries[j] ?? ['', recipeFor('y')];
        const diffs = [
          a.area !== b.area,
          a.hairStyle !== b.hairStyle,
          a.hairColor !== b.hairColor,
          a.skin !== b.skin,
          accKey(a) !== accKey(b),
        ];
        expect(diffs.filter(Boolean).length, `${na} × ${nb}`).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('inside each area (same clothes color) pairs differ in ≥ 2 traits and one of them is the head silhouette', () => {
    const areas = new Set(entries.map(([, r]) => r.area));
    for (const area of areas) {
      const members = entries.filter(([, r]) => r.area === area);
      for (let i = 0; i < members.length; i++) {
        for (let j = i + 1; j < members.length; j++) {
          const [na, a] = members[i] ?? ['', recipeFor('x')];
          const [nb, b] = members[j] ?? ['', recipeFor('y')];
          const diffs = [
            a.hairStyle !== b.hairStyle,
            a.hairColor !== b.hairColor,
            a.skin !== b.skin,
            accKey(a) !== accKey(b),
          ];
          expect(diffs.filter(Boolean).length, `${na} × ${nb}`).toBeGreaterThanOrEqual(2);
          expect(headSilhouette(a), `${na} × ${nb} silhouette`).not.toBe(headSilhouette(b));
        }
      }
    }
  });

  it('leads wear a lead piece, subs do not; the TechLead is unique (gold outfit, only techlead role)', () => {
    for (const [n, r] of entries) {
      if (r.role === 'lead') expect(r.leadPiece, n).toBeDefined();
      if (r.role === 'sub') expect(r.leadPiece, n).toBeUndefined();
      if (r.outfit === 'techlead') expect(n).toBe('techlead');
    }
    expect(entries.filter(([, r]) => r.role === 'techlead').map(([n]) => n)).toEqual(['techlead']);
    expect(entries.filter(([, r]) => r.role === 'lead')).toHaveLength(10);
  });

  it('spreads real diversity: ≥ 6 skin tones, ≥ 10 hair colors and ≥ 10 hair styles, no tone with more than 6 people', () => {
    const count = (f: (r: Recipe) => string) => {
      const m = new Map<string, number>();
      for (const [, r] of entries) m.set(f(r), (m.get(f(r)) ?? 0) + 1);
      return m;
    };
    const skins = count((r) => r.skin);
    expect(skins.size).toBeGreaterThanOrEqual(6);
    for (const v of skins.values()) expect(v).toBeLessThanOrEqual(6);
    expect(count((r) => r.hairColor).size).toBeGreaterThanOrEqual(10);
    expect(count((r) => r.hairStyle).size).toBeGreaterThanOrEqual(10);
  });

  it(`composed idle/SE frames differ in ≥ N pixels (N = ${String(recipeData.minPixelDistance)}; same area ≥ ${String(recipeData.minPixelDistanceSameArea)})`, () => {
    let minAll = Infinity;
    let minArea = Infinity;
    for (let i = 0; i < TEAM_AGENTS.length; i++) {
      for (let j = i + 1; j < TEAM_AGENTS.length; j++) {
        const a = TEAM_AGENTS[i] ?? '';
        const b = TEAM_AGENTS[j] ?? '';
        const d = pixelDistance(a, b);
        minAll = Math.min(minAll, d);
        if (recipeFor(a).area === recipeFor(b).area) minArea = Math.min(minArea, d);
      }
    }
    expect(minAll).toBeGreaterThanOrEqual(recipeData.minPixelDistance);
    expect(minArea).toBeGreaterThanOrEqual(recipeData.minPixelDistanceSameArea);
    // Context for N: the opaque silhouette of a standing character has ~450 px.
    const b = opaqueBounds(composeCharacterFrame('techlead', 'idle', 'SE', 0));
    expect(b?.h).toBeGreaterThanOrEqual(28);
  });
});

describe('visitors', () => {
  it('hashes the UTF-8 bytes with FNV-1a 32 (reference vectors)', () => {
    expect(fnv1a32('')).toBe(0x811c9dc5);
    expect(fnv1a32('a')).toBe(0xe40c292c);
    expect(fnv1a32('foobar')).toBe(0xbf9cf968);
    expect(fnv1a32('ç')).not.toBe(fnv1a32('c'));
  });

  it('is deterministic, always wears visitor clothes and gets the "Visitante" badge', () => {
    for (const name of [
      'general-purpose',
      'Explore',
      'statusline-setup',
      'meu-agente',
      'agente-ção',
    ]) {
      const a = visitorRecipe(name);
      expect(visitorRecipe(name)).toEqual(a);
      expect(a.role).toBe('visitor');
      expect(a.area).toBeNull();
      expect(['visitor', 'visitor-coat']).toContain(a.outfit);
      expect(a.badgeLabel).toBe('Visitante');
      expect(a.outfit === 'visitor-coat' || a.accessories.includes('backpack')).toBe(true);
    }
    expect(recipeFor('techlead').role).toBe('techlead');
  });

  it('SEC-033: names that collide with Object.prototype members are visitors, not team recipes', () => {
    for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) {
      const r = recipeFor(name);
      expect(r.role, name).toBe('visitor');
      expect(r.badgeLabel, name).toBe('Visitante');
      expect(typeof r.skin, name).toBe('string');
      expect(Array.isArray(r.accessories), name).toBe(true);
      expect(badgeLabelFor(name), name).toBe('Visitante');
      expect(recipeFor(name), name).toEqual(visitorRecipe(name));
      const p = composePortrait(name);
      expect([p.width, p.height], name).toEqual([16, 16]);
      expect(opaqueBounds(p), name).not.toBeNull();
    }
    expect(isTeamAgent('constructor')).toBe(false);
    expect(isTeamAgent('__proto__')).toBe(false);
  });

  it('builds a 16 × 16 portrait for team agents and visitors', () => {
    for (const name of ['techlead', 'frontend-ui', 'general-purpose']) {
      const p = composePortrait(name);
      expect([p.width, p.height]).toEqual([16, 16]);
      expect(opaqueBounds(p)).not.toBeNull();
    }
  });
});

// R29: the "Como usar" of the panel is generated from the agent files of the team; every catalog agent has a guide
// and a character.
import { readFileSync } from 'node:fs';

import { AGENT_CATALOG } from '@escritorio/contracts';
import { describe, expect, it } from 'vitest';

import { buildGuides, OUT_FILE, render } from '../../../scripts/gen-agent-guides.mjs';

import { AGENT_GUIDES } from './agent-guides.generated';
import { PERSONA_TEXTS } from './texts.personas';

describe('agent guides and characters', () => {
  it('the generated file matches the <!-- abajur:guia --> blocks of the team source', () => {
    const expected = (render as (g: unknown) => string)((buildGuides as () => unknown)());
    const current = readFileSync(OUT_FILE, 'utf8').replace(/\r\n/g, '\n');
    expect(current).toBe(expected);
  });

  it('every agent of the catalog has a guide and a character', () => {
    const personas = PERSONA_TEXTS as Readonly<Record<string, string>>;
    for (const entry of AGENT_CATALOG) {
      expect(AGENT_GUIDES[entry.name], entry.name).toBeDefined();
      expect(personas[`persona.${entry.name}`], entry.name).toMatch(/^Eu sou/);
      expect(personas[`persona.${entry.name}.traits`], entry.name).toBeDefined();
    }
    expect(personas['persona.visitor.main']).toContain('Claude Códigos');
  });
});

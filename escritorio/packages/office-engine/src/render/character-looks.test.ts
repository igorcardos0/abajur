// SEC-057: the atlas of characters has a ceiling whatever the number of distinct agent names.
import { isTeamAgent, recipeData } from '@escritorio/brand-assets/pixel';
import { describe, expect, it } from 'vitest';

import { AtlasPacker, trimBounds } from './atlas.ts';
import { CharacterLooks, MAX_VISITOR_LOOKS } from './character-looks.ts';
import { characterImages } from './compose.ts';

const TEAM = Object.keys(recipeData.agents);
const hostileNames = (n: number): string[] =>
  Array.from({ length: n }, (_, i) => `agente-malicioso-${String(i)}`);

describe('CharacterLooks (SEC-057)', () => {
  it('draws every team agent as itself', () => {
    const looks = new CharacterLooks();
    for (const name of TEAM) expect(looks.drawnAs(name)).toBe(name);
    expect(looks.visitorLooks).toBe(0);
  });

  it('1 000 distinct names compose at most MAX_VISITOR_LOOKS visitor characters', () => {
    const looks = new CharacterLooks();
    const drawn = new Set(hostileNames(1000).map((n) => looks.drawnAs(n)));
    expect(drawn.size).toBeLessThanOrEqual(MAX_VISITOR_LOOKS);
    expect(looks.visitorLooks).toBeLessThanOrEqual(MAX_VISITOR_LOOKS);
    for (const name of drawn) expect(isTeamAgent(name)).toBe(false);
  });

  it('is stable: a name is always drawn the same way, also after the memo starts over', () => {
    const looks = new CharacterLooks();
    const names = hostileNames(6000);
    const first = names.map((n) => looks.drawnAs(n));
    const second = names.map((n) => looks.drawnAs(n));
    expect(second).toEqual(first);
  });

  it('below the cap every visitor keeps its own derived look; past it, the name reuses a composed one', () => {
    const looks = new CharacterLooks();
    const names = hostileNames(MAX_VISITOR_LOOKS + 10);
    const drawn = names.map((n) => looks.drawnAs(n));
    expect(drawn.slice(0, MAX_VISITOR_LOOKS)).toEqual(names.slice(0, MAX_VISITOR_LOOKS));
    const composed = new Set(drawn.slice(0, MAX_VISITOR_LOOKS));
    for (const d of drawn.slice(MAX_VISITOR_LOOKS)) expect(composed.has(d)).toBe(true);
  });

  it('the atlas pages of 1 000 hostile names stay within the ceiling of team + MAX_VISITOR_LOOKS characters', () => {
    const looks = new CharacterLooks();
    const packer = new AtlasPacker();
    const composed = new Set<string>();
    for (const name of hostileNames(1000)) {
      const drawn = looks.drawnAs(name);
      if (composed.has(drawn)) continue;
      composed.add(drawn);
      for (const { image } of characterImages(drawn)) {
        const trim = trimBounds(image);
        if (trim) packer.write(packer.reserve(trim.w, trim.h), image, trim.x, trim.y, true);
      }
    }
    expect(composed.size).toBeLessThanOrEqual(MAX_VISITOR_LOOKS);
    // One character is about 0.32 MiB of a 16 MiB page: the cap keeps the visitors on one page, two at most.
    expect(packer.pages.length).toBeLessThanOrEqual(2);
  });
});

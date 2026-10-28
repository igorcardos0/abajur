// Character recipes: explicit for the 33 team agents, FNV-1a 32 derived (always visitor clothes) for any other name.

import { recipeData } from './data.ts';
import type { Recipe } from './types.ts';

/** FNV-1a 32-bit over the UTF-8 bytes of the string (no TextEncoder needed: pure and deterministic). */
export function fnv1a32(text: string): number {
  let h = 0x811c9dc5;
  const feed = (b: number) => {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  };
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp < 0x80) feed(cp);
    else if (cp < 0x800) {
      feed(0xc0 | (cp >> 6));
      feed(0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      feed(0xe0 | (cp >> 12));
      feed(0x80 | ((cp >> 6) & 0x3f));
      feed(0x80 | (cp & 0x3f));
    } else {
      feed(0xf0 | (cp >> 18));
      feed(0x80 | ((cp >> 12) & 0x3f));
      feed(0x80 | ((cp >> 6) & 0x3f));
      feed(0x80 | (cp & 0x3f));
    }
  }
  return h >>> 0;
}

/** Names of the 33 team agents, in recipes.json order (techlead, then each area: lead + 3 subs). */
export const TEAM_AGENTS: readonly string[] = Object.keys(recipeData.agents);

export function isTeamAgent(name: string): boolean {
  return Object.hasOwn(recipeData.agents, name);
}

function pick<T>(list: readonly T[], state: { h: number }): T {
  const n = list.length;
  const value = list[state.h % n];
  state.h = Math.floor(state.h / n);
  if (value === undefined) throw new Error('empty visitor choice list');
  return value;
}

/** Visitor recipe: skin, hair style, hair color, accessory and extra (backpack or coat) from the FNV-1a hash. */
export function visitorRecipe(name: string): Recipe {
  const v = recipeData.visitor;
  const state = { h: fnv1a32(name) };
  const skin = pick(v.skin, state);
  const hairStyle = pick(v.hairStyle, state);
  const hairColor = pick(v.hairColor, state);
  const accessory = pick(v.accessory, state);
  const extra = pick(v.extra, state);
  const accessories = [accessory, extra === 'backpack' ? 'backpack' : 'none'].filter(
    (a) => a !== 'none',
  );
  return {
    area: null,
    role: 'visitor',
    badgeLabel: v.badgeLabel,
    skin,
    hairStyle,
    hairColor,
    outfit: extra === 'coat' ? 'visitor-coat' : v.outfit,
    accessories,
    pants: 'neutral',
  };
}

/** Recipe of an agent: explicit for the team, derived for visitors. */
export function recipeFor(agentName: string): Recipe {
  // Own-property lookup: `constructor` or `__proto__` must not resolve to Object.prototype members (SEC-033).
  const team = Object.hasOwn(recipeData.agents, agentName) ? recipeData.agents[agentName] : undefined;
  return team ?? visitorRecipe(agentName);
}

/**
 * Badge text: the contract label for team agents, "Visitante" otherwise; `instance` ≥ 2 adds the "·2" suffix
 * (second simultaneous instance of the same agent).
 */
export function badgeLabelFor(agentName: string, instance = 1): string {
  const base = recipeFor(agentName).badgeLabel;
  return instance >= 2
    ? `${base}${recipeData.instanceSuffix.replace('2', String(instance))}`
    : base;
}

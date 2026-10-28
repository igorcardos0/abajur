import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { buildHooksPlan } from './hooks-block.ts';
import { jsonEqual, type JsonObject, type JsonValue } from './json.ts';
import { mergeInstall, mergeUninstall, protectedValues, PROTECTED_KEYS } from './merge.ts';
import { collectOurEntries, matchOurs } from './ours.ts';
import { parseSettingsBytes, renderSettings } from './settings-file.ts';
import { layoutArb, settingsG, toBytes } from './test-utils/generators.ts';

/**
 * Property tests (HI-04, SR-016, SR-020): random settings files, always in a canonical layout, through the
 * real parse -> merge -> render pipeline. At least 1 000 cases per property with a fixed, recorded seed.
 * Override for exploration: HOOKS_FC_SEED=<int> HOOKS_FC_RUNS=<int>.
 */
export const PROPERTY_SEED = Number(process.env.HOOKS_FC_SEED ?? 20261027);
const NUM_RUNS = Number(process.env.HOOKS_FC_RUNS ?? 1000);
const params = { seed: PROPERTY_SEED, numRuns: NUM_RUNS };

const PATH = 'C:\\tmp\\settings.json';
const planA = buildHooksPlan({ binDir: 'C:\\Escritorio A\\hooks', controlEnabled: false });
const planB = buildHooksPlan({ binDir: 'D:\\Jo\u00e3o & Maria\\hooks', controlEnabled: true });

function install(bytes: Uint8Array, plan = planA): Uint8Array {
  const parsed = parseSettingsBytes(bytes, PATH);
  const next = mergeInstall(parsed.value, plan);
  return next === parsed.value ? bytes : renderSettings(parsed, next);
}

function uninstall(bytes: Uint8Array): Uint8Array {
  const parsed = parseSettingsBytes(bytes, PATH);
  const result = mergeUninstall(parsed.value);
  return result.removed === 0 ? bytes : renderSettings(parsed, result.settings);
}

const value = (bytes: Uint8Array): JsonObject => parseSettingsBytes(bytes, PATH).value;
const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.compare(a, b) === 0;

const docArb = fc.tuple(settingsG, layoutArb).map(([g, layout]) => ({ bytes: toBytes(g, layout) }));

function userHandlers(settings: JsonObject): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const hooks = settings.hooks;
  if (typeof hooks !== 'object' || hooks === null || Array.isArray(hooks)) return out;
  for (const event of Object.keys(hooks)) {
    const list: string[] = [];
    for (const group of hooks[event] as JsonObject[]) {
      for (const handler of group.hooks as JsonValue[]) {
        if (matchOurs(handler) === null)
          list.push(JSON.stringify({ m: group.matcher, h: handler }));
      }
    }
    if (list.length > 0) out.set(event, list);
  }
  return out;
}

describe(`properties (seed ${String(PROPERTY_SEED)}, ${String(NUM_RUNS)} runs each)`, () => {
  it('the generator is not trivial', () => {
    const docs = fc.sample(docArb, { seed: PROPERTY_SEED, numRuns: 300 });
    const withHooks = docs.filter((d) => 'hooks' in value(d.bytes)).length;
    const hostile = docs.filter((d) =>
      /"(__proto__|constructor|prototype)"/.test(new TextDecoder().decode(d.bytes)),
    ).length;
    expect(withHooks).toBeGreaterThan(60);
    expect(hostile).toBeGreaterThan(5);
  });

  it('uninstall(install(x)) is x: same data AND the same bytes', () => {
    fc.assert(
      fc.property(docArb, ({ bytes }) => {
        const installed = install(bytes);
        const back = uninstall(installed);
        expect(jsonEqual(value(back), value(bytes))).toBe(true);
        expect(same(back, bytes)).toBe(true);
      }),
      params,
    );
  });

  it('install(install(x)) is install(x)', () => {
    fc.assert(
      fc.property(docArb, fc.boolean(), ({ bytes }, control) => {
        const plan = control ? planB : planA;
        const once = install(bytes, plan);
        const twice = install(once, plan);
        expect(same(twice, once)).toBe(true);
        expect(jsonEqual(value(once), value(bytes))).toBe(false); // it did add something
      }),
      params,
    );
  });

  it('adds exactly the plan, never a duplicate, and nothing else changes', () => {
    fc.assert(
      fc.property(docArb, ({ bytes }) => {
        const before = value(bytes);
        const after = value(install(bytes, planB));
        expect(collectOurEntries(after)).toHaveLength(planB.length);
        // Everything but "hooks" is identical, key order included.
        const keys = (o: JsonObject) => Object.keys(o).filter((k) => k !== 'hooks');
        expect(keys(after)).toEqual(keys(before));
        for (const key of keys(before))
          expect(jsonEqual(after[key] as JsonValue, before[key] as JsonValue)).toBe(true);
      }),
      params,
    );
  });

  it('protected keys are identical (SR-020)', () => {
    fc.assert(
      fc.property(docArb, ({ bytes }) => {
        const before = value(bytes);
        const installed = value(install(bytes, planB));
        expect(jsonEqual(protectedValues(installed), protectedValues(before))).toBe(true);
        expect(
          jsonEqual(protectedValues(value(uninstall(install(bytes)))), protectedValues(before)),
        ).toBe(true);
        for (const key of PROTECTED_KEYS) {
          if (key in before)
            expect(JSON.stringify(installed[key])).toBe(JSON.stringify(before[key]));
        }
      }),
      params,
    );
  });

  it('the user hooks keep their order and content, before ours', () => {
    fc.assert(
      fc.property(docArb, ({ bytes }) => {
        const before = userHandlers(value(bytes));
        const after = userHandlers(value(install(bytes, planB)));
        expect([...after.entries()]).toEqual([...before.entries()]);
      }),
      params,
    );
  });

  it('reinstalling over another version/folder/control setting equals a clean install, and still uninstalls to x', () => {
    fc.assert(
      fc.property(docArb, ({ bytes }) => {
        const viaA = install(install(bytes, planA), planB);
        const clean = install(bytes, planB);
        expect(jsonEqual(value(viaA), value(clean))).toBe(true);
        expect(collectOurEntries(value(viaA))).toHaveLength(planB.length);
        expect(same(uninstall(viaA), bytes)).toBe(true);
      }),
      params,
    );
  });

  it('never pollutes prototypes, whatever the keys are', () => {
    fc.assert(
      fc.property(docArb, ({ bytes }) => {
        uninstall(install(bytes));
        expect(Object.keys(Object.prototype)).toEqual([]);
        expect(({} as Record<string, unknown>).polluted).toBeUndefined();
        expect(Object.getPrototypeOf(value(bytes))).toBeNull();
      }),
      params,
    );
  });
});

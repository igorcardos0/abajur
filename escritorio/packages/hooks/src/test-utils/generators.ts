import fc from 'fast-check';

import { OBSERVED_EVENTS } from '../hooks-block.ts';
import { BOM_TAB, CRLF4, LF2, type Layout } from './format.ts';

/**
 * Random `settings.json` content for the property tests. Documents are built as ordered entry lists (not as JS
 * objects) so keys such as `__proto__`, `constructor` and integer-like names keep their place, and are serialised
 * by hand in the same layout as `JSON.stringify` so the installer must give them back byte for byte.
 */

export type G =
  | { t: 'p'; v: string | number | boolean | null }
  | { t: 'a'; items: G[] }
  | { t: 'o'; entries: [string, G][] };

const unit = fc.constantFrom(
  'a',
  'b',
  'Z',
  '0',
  '9',
  ' ',
  '-',
  '_',
  '.',
  '/',
  '\\',
  '"',
  '\u00e9',
  '\u65e5',
  '\ud83d\ude00',
  '*',
  '|',
);
const text = fc.string({ unit, maxLength: 12 });
const hostile = fc.constantFrom(
  '__proto__',
  'constructor',
  'prototype',
  '0',
  '10',
  '2',
  'a b',
  '',
  'toString',
);
const keyName = fc.oneof({ weight: 3, arbitrary: text }, { weight: 1, arbitrary: hostile });

function uniqueEntries(entries: [string, G][]): [string, G][] {
  const seen = new Set<string>();
  return entries.filter(([k]) => (seen.has(k) ? false : (seen.add(k), true)));
}

export const jsonG: fc.Arbitrary<G> = fc.letrec<{ g: G }>((tie) => ({
  g: fc.oneof(
    {
      weight: 4,
      arbitrary: fc
        .oneof(
          text,
          fc.integer(),
          fc.double({ noNaN: true, noDefaultInfinity: true }),
          fc.boolean(),
          fc.constant(null),
        )
        .map((v): G => ({ t: 'p', v })),
    },
    {
      weight: 1,
      arbitrary: fc.array(tie('g'), { maxLength: 3 }).map((items): G => ({ t: 'a', items })),
    },
    {
      weight: 1,
      arbitrary: fc
        .array(fc.tuple(keyName, tie('g')), { maxLength: 3 })
        .map((entries): G => ({ t: 'o', entries: uniqueEntries(entries) })),
    },
  ),
})).g;

const obj = (entries: [string, G][]): G => ({ t: 'o', entries });
const str = (v: string): G => ({ t: 'p', v });

const matcherArb = fc.constantFrom('*', 'Bash', 'Edit|Write', 'mcp__.*', '');

function handlerArb(): fc.Arbitrary<G> {
  const extra = fc.array(
    fc.tuple(fc.constantFrom('timeout', 'async', 'statusMessage', 'onFailure', 'x-extra'), jsonG),
    { maxLength: 2 },
  );
  const withExtra = (base: [string, G][]) =>
    extra.map((more) => obj(uniqueEntries([...base, ...more])));
  return fc.oneof(
    // shell form
    text.chain((c) =>
      withExtra([
        ['type', str('command')],
        ['command', str(c)],
      ]),
    ),
    // exec form
    fc.tuple(text, fc.array(text, { maxLength: 3 })).chain(([c, a]) =>
      withExtra([
        ['type', str('command')],
        ['command', str(c)],
        ['args', { t: 'a', items: a.map(str) }],
      ]),
    ),
    // with an `if`
    text.chain((c) =>
      withExtra([
        ['type', str('command')],
        ['if', str('Bash(git *)')],
        ['command', str(c)],
      ]),
    ),
    // http
    text.chain((u) =>
      withExtra([
        ['type', str('http')],
        ['url', str('https://example.com/' + u)],
      ]),
    ),
    // decoys that look like ours but are not
    fc.constant(
      obj([
        ['type', str('command')],
        ['command', str('C:\\Tools\\escritorio-hook.exe')],
        ['args', { t: 'a', items: [str('observe')] }],
      ]),
    ),
    fc.constant(
      obj([
        ['type', str('command')],
        ['command', str('C:\\Tools\\other.exe')],
        ['args', { t: 'a', items: [str('--escritorio-hook=v1')] }],
      ]),
    ),
    fc.constant(
      obj([
        ['type', str('http')],
        ['url', str('http://127.0.0.1:4000/hooks/control')],
      ]),
    ),
  );
}

function groupArb(): fc.Arbitrary<G> {
  return fc
    .tuple(
      fc.option(matcherArb, { nil: undefined }),
      fc.array(handlerArb(), { minLength: 1, maxLength: 3 }),
      fc.boolean(),
      jsonG,
    )
    .map(([matcher, handlers, withExtra, extra]) => {
      const entries: [string, G][] = [];
      if (matcher !== undefined) entries.push(['matcher', str(matcher)]);
      entries.push(['hooks', { t: 'a', items: handlers }]);
      if (withExtra) entries.push(['description', extra]);
      return obj(entries);
    });
}

const eventName = fc.constantFrom(
  ...OBSERVED_EVENTS,
  'PermissionDenied',
  'ConfigChange',
  'CustomFuture',
);

/** `hooks` value: every container non-empty (see README: an empty container that we fill cannot be told apart later). */
export const hooksG: fc.Arbitrary<G> = fc
  .uniqueArray(fc.tuple(eventName, fc.array(groupArb(), { minLength: 1, maxLength: 3 })), {
    minLength: 1,
    maxLength: 6,
    selector: ([event]) => event,
  })
  .map((events) =>
    obj(events.map(([event, groups]) => [event, { t: 'a', items: groups }] as [string, G])),
  );

const PROTECTED: Record<string, fc.Arbitrary<G>> = {
  disableAllHooks: fc.boolean().map((v): G => ({ t: 'p', v })),
  allowManagedHooksOnly: fc.boolean().map((v): G => ({ t: 'p', v })),
  httpHookAllowedEnvVars: fc
    .array(text, { maxLength: 3 })
    .map((a): G => ({ t: 'a', items: a.map(str) })),
  allowedHttpHookUrls: fc
    .array(text, { maxLength: 3 })
    .map((a): G => ({ t: 'a', items: a.map(str) })),
  permissions: fc.constant(
    obj([
      ['allow', { t: 'a', items: [str('Read(*)')] }],
      ['deny', { t: 'a', items: [] }],
    ]),
  ),
  env: text.map((v) =>
    obj([
      ['ANTHROPIC_API_KEY', str('sk-ant-FAKE-' + v)],
      ['FOO', str('bar')],
    ]),
  ),
};

/** Root entries: protected keys, unknown keys, and (optionally) `hooks` somewhere in the middle. */
export const settingsG: fc.Arbitrary<G> = fc
  .tuple(
    fc
      .subarray(Object.entries(PROTECTED))
      .chain((chosen) =>
        fc.tuple(...chosen.map(([name, arb]) => arb.map((g): [string, G] => [name, g]))),
      ),
    fc.array(
      fc.tuple(
        keyName.filter((k) => k !== 'hooks' && !(k in PROTECTED)),
        jsonG,
      ),
      { maxLength: 4 },
    ),
    fc.option(hooksG, { nil: undefined }),
    fc.nat(10),
  )
  .map(([protectedEntries, unknown, hooks, position]) => {
    const entries = uniqueEntries([...protectedEntries, ...unknown]);
    if (hooks !== undefined)
      entries.splice(Math.min(position, entries.length), 0, ['hooks', hooks]);
    return obj(entries);
  });

export const layoutArb: fc.Arbitrary<Layout> = fc.oneof(
  fc.constantFrom(LF2, CRLF4, BOM_TAB),
  fc.record({
    indent: fc.constantFrom('  ', '    ', '\t', ' '),
    eol: fc.constantFrom('\n' as const, '\r\n' as const),
    bom: fc.boolean(),
    finalNewline: fc.boolean(),
  }),
);

function jsonText(g: G, layout: Layout, depth: number): string {
  const nl = layout.eol;
  const pad = (d: number) => layout.indent.repeat(d);
  switch (g.t) {
    case 'p':
      return JSON.stringify(g.v);
    case 'a':
      if (g.items.length === 0) return '[]';
      return `[${nl}${g.items.map((i) => pad(depth + 1) + jsonText(i, layout, depth + 1)).join(`,${nl}`)}${nl}${pad(depth)}]`;
    case 'o':
      if (g.entries.length === 0) return '{}';
      return `{${nl}${g.entries.map(([k, v]) => `${pad(depth + 1)}${JSON.stringify(k)}: ${jsonText(v, layout, depth + 1)}`).join(`,${nl}`)}${nl}${pad(depth)}}`;
  }
}

/** Bytes of `g` in the canonical layout of `layout` (what `JSON.stringify` would print, with `: ` after keys). */
export function toBytes(g: G, layout: Layout): Uint8Array {
  const body = jsonText(g, layout, 0) + (layout.finalNewline ? layout.eol : '');
  const encoded = new TextEncoder().encode(body);
  if (!layout.bom) return encoded;
  return Uint8Array.from([0xef, 0xbb, 0xbf, ...encoded]);
}

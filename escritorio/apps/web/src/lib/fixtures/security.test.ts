// Security rules of the renderer for the data layer (docs/design/ux/README.md section 8, SR-xx of the frontend): no dynamic
// code, no HTML injection, no Node or SDK in the code that ships, no storage of event content, no network beyond `fetch`
// of the own origin. A source scan, because these are the things a refactor reintroduces without anyone noticing.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const SRC = resolve(import.meta.dirname, '../..');
const ROOTS = [
  'lib/ipc',
  'lib/fixtures',
  'lib/scene',
  'lib/engine',
  'components/metrics',
  'app/metricas',
];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

const all = ROOTS.flatMap((root) => sources(join(SRC, root)));
const shipped = all.filter((f) => !/\.test\.tsx?$/.test(f) && !f.endsWith('testing.ts'));
const stripped = new Map<string, string>();
/** The source without comments (a rule written in a comment is not a violation), read once per file. */
function code(file: string): string {
  let text = stripped.get(file);
  if (text === undefined) {
    text = readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    stripped.set(file, text);
  }
  return text;
}

describe('the data layer follows the renderer rules', { timeout: 30_000 }, () => {
  it('scans the files it is meant to scan', () => {
    expect(shipped.length).toBeGreaterThan(40);
    expect(shipped.some((f) => f.endsWith('office-canvas.tsx'))).toBe(true);
  });

  it.each([
    ['dynamic code', /\beval\s*\(|new\s+Function\s*\(|setTimeout\s*\(\s*['"`]/],
    [
      'HTML injection',
      /dangerouslySetInnerHTML|\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML|document\.write/,
    ],
    [
      'Node in the renderer',
      /from\s+['"]node:|require\(|window\.require|\bprocess\.(?!env\.(NEXT_PUBLIC_[A-Z_]+|NODE_ENV)\b)/,
    ],
    ['the SDK', /@anthropic-ai|claude-agent-sdk/],
    ['browser storage of content', /\b(localStorage|sessionStorage|indexedDB)\b/],
    ['other transports', /\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|navigator\.sendBeacon/],
  ])('no %s in the code that ships', (_name, pattern) => {
    const offenders = shipped
      .filter((file) => pattern.test(code(file)))
      .map((f) => relative(SRC, f));
    expect(offenders).toEqual([]);
  });

  it('the only network call is fetch of the own origin, in the fixture source', () => {
    const fetching = shipped
      .filter((file) => /\bfetch\s*\(/.test(code(file)))
      .map((f) => relative(SRC, f).replaceAll('\\', '/'));
    expect(fetching).toEqual(['lib/fixtures/source.ts']);
    const source = code(join(SRC, 'lib/fixtures/source.ts'));
    expect(source).toContain("startsWith('/')");
    expect(source).not.toMatch(/https?:\/\//);
  });

  it('the fixtures adapter is only loaded with import(), never imported by the code that ships', () => {
    const importers = shipped
      .filter((f) => !f.includes(join('lib', 'fixtures')))
      .filter((f) => /from\s+['"]@\/lib\/fixtures['"]|from\s+['"]\.\.?\/fixtures/.test(code(f)))
      .map((f) => relative(SRC, f));
    expect(importers).toEqual([]);
    expect(code(join(SRC, 'lib/ipc/api.ts'))).toContain("import('@/lib/fixtures')");
  });

  it('the engine is only loaded on demand', () => {
    const staticImports = shipped.filter((f) =>
      /^import\s+(?!type\b)[^;]*from\s+['"]@escritorio\/office-engine['"]/m.test(code(f)),
    );
    expect(staticImports.map((f) => relative(SRC, f))).toEqual([]);
    expect(code(join(SRC, 'lib/engine/engine-loader.ts'))).toContain(
      "import('@escritorio/office-engine')",
    );
  });
});

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * Guard over the production sources (everything in src/ except tests and test-utils):
 * - no console.log / process.stdout (a hook-adjacent package must never print: HK-02);
 * - no literal path of the real Claude folder, no os.homedir(), no %LOCALAPPDATA% outside the one resolver;
 * - no process.env at all (paths and environment come in as parameters).
 */

const SRC = join(import.meta.dirname);

function productionFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'test-utils' && entry.name !== '__snapshots__')
        out.push(...productionFiles(full));
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
      out.push(full);
    }
  }
  return out;
}

/** Source without comments, so documentation may mention what the code must not do. */
function code(file: string): string {
  return readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

const files = productionFiles(SRC);

describe('production sources', () => {
  it('finds the modules to check', () => {
    expect(files.length).toBeGreaterThanOrEqual(15);
  });

  const forbidden: [string, RegExp, string[]][] = [
    ['console.log', /\bconsole\.log\b/, []],
    ['console.info/debug', /\bconsole\.(info|debug)\b/, []],
    ['process.stdout', /\bprocess\.stdout\b/, []],
    ['process.stderr', /\bprocess\.stderr\b/, []],
    ['literal ~/.claude path', /~[\\/]\.claude/, []],
    ['os.homedir()', /\bhomedir\s*\(/, []],
    ["import of 'node:os'", /from\s+['"](node:)?os['"]/, []],
    ['process.env', /\bprocess\.env\b/, []],
    ['LOCALAPPDATA', /LOCALAPPDATA/i, []],
    ['APPDATA literal', /\bAPPDATA\b/i, []],
    ['USERPROFILE outside paths.ts', /USERPROFILE/, ['paths.ts']],
    ['icacls (ACLs are the O2 task)', /icacls/i, []],
  ];

  it.each(forbidden)('has no %s', (_name, pattern, allowedIn) => {
    const offenders = files
      .filter((file) => !allowedIn.some((ok) => file.endsWith(ok)))
      .filter((file) => pattern.test(code(file)))
      .map((file) => relative(SRC, file));
    expect(offenders).toEqual([]);
  });

  it('no function has a default value that points at a real folder', () => {
    const offenders = files
      .filter((file) => /(=|\?\?)\s*['"`](C:\\|[A-Za-z]:\/|\/home\/|\/Users\/)/.test(code(file)))
      .map((file) => relative(SRC, file));
    expect(offenders).toEqual([]);
  });
});

// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { flattenSegments } from '../../scripts/flatten-segments.mjs';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('scripts/flatten-segments.mjs (O2-FE-02)', () => {
  it('writes the flat copy of each nested segment payload, the path the client router of the export asks for', () => {
    const out = mkdtempSync(join(tmpdir(), 'esc-flat-'));
    dirs.push(out);
    mkdirSync(join(out, 'historico', '__next.historico'), { recursive: true });
    writeFileSync(join(out, 'historico', '__next.historico', '__PAGE__.txt'), 'rsc');
    mkdirSync(join(out, '_next', 'static', '__next.x'), { recursive: true });
    writeFileSync(join(out, '_next', 'static', '__next.x', 'a.txt'), 'no');

    expect(flattenSegments(out)).toBe(1);
    expect(readFileSync(join(out, 'historico', '__next.historico.__PAGE__.txt'), 'utf8')).toBe('rsc');
    expect(existsSync(join(out, '_next', 'static', '__next.x.a.txt'))).toBe(false);
    // Idempotent: nothing new the second time.
    expect(flattenSegments(out)).toBe(0);
  });
});

// Folder tokens (single use, 10 min) and the SR-090 pre-flight with size limits, links refused and masking.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  FOLDER_TOKEN_TTL_MS,
  createFolderTokens,
  inspectFolder,
  inspectionIsComplete,
  isRootLevelFolder,
} from './folders.ts';
import { nodeFs } from './node-fs.ts';
import { fakeClock } from './test-support.ts';
import type { IpcFs } from './types.ts';

let tmp: string | undefined;
afterEach(async () => {
  if (tmp !== undefined) await rm(tmp, { recursive: true, force: true });
  tmp = undefined;
});

async function project(files: Record<string, string>): Promise<string> {
  tmp = await mkdtemp(path.join(os.tmpdir(), 'escritorio-folders-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(tmp, ...rel.split('/'));
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, content, 'utf8');
  }
  return tmp;
}

describe('folder tokens', () => {
  it('expire after 10 minutes and are single use', () => {
    const clock = fakeClock();
    let n = 0;
    const tokens = createFolderTokens(clock.now, () => `t${String((n += 1))}`);
    const a = tokens.issue({ cwd: 'C:\\p', displayPath: 'C:\\p', createdAt: clock.now() });
    expect(tokens.peek(a)?.cwd).toBe('C:\\p');
    tokens.consume(a);
    expect(tokens.peek(a)).toBeUndefined();
    const b = tokens.issue({ cwd: 'C:\\q', displayPath: 'C:\\q', createdAt: clock.now() });
    clock.advance(FOLDER_TOKEN_TTL_MS);
    expect(tokens.peek(b)).toBeUndefined();
  });

  it('keeps at most 16 live tokens', () => {
    const clock = fakeClock();
    let n = 0;
    const tokens = createFolderTokens(clock.now, () => `t${String((n += 1))}`);
    const ids = Array.from({ length: 20 }, () =>
      tokens.issue({ cwd: 'C:\\p', displayPath: 'C:\\p', createdAt: clock.now() }),
    );
    expect(tokens.peek(ids[0] ?? '')).toBeUndefined();
    expect(tokens.peek(ids[19] ?? '')).toBeDefined();
  });
});

describe('root-level warning', () => {
  it('Desktop itself and its direct children, case-insensitive', () => {
    const known = ['C:\\Users\\u\\Desktop', 'C:\\Users\\u\\Documents'];
    expect(isRootLevelFolder('C:\\Users\\u\\desktop\\site', known)).toBe(true);
    expect(isRootLevelFolder('C:\\Users\\u\\Desktop', known)).toBe(true);
    expect(isRootLevelFolder('C:\\Users\\u\\Desktop\\a\\b', known)).toBe(false);
    expect(isRootLevelFolder('D:\\work\\site', known)).toBe(false);
  });
});

describe('inspectFolder (SR-090)', () => {
  it('masks commands and rules, keeps only env names, hashes every file read', async () => {
    const fakeKey = `sk-ant-api03-${'Z'.repeat(80)}AA`;
    const dir = await project({
      '.claude/settings.json': JSON.stringify({
        hooks: {
          PreToolUse: [
            {
              matcher: 'Bash',
              hooks: [{ type: 'command', command: `curl -H "x-api-key: ${fakeKey}" https://x` }],
            },
          ],
        },
        env: { SECRET_TOKEN: fakeKey },
      }),
      '.claude/settings.local.json': '{ not json',
    });
    const r = await inspectFolder(nodeFs, dir, dir);
    expect(JSON.stringify(r)).not.toContain(fakeKey);
    expect(r.hooks[0]).toMatchObject({ event: 'PreToolUse', matcher: 'Bash' });
    expect(r.hooks[0]?.command).toContain('curl');
    expect(r.envNames).toEqual([{ file: '.claude/settings.json', name: 'SECRET_TOKEN' }]);
    expect(r.files.map((f) => [f.relativePath, f.status])).toEqual([
      ['.claude/settings.json', 'read'],
      ['.claude/settings.local.json', 'invalid_json'],
    ]);
    expect(r.files.every((f) => /^[0-9a-f]{64}$/.test(f.sha256 ?? ''))).toBe(true);
    expect(inspectionIsComplete(r)).toBe(false);
  });

  it('nothing found -> empty lists and no hash', async () => {
    const dir = await project({});
    const r = await inspectFolder(nodeFs, dir, dir);
    expect(r.files).toEqual([]);
    expect(r.settingsSha256).toBeNull();
    expect(inspectionIsComplete(r)).toBe(true);
  });

  it('caps every list at 100 items and says so', async () => {
    const allow = Array.from({ length: 150 }, (_, i) => `Bash(cmd${String(i)}:*)`);
    const dir = await project({
      '.claude/settings.json': JSON.stringify({ permissions: { allow } }),
    });
    const r = await inspectFolder(nodeFs, dir, dir);
    expect(r.allowRules).toHaveLength(100);
    expect(r.truncated).toBe(true);
  });

  it('the hash changes when a file changes', async () => {
    const dir = await project({ '.mcp.json': '{"mcpServers":{"a":{"command":"x"}}}' });
    const a = await inspectFolder(nodeFs, dir, dir);
    await writeFile(path.join(dir, '.mcp.json'), '{"mcpServers":{"a":{"command":"y"}}}', 'utf8');
    const b = await inspectFolder(nodeFs, dir, dir);
    expect(a.settingsSha256).not.toBe(b.settingsSha256);
  });

  it('refuses links and files over 1 MiB without reading them', async () => {
    const read: string[] = [];
    const fs: IpcFs = {
      ...nodeFs,
      lstat: (p) => {
        const isLink = p.endsWith('settings.json');
        const big = p.endsWith('.mcp.json');
        if (!isLink && !big) return Promise.reject(new Error('ENOENT'));
        return Promise.resolve({
          isFile: () => !isLink,
          isDirectory: () => false,
          isSymbolicLink: () => isLink,
          size: big ? 2 * 1024 * 1024 : 10,
        });
      },
      readFile: (p) => {
        read.push(p);
        return Promise.resolve(new Uint8Array());
      },
    };
    const r = await inspectFolder(fs, 'C:\\proj', 'C:\\proj');
    expect(r.files.map((f) => [f.relativePath, f.status, f.sha256])).toEqual([
      ['.claude/settings.json', 'not_allowed', null],
      ['.mcp.json', 'too_large', null],
    ]);
    expect(read).toEqual([]);
    expect(inspectionIsComplete(r)).toBe(false);
  });
});

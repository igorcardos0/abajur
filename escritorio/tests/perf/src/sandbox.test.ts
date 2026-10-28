import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  assertSandboxEnv,
  createSandbox,
  describeSettingsChange,
  isInsideOrSame,
  realClaudeDirs,
  removeSandbox,
  SANDBOX_VARIABLES,
  SandboxViolation,
  sandboxEnv,
  stampFile,
  type Sandbox,
} from './sandbox.ts';

const created: Sandbox[] = [];
const temp: string[] = [];

afterEach(async () => {
  for (const sandbox of created.splice(0)) await removeSandbox(sandbox);
  for (const dir of temp.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fresh(): Sandbox {
  const sandbox = createSandbox();
  created.push(sandbox);
  return sandbox;
}

describe('createSandbox', () => {
  it('creates one unique folder per call with every place the app writes inside it', () => {
    const a = fresh();
    const b = fresh();
    expect(a.root).not.toBe(b.root);
    for (const sandbox of [a, b]) {
      for (const place of [
        sandbox.localAppData,
        sandbox.dataDir,
        sandbox.spoolDir,
        sandbox.appData,
        sandbox.home,
        sandbox.userData,
        sandbox.claudeConfigDir,
        sandbox.settingsPath,
        sandbox.hooksBinDir,
      ]) {
        expect(isInsideOrSame(sandbox.root, place)).toBe(true);
      }
    }
  });

  it('lives under the OS temp folder, not in the repository nor in the real home', () => {
    const sandbox = fresh();
    expect(isInsideOrSame(tmpdir(), sandbox.root)).toBe(true);
    for (const real of realClaudeDirs()) expect(isInsideOrSame(real, sandbox.root)).toBe(false);
  });

  it('removes everything on removeSandbox', async () => {
    const sandbox = createSandbox();
    expect(await removeSandbox(sandbox)).toBe(true);
    expect(stampFile(sandbox.root).exists).toBe(false);
  });
});

describe('sandboxEnv', () => {
  it('sets exactly the guarded variables', () => {
    const env = sandboxEnv(fresh());
    expect(Object.keys(env).sort()).toEqual([...SANDBOX_VARIABLES].sort());
  });

  it('passes the guard', () => {
    const sandbox = fresh();
    expect(() => {
      assertSandboxEnv(sandboxEnv(sandbox), sandbox.root);
    }).not.toThrow();
  });
});

describe('assertSandboxEnv (the trava)', () => {
  it('refuses a missing variable', () => {
    const sandbox = fresh();
    const env: Record<string, string | undefined> = { ...sandboxEnv(sandbox) };
    delete env.CLAUDE_CONFIG_DIR;
    expect(() => {
      assertSandboxEnv(env, sandbox.root);
    }).toThrow(SandboxViolation);
  });

  it('refuses a relative path', () => {
    const sandbox = fresh();
    const env = { ...sandboxEnv(sandbox), APPDATA: 'appdata' };
    expect(() => {
      assertSandboxEnv(env, sandbox.root);
    }).toThrow(/absolute/);
  });

  it('refuses a variable that resolves outside the sandbox', () => {
    const sandbox = fresh();
    const outside = mkdtempSync(path.join(tmpdir(), 'perf-outside-'));
    temp.push(outside);
    const env = { ...sandboxEnv(sandbox), LOCALAPPDATA: outside };
    expect(() => {
      assertSandboxEnv(env, sandbox.root);
    }).toThrow(/outside/);
  });

  it('refuses a path inside the real Claude Code folder even when it is also inside the sandbox root', () => {
    const sandbox = fresh();
    const realDir = path.join(sandbox.root, 'fake-home', '.claude');
    const env = { ...sandboxEnv(sandbox), CLAUDE_CONFIG_DIR: path.join(realDir, 'projects') };
    expect(() => {
      assertSandboxEnv(env, sandbox.root, [realDir]);
    }).toThrow(/real Claude Code folder/);
  });

  it('refuses a value that is the real Claude folder itself', () => {
    const sandbox = fresh();
    const [real] = realClaudeDirs();
    if (real === undefined) throw new Error('no real dir');
    const env = {
      ...sandboxEnv(sandbox),
      ESCRITORIO_CLAUDE_SETTINGS_PATH: path.join(real, 'settings.json'),
    };
    expect(() => {
      assertSandboxEnv(env, sandbox.root);
    }).toThrow(SandboxViolation);
  });

  it('does not let a sibling folder with the same prefix pass as "inside"', () => {
    const sandbox = fresh();
    const sibling = `${sandbox.root}-sibling`;
    expect(isInsideOrSame(sandbox.root, sibling)).toBe(false);
  });
});

describe('realClaudeDirs', () => {
  it('lists ~/.claude and CLAUDE_CONFIG_DIR when set', () => {
    const dirs = realClaudeDirs('C:\\Users\\someone', { CLAUDE_CONFIG_DIR: 'C:\\cfg' });
    expect(dirs.map((dir) => dir.replaceAll('\\', '/'))).toEqual([
      'C:/Users/someone/.claude',
      path.resolve('C:\\cfg').replaceAll('\\', '/'),
    ]);
  });

  it('ignores an empty CLAUDE_CONFIG_DIR', () => {
    expect(realClaudeDirs('C:\\Users\\someone', { CLAUDE_CONFIG_DIR: '  ' })).toHaveLength(1);
  });
});

describe('settings.json stamp', () => {
  it('detects size, mtime and existence changes, and reports nothing when equal', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'perf-stamp-'));
    temp.push(dir);
    const file = path.join(dir, 'settings.json');
    expect(stampFile(file).exists).toBe(false);
    writeFileSync(file, '{}');
    const before = stampFile(file);
    expect(describeSettingsChange(before, stampFile(file))).toBe('');
    writeFileSync(file, '{"a":1}');
    expect(describeSettingsChange(before, stampFile(file))).toMatch(/size|mtime/);
    expect(describeSettingsChange(before, stampFile(path.join(dir, 'nope.json')))).toMatch(
      /exists/,
    );
  });
});

import path from 'node:path';

import type { CanUseTool } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';

import { buildSdkEnv } from './env.ts';
import {
  buildQueryOptions,
  describeQueryOptions,
  resolveBundledClaudeExecutable,
  resolveClaudeExecutable,
  toUnpackedPath,
  validatePermissionMode,
  type QueryOptionsConfig,
  type QueryOptionsDeps,
} from './options.ts';
import { isPermissionElevation } from './permission-mode.ts';
import { KEY_CANARY } from './test-support.ts';

const SOURCE_ENV = {
  PATH: 'C:\\Windows\\System32',
  SystemRoot: 'C:\\Windows',
  USERPROFILE: 'C:\\Users\\igord',
  APPDATA: 'C:\\Users\\igord\\AppData\\Roaming',
  LOCALAPPDATA: 'C:\\Users\\igord\\AppData\\Local',
  TEMP: 'C:\\Temp',
  TMP: 'C:\\Temp',
  ANTHROPIC_API_KEY: 'sk-ant-api03-DO-AMBIENTE-0000000000000000000000000000',
  AWS_SECRET_ACCESS_KEY: 'aws-secreto-0000000000000000000000',
};
const CWD = 'C:\\Users\\igord\\Projetos\\sandbox';
const EXE = 'C:\\app\\node_modules\\claude-agent-sdk-win32-x64\\claude.exe';

const canUseTool: CanUseTool = () => Promise.resolve({ behavior: 'deny', message: 'no' });

function deps(overrides: Partial<QueryOptionsDeps> = {}): QueryOptionsDeps {
  return {
    canUseTool,
    abortController: new AbortController(),
    executable: { path: EXE, source: 'bundled' },
    sourceEnv: SOURCE_ENV,
    ...overrides,
  };
}

function config(overrides: Partial<QueryOptionsConfig> = {}): QueryOptionsConfig {
  return {
    cwd: CWD,
    access: 'claude-login',
    permissionMode: 'default',
    projectSettings: { load: false },
    ...overrides,
  };
}

function build(c: QueryOptionsConfig, d: QueryOptionsDeps = deps()) {
  const result = buildQueryOptions(c, d);
  if (!result.ok) throw new Error(`unexpected failure: ${result.error.code}`);
  return result.data;
}

describe('buildQueryOptions', () => {
  it('applies the fixed options (SR-090, SR-094, SR-097)', () => {
    const d = deps();
    const options = build(config(), d);
    expect(options.settingSources).toEqual(['user']);
    expect(options.strictMcpConfig).toBe(true);
    expect(options.toolConfig).toEqual({ askUserQuestion: { previewFormat: 'markdown' } });
    expect(options.pathToClaudeCodeExecutable).toBe(EXE);
    expect(path.win32.isAbsolute(options.pathToClaudeCodeExecutable ?? '')).toBe(true);
    expect(options.cwd).toBe(CWD);
    expect(options.permissionMode).toBe('default');
    expect(options.persistSession).toBe(true);
    expect(options.canUseTool).toBe(canUseTool);
    expect(options.abortController).toBe(d.abortController);
  });

  it('never sets allowDangerouslySkipPermissions, in any mode', () => {
    for (const permissionMode of ['default', 'plan', 'dontAsk', 'acceptEdits', 'auto'] as const) {
      const options = build(config({ permissionMode, permissiveConfirmedByMain: true }));
      expect('allowDangerouslySkipPermissions' in options).toBe(false);
      expect(options.permissionMode).toBe(permissionMode);
    }
  });

  it('never uses the html preview format', () => {
    expect(JSON.stringify(build(config()))).not.toContain('html');
  });

  it('loads project settings only when told so: ["user","project"] and not strict', () => {
    const options = build(
      config({
        projectSettings: { load: true, confirmedByMain: true, settingsSha256: 'b'.repeat(64) },
      }),
    );
    expect(options.settingSources).toEqual(['user', 'project']);
    expect(options.strictMcpConfig).toBe(false);
  });

  it('claude-login: env is the allowlist with scrub and no keys, even with keys in the source', () => {
    const options = build(config());
    expect(options.env).toEqual(buildSdkEnv({ access: 'claude-login', source: SOURCE_ENV }));
    expect(options.env).not.toHaveProperty('ANTHROPIC_API_KEY');
    expect(options.env).not.toHaveProperty('AWS_SECRET_ACCESS_KEY');
    expect(options.env?.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB).toBe('1');
  });

  it('api-key: env carries the key, once, plus scrub', () => {
    const options = build(config({ access: 'api-key', apiKey: KEY_CANARY }));
    expect(options.env?.ANTHROPIC_API_KEY).toBe(KEY_CANARY);
    expect(options.env?.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB).toBe('1');
    expect(JSON.stringify(options.env).split(KEY_CANARY)).toHaveLength(2);
    expect(JSON.stringify(options.env)).not.toContain('DO-AMBIENTE');
  });

  it('passes the test options through and leaves the others unset', () => {
    const options = build(
      config({ model: 'haiku', maxTurns: 3, tools: ['AskUserQuestion'], persistSession: false }),
    );
    expect(options.model).toBe('haiku');
    expect(options.maxTurns).toBe(3);
    expect(options.tools).toEqual(['AskUserQuestion']);
    expect(options.persistSession).toBe(false);
    const plain = build(config());
    expect('model' in plain).toBe(false);
    expect('maxTurns' in plain).toBe(false);
    expect('tools' in plain).toBe(false);
    expect('stderr' in plain).toBe(false);
  });

  it('wires the stderr callback when given', () => {
    const stderr = (): void => undefined;
    expect(build(config(), deps({ stderr })).stderr).toBe(stderr);
  });

  it('refuses bypassPermissions and unconfirmed permissive modes', () => {
    const bypass = buildQueryOptions(
      config({ permissionMode: 'bypassPermissions' as unknown as 'default' }),
      deps(),
    );
    expect(!bypass.ok && bypass.error.code).toBe('PERMISSION_MODE_NOT_ALLOWED');
    for (const permissionMode of ['acceptEdits', 'auto'] as const) {
      const unconfirmed = buildQueryOptions(config({ permissionMode }), deps());
      expect(!unconfirmed.ok && unconfirmed.error.code).toBe('PERMISSION_MODE_NOT_ALLOWED');
    }
  });

  it('refuses a folder the policy forbids', () => {
    for (const cwd of ['C:\\', 'relativo', 'C:\\Users\\igord', '\\\\srv\\share\\x']) {
      const result = buildQueryOptions(config({ cwd }), deps());
      expect(!result.ok && result.error.code).toBe('FOLDER_NOT_ALLOWED');
    }
  });

  it('refuses an executable that is not an absolute .exe', () => {
    for (const p of ['claude.exe', 'C:\\x\\cli.js', '\\\\srv\\s\\claude.exe', 'C:\\x\\claude']) {
      const result = buildQueryOptions(
        config(),
        deps({ executable: { path: p, source: 'custom' } }),
      );
      expect(!result.ok && result.error.code).toBe('HOST_UNAVAILABLE');
    }
  });

  it('reports inconsistent access/key as an internal error without the key', () => {
    const result = buildQueryOptions(
      config({ access: 'claude-login', apiKey: KEY_CANARY }),
      deps(),
    );
    expect(!result.ok && result.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(result)).not.toContain('CANARIO');
  });
});

describe('describeQueryOptions (SR-052: no env in what is serialised)', () => {
  it('summarises the options without env, key or callbacks', () => {
    const options = build(config({ access: 'api-key', apiKey: KEY_CANARY, model: 'haiku' }));
    const summary = describeQueryOptions(options);
    expect(summary).toEqual({
      permissionMode: 'default',
      settingSources: 'user',
      strictMcpConfig: true,
      persistSession: true,
      hasEnv: true,
      allowedTools: 2,
      hooks: '',
      pathToClaudeCodeExecutable: EXE,
      model: 'haiku',
    });
    expect(JSON.stringify(summary)).not.toContain('CANARIO');
    expect(JSON.stringify(summary)).not.toContain('SCRUB');
    expect(JSON.stringify(summary)).not.toContain('.claude');
  });
});

describe('team folders: read without a card (hosted-perms)', () => {
  it('allows only reading time-dev and skills of %USERPROFILE%\\.claude', () => {
    const options = build(config());
    expect(options.allowedTools).toEqual([
      'Read(//c/Users/igord/.claude/time-dev/**)',
      'Read(//c/Users/igord/.claude/skills/**)',
    ]);
    // Never a write, never a bare tool name, never another folder of the configuration.
    for (const rule of options.allowedTools ?? []) {
      expect(rule.startsWith('Read(')).toBe(true);
      expect(rule).not.toMatch(/settings|credentials|agents|projects/);
    }
    expect(options.additionalDirectories).toBeUndefined();
    expect(options.disallowedTools).toBeUndefined();
  });

  it('is the same in every permission mode and in both access modes', () => {
    for (const permissionMode of ['default', 'plan', 'dontAsk', 'acceptEdits', 'auto'] as const) {
      expect(
        build(config({ permissionMode, permissiveConfirmedByMain: true })).allowedTools,
      ).toHaveLength(2);
    }
    expect(build(config({ access: 'api-key', apiKey: KEY_CANARY })).allowedTools).toHaveLength(2);
  });

  it('follows CLAUDE_CONFIG_DIR (the folder the CLI uses)', () => {
    const options = build(
      config(),
      deps({ sourceEnv: { ...SOURCE_ENV, CLAUDE_CONFIG_DIR: 'D:\\cfg\\.claude' } }),
    );
    expect(options.allowedTools).toEqual([
      'Read(//d/cfg/.claude/time-dev/**)',
      'Read(//d/cfg/.claude/skills/**)',
    ]);
  });

  it('adds no rule when the profile is unknown or cannot be named literally', () => {
    const noProfile = Object.fromEntries(
      Object.entries(SOURCE_ENV).filter(([k]) => k !== 'USERPROFILE'),
    );
    expect(build(config(), deps({ sourceEnv: noProfile })).allowedTools).toBeUndefined();
    expect(
      build(config(), deps({ sourceEnv: { ...SOURCE_ENV, USERPROFILE: 'C:\\Users\\A (B)' } }))
        .allowedTools,
    ).toBeUndefined();
  });
});

describe('resolveClaudeExecutable (SR-097)', () => {
  const exists = (known: string[]) => (file: string) => known.includes(file);
  const bundled = () => 'C:\\app\\node_modules\\sdk-win32-x64\\claude.exe';

  it('uses the injected bundled executable by default', () => {
    const result = resolveClaudeExecutable({
      cwd: CWD,
      resolveBundled: bundled,
      exists: exists([bundled()]),
    });
    expect(result).toEqual({ ok: true, data: { path: bundled(), source: 'bundled' } });
  });

  it('accepts a custom absolute .exe outside the folder', () => {
    const custom = 'C:\\Users\\igord\\.local\\bin\\claude.exe';
    const result = resolveClaudeExecutable({
      cwd: CWD,
      claudeExecutablePath: custom,
      resolveBundled: () => {
        throw new Error('not used');
      },
      exists: exists([custom]),
    });
    expect(result).toEqual({ ok: true, data: { path: custom, source: 'custom' } });
  });

  it.each([
    ['inside the folder', 'C:\\Users\\igord\\Projetos\\sandbox\\claude.exe'],
    ['deep inside the folder', 'C:\\Users\\igord\\Projetos\\sandbox\\bin\\x\\claude.exe'],
    ['inside the folder in other case', 'c:\\users\\IGORD\\projetos\\SANDBOX\\claude.exe'],
    ['inside the folder with forward slashes', 'C:/Users/igord/Projetos/sandbox/claude.exe'],
    [
      'inside the folder through ..',
      'C:\\Users\\igord\\Projetos\\sandbox\\..\\sandbox\\claude.exe',
    ],
  ])('rejects an executable %s', (_label, exe) => {
    const result = resolveClaudeExecutable({
      cwd: CWD,
      claudeExecutablePath: exe,
      resolveBundled: bundled,
      exists: () => true,
    });
    expect(!result.ok && result.error.errors?.[0]?.code).toBe('EXECUTABLE_INSIDE_CWD');
  });

  it('accepts a sibling whose name only starts like the folder', () => {
    const sibling = 'C:\\Users\\igord\\Projetos\\sandbox-tools\\claude.exe';
    const result = resolveClaudeExecutable({
      cwd: CWD,
      claudeExecutablePath: sibling,
      resolveBundled: bundled,
      exists: () => true,
    });
    expect(result.ok).toBe(true);
  });

  it.each([
    ['relative', 'claude.exe', 'EXECUTABLE_NOT_ABSOLUTE'],
    ['relative with folders', 'bin\\claude.exe', 'EXECUTABLE_NOT_ABSOLUTE'],
    ['UNC', '\\\\srv\\share\\claude.exe', 'EXECUTABLE_NOT_ABSOLUTE'],
    ['a script', 'C:\\tools\\cli.js', 'EXECUTABLE_NOT_EXE'],
    ['a module', 'C:\\tools\\cli.mjs', 'EXECUTABLE_NOT_EXE'],
    ['a batch file', 'C:\\tools\\claude.cmd', 'EXECUTABLE_NOT_EXE'],
    ['without extension', 'C:\\tools\\claude', 'EXECUTABLE_NOT_EXE'],
  ])('rejects a custom executable that is %s', (_label, exe, code) => {
    const result = resolveClaudeExecutable({
      cwd: CWD,
      claudeExecutablePath: exe,
      resolveBundled: bundled,
      exists: () => true,
    });
    expect(!result.ok && result.error.code).toBe('VALIDATION_FAILED');
    expect(!result.ok && result.error.errors?.[0]?.code).toBe(code);
  });

  it('rejects an executable that does not exist', () => {
    const result = resolveClaudeExecutable({
      cwd: CWD,
      claudeExecutablePath: 'C:\\tools\\claude.exe',
      resolveBundled: bundled,
      exists: () => false,
    });
    expect(!result.ok && result.error.errors?.[0]?.code).toBe('EXECUTABLE_NOT_FOUND');
  });

  it('reports a missing or misplaced bundled executable as HOST_UNAVAILABLE', () => {
    const missing = resolveClaudeExecutable({
      cwd: CWD,
      resolveBundled: () => {
        throw new Error('Cannot find module C:\\secret\\path');
      },
    });
    expect(!missing.ok && missing.error.code).toBe('HOST_UNAVAILABLE');
    expect(JSON.stringify(missing)).not.toContain('secret');

    const inside = resolveClaudeExecutable({
      cwd: 'C:\\app',
      resolveBundled: bundled,
      exists: () => true,
    });
    expect(!inside.ok && inside.error.code).toBe('HOST_UNAVAILABLE');
  });

  it.skipIf(process.platform !== 'win32')(
    'resolves the real bundled executable: absolute, .exe, existing, not in the sources',
    () => {
      const exe = resolveBundledClaudeExecutable();
      expect(path.win32.isAbsolute(exe)).toBe(true);
      expect(exe.toLowerCase().endsWith('claude.exe')).toBe(true);
      expect(exe).toContain('claude-agent-sdk-win32-x64');
      const real = resolveClaudeExecutable({
        cwd: CWD,
        resolveBundled: resolveBundledClaudeExecutable,
      });
      expect(real.ok, JSON.stringify(real)).toBe(true);
    },
  );
});

describe('toUnpackedPath (O4: the binary lives outside the asar)', () => {
  const inAsar =
    'C:\\Program Files\\Abajur\\resources\\app.asar\\node_modules\\sdk-win32-x64\\claude.exe';
  const unpacked =
    'C:\\Program Files\\Abajur\\resources\\app.asar.unpacked\\node_modules\\sdk-win32-x64\\claude.exe';

  it('points at the unpacked copy when it exists', () => {
    expect(toUnpackedPath(inAsar, (f) => f === unpacked)).toBe(unpacked);
    expect(toUnpackedPath(inAsar.replaceAll('\\', '/'), () => true)).toBe(
      unpacked.replaceAll('\\', '/'),
    );
  });

  it('leaves the path alone when there is no unpacked copy or no asar', () => {
    expect(toUnpackedPath(inAsar, () => false)).toBe(inAsar);
    expect(toUnpackedPath(unpacked, () => true)).toBe(unpacked);
    expect(toUnpackedPath('C:\\app\\node_modules\\x\\claude.exe', () => true)).toBe(
      'C:\\app\\node_modules\\x\\claude.exe',
    );
  });
});

describe('validatePermissionMode', () => {
  it('accepts the non-permissive modes unconditionally', () => {
    for (const mode of ['default', 'plan', 'dontAsk'] as const) {
      expect(validatePermissionMode(mode, { confirmed: false })).toEqual({ ok: true, data: mode });
    }
  });

  it('needs the main confirmation for permissive modes', () => {
    for (const mode of ['acceptEdits', 'auto'] as const) {
      const refused = validatePermissionMode(mode, { confirmed: false });
      expect(!refused.ok && refused.error.code).toBe('PERMISSION_MODE_NOT_ALLOWED');
      expect(validatePermissionMode(mode, { confirmed: true })).toEqual({ ok: true, data: mode });
    }
  });

  it('refuses bypassPermissions even when confirmed', () => {
    const refused = validatePermissionMode('bypassPermissions', { confirmed: true });
    expect(!refused.ok && refused.error.code).toBe('PERMISSION_MODE_NOT_ALLOWED');
  });

  it('refuses anything that is not an SDK mode as a validation failure', () => {
    for (const raw of ['yolo', '', 'DEFAULT', 3, null, undefined, {}]) {
      const refused = validatePermissionMode(raw, { confirmed: true });
      expect(!refused.ok && refused.error.code).toBe('VALIDATION_FAILED');
    }
  });

  it('treats every move to a more open mode as an elevation (SR-092)', () => {
    expect(validatePermissionMode('default', { confirmed: false, current: 'plan' }).ok).toBe(false);
    expect(validatePermissionMode('default', { confirmed: true, current: 'plan' }).ok).toBe(true);
    expect(validatePermissionMode('plan', { confirmed: false, current: 'default' }).ok).toBe(true);
    expect(validatePermissionMode('dontAsk', { confirmed: false, current: 'default' }).ok).toBe(
      true,
    );
    expect(validatePermissionMode('default', { confirmed: false, current: 'default' }).ok).toBe(
      true,
    );
    expect(isPermissionElevation('default', 'auto')).toBe(true);
    expect(isPermissionElevation('auto', 'acceptEdits')).toBe(false);
    expect(isPermissionElevation('acceptEdits', 'acceptEdits')).toBe(false);
  });
});

describe('PreToolUse of the host (USO-09: pause and stop of hosted agents)', () => {
  it('without the callback there are no SDK hooks', () => {
    expect(build(config()).hooks).toBeUndefined();
  });

  it('registers ONE PreToolUse callback for every tool, with a timeout above the longest pause', () => {
    const preToolUse = () => Promise.resolve({});
    const options = build(config(), deps({ preToolUse }));
    expect(Object.keys(options.hooks ?? {})).toEqual(['PreToolUse']);
    const matchers = options.hooks?.PreToolUse ?? [];
    expect(matchers).toHaveLength(1);
    expect(matchers[0]?.matcher).toBeUndefined();
    expect(matchers[0]?.hooks).toEqual([preToolUse]);
    // 600 s, like the control hook of the external sessions: a pause (565 s at most) never hits it.
    expect(matchers[0]?.timeout).toBe(600);
    expect(describeQueryOptions(options).hooks).toBe('PreToolUse');
  });
});

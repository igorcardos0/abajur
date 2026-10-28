import { describe, expect, it } from 'vitest';

import {
  API_KEY_VARIABLE,
  buildSdkEnv,
  buildUtilityEnv,
  ENV_ALLOWLIST,
  SUBPROCESS_SCRUB_VARIABLE,
} from './env.ts';
import { KEY_CANARY } from './test-support.ts';

const FULL_SOURCE: Record<string, string> = {
  PATH: 'C:\\Windows\\System32',
  PATHEXT: '.COM;.EXE',
  SystemRoot: 'C:\\Windows',
  COMSPEC: 'C:\\Windows\\System32\\cmd.exe',
  USERPROFILE: 'C:\\Users\\igord',
  APPDATA: 'C:\\Users\\igord\\AppData\\Roaming',
  LOCALAPPDATA: 'C:\\Users\\igord\\AppData\\Local',
  TEMP: 'C:\\Temp',
  TMP: 'C:\\Temp',
  CLAUDE_CONFIG_DIR: 'C:\\Users\\igord\\.claude-alt',
};
const SECRETS: Record<string, string> = {
  ANTHROPIC_API_KEY: 'sk-ant-api03-DO-AMBIENTE-0000000000000000000000000000',
  ANTHROPIC_AUTH_TOKEN: 'token-do-ambiente-0000000000000000',
  AWS_SECRET_ACCESS_KEY: 'aws-secreto-0000000000000000000000',
  GITHUB_TOKEN: 'ghp_0000000000000000000000000000000000',
  HOMEDRIVE: 'C:',
  HOMEPATH: '\\Users\\igord',
  NODE_OPTIONS: '--inspect',
  ELECTRON_RUN_AS_NODE: '1',
};

describe('buildSdkEnv', () => {
  it('claude-login: allowlist plus scrub, and no key even with keys in the source environment', () => {
    const env = buildSdkEnv({ access: 'claude-login', source: { ...FULL_SOURCE, ...SECRETS } });
    expect(Object.keys(env).sort()).toEqual([...ENV_ALLOWLIST, SUBPROCESS_SCRUB_VARIABLE].sort());
    expect(env).not.toHaveProperty('ANTHROPIC_API_KEY');
    expect(env).not.toHaveProperty('ANTHROPIC_AUTH_TOKEN');
    expect(env).not.toHaveProperty('AWS_SECRET_ACCESS_KEY');
    expect(JSON.stringify(env)).not.toContain('DO-AMBIENTE');
    expect(env[SUBPROCESS_SCRUB_VARIABLE]).toBe('1');
  });

  it('api-key: the key is the only addition', () => {
    const env = buildSdkEnv({
      access: 'api-key',
      apiKey: KEY_CANARY,
      source: { ...FULL_SOURCE, ...SECRETS },
    });
    expect(Object.keys(env).sort()).toEqual(
      [...ENV_ALLOWLIST, SUBPROCESS_SCRUB_VARIABLE, API_KEY_VARIABLE].sort(),
    );
    expect(env.ANTHROPIC_API_KEY).toBe(KEY_CANARY);
    expect(env).not.toHaveProperty('ANTHROPIC_AUTH_TOKEN');
    expect(JSON.stringify(env)).not.toContain('DO-AMBIENTE');
  });

  it('turns the scrub flag on even when the source turns it off', () => {
    const env = buildSdkEnv({
      access: 'claude-login',
      source: { ...FULL_SOURCE, CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '0' },
    });
    expect(env.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB).toBe('1');
  });

  it('omits CLAUDE_CONFIG_DIR when the source has none', () => {
    const { CLAUDE_CONFIG_DIR: _omit, ...source } = FULL_SOURCE;
    const env = buildSdkEnv({ access: 'claude-login', source });
    expect(env).not.toHaveProperty('CLAUDE_CONFIG_DIR');
    expect(env.PATH).toBe(FULL_SOURCE.PATH);
  });

  it('matches variable names without regard to case and writes the canonical name', () => {
    const env = buildUtilityEnv({ Path: 'C:\\bin', SYSTEMROOT: 'C:\\Windows', userprofile: 'C:\\u' });
    expect(env.PATH).toBe('C:\\bin');
    expect(env.SystemRoot).toBe('C:\\Windows');
    expect(env.USERPROFILE).toBe('C:\\u');
    expect(env).not.toHaveProperty('Path');
  });

  it('skips empty values, undefined values and values with a NUL', () => {
    const env = buildUtilityEnv({ PATH: '', TEMP: undefined, TMP: 'a\u0000b', APPDATA: 'C:\\a' });
    expect(Object.keys(env).sort()).toEqual(['APPDATA', SUBPROCESS_SCRUB_VARIABLE].sort());
  });

  it('is pure: it ignores process.env', () => {
    const env = buildSdkEnv({ access: 'claude-login', source: {} });
    expect(Object.keys(env)).toEqual([SUBPROCESS_SCRUB_VARIABLE]);
  });

  it('refuses inconsistent access/key combinations without echoing the key', () => {
    expect(() => buildSdkEnv({ access: 'api-key', source: {} })).toThrow(TypeError);
    expect(() => buildSdkEnv({ access: 'api-key', apiKey: '', source: {} })).toThrow(TypeError);
    let message = '';
    try {
      buildSdkEnv({ access: 'claude-login', apiKey: KEY_CANARY, source: {} });
    } catch (err) {
      message = err instanceof Error ? err.message : '';
    }
    expect(message).not.toBe('');
    expect(message).not.toContain('CANARIO');
  });
});

describe('buildUtilityEnv', () => {
  it('has the same allowlist as the SDK environment and never a key', () => {
    const env = buildUtilityEnv({ ...FULL_SOURCE, ...SECRETS });
    expect(Object.keys(env).sort()).toEqual([...ENV_ALLOWLIST, SUBPROCESS_SCRUB_VARIABLE].sort());
    expect(JSON.stringify(env)).not.toContain('DO-AMBIENTE');
  });
});

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { electronEnv } from '../../scripts/lib/electron.ts';

const TEST_VARIABLES = [
  'ELECTRON_RUN_AS_NODE',
  'ESCRITORIO_RENDERER_URL',
  'ESCRITORIO_TEST_HIDE_WINDOW',
  'ESCRITORIO_USER_DATA_DIR',
] as const;

describe('electronEnv (environment of the Electron the scripts start)', () => {
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const name of TEST_VARIABLES) {
      saved[name] = process.env[name];
      process.env[name] = 'inherited';
    }
  });
  afterEach(() => {
    for (const name of TEST_VARIABLES) {
      if (saved[name] === undefined) Reflect.deleteProperty(process.env, name);
      else process.env[name] = saved[name];
    }
  });

  it('drops every inherited test variable, so dev and start use the real profile and a visible window', () => {
    const env = electronEnv(undefined);
    for (const name of TEST_VARIABLES) expect(env[name], name).toBeUndefined();
  });

  it('sets only the renderer URL when a dev renderer is wanted', () => {
    const env = electronEnv('http://127.0.0.1:3417');
    expect(env.ESCRITORIO_RENDERER_URL).toBe('http://127.0.0.1:3417');
    expect(env.ESCRITORIO_USER_DATA_DIR).toBeUndefined();
    expect(env.ESCRITORIO_TEST_HIDE_WINDOW).toBeUndefined();
  });
});

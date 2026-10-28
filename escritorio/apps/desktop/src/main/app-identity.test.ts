import { describe, expect, it } from 'vitest';

import { APP_USER_MODEL_ID, applyAppUserModelId } from './app-identity.ts';

describe('AppUserModelID', () => {
  it('is the documented, stable id (the installer of task O4 must use the same one)', () => {
    expect(APP_USER_MODEL_ID).toBe('app.escritorio.desktop');
  });

  it('is a valid AppUserModelID: at most 128 characters, no spaces, at least two dot-separated parts', () => {
    expect(APP_USER_MODEL_ID.length).toBeLessThanOrEqual(128);
    expect(APP_USER_MODEL_ID).not.toMatch(/\s/);
    expect(APP_USER_MODEL_ID).toMatch(/^[A-Za-z0-9]+(\.[A-Za-z0-9]+)+$/);
  });

  it('is set on Windows', () => {
    const calls: string[] = [];
    const applied = applyAppUserModelId(
      {
        setAppUserModelId: (id) => {
          calls.push(id);
        },
      },
      'win32',
    );
    expect(applied).toBe(true);
    expect(calls).toEqual([APP_USER_MODEL_ID]);
  });

  it.each(['darwin', 'linux'] as const)('is not set on %s', (platform) => {
    const calls: string[] = [];
    const applied = applyAppUserModelId(
      {
        setAppUserModelId: (id) => {
          calls.push(id);
        },
      },
      platform,
    );
    expect(applied).toBe(false);
    expect(calls).toEqual([]);
  });
});

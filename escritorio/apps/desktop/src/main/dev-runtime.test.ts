import { describe, expect, it } from 'vitest';

import { resolveDevRuntime } from './dev-runtime.ts';

describe('resolveDevRuntime (SEC-037 / SR-080)', () => {
  it('production mode always runs the runtime, whatever the variable says', () => {
    expect(resolveDevRuntime({}, 'production')).toEqual({ enabled: true });
    expect(resolveDevRuntime({ ESCRITORIO_DEV_RUNTIME: '0' }, 'production')).toEqual({
      enabled: true,
    });
  });

  it('development mode starts the runtime only with an explicit 1/true', () => {
    expect(resolveDevRuntime({ ESCRITORIO_DEV_RUNTIME: '1' }, 'development')).toEqual({
      enabled: true,
    });
    expect(resolveDevRuntime({ ESCRITORIO_DEV_RUNTIME: 'true' }, 'development')).toEqual({
      enabled: true,
    });
    for (const raw of [undefined, '', '0', 'false']) {
      const d = resolveDevRuntime({ ESCRITORIO_DEV_RUNTIME: raw }, 'development');
      expect(d.enabled, String(raw)).toBe(false);
      expect(d.warning).toContain('ESCRITORIO_DEV_RUNTIME=1');
    }
  });

  it('an unknown value keeps the runtime off and says why', () => {
    const d = resolveDevRuntime({ ESCRITORIO_DEV_RUNTIME: 'yes' }, 'development');
    expect(d).toMatchObject({ enabled: false });
    expect(d.warning).toContain('must be 1, true, 0 or false');
  });
});

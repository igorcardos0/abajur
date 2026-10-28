import { describe, expect, it } from 'vitest';

describe('@escritorio/office-engine', () => {
  it('exposes the public entry points of API.md', async () => {
    const mod = await import('./index.ts');

    expect(typeof mod.createOffice).toBe('function');
    expect(mod.OFFICE_API_VERSION).toBe('1.1.0');
    expect(typeof mod.exposePerfHook).toBe('function');
    expect(new mod.OfficeError('webgl-unavailable').code).toBe('webgl-unavailable');
  });
});

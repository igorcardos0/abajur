import { describe, expect, it } from 'vitest';

describe('@escritorio/office-engine', () => {
  it('loads the module entry point', async () => {
    const mod = await import('./index');

    expect(Object.keys(mod)).toEqual([]);
  });
});

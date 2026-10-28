import { describe, expect, it } from 'vitest';

describe('@escritorio/core', () => {
  it('loads the module entry points', async () => {
    const main = await import('./index.ts');
    const redact = await import('./redact/index.ts');

    expect(main).toBeTypeOf('object');
    expect(redact).toBeTypeOf('object');
  });
});

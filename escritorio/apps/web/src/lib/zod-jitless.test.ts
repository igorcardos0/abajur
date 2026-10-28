import { IPC_CONTRACT } from '@escritorio/contracts';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { createDefaultApi } from '@/lib/ipc';

describe('zod runs jitless in the renderer (no eval probe under the CSP)', () => {
  it('the IPC layer turns jitless on before any schema is parsed', () => {
    expect(typeof createDefaultApi).toBe('function');
    expect(z.config().jitless).toBe(true);
  });

  it('parsing a contract schema never calls the Function constructor', () => {
    const spy = vi.spyOn(globalThis, 'Function');
    const parsed = IPC_CONTRACT.getConnectionState.output.safeParse({
      ingest: 'live',
      controlServer: 'up',
      hooks: 'installed',
      lastEventAt: null,
    });
    expect(parsed.success).toBe(true);
    // The probe of zod is exactly `new Function("")`; other callers of the constructor (the test runner) do not count.
    const probes = spy.mock.calls.filter((args) => args.length === 1 && args[0] === '');
    expect(probes).toEqual([]);
    spy.mockRestore();
  });
});

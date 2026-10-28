import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import type { Options, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it, vi } from 'vitest';

import {
  CANCEL_QUEUED_CAPABILITY,
  openSdkSession,
  parseInterruptReceipt,
  SDK_CONTRACT_VERSION,
  type QueryLike,
} from './sdk-adapter.ts';

const prompt: AsyncIterable<SDKUserMessage> = {
  [Symbol.asyncIterator]: () => ({
    next: () => new Promise<IteratorResult<SDKUserMessage>>(() => undefined),
  }),
};

function fakeQuery(receipt: unknown = { still_queued: [] }) {
  const q = {
    interrupt: vi.fn((_options?: { cancelQueued?: boolean }) => Promise.resolve(receipt)),
    setPermissionMode: vi.fn(() => Promise.resolve()),
    close: vi.fn(),
    [Symbol.asyncIterator]: () => ({
      next: () => Promise.resolve({ done: true as const, value: undefined }),
    }),
  };
  return q satisfies QueryLike;
}

describe('SDK contract (installed sdk.mjs)', () => {
  const require = createRequire(import.meta.url);
  const entry = require.resolve('@anthropic-ai/claude-agent-sdk');
  const dir = path.dirname(entry);

  it('is the pinned version', () => {
    const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as {
      version: string;
    };
    expect(pkg.version).toBe(SDK_CONTRACT_VERSION);
  });

  it('interrupt(e) still sends cancel_queued:true when e.cancelQueued === true (untyped option)', () => {
    const source = readFileSync(entry, 'utf8');
    // `async interrupt(e){ … this.request({subtype:"interrupt", ...e?.cancelQueued===!0&&{cancel_queued:!0}}) …`
    const branch =
      /async interrupt\((\w+)\)\{[^]{0,200}?subtype:"interrupt",\.\.\.\1\?\.cancelQueued===!0&&\{cancel_queued:!0\}/;
    expect(branch.test(source)).toBe(true);
    // The receipt fields the adapter reads.
    expect(source).toContain('response?.still_queued');
    expect(source).toContain('response?.cancelled');
  });

  it('the public type still declares interrupt() without arguments (why the adapter exists)', () => {
    const types = readFileSync(path.join(dir, 'sdk.d.ts'), 'utf8');
    expect(types).toContain('interrupt(): Promise<SDKControlInterruptResponse | undefined>;');
    expect(types).toContain(`'${CANCEL_QUEUED_CAPABILITY}'`);
  });
});

describe('openSdkSession', () => {
  const options = {} as Options;

  it('passes prompt and options to query()', () => {
    const q = fakeQuery();
    const queryFn = vi.fn(() => q);
    const session = openSdkSession(queryFn, prompt, options);
    expect(queryFn).toHaveBeenCalledWith({ prompt, options });
    expect(session.messages).toBe(q);
  });

  it('uses cancelQueued only with the capability', async () => {
    const q = fakeQuery({ still_queued: [], cancelled: ['u1'] });
    const session = openSdkSession(() => q, prompt, options);
    session.setCapabilities(['interrupt_receipt_v1', CANCEL_QUEUED_CAPABILITY]);
    expect(session.supportsCancelQueued).toBe(true);
    const receipt = await session.interrupt(true);
    expect(q.interrupt).toHaveBeenCalledWith({ cancelQueued: true });
    expect(receipt).toEqual({ stillQueued: [], cancelled: ['u1'], usedCancelQueued: true });
  });

  it('degrades to a plain interrupt without the capability', async () => {
    const q = fakeQuery({ still_queued: ['u2'] });
    const session = openSdkSession(() => q, prompt, options);
    session.setCapabilities(['interrupt_receipt_v1']);
    const receipt = await session.interrupt(true);
    expect(q.interrupt).toHaveBeenCalledWith();
    expect(receipt).toEqual({ stillQueued: ['u2'], cancelled: [], usedCancelQueued: false });
  });

  it('a plain interrupt never sends the option', async () => {
    const q = fakeQuery();
    const session = openSdkSession(() => q, prompt, options);
    session.setCapabilities([CANCEL_QUEUED_CAPABILITY]);
    await session.interrupt(false);
    expect(q.interrupt).toHaveBeenCalledWith();
  });

  it('close() is idempotent and never throws', () => {
    const q = fakeQuery();
    q.close.mockImplementation(() => {
      throw new Error('gone');
    });
    const session = openSdkSession(() => q, prompt, options);
    expect(() => {
      session.close();
      session.close();
    }).not.toThrow();
    expect(q.close).toHaveBeenCalledTimes(1);
  });

  it('forwards setPermissionMode', async () => {
    const q = fakeQuery();
    const session = openSdkSession(() => q, prompt, options);
    await session.setPermissionMode('plan');
    expect(q.setPermissionMode).toHaveBeenCalledWith('plan');
  });
});

describe('parseInterruptReceipt', () => {
  it('tolerates older CLIs and garbage', () => {
    expect(parseInterruptReceipt(undefined, false)).toEqual({
      stillQueued: [],
      cancelled: [],
      usedCancelQueued: false,
    });
    expect(parseInterruptReceipt({ still_queued: 'x', cancelled: [1, 'ok', ''] }, true)).toEqual({
      stillQueued: [],
      cancelled: ['ok'],
      usedCancelQueued: true,
    });
  });
});

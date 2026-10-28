import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { MessageStatusPayloadSchema } from '@escritorio/contracts';
import { describe, expect, it } from 'vitest';

import { createInputQueue, type MessageStatusPayload } from './input-queue.ts';

const ID_1 = '0190a6b0-7c1e-7a3e-8b4d-2f6a1c9d5e12';
const ID_2 = '0190a6b0-7c1e-7a3e-8b4d-2f6a1c9d5e13';
const ID_3 = '0190a6b0-7c1e-7a3e-8b4d-2f6a1c9d5e14';
const PROMPT_UUID = '6f9a0c2e-1b3d-4e5f-8a7b-9c0d1e2f3a4b';

function setup() {
  const statuses: MessageStatusPayload[] = [];
  const queue = createInputQueue({
    now: () => Date.parse('2026-10-28T12:00:00.000Z'),
    uuid: () => PROMPT_UUID,
    onStatus: (s) => statuses.push(s),
  });
  const iterator = queue[Symbol.asyncIterator]();
  return { queue, statuses, iterator };
}

const text = (m: SDKUserMessage): unknown => m.message.content;

describe('input queue', () => {
  it('yields messages in order with the messageId as SDK uuid', async () => {
    const { queue, statuses, iterator } = setup();
    expect(queue.push({ text: 'primeiro' })).toBe('queued');
    expect(queue.push({ messageId: ID_1, text: 'segundo' })).toBe('queued');
    const a = await iterator.next();
    const b = await iterator.next();
    expect(a.done).toBe(false);
    expect(text(a.value as SDKUserMessage)).toBe('primeiro');
    expect((a.value as SDKUserMessage).uuid).toBe(PROMPT_UUID);
    expect((a.value as SDKUserMessage).parent_tool_use_id).toBeNull();
    expect(text(b.value as SDKUserMessage)).toBe('segundo');
    expect((b.value as SDKUserMessage).uuid).toBe(ID_1);
    // The initial prompt has no status; the send goes queued -> delivered.
    expect(statuses.map((s) => [s.messageId, s.status])).toEqual([
      [ID_1, 'queued'],
      [ID_1, 'delivered'],
    ]);
    for (const s of statuses) expect(MessageStatusPayloadSchema.safeParse(s).success).toBe(true);
  });

  it('waits for the next push', async () => {
    const { queue, iterator } = setup();
    const pending = iterator.next();
    queue.push({ messageId: ID_1, text: 'depois' });
    const r = await pending;
    expect(text(r.value as SDKUserMessage)).toBe('depois');
  });

  it('cancelPending drops what the SDK has not pulled (failed/cancelled)', async () => {
    const { queue, statuses, iterator } = setup();
    queue.push({ messageId: ID_1, text: 'um' });
    await iterator.next();
    queue.push({ messageId: ID_2, text: 'dois' });
    queue.push({ messageId: ID_3, text: 'três' });
    expect(queue.size).toBe(2);
    expect(queue.cancelPending()).toBe(2);
    expect(queue.size).toBe(0);
    const failed = statuses.filter((s) => s.status === 'failed');
    expect(failed.map((s) => [s.messageId, s.reason])).toEqual([
      [ID_2, 'cancelled'],
      [ID_3, 'cancelled'],
    ]);
  });

  it('markCancelled only applies to delivered messages, once', async () => {
    const { queue, statuses, iterator } = setup();
    queue.push({ messageId: ID_1, text: 'um' });
    queue.push({ messageId: ID_2, text: 'dois' });
    await iterator.next();
    expect(queue.markCancelled(ID_2)).toBe(false); // still local
    expect(queue.markCancelled('5b3c8e1a-6c0e-4f6b-9a67-0d1e2f3a4b5c')).toBe(false); // unknown
    expect(queue.markCancelled(ID_1)).toBe(true);
    expect(queue.markCancelled(ID_1)).toBe(false);
    expect(statuses.at(-1)).toMatchObject({
      messageId: ID_1,
      status: 'failed',
      reason: 'cancelled',
    });
  });

  it('end() finishes the iterator after draining and refuses new input', async () => {
    const { queue, iterator } = setup();
    queue.push({ messageId: ID_1, text: 'um' });
    queue.end();
    expect(queue.ended).toBe(true);
    expect(queue.push({ messageId: ID_2, text: 'dois' })).toBe('closed');
    expect((await iterator.next()).done).toBe(false);
    expect((await iterator.next()).done).toBe(true);
  });

  it('end() wakes a waiting consumer', async () => {
    const { queue, iterator } = setup();
    const pending = iterator.next();
    queue.end();
    expect((await pending).done).toBe(true);
  });

  it('return() from the consumer fails what was left (session_ended)', async () => {
    const { queue, statuses, iterator } = setup();
    queue.push({ messageId: ID_1, text: 'um' });
    await iterator.return?.();
    expect(statuses.at(-1)).toMatchObject({
      messageId: ID_1,
      status: 'failed',
      reason: 'session_ended',
    });
    expect(queue.push({ messageId: ID_2, text: 'dois' })).toBe('closed');
  });

  it('failPending reports session_ended', () => {
    const { queue, statuses } = setup();
    queue.push({ messageId: ID_1, text: 'um' });
    queue.push({ text: 'sem status' });
    expect(queue.failPending()).toBe(1);
    expect(statuses.at(-1)).toMatchObject({ status: 'failed', reason: 'session_ended' });
  });

  it('a throwing status listener does not break the stream', async () => {
    const queue = createInputQueue({
      now: () => 0,
      uuid: () => PROMPT_UUID,
      onStatus: () => {
        throw new Error('listener');
      },
    });
    queue.push({ messageId: ID_1, text: 'um' });
    const r = await queue[Symbol.asyncIterator]().next();
    expect(r.done).toBe(false);
  });
});

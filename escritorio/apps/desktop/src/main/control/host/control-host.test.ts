import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createFakeDeps, type FakeDeps } from '../service/test-fakes.ts';
import { startControlHost, type HostChannel } from './control-host.ts';
import {
  EXIT_INIT_INVALID,
  EXIT_OK,
  EXIT_PIPE_IN_USE,
  parseUtilityMessage,
  type UtilityMessage,
} from './port-protocol.ts';

const target = { sessionId: 'sess-0123456789abcdef', agentId: 'agent-a' };

function memChannel(): {
  channel: HostChannel;
  out: UtilityMessage[];
  raw: unknown[];
  send(m: unknown): void;
  close(): void;
} {
  const out: UtilityMessage[] = [];
  const raw: unknown[] = [];
  let listener: ((d: unknown) => void) | undefined;
  let onClose: (() => void) | undefined;
  return {
    channel: {
      post(m) {
        const copy = structuredClone(m);
        raw.push(copy);
        const parsed = parseUtilityMessage(copy);
        if (parsed === null) throw new Error('host posted an invalid message');
        out.push(parsed);
      },
      onMessage(l) {
        listener = l;
      },
      onClose(l) {
        onClose = l;
      },
    },
    out,
    raw,
    send(m) {
      listener?.(structuredClone(m));
    },
    close() {
      onClose?.();
    },
  };
}

let dataDir: string;
let fake: FakeDeps;
beforeEach(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), 'escritorio-ctl-host-'));
  fake = createFakeDeps();
});
afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

function init(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'init',
    v: 1,
    dataDir,
    pipeName: '\\\\.\\pipe\\escritorio-ctl-test-host',
    key: new Uint8Array(32).fill(9),
    options: { restrictAcl: false, fileLog: false },
    ...over,
  };
}

function start(rawInit: unknown, ch = memChannel()) {
  const exit = vi.fn<(code: number) => void>();
  const host = startControlHost(rawInit, {
    channel: ch.channel,
    exit,
    processHandlers: false,
    serviceOverrides: { deps: fake.deps },
  });
  return { ch, exit, host };
}

function responseOf(ch: ReturnType<typeof memChannel>, id: number): UtilityMessage | undefined {
  return ch.out.find((m) => m.type === 'response' && m.id === id);
}

describe('control host', () => {
  it('exits with EXIT_INIT_INVALID on an invalid init, without starting anything', async () => {
    const { ch, exit } = start({ ...init(), key: 'not bytes' });
    await vi.waitFor(() => {
      expect(exit).toHaveBeenCalledWith(EXIT_INIT_INVALID);
    });
    expect(ch.out).toContainEqual({ type: 'status', server: 'failed', code: 'init_invalid' });
    expect(fake.running()).toBe(false);
  });

  it('reports up + snapshot, answers commands, forwards events and wipes the init key', async () => {
    const msg = init();
    const { ch, host } = start(msg);
    await host.ready;
    expect(ch.out[0]).toMatchObject({ type: 'status', server: 'up', aclApplied: false });
    expect(ch.out.some((m) => m.type === 'snapshot')).toBe(true);
    // The pipe server holds its own copy: the key bytes received in init are wiped.
    expect(Array.from(msg.key as Uint8Array).every((b) => b === 0)).toBe(true);
    expect(fake.running()).toBe(true);

    ch.send({ type: 'command', id: 1, cmd: 'enqueueMessage', args: { target, text: 'olá' } });
    await vi.waitFor(() => {
      expect(responseOf(ch, 1)).toMatchObject({ ok: true });
    });
    const call = fake.call({
      session_id: target.sessionId,
      agent_id: target.agentId,
      tool_use_id: 'toolu_x',
    });
    expect(call.responses[0]?.action).toBe('message');
    expect(ch.out.some((m) => m.type === 'event' && m.event.type === 'message_delivered')).toBe(
      true,
    );
    // No response, event or status carries the text.
    expect(JSON.stringify(ch.raw)).not.toContain('olá');
  });

  it('answers invalid_command to an invalid command with a readable id and drops the rest', async () => {
    const { ch, host } = start(init());
    await host.ready;
    ch.send({ type: 'command', id: 7, cmd: 'approve', args: {} });
    ch.send('garbage');
    await vi.waitFor(() => {
      expect(responseOf(ch, 7)).toEqual({
        type: 'response',
        id: 7,
        ok: false,
        error: 'invalid_command',
      });
    });
  });

  it('maps domain refusals to their codes', async () => {
    const { ch, host } = start(
      init({ options: { restrictAcl: false, fileLog: false, maxPauseMs: 1_000 } }),
    );
    await host.ready;
    ch.send({ type: 'command', id: 2, cmd: 'enqueueMessage', args: { target, text: '   ' } });
    ch.send({ type: 'command', id: 3, cmd: 'pause', args: { target, durationMs: 2_000 } });
    await vi.waitFor(() => {
      expect(responseOf(ch, 2)).toEqual({
        type: 'response',
        id: 2,
        ok: false,
        error: 'text_empty',
      });
      expect(responseOf(ch, 3)).toEqual({
        type: 'response',
        id: 3,
        ok: false,
        error: 'duration_invalid',
      });
    });
  });

  it('maps queue_full and answers stopSession with the cancelled messages (snapshot shows the session)', async () => {
    const { ch, host } = start(init());
    await host.ready;
    for (let i = 0; i < 100; i++) {
      ch.send({
        type: 'command',
        id: 100 + i,
        cmd: 'enqueueMessage',
        args: { target, text: `m${String(i)}` },
      });
    }
    await vi.waitFor(() => {
      expect(responseOf(ch, 199)).toMatchObject({ ok: true });
    });
    ch.send({ type: 'command', id: 200, cmd: 'enqueueMessage', args: { target, text: 'cheia' } });
    await vi.waitFor(() => {
      expect(responseOf(ch, 200)).toEqual({
        type: 'response',
        id: 200,
        ok: false,
        error: 'queue_full',
      });
    });
    ch.send({
      type: 'command',
      id: 201,
      cmd: 'stopSession',
      args: { sessionId: target.sessionId },
    });
    await vi.waitFor(() => {
      const r = responseOf(ch, 201);
      expect(r).toMatchObject({ type: 'response', ok: true });
      if (r?.type !== 'response' || !r.ok) throw new Error('no response');
      expect((r.value as { cancelledMessageIds: string[] }).cancelledMessageIds).toHaveLength(100);
    });
    expect(fake.call({ session_id: target.sessionId, agent_id: 'agent-novo' }).responses).toEqual([
      { action: 'deny' },
    ]);
    await vi.waitFor(() => {
      const last = ch.out.filter((m) => m.type === 'snapshot').at(-1);
      expect(
        last?.type === 'snapshot' ? last.snapshot.stoppedSessions.map((s) => s.sessionId) : [],
      ).toEqual([target.sessionId]);
    });
  });

  it('posts pipe_in_use and exits with EXIT_PIPE_IN_USE when the name is taken', async () => {
    fake.pipeInUse = true;
    const { ch, exit, host } = start(init());
    await host.ready;
    expect(ch.out).toContainEqual({
      type: 'status',
      server: 'pipe_in_use',
      pipeName: '\\\\.\\pipe\\escritorio-ctl-test-host',
    });
    expect(exit).toHaveBeenCalledWith(EXIT_PIPE_IN_USE);
  });

  it('shutdown releases held calls, answers and exits 0', async () => {
    const { ch, exit, host } = start(init());
    await host.ready;
    ch.send({ type: 'command', id: 1, cmd: 'pause', args: { target } });
    await vi.waitFor(() => {
      expect(responseOf(ch, 1)).toMatchObject({ ok: true });
    });
    const held = fake.call({ session_id: target.sessionId, agent_id: target.agentId });
    expect(held.responses).toEqual([]);
    ch.send({ type: 'command', id: 0, cmd: 'shutdown', args: {} });
    await vi.waitFor(() => {
      expect(exit).toHaveBeenCalledWith(EXIT_OK);
    });
    expect(held.responses).toEqual([{ action: 'none' }]);
    expect(responseOf(ch, 0)).toMatchObject({ ok: true });
  });

  it('exits when the channel closes', async () => {
    const { ch, exit, host } = start(init());
    await host.ready;
    ch.close();
    await vi.waitFor(() => {
      expect(exit).toHaveBeenCalledWith(EXIT_OK);
    });
  });

  it('writes control.jsonl with allowlisted records only', async () => {
    const { ch, exit, host } = start(init({ options: { restrictAcl: false } }));
    await host.ready;
    ch.send({ type: 'command', id: 1, cmd: 'pause', args: { target } });
    await vi.waitFor(() => {
      expect(responseOf(ch, 1)).toMatchObject({ ok: true });
    });
    ch.send({ type: 'command', id: 0, cmd: 'shutdown', args: {} });
    await vi.waitFor(() => {
      expect(exit).toHaveBeenCalled();
    });
    const text = await readFile(path.join(dataDir, 'logs', 'control.jsonl'), 'utf8');
    const lines = text
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines.some((l) => l.status === 'paused')).toBe(true);
    const allowed = new Set([
      'ts',
      'status',
      'ms',
      'hook_event_name',
      'tool_name',
      'session_id',
      'agent_id',
      'len',
      'code',
    ]);
    for (const l of lines) for (const k of Object.keys(l)) expect(allowed.has(k)).toBe(true);
  });
});

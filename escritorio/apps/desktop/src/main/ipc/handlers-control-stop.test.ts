// `stopSession` of an external session with many agents (L-20, O2-BE-03d.1): one command to the control channel, not
// one per agent, so the SR-039 rate limit (30/min) can no longer leave a session half stopped.
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createControlApi, type ControlApi } from '../control/api/control-api.ts';
import { createLoopbackTransport } from '../control/api/test-transports.ts';
import { createFakeDeps } from '../control/service/test-fakes.ts';
import { SESSION, dataOf, iso, setup, START_MS, type Harness } from './test-support.ts';

const AGENTS = Array.from({ length: 40 }, (_, i) => `agent-${String(i).padStart(2, '0')}`);

let h: Harness | undefined;
let api: ControlApi | undefined;
let dataDir: string | undefined;
afterEach(async () => {
  h?.reg.dispose();
  h = undefined;
  await api?.dispose();
  api = undefined;
  if (dataDir !== undefined) await rm(dataDir, { recursive: true, force: true });
  dataDir = undefined;
});

function withForty(x: Harness): void {
  x.ingest.queries.listAgents.mockResolvedValue({
    ok: true,
    data: [
      { agentId: null, agentType: null, firstAt: iso(START_MS), lastAt: iso(START_MS) },
      ...AGENTS.map((agentId) => ({
        agentId,
        agentType: 'worker',
        firstAt: iso(START_MS),
        lastAt: iso(START_MS),
      })),
    ],
  });
}

describe('stopSession (external) with 40 agents', () => {
  it('calls control.stopSession once, answers stopped and pushes 41 onControlState', async () => {
    h = setup();
    withForty(h);
    expect(dataOf(await h.call('stopSession', { sessionId: SESSION }))).toEqual({
      outcome: 'stopped',
    });
    expect(h.control.api.stopSession).toHaveBeenCalledTimes(1);
    expect(h.control.api.stopSession).toHaveBeenCalledWith({
      sessionId: SESSION,
      confirmation: 'native_dialog',
    });
    expect(h.control.api.stop).not.toHaveBeenCalled();
    const pushed = h.pushed('onControlState');
    expect(pushed).toHaveLength(41);
    expect(pushed).toEqual([
      { sessionId: SESSION, agentId: null, state: 'stopped', pausedUntil: null },
      ...AGENTS.map((agentId) => ({
        sessionId: SESSION,
        agentId,
        state: 'stopped',
        pausedUntil: null,
      })),
    ]);
  });

  it('a failing agent list does not make it partial: the session stop already covers every agent', async () => {
    h = setup();
    h.ingest.queries.listAgents.mockRejectedValueOnce(new Error('db down'));
    expect(dataOf(await h.call('stopSession', { sessionId: SESSION }))).toEqual({
      outcome: 'stopped',
    });
    expect(h.control.api.stopSession).toHaveBeenCalledTimes(1);
    expect(h.pushed('onControlState')).toEqual([
      { sessionId: SESSION, agentId: null, state: 'stopped', pausedUntil: null },
    ]);
  });

  it('with the real control API and server: stopped (not stopping), every agent and a new one denied', async () => {
    h = setup();
    withForty(h);
    dataDir = await mkdtemp(path.join(os.tmpdir(), 'escritorio-ipc-stop-'));
    const fake = createFakeDeps();
    api = createControlApi({
      transport: createLoopbackTransport({
        init: {
          type: 'init',
          v: 1,
          dataDir,
          pipeName: '\\\\.\\pipe\\escritorio-ctl-test-ipc-stop',
          key: new Uint8Array(32).fill(5),
          options: { restrictAcl: false, fileLog: false },
        },
        deps: fake.deps,
      }),
      warn: () => undefined,
    });
    const real = api;
    await vi.waitFor(() => {
      expect(real.getState().server).toBe('up');
    });
    // The IPC fake forwards to the real API: its rate limit and its server decide.
    h.control.api.stop.mockImplementation((i) => real.stop(i));
    h.control.api.stopSession.mockImplementation((i) => real.stopSession(i));

    expect(dataOf(await h.call('stopSession', { sessionId: SESSION }))).toEqual({
      outcome: 'stopped',
    });
    expect(h.pushed('onControlState')).toHaveLength(41);
    for (const agentId of [null, ...AGENTS, 'agent-never-seen-before']) {
      expect(fake.call({ session_id: SESSION, agent_id: agentId }).responses).toEqual([
        { action: 'deny' },
      ]);
    }
    // One token of CONTROL_RATE was used: 29 more control actions still pass.
    for (let i = 0; i < 29; i++) {
      const r = await real.pause({
        sessionId: 'sess-another-0001',
        agentId: null,
        durationMs: 1_000,
      });
      expect(r.ok).toBe(true);
    }
    const over = await real.pause({ sessionId: 'sess-another-0001', agentId: null });
    expect(over.ok ? 'ok' : over.error.code).toBe('rate_limited');
  });
});

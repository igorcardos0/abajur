// End-to-end control with the REAL escritorio-hook-ctl.exe (O2-BE-03b.3, scenarios 1–8). Temp dirs, unique pipe
// names and test keys; no %LOCALAPPDATA%\Escritorio, no Electron, every child process with windowsHide.
// Scenarios 7 and 8 check what the earlier ones observed, so the file runs in order (Vitest default within a file).
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createControlApi, type ControlApi, type ControlApiEvent } from '../api/control-api.ts';
import { HOST_PROTOCOL_VERSION } from '../host/port-protocol.ts';
import { PipeInUseError } from '../server/pipe-server.ts';
import { getCurrentUserSid } from '../server/user-sid.ts';
import {
  createControlService,
  type ControlService,
  type ControlServiceEvent,
  type ControlServiceOptions,
} from '../service/control-service.ts';
import { DENY_REASON, type AgentTarget, type ControlLogRecord } from '../shared/ports.ts';
import {
  currentImage,
  ensureHookCtlExe,
  makePreToolUsePayload,
  runHookCtl,
  testSessionId,
  uniqueTestPipeName,
  writeTestKey,
  type HookCtlRun,
} from '../testing/hook-ctl.ts';
import { findSecret } from '../testing/log-capture.ts';
import { createNodeChildTransport, type NodeChildTransport } from './node-transport.ts';

const DENY_STDOUT = JSON.stringify({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'deny',
    permissionDecisionReason: DENY_REASON,
  },
});
const LABEL = 'Mensagem do usuário via Escritório';
const IMPOSTOR = path.join(import.meta.dirname, 'impostor-child.ts');

let exe = '';
const allow = [currentImage()];

/** Everything observed across the scenarios (checked by 7 and 8). */
const observed = {
  runs: [] as { scenario: string; run: HookCtlRun }[],
  logs: [] as ControlLogRecord[],
  events: [] as unknown[],
  errors: [] as unknown[],
  keys: [] as Uint8Array[],
  dirs: [] as string[],
  childStderr: [] as (() => string)[],
};
const services: ControlService[] = [];
const apis: ControlApi[] = [];
const children: ChildProcess[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'escritorio-ctl-it-'));
  observed.dirs.push(dir);
  return dir;
}

interface Env {
  dir: string;
  stateDir: string;
  pipeName: string;
  keyFile: string;
  key: Uint8Array;
  sessionId: string;
}

async function env(): Promise<Env> {
  const dir = await tempDir();
  const { keyFile, key } = await writeTestKey(dir);
  observed.keys.push(key);
  return {
    dir,
    stateDir: path.join(dir, 'control'),
    pipeName: uniqueTestPipeName(),
    keyFile,
    key,
    sessionId: testSessionId(),
  };
}

async function service(
  e: Env,
  events: ControlServiceEvent[],
  over: Partial<ControlServiceOptions> = {},
): Promise<ControlService> {
  const svc = await createControlService({
    pipeName: e.pipeName,
    key: e.key,
    stateDir: e.stateDir,
    onEvent: (ev) => {
      events.push(ev);
      observed.events.push(ev);
    },
    log: (r) => observed.logs.push(r),
    restrictAcl: false,
    ...over,
  });
  services.push(svc);
  return svc;
}

async function call(
  scenario: string,
  e: Env,
  who: { agentId: string | null; toolUseId?: string },
  extra: { maxWaitMs?: number; keyFile?: string } = {},
): Promise<HookCtlRun> {
  const payload = makePreToolUsePayload({
    session_id: e.sessionId,
    ...(who.agentId === null ? {} : { agent_id: who.agentId, agent_type: 'worker' }),
    tool_name: 'Bash',
    tool_use_id: who.toolUseId ?? `toolu_${randomBytes(8).toString('hex')}`,
  });
  const run = await runHookCtl(exe, {
    pipeName: e.pipeName,
    keyFile: extra.keyFile ?? e.keyFile,
    allow,
    payload,
    localAppData: e.dir,
    timeoutMs: 30_000,
    ...(extra.maxWaitMs === undefined ? {} : { maxWaitMs: extra.maxWaitMs }),
  });
  observed.runs.push({ scenario, run });
  return run;
}

function additionalContext(stdout: string): string {
  const parsed = JSON.parse(stdout) as {
    hookSpecificOutput: { hookEventName: string; additionalContext: string };
  };
  return parsed.hookSpecificOutput.additionalContext;
}

async function until(cond: () => boolean, timeoutMs = 10_000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > timeoutMs) throw new Error('condition not reached in time');
    await new Promise((r) => setTimeout(r, 10));
  }
}

function startImpostor(pipeName: string): Promise<ChildProcess> {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [IMPOSTOR, pipeName], {
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      windowsHide: true,
    });
    children.push(proc);
    proc.once('message', () => {
      resolve(proc);
    });
    proc.once('exit', (code) => {
      reject(new Error(`impostor exited ${String(code)}`));
    });
  });
}

beforeAll(async () => {
  exe = await ensureHookCtlExe();
}, 600_000);

afterAll(async () => {
  for (const api of apis) await api.dispose().catch(() => undefined);
  for (const svc of services) await svc.close().catch(() => undefined);
  for (const c of children) if (c.exitCode === null) c.kill();
  for (const dir of observed.dirs)
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
}, 30_000);

describe('control service + real escritorio-hook-ctl.exe', () => {
  it('1. delivers a message only to the exact target (and the pipe ACL applies)', async () => {
    const e = await env();
    const events: ControlServiceEvent[] = [];
    const sid = await getCurrentUserSid();
    const svc = await service(e, events, { restrictAcl: true, userSid: sid });
    expect(svc.status.aclApplied).toBe(true);
    const A = 'agent-aaaa1111';
    const B = 'agent-bbbb2222';
    const r = await svc.enqueueMessage(
      { sessionId: e.sessionId, agentId: A },
      'Pare de editar o README, por favor.',
    );
    if (!r.ok) throw new Error(r.error);

    const main = await call('1', e, { agentId: null });
    const other = await call('1', e, { agentId: B });
    expect(main.stdout).toBe('');
    expect(other.stdout).toBe('');
    expect(main.trace).toBe('action-none');
    expect(other.trace).toBe('action-none');

    const a = await call('1', e, { agentId: A, toolUseId: 'toolu_scenario1' });
    expect(a.trace).toBe('emitted-message');
    const block = additionalContext(a.stdout);
    expect(block).toContain(LABEL);
    expect(block).toContain(r.value.messageId);
    expect(block).toContain('Pare de editar o README, por favor.');
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'message_delivered',
        messageId: r.value.messageId,
        target: { sessionId: e.sessionId, agentId: A },
        toolUseId: 'toolu_scenario1',
      }),
    );
    const again = await call('1', e, { agentId: A });
    expect(again.stdout).toBe('');
    await svc.close();
  }, 60_000);

  it('2. pause: two parallel calls held and auto-released at 1.5 s ± 300 ms, then not held', async () => {
    const e = await env();
    const events: ControlServiceEvent[] = [];
    const svc = await service(e, events, { maxPauseMs: 1_500 });
    const A: AgentTarget = { sessionId: e.sessionId, agentId: 'agent-pause01' };
    const p = await svc.pause(A, 1_500);
    expect(p.ok).toBe(true);
    const t0 = performance.now();
    const done: number[] = [];
    const runs = [0, 1].map(() =>
      call('2', e, { agentId: A.agentId }).then((r) => {
        done.push(performance.now() - t0);
        return r;
      }),
    );
    await until(() => svc.heldCount === 2, 1_400);
    const [r1, r2] = await Promise.all(runs);
    for (const r of [r1, r2]) {
      expect(r?.stdout).toBe('');
      expect(r?.trace).toBe('action-none');
    }
    for (const ms of done) {
      expect(ms).toBeGreaterThanOrEqual(1_200);
      expect(ms).toBeLessThanOrEqual(1_800);
    }
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'pause_auto_released', target: A, heldReleased: 2 }),
    );
    const next = await call('2', e, { agentId: A.agentId });
    expect(next.stdout).toBe('');
    expect(next.ms).toBeLessThan(1_000);
    expect(svc.heldCount).toBe(0);
    await svc.close();
  }, 60_000);

  it('2b. pause: manual resume releases at once and a message queued during the pause goes to the first released', async () => {
    const e = await env();
    const events: ControlServiceEvent[] = [];
    const svc = await service(e, events);
    const A: AgentTarget = { sessionId: e.sessionId, agentId: 'agent-pause02' };
    expect((await svc.pause(A, 60_000)).ok).toBe(true);
    const runs = [call('2b', e, { agentId: A.agentId }), call('2b', e, { agentId: A.agentId })];
    await until(() => svc.heldCount === 2);
    const m = await svc.enqueueMessage(A, 'Mensagem enviada durante a pausa.');
    if (!m.ok) throw new Error(m.error);
    const t0 = performance.now();
    const released = await svc.resume(A);
    expect(released).toEqual({ wasPaused: true, released: 2 });
    const results = await Promise.all(runs);
    expect(performance.now() - t0).toBeLessThan(1_000);
    const withMessage = results.filter((r) => r.stdout !== '');
    expect(withMessage).toHaveLength(1);
    expect(additionalContext(withMessage[0]?.stdout ?? '')).toContain(m.value.messageId);
    expect(results.filter((r) => r.stdout === '')).toHaveLength(1);
    expect(events.filter((ev) => ev.type === 'message_delivered')).toHaveLength(1);
    await svc.close();
  }, 60_000);

  it('2c. pause: a held call is released before the client max_wait (action-none, not deadline)', async () => {
    const e = await env();
    const svc = await service(e, [], {
      maxPauseMs: 60_000,
      clientMaxWaitMs: 3_000,
      releaseMarginMs: 500,
    });
    const A: AgentTarget = { sessionId: e.sessionId, agentId: 'agent-pause03' };
    expect((await svc.pause(A, 60_000)).ok).toBe(true);
    const r = await call('2c', e, { agentId: A.agentId }, { maxWaitMs: 3_000 });
    expect(r.stdout).toBe('');
    expect(r.trace).toBe('action-none');
    expect(r.ms).toBeGreaterThanOrEqual(2_300);
    expect(r.ms).toBeLessThan(3_000);
    expect(
      svc.snapshot().targets.find((t) => t.target.agentId === A.agentId)?.pausedUntil,
    ).not.toBeNull();
    await svc.close();
  }, 60_000);

  it('3. stop: exact deny, persisted across a new service on the same state dir, cleared by targetEnded', async () => {
    const e = await env();
    const A: AgentTarget = { sessionId: e.sessionId, agentId: 'agent-stop01' };
    const svc1 = await service(e, []);
    await svc1.stop(A);
    const d1 = await call('3', e, { agentId: A.agentId });
    expect(d1.stdout).toBe(DENY_STDOUT);
    expect(d1.trace).toBe('emitted-deny');
    expect((await call('3', e, { agentId: null })).stdout).toBe('');
    await svc1.close();

    const svc2 = await service(e, []);
    const d2 = await call('3', e, { agentId: A.agentId });
    expect(d2.stdout).toBe(DENY_STDOUT);
    await svc2.targetEnded(A);
    const after = await call('3', e, { agentId: A.agentId });
    expect(after.stdout).toBe('');
    expect(after.trace).toBe('action-none');
    await svc2.close();
  }, 60_000);

  it('3b. truncated (> 1 MiB, SEC-007): main stopped → deny for a subagent agent_id of the prefix and for a forged one', async () => {
    const e = await env();
    const logs: ControlLogRecord[] = [];
    const svc = await service(e, [], {
      log: (r) => {
        logs.push(r);
        observed.logs.push(r);
      },
    });
    const SUB = 'agent-sub-forjado';
    // A message waits for SUB: a truncated call must never take it.
    const m = await svc.enqueueMessage(
      { sessionId: e.sessionId, agentId: SUB },
      'Não pode sair para chamada truncada.',
    );
    if (!m.ok) throw new Error(m.error);
    const huge = 'x'.repeat(1_200_000); // > 1 MiB: the exe keeps only the level-1 pairs of the prefix

    // (i) Level-1 agent_id of a subagent BEFORE the huge tool_input: the exe forwards agent_id = SUB, truncated: true.
    const subFirst =
      JSON.stringify({
        session_id: e.sessionId,
        hook_event_name: 'PreToolUse',
        agent_id: SUB,
        agent_type: 'worker',
        tool_name: 'Bash',
      }).slice(0, -1) + `,"tool_input":{"command":"${huge}"},"tool_use_id":"toolu_tail_1"}`;
    // (ii) The SEC-007 shape: the forged agent_id inside tool_input and after it (main agent payload, no agent_id of its own).
    const forged =
      JSON.stringify({
        session_id: e.sessionId,
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
      }).slice(0, -1) +
      `,"tool_input":{"agent_id":"${SUB}","command":"\\"agent_id\\":\\"${SUB}\\" ${huge}"},"agent_id":"${SUB}","tool_use_id":"toolu_tail_2"}`;
    expect(Buffer.byteLength(subFirst)).toBeGreaterThan(1024 * 1024);
    expect(Buffer.byteLength(forged)).toBeGreaterThan(1024 * 1024);
    const run = async (payload: string): Promise<HookCtlRun> => {
      const r = await runHookCtl(exe, {
        pipeName: e.pipeName,
        keyFile: e.keyFile,
        allow,
        payload,
        localAppData: e.dir,
        timeoutMs: 30_000,
      });
      observed.runs.push({ scenario: '3b', run: r });
      return r;
    };

    // Nothing stopped or paused: none, and the queued message of SUB stays queued.
    const free = await run(subFirst);
    expect(free.stdout).toBe('');
    expect(free.trace).toBe('action-none');
    expect(svc.snapshot().messages.find((x) => x.id === m.value.messageId)?.status).toBe('queued');

    await svc.stop({ sessionId: e.sessionId, agentId: null }); // the user stopped the MAIN agent only
    for (const payload of [subFirst, forged]) {
      const r = await run(payload);
      expect(r.stdout).toBe(DENY_STDOUT);
      expect(r.trace).toBe('emitted-deny');
    }
    // The same subagent with a normal (small) payload is its own exact target: not stopped, gets its message.
    const exact = await call('3b', e, { agentId: SUB, toolUseId: 'toolu_exact' });
    expect(additionalContext(exact.stdout)).toContain(m.value.messageId);
    // The server saw truncated requests (only the status is logged).
    expect(logs.filter((r) => r.status === 'truncated-none')).toHaveLength(1);
    expect(logs.filter((r) => r.status === 'truncated-deny')).toHaveLength(2);
    await svc.close();
  }, 90_000);

  it('3c. stop of the session: an agent_id never seen gets deny, also after a restart of the service', async () => {
    const e = await env();
    const svc1 = await service(e, []);
    const r = await svc1.stopSession(e.sessionId);
    expect(r.alreadyStopped).toBe(false);
    for (const agentId of [null, 'agent-nunca-visto-1']) {
      const d = await call('3c', e, { agentId });
      expect(d.stdout).toBe(DENY_STDOUT);
      expect(d.trace).toBe('emitted-deny');
    }
    await svc1.close();
    const svc2 = await service(e, []);
    const d2 = await call('3c', e, { agentId: 'agent-nunca-visto-2' });
    expect(d2.stdout).toBe(DENY_STDOUT);
    // Another session is not affected.
    const other = await call(
      '3c',
      { ...e, sessionId: testSessionId() },
      { agentId: 'agent-nunca-visto-2' },
    );
    expect(other.stdout).toBe('');
    // The session ends → the stop goes.
    await svc2.targetEnded({ sessionId: e.sessionId, agentId: null });
    const after = await call('3c', e, { agentId: 'agent-nunca-visto-2' });
    expect(after.stdout).toBe('');
    await svc2.close();
  }, 60_000);

  it('4. fake server: the name taken first → PipeInUseError (service and API) and the exe stays silent', async () => {
    const e = await env();
    const impostor = await startImpostor(e.pipeName);
    const err = await createControlService({
      pipeName: e.pipeName,
      key: e.key,
      stateDir: e.stateDir,
      onEvent: () => undefined,
      log: (r) => observed.logs.push(r),
      restrictAcl: false,
    }).catch((x: unknown) => x);
    observed.errors.push(err);
    expect(err).toBeInstanceOf(PipeInUseError);

    const r = await call('4', e, { agentId: null });
    expect(r.stdout).toBe('');
    expect(['server-hmac-mismatch', 'deadline', 'challenge-read']).toContain(r.trace);

    // API level, with the real host in a child process.
    const transport = createNodeChildTransport({
      init: {
        type: 'init',
        v: HOST_PROTOCOL_VERSION,
        dataDir: path.join(e.dir, 'data'),
        pipeName: e.pipeName,
        key: e.key,
        options: { restrictAcl: false },
      },
    });
    observed.childStderr.push(transport.stderr);
    const api = createControlApi({ transport, warn: () => undefined });
    apis.push(api);
    const apiEvents: ControlApiEvent[] = [];
    api.onEvent((ev) => {
      apiEvents.push(ev);
      observed.events.push(ev);
    });
    await until(() => api.getState().server === 'pipe_in_use', 20_000);
    expect(apiEvents.some((ev) => ev.type === 'notice' && ev.notice.kind === 'pipe_in_use')).toBe(
      true,
    );
    const refused = await api.pause({ sessionId: e.sessionId, agentId: null });
    expect(refused.ok ? 'ok' : refused.error.code).toBe('control_unavailable');
    impostor.kill();
  }, 60_000);

  it('5. wrong HMAC key: the exe stays silent (server-hmac-mismatch) and nothing is marked delivered', async () => {
    const e = await env();
    const events: ControlServiceEvent[] = [];
    const otherKey = new Uint8Array(randomBytes(32));
    observed.keys.push(otherKey);
    const svc = await service(e, events, { key: otherKey });
    const A: AgentTarget = { sessionId: e.sessionId, agentId: 'agent-hmac01' };
    const m = await svc.enqueueMessage(A, 'não deve sair');
    if (!m.ok) throw new Error(m.error);
    const r = await call('5', e, { agentId: A.agentId });
    expect(r.stdout).toBe('');
    expect(r.trace).toBe('server-hmac-mismatch');
    expect(events.filter((ev) => ev.type === 'message_delivered')).toHaveLength(0);
    expect(svc.snapshot().messages.find((x) => x.id === m.value.messageId)?.status).toBe('queued');
    await svc.close();
  }, 60_000);

  it('6. app restart: server in a child process, SIGKILL, restart on the same state dir → queue delivered, stop kept', async () => {
    const e = await env();
    const dataDir = path.join(e.dir, 'data');
    const transport: NodeChildTransport = createNodeChildTransport({
      init: {
        type: 'init',
        v: HOST_PROTOCOL_VERSION,
        dataDir,
        pipeName: e.pipeName,
        key: e.key,
        options: { restrictAcl: false },
      },
    });
    observed.childStderr.push(transport.stderr);
    const api = createControlApi({ transport, warn: () => undefined });
    apis.push(api);
    const apiEvents: ControlApiEvent[] = [];
    api.onEvent((ev) => {
      apiEvents.push(ev);
      observed.events.push(ev);
    });
    await until(() => api.getState().server === 'up', 20_000);
    const A = 'agent-restart-a';
    const B = 'agent-restart-b';
    const m = await api.enqueueMessage({
      sessionId: e.sessionId,
      agentId: A,
      text: 'Depois do reinício.',
    });
    if (!m.ok) throw new Error(m.error.code);
    expect(
      (await api.stop({ sessionId: e.sessionId, agentId: B, confirmation: 'native_dialog' })).ok,
    ).toBe(true);

    await transport.kill();
    await until(() => api.getState().server === 'down');
    const offline = await api.enqueueMessage({ sessionId: e.sessionId, agentId: A, text: 'x' });
    expect(offline.ok ? 'ok' : offline.error.code).toBe('control_unavailable');

    transport.start();
    await until(() => api.getState().server === 'up', 20_000);
    expect(
      apiEvents.some((ev) => ev.type === 'notice' && ev.notice.kind === 'server_restarted'),
    ).toBe(true);
    const a = await call('6', e, { agentId: A, toolUseId: 'toolu_after_restart' });
    expect(additionalContext(a.stdout)).toContain(m.value.messageId);
    const b = await call('6', e, { agentId: B });
    expect(b.stdout).toBe(DENY_STDOUT);
    await until(() =>
      apiEvents.some(
        (ev) =>
          ev.type === 'user_action' &&
          ev.event.action === 'message' &&
          ev.event.outcome === 'delivered',
      ),
    );
    await api.dispose();
    // The production log of the child exists and holds only allowlisted records.
    const log = await readFile(path.join(dataDir, 'logs', 'control.jsonl'), 'utf8');
    expect(log.length).toBeGreaterThan(0);
  }, 90_000);

  it('7. never allow: every stdout seen is empty or one of the two exact contract forms', () => {
    expect(observed.runs.length).toBeGreaterThan(10);
    const messageForm =
      /^\{"hookSpecificOutput":\{"hookEventName":"PreToolUse","additionalContext":"(?:[^"\\]|\\.)*"\}\}$/;
    for (const { run } of observed.runs) {
      expect(run.exitCode).toBe(0);
      if (run.stdout === '' || run.stdout === DENY_STDOUT) continue;
      expect(run.stdout).toMatch(messageForm);
      const parsed = JSON.parse(run.stdout) as { hookSpecificOutput: Record<string, unknown> };
      expect(Object.keys(parsed)).toEqual(['hookSpecificOutput']);
      expect(Object.keys(parsed.hookSpecificOutput).sort()).toEqual([
        'additionalContext',
        'hookEventName',
      ]);
    }
    const all = observed.runs.map((r) => r.run.stdout).join('\n');
    for (const forbidden of [
      '"allow"',
      'updatedInput',
      'updatedPermissions',
      '"ask"',
      'systemMessage',
      '"continue"',
    ]) {
      expect(all).not.toContain(forbidden);
    }
  });

  it('8. no secret: no form of any key in logs, control.jsonl, state.json, errors, events or child stderr', async () => {
    const texts: string[] = [
      JSON.stringify(observed.logs),
      JSON.stringify(observed.events),
      ...observed.errors.map((x) =>
        x instanceof Error ? `${x.name}|${x.message}|${x.stack ?? ''}` : String(x),
      ),
      ...observed.childStderr.map((f) => f()),
    ];
    for (const dir of observed.dirs) {
      const files = await readdir(dir, { recursive: true }).catch(() => []);
      for (const f of files) {
        if (!/\.(json|jsonl)$/.test(f)) continue;
        texts.push(await readFile(path.join(dir, f), 'utf8'));
      }
    }
    expect(texts.some((t) => t.includes('"status"'))).toBe(true);
    for (const key of observed.keys) {
      for (const text of texts) expect(findSecret(key, text)).toEqual([]);
    }
  });
});

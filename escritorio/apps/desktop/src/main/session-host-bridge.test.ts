// Tests of the Electron adapters with a fake `electron` module (no Electron, no window): the real
// `utilityProcess` / `MessageChannelMain` are only reached through `initSessionHostBridge` in the app.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { MessageChannel, type MessagePort } from 'node:worker_threads';

import { uuidv7 } from '@escritorio/contracts';
import { describe, expect, it, vi } from 'vitest';

import { buildUtilityEnv } from '../session-host/env.ts';
import { SERVICE_NAME, type ManagerEvent } from '../session-host/manager.ts';
import {
  createFakeRuntime,
  createRecordingLogger,
  FakeChild,
  KEY_CANARY,
  defaultFakeHostOptions,
  validStartInput,
  waitFor,
} from '../session-host/test-support.ts';
import {
  createElectronAdapters,
  createSessionHostBridge,
  defaultWorkerPath,
  initSessionHostBridge,
  type ElectronLike,
  type MessagePortMainLike,
  type UtilityProcessLike,
} from './session-host-bridge.ts';

const WORKER = 'C:\\app\\dist\\session-host\\index.mjs';
const ENV = {
  PATH: 'C:\\Windows\\System32',
  USERPROFILE: 'C:\\Users\\igord',
  ANTHROPIC_API_KEY: 'sk-ant-api03-DO-AMBIENTE-0000000000000000000000000000',
};

describe('createSessionHostBridge', () => {
  it('wires the manager and the API: start, events, stop, dispose', async () => {
    const runtime = createFakeRuntime();
    const { logger } = createRecordingLogger();
    const bridge = createSessionHostBridge({
      fork: runtime.fork,
      createChannel: runtime.createChannel,
      getApiKey: () => Promise.resolve(null),
      workerPath: WORKER,
      env: ENV,
      now: Date.now,
      uuid: uuidv7,
      logger,
      ackTimeoutMs: 250,
      exitGraceMs: 80,
    });
    const events: ManagerEvent[] = [];
    const off = bridge.subscribe((e) => events.push(e));

    const started = await bridge.api.start(validStartInput() as never);
    expect(started.ok).toBe(true);
    await waitFor(() => bridge.list().some((s) => s.sessionId !== null));
    expect(events.map((e) => e.message.type)).toContain('started');

    await bridge.dispose();
    expect(runtime.children[0]?.exited).toBe(true);
    expect(events.at(-1)?.message).toMatchObject({ type: 'status', state: 'stopped' });
    off();
  });
});

// ------------------------------------------------------------------------------ fake electron

interface FakePortMain extends MessagePortMainLike {
  readonly raw: MessagePort;
  started: boolean;
}

function fakePortMain(raw: MessagePort): FakePortMain {
  const port: FakePortMain = {
    raw,
    started: false,
    postMessage: (message) => {
      raw.postMessage(message);
    },
    on: (_event, listener) => {
      raw.on('message', (data: unknown) => {
        listener({ data });
      });
      raw.unref();
      return port;
    },
    start: () => {
      port.started = true;
    },
    close: () => {
      raw.close();
    },
  };
  return port;
}

interface FakeElectron {
  readonly electron: ElectronLike;
  readonly forks: { modulePath: string; args: string[]; options: Record<string, unknown> }[];
  readonly children: {
    child: FakeChild;
    stdoutResume: ReturnType<typeof vi.fn>;
    stderrResume: ReturnType<typeof vi.fn>;
    errorHandlers: (() => void)[];
  }[];
  /** Every message the main posted to a utility process (the `attach`). */
  readonly posted: unknown[];
}

function fakeElectron(app?: { isPackaged: boolean }): FakeElectron {
  const forks: FakeElectron['forks'] = [];
  const children: FakeElectron['children'] = [];
  const posted: unknown[] = [];
  const electron: ElectronLike = {
    ...(app === undefined ? {} : { app }),
    utilityProcess: {
      fork: (modulePath, args, options) => {
        forks.push({ modulePath, args, options });
        const child = new FakeChild(defaultFakeHostOptions());
        const stdoutResume = vi.fn();
        const stderrResume = vi.fn();
        const errorHandlers: (() => void)[] = [];
        children.push({ child, stdoutResume, stderrResume, errorHandlers });
        const utility: UtilityProcessLike = {
          stdout: { resume: stdoutResume },
          stderr: { resume: stderrResume },
          postMessage: (message, transfer) => {
            posted.push(structuredClone(message));
            // The raw MessagePort travels in the transfer list, like a MessagePortMain would.
            child.postMessage(
              message,
              transfer?.map((p) => (p as FakePortMain).raw),
            );
          },
          kill: () => child.kill(),
          on: ((event: 'exit' | 'error', listener: () => void) => {
            if (event === 'exit') child.on('exit', listener);
            else errorHandlers.push(listener);
            return utility;
          }) as UtilityProcessLike['on'],
        };
        return utility;
      },
    },
    MessageChannelMain: class {
      readonly port1: FakePortMain;
      readonly port2: FakePortMain;
      constructor() {
        const { port1, port2 } = new MessageChannel();
        this.port1 = fakePortMain(port1);
        this.port2 = fakePortMain(port2);
      }
    },
  };
  return { electron, forks, children, posted };
}

describe('createElectronAdapters', () => {
  it('forks with the explicit env, the service name and piped stdio that is drained', async () => {
    const fake = fakeElectron();
    const { fork } = createElectronAdapters(fake.electron);
    const env = buildUtilityEnv(ENV);
    const child = fork({ workerPath: WORKER, env, serviceName: SERVICE_NAME });

    expect(fake.forks).toEqual([
      {
        modulePath: WORKER,
        args: [],
        options: { env, serviceName: 'abajur-session-host', stdio: 'pipe' },
      },
    ]);
    expect(JSON.stringify(fake.forks[0]?.options)).not.toContain('DO-AMBIENTE');
    expect(fake.children[0]?.stdoutResume).toHaveBeenCalledTimes(1);
    expect(fake.children[0]?.stderrResume).toHaveBeenCalledTimes(1);
    // A fatal-error event must not be left without a listener (EventEmitter would throw).
    expect(fake.children[0]?.errorHandlers).toHaveLength(1);

    expect(child.kill()).toBe(true);
    await waitFor(() => fake.children[0]?.child.exited === true);
  });

  it('starts the manager side of the channel only after the listener is attached', () => {
    const fake = fakeElectron();
    const { createChannel } = createElectronAdapters(fake.electron);
    const channel = createChannel();
    const port2 = channel.port2 as FakePortMain;
    expect(port2.started).toBe(false);
    const received: unknown[] = [];
    channel.port1.on('message', (data) => received.push(data));
    port2.raw.postMessage({ v: 1, type: 'ready' });
    return waitFor(() => received.length === 1).then(() => {
      expect(received[0]).toEqual({ v: 1, type: 'ready' });
      channel.port1.close();
    });
  });
});

describe('initSessionHostBridge', () => {
  it('loads electron lazily, forks with an allowlisted env and runs a session end to end', async () => {
    const fake = fakeElectron();
    const { logger } = createRecordingLogger();
    const load = vi.fn(() => Promise.resolve(fake.electron));
    const bridge = await initSessionHostBridge({
      getApiKey: () => Promise.resolve(KEY_CANARY),
      logger,
      workerPath: WORKER,
      env: ENV,
      loadElectron: load,
      ackTimeoutMs: 250,
      exitGraceMs: 80,
    });
    expect(load).toHaveBeenCalledTimes(1);
    expect(fake.forks).toHaveLength(0);

    const events: ManagerEvent[] = [];
    bridge.subscribe((e) => events.push(e));
    const started = await bridge.api.start(validStartInput({ access: 'api-key' }) as never);
    expect(started.ok).toBe(true);
    expect(fake.forks).toHaveLength(1);
    expect(fake.forks[0]?.modulePath).toBe(WORKER);
    expect(fake.forks[0]?.options.env).toEqual(buildUtilityEnv(ENV));
    expect(JSON.stringify(fake.forks)).not.toContain('CANARIO');

    await waitFor(() => events.some((e) => e.message.type === 'started'));
    const hostedSessionId = started.ok ? started.data.hostedSessionId : '';
    const sent = await bridge.api.send({ hostedSessionId, text: 'oi' });
    expect(sent.ok).toBe(true);
    const stopped = await bridge.api.stop({ hostedSessionId });
    expect(stopped).toEqual({ ok: true, data: { outcome: 'stopped' } });
    expect(fake.children[0]?.child.exited).toBe(true);
    await bridge.dispose();
  });

  it('defaults the worker to dist/session-host/index.mjs next to dist/main', () => {
    expect(defaultWorkerPath(path.join('C:', 'app', 'dist', 'main'))).toBe(
      path.join('C:', 'app', 'dist', 'session-host', 'index.mjs'),
    );
  });
});

describe('initSessionHostBridge: test switches of the session host (QA-211)', () => {
  const SCRIPT = 'C:/Users/igord/AppData/Local/Temp/e2e/f4-roteiro.json';
  const SWITCHES = {
    ESCRITORIO_TEST_SDK_SCRIPT: SCRIPT,
    ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS: '5000',
  };

  async function startOne(
    env: Record<string, string>,
    over: { app?: { isPackaged: boolean }; isPackaged?: boolean } = {},
  ) {
    const fake = fakeElectron(over.app);
    const { logger, entries } = createRecordingLogger();
    const bridge = await initSessionHostBridge({
      getApiKey: () => Promise.resolve(null),
      logger,
      workerPath: WORKER,
      env,
      loadElectron: () => Promise.resolve(fake.electron),
      ...(over.isPackaged === undefined ? {} : { isPackaged: over.isPackaged }),
      ackTimeoutMs: 250,
      exitGraceMs: 80,
    });
    const started = await bridge.api.start(validStartInput() as never);
    expect(started.ok).toBe(true);
    const start = fake.children[0]?.child.host?.received.find(
      (m) => (m as { type?: unknown }).type === 'start',
    ) as Record<string, unknown> | undefined;
    await bridge.dispose();
    return { attach: fake.posted[0] as Record<string, unknown>, start, entries };
  }

  it('the packaged app ignores them: real SDK, default expiry, logged by name and reason only', async () => {
    const r = await startOne(
      { ...ENV, ESCRITORIO_TEST_HIDE_WINDOW: '1', ...SWITCHES },
      { app: { isPackaged: true } },
    );
    expect(r.attach).toEqual({ v: 1, type: 'attach' });
    expect(r.start?.interactionTimeoutMs).toBeUndefined();
    expect(
      r.entries
        .filter((e) => e.event === 'test_switch_ignored')
        .map((e) => [e.fields.kind, e.fields.code]),
    ).toEqual([
      ['ESCRITORIO_TEST_SDK_SCRIPT', 'packaged'],
      ['ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS', 'packaged'],
    ]);
    expect(JSON.stringify(r.entries)).not.toContain('f4-roteiro');
  });

  it('an electron module without `app` counts as packaged (fail closed)', async () => {
    const r = await startOne({ ...ENV, ESCRITORIO_TEST_HIDE_WINDOW: '1', ...SWITCHES });
    expect(r.attach).toEqual({ v: 1, type: 'attach' });
  });

  it('not packaged but with a visible window: ignored too', async () => {
    const r = await startOne({ ...ENV, ...SWITCHES }, { app: { isPackaged: false } });
    expect(r.attach).toEqual({ v: 1, type: 'attach' });
    expect(r.start?.interactionTimeoutMs).toBeUndefined();
    expect(
      r.entries.filter((e) => e.event === 'test_switch_ignored').map((e) => e.fields.code),
    ).toEqual(['window_not_hidden', 'window_not_hidden']);
  });

  it('not packaged with the hidden window: the attach carries the script, the start the expiry', async () => {
    const r = await startOne(
      { ...ENV, ESCRITORIO_TEST_HIDE_WINDOW: '1', ...SWITCHES },
      { isPackaged: false },
    );
    expect(r.attach).toEqual({
      v: 1,
      type: 'attach',
      testSdk: { scriptPath: path.win32.normalize(SCRIPT) },
    });
    expect(r.start?.interactionTimeoutMs).toBe(5_000);
    expect(r.entries.map((e) => e.event)).toEqual(
      expect.arrayContaining(['test_sdk_script_enabled', 'test_interaction_timeout_enabled']),
    );
    // The path is never logged.
    expect(JSON.stringify(r.entries)).not.toContain('f4-roteiro');
  });

  it('an invalid value with the switches active: the bridge does not start (never the real SDK instead)', async () => {
    const fake = fakeElectron({ isPackaged: false });
    const { logger } = createRecordingLogger();
    await expect(
      initSessionHostBridge({
        getApiKey: () => Promise.resolve(null),
        logger,
        workerPath: WORKER,
        env: {
          ...ENV,
          ESCRITORIO_TEST_HIDE_WINDOW: '1',
          ESCRITORIO_TEST_SDK_SCRIPT: 'roteiro.json',
        },
        loadElectron: () => Promise.resolve(fake.electron),
      }),
    ).rejects.toThrow(/ESCRITORIO_TEST_SDK_SCRIPT is not allowed/);
    expect(fake.forks).toHaveLength(0);
  });
});

describe('boundaries (SR-078)', () => {
  const root = path.join(import.meta.dirname, '..');
  const files = ['session-host', 'main/session-host-bridge.ts'];

  function sources(): { file: string; text: string }[] {
    const out: { file: string; text: string }[] = [];
    const walk = (rel: string): void => {
      const abs = path.join(root, rel);
      if (statSync(abs).isDirectory()) {
        for (const entry of readdirSync(abs)) walk(path.join(rel, entry));
        return;
      }
      const name = path.basename(rel);
      if (!name.endsWith('.ts') || name.endsWith('.test.ts') || name === 'test-support.ts') return;
      out.push({ file: rel, text: readFileSync(abs, 'utf8') });
    };
    for (const f of files) walk(f);
    return out;
  }

  it('imports electron only in session-host-bridge.ts, and only dynamically', () => {
    const offenders: string[] = [];
    for (const { file, text } of sources()) {
      const staticImport = /(?:^|\n)\s*import\s[^;]*?from\s+['"]electron['"]/.test(text);
      const requireCall = /require\(\s*['"]electron['"]\s*\)/.test(text);
      const dynamic = /import\(\s*['"]electron['"]\s*\)/.test(text);
      if (staticImport || requireCall) offenders.push(`${file}: static`);
      if (dynamic && !file.endsWith('session-host-bridge.ts')) offenders.push(`${file}: dynamic`);
    }
    expect(offenders).toEqual([]);
  });

  it('never transfers a port to a webContents', () => {
    for (const { file, text } of sources()) {
      expect(text.includes('webContents'), file).toBe(false);
    }
  });

  it('keeps allowDangerouslySkipPermissions out of every production source', () => {
    const offenders = sources()
      .filter(({ text }) => /allowDangerouslySkipPermissions\s*[:=]/.test(text))
      .map(({ file }) => file);
    expect(offenders).toEqual([]);
  });
});

// Test-only fakes for the control service collaborators: an in-memory pipe server that lets a test inject
// PendingCalls, and an in-memory state store. Never imported by production code.
import type { PersistedControlState } from '../domain/persisted-state.ts';
import { PipeInUseError, type PipeServer } from '../server/pipe-server.ts';
import type { ControlRequest, ControlResponse, PendingCall } from '../shared/ports.ts';
import type { LoadOutcome, StateFileStore } from '../store/state-file.ts';
import type { ControlServiceDeps } from './control-service.ts';

export interface FakeCall extends PendingCall {
  readonly responses: ControlResponse[];
  hangUp(): void;
}

export function fakeCall(
  req: Partial<Pick<ControlRequest, 'session_id' | 'agent_id' | 'tool_use_id'>> = {},
  opts: { failRespond?: boolean; receivedAt?: number } = {},
): FakeCall {
  const responses: ControlResponse[] = [];
  const listeners: (() => void)[] = [];
  let closed = false;
  return {
    request: {
      v: 1,
      hook_event_name: 'PreToolUse',
      session_id: req.session_id ?? 'sess-0123456789abcdef',
      agent_id: req.agent_id === undefined ? null : req.agent_id,
      agent_type: null,
      tool_name: 'Bash',
      tool_use_id: req.tool_use_id === undefined ? 'toolu_1' : req.tool_use_id,
      truncated: false,
      stdin_bytes: 10,
    },
    receivedAt: opts.receivedAt ?? performance.now(),
    get closed() {
      return closed;
    },
    responses,
    respond(r) {
      if (closed) return false;
      closed = true;
      if (opts.failRespond === true) return false;
      responses.push(r);
      return true;
    },
    onClose(l) {
      listeners.push(l);
    },
    hangUp() {
      if (closed) return;
      closed = true;
      for (const l of listeners) l();
    },
  };
}

export interface FakeDeps {
  readonly deps: Partial<ControlServiceDeps>;
  /** Injects a call into the running fake server (throws if none is running). */
  call(req?: Parameters<typeof fakeCall>[0], opts?: Parameters<typeof fakeCall>[1]): FakeCall;
  readonly saves: PersistedControlState[];
  /** Makes the next startPipeServer reject with PipeInUseError. */
  pipeInUse: boolean;
  running(): boolean;
}

export function createFakeDeps(store: { initial?: PersistedControlState | null; outcome?: LoadOutcome } = {}): FakeDeps {
  let onCall: ((c: PendingCall) => void) | undefined;
  const saves: PersistedControlState[] = [];
  let current: PersistedControlState | null = store.initial ?? null;
  const memoryStore: StateFileStore = {
    load: () => Promise.resolve({ state: current, outcome: store.outcome ?? (current === null ? 'missing' : 'loaded') }),
    save: (s) => {
      saves.push(s);
      current = s;
      return Promise.resolve();
    },
  };
  const fake: FakeDeps = {
    pipeInUse: false,
    saves,
    deps: {
      startPipeServer: (o) => {
        if (fake.pipeInUse) return Promise.reject(new PipeInUseError());
        onCall = o.onCall;
        const server: PipeServer = {
          pipeName: o.pipeName,
          pendingCount: 0,
          close: () => {
            onCall = undefined;
            return Promise.resolve();
          },
        };
        return Promise.resolve(server);
      },
      createStateFileStore: () => memoryStore,
      restrictPipeToUser: () => Promise.resolve({ applied: false, code: 'FAKE' }),
      getCurrentUserSid: () => Promise.resolve('S-1-5-21-1-2-3-1001'),
    },
    call(req, opts) {
      const c = fakeCall(req, opts);
      if (onCall === undefined) throw new Error('fake pipe server not running');
      onCall(c);
      return c;
    },
    running: () => onCall !== undefined,
  };
  return fake;
}

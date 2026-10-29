// `createFixtureApi`: the `EscritorioApi` of the contract implemented over the three fixtures. It plays the part of the
// preload + main in O1: every invoke is validated with the contract input schema, rate limited as declared, answered with a
// `Result`, and its answer is validated with the contract output schema, so a contract bug shows up here and not on a screen.
// Pushes (`on*`) are validated before they reach the listeners. Nothing leaves the own origin; no secret is real.
import {
  createUuidV7Generator,
  IPC_CONTRACT,
  IPC_METHOD_NAMES,
  problem,
  type EscritorioApi,
  type InvokeMethodName,
  type IpcOutput,
  type Result,
  type SubscribeMethodName,
} from '@escritorio/contracts';
import type { z } from 'zod';

import { requestNativeConfirmation } from '@/lib/ipc/native-confirm';
import { armSecretTripwire } from '@/lib/ipc/secret-tripwire';

import { createBus } from './bus';
import { systemClock } from './clock';
import type { EventContext } from './event-factory';
import { createControlHandlers } from './handlers-control';
import { createHostedHandlers, startHostedSession } from './handlers-hosted';
import { createQueryHandlers } from './handlers-queries';
import { connectionState } from './connection';
import { createSettingsHandlers, defaultSound, initialHooks } from './handlers-settings';
import { createV12Handlers } from './handlers-v12';
import { createInteractionRegistry } from './interactions';
import { createNotifier, type Notifier } from './notifier';
import { fail, validationProblem } from './problems';
import { createRateLimiter } from './rate-limit';
import { validateResult } from './validate-output';
import type { Handlers, Runtime } from './runtime';
import { sha256Hex } from './sha256';
import { createFetchFixtureSource } from './source';
import type { FixtureApi, FixtureApiOptions, FixtureSpeed } from './types';
import { createWorld } from './world';

export const DEFAULT_SPEED = 30;
/** Spool lines "still to read" shown while the scenario is `catching_up` (L-03). */
const DEFAULT_PENDING_EVENTS = 1840;

/** Methods that still work when the fixtures are missing (settings and connection). */
const WORKS_WITHOUT_FIXTURES: ReadonlySet<InvokeMethodName> = new Set([
  'getHooksStatus',
  'installHooks',
  'uninstallHooks',
  'getApiKeyStatus',
  'setApiKey',
  'removeApiKey',
  'getSoundSettings',
  'setSoundSettings',
  'getConnectionState',
  'pickProjectFolder',
]);

/**
 * Speed of the live session: the dev URL `?fixtureSpeed=` (a number or `instant`) wins over the option, which wins over
 * the default. The URL is ignored in production builds.
 */
export function resolveSpeed(option: FixtureSpeed | undefined, search?: string): FixtureSpeed {
  const fromUrl = new URLSearchParams(search ?? '').get('fixtureSpeed');
  if (fromUrl !== null && process.env.NODE_ENV !== 'production') {
    if (fromUrl === 'instant') return 'instant';
    const n = Number(fromUrl);
    if (Number.isFinite(n) && n > 0) return n;
  }
  if (option === 'instant') return 'instant';
  return option !== undefined && Number.isFinite(option) && option > 0 ? option : DEFAULT_SPEED;
}

function currentSearch(): string {
  return typeof window === 'undefined' ? '' : window.location.search;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** A UUIDv7-shaped id derived from a name, so the project ids of the fixtures never change between runs. */
function stableUuidV7(name: string): string {
  const h = sha256Hex(`escritorio-fixture:${name}`);
  const variant = (Number.parseInt(h.charAt(16), 16) & 0x3) + 8;
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-7${h.slice(13, 16)}-${variant.toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function scopeKey(per: 'agent' | 'session' | 'app', input: unknown): string {
  const fields = (input ?? {}) as { sessionId?: unknown; agentId?: unknown };
  const session = typeof fields.sessionId === 'string' ? fields.sessionId : '';
  if (per === 'app') return 'app';
  if (per === 'session') return session;
  return `${session}|${typeof fields.agentId === 'string' ? fields.agentId : 'main'}`;
}

export function createFixtureApi(options: FixtureApiOptions = {}): FixtureApi {
  const scenario = options.scenario ?? {};
  const clock = options.clock ?? systemClock;
  const source = options.source ?? createFetchFixtureSource();
  const speed = resolveSpeed(options.speed, currentSearch());
  const validateOutput = options.validateOutput ?? true;

  const random = mulberry32(options.seed ?? 1);
  const newId = createUuidV7Generator({
    now: () => clock.now(),
    random: (bytes) => {
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(random() * 256);
    },
  });

  const bus = createBus((channel: SubscribeMethodName, payload) => {
    // `onEvents` carries events that were validated when they were parsed or built; the rest is small.
    if (channel === 'onEvents' || !validateOutput) return true;
    const parsed = IPC_CONTRACT[channel].payload.safeParse(payload);
    if (!parsed.success) {
      console.error(
        `fixture adapter: the ${channel} payload does not match the contract`,
        parsed.error.issues[0],
      );
    }
    return parsed.success;
  });
  const registry = createInteractionRegistry(clock, bus);
  const limiter = createRateLimiter(clock);
  const timers = new Set<unknown>();
  let disposed = false;
  let notifier: Notifier | null = null;

  const world = createWorld({
    options,
    scenario,
    source,
    clock,
    bus,
    onVisible: (session, events) => {
      notifier?.handle(session, events);
    },
    pendingCount: (sessionId) => registry.count(sessionId),
    newId,
    projectIdFor: stableUuidV7,
    liveSpeed: speed,
  });
  notifier = createNotifier(
    bus,
    clock,
    newId,
    () => world,
    () => scenario.windowFocused === false,
  );

  const eventContext: EventContext = {
    newId,
    projectDir: (session) => world.projects.get(session.projectId)?.dir ?? null,
    nowIso: (session) => world.nowIso(session),
  };

  const rt: Runtime = {
    options: {
      speed,
      hostedStepDelayMs: options.hostedStepDelayMs ?? 1500,
      snapshotEvery: options.snapshotEvery ?? 1000,
      validateOutput,
      cardMinAgeMs: options.cardMinAgeMs ?? 700,
      source: options.source,
    },
    scenario,
    clock,
    bus,
    world,
    registry,
    limiter,
    store: {
      ingest: scenario.connection ?? 'live',
      controlServer: scenario.controlServer ?? 'up',
      pendingEvents: scenario.pendingEvents ?? DEFAULT_PENDING_EVENTS,
      electronSupport: scenario.electronSupport ?? 'supported',
      link: scenario.link ?? 'up',
      hooks: initialHooks(scenario.hooks ?? 'installed'),
      apiKey: scenario.apiKeyConfigured === true ? 'sk-ant-fixture-not-a-real-key' : null,
      sound: defaultSound(),
      messages: new Map(),
      hostedQueue: new Map(),
      pauses: new Map(),
      stoppedAgents: new Set(),
      stoppedSessions: new Map(),
      folders: new Map(),
      folderPickIndex: 0,
      scripts: new Map(),
    },
    newId,
    after(ms, fn) {
      if (disposed) return;
      const handle = clock.setTimeout(() => {
        timers.delete(handle);
        if (!disposed) fn();
      }, ms);
      timers.add(handle);
    },
    eventContext,
    confirm: (method, input) => requestNativeConfirmation({ method, input }),
  };

  const handlers: Handlers = {
    ...createQueryHandlers(rt),
    ...createControlHandlers(rt),
    ...createHostedHandlers(rt),
    ...createSettingsHandlers(rt),
    ...createV12Handlers(rt),
  };

  const calls = new Map<string, number>();
  const linkListeners = new Set<() => void>();
  let initError: unknown = null;
  const ready = world
    .init()
    .then(() => {
      if (scenario.hostedSession === 'running') {
        startHostedSession(rt, {
          displayPath: 'C:\\Users\\voce\\projetos\\loja',
          access: 'claude-login',
          permissionMode: scenario.hostedMode ?? 'default',
          description: 'Quero uma landing para a loja, com catálogo e formulário de contato.',
          loadProjectSettings: false,
          confirmation: 'none',
        });
      }
    })
    .catch((error: unknown) => {
      initError = error;
      console.error('fixture adapter: the fixtures could not be loaded', error);
    });

  const delay = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      clock.setTimeout(resolve, ms);
    });

  async function run<K extends InvokeMethodName>(
    method: K,
    raw: unknown,
  ): Promise<Result<IpcOutput<K>>> {
    type Out = Result<IpcOutput<K>>;
    const spec = IPC_CONTRACT[method];

    const latency =
      typeof scenario.latencyMs === 'number'
        ? scenario.latencyMs
        : (scenario.latencyMs?.[method] ?? 0);
    if (latency > 0) await delay(latency);

    // The link is down (`setLink('down')`): the preload's `ipcRenderer.invoke` rejects and it answers INTERNAL_ERROR.
    if (rt.store.link === 'down') return { ok: false, error: problem('INTERNAL_ERROR') };

    const parsed = (spec.input as z.ZodType).safeParse(raw ?? {});
    if (!parsed.success) return { ok: false, error: validationProblem(parsed.error) };

    const failSpec = scenario.failMethod?.[method] ?? scenario.failMethod?.['*'];
    if (failSpec !== undefined) {
      const key = scenario.failMethod?.[method] === undefined ? '*' : method;
      const seen = (calls.get(key) ?? 0) + 1;
      calls.set(key, seen);
      const after = failSpec.after ?? 0;
      const times = failSpec.times ?? Number.POSITIVE_INFINITY;
      if (seen > after && seen <= after + times) return fail(failSpec.code, failSpec.detail);
    }

    // The connection state is the heartbeat of the link (src/lib/ipc/link-monitor.ts): it answers before the fixtures are
    // parsed, as the main answers before the ingestor has caught up.
    if (method !== 'getConnectionState') await ready;
    if (initError !== null && !WORKS_WITHOUT_FIXTURES.has(method)) {
      return fail(
        'HOST_UNAVAILABLE',
        'As fixtures não foram encontradas. Rode "pnpm --filter @escritorio/web sync".',
      );
    }

    const limit = spec.rateLimit;
    if (limit !== null && !('concurrency' in limit)) {
      const refused = limiter.check(method, limit, scopeKey(limit.per, parsed.data));
      if (refused !== null) return { ok: false, error: refused };
    }
    let release: (() => void) | null = null;
    if (limit !== null && 'concurrency' in limit) {
      const lock = limiter.acquire(method);
      if (typeof lock !== 'function') return { ok: false, error: lock };
      release = lock;
    }

    let result: Out;
    try {
      const handler = handlers[method] as unknown as (input: unknown) => Promise<Out>;
      result = await handler(parsed.data);
    } catch (error) {
      console.error(`fixture adapter: ${method} threw`, error);
      result = { ok: false, error: problem('INTERNAL_ERROR') };
    } finally {
      release?.();
    }
    return validateOutput ? validateResult(method, result) : result;
  }

  const api: Record<string, unknown> = {};
  for (const name of IPC_METHOD_NAMES) {
    const spec = IPC_CONTRACT[name];
    api[name] =
      spec.kind === 'invoke'
        ? (input?: unknown) => run(name as InvokeMethodName, input)
        : (listener: unknown) => bus.on(name as SubscribeMethodName, listener as never);
  }

  const handle: FixtureApi['fixture'] = {
    speed,
    scenario,
    ready: () => ready,
    simulateOpenSession(sessionId) {
      bus.emit('onOpenSession', { sessionId });
    },
    setConnection(next) {
      if (next.ingest !== undefined) rt.store.ingest = next.ingest;
      if (next.controlServer !== undefined) rt.store.controlServer = next.controlServer;
      if (next.pendingEvents !== undefined)
        rt.store.pendingEvents = Math.max(0, Math.floor(next.pendingEvents));
      if (next.electronSupport !== undefined) rt.store.electronSupport = next.electronSupport;
      bus.emit('onConnectionState', connectionState(rt));
    },
    setLink(next) {
      if (rt.store.link === next) return;
      rt.store.link = next;
      for (const listener of [...linkListeners]) listener();
    },
    get link() {
      return rt.store.link;
    },
    onLinkChange(listener) {
      linkListeners.add(listener);
      return () => {
        linkListeners.delete(listener);
      };
    },
    dispose() {
      disposed = true;
      world.dispose();
      registry.dispose();
      for (const handleId of timers) clock.clearTimeout(handleId);
      timers.clear();
      for (const pause of rt.store.pauses.values()) clock.clearTimeout(pause.timer);
      rt.store.pauses.clear();
      for (const script of rt.store.scripts.values()) script.cancel();
    },
  };

  // SR-116: in development and tests the answers and pushes are checked for unmasked secrets (the fixtures must be masked too).
  return Object.assign(armSecretTripwire(api as unknown as EscritorioApi), { fixture: handle });
}

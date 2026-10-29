// The two shapes of the IngestService facade: `inline` (the engine on the caller's thread: tests and the fallback when
// the worker bundle is missing) and `worker` (the engine in a worker_thread behind a MessagePort, production). Both
// expose the same queries, listeners and lifecycle; the worker one adds the watchdog and the restart policy.
import { existsSync } from 'node:fs';
import { MessageChannel, Worker, type MessagePort } from 'node:worker_threads';

import { problem, toSafeJson, type Result, type Unsubscribe } from '@escritorio/contracts';
import { z } from 'zod';
import { trustRedacted } from '@escritorio/core/trusted';
import { ensureDataDirs, ensureHooksDirs } from '@escritorio/hooks';

import {
  HANG_TIMEOUT_MS,
  JOB_LIMIT_MS,
  MAX_RESTARTS_PER_MINUTE,
  QUERY_TIMEOUT_MS,
  STOP_TIMEOUT_MS,
  SUBMIT_QUEUE_MAX,
  SUPERVISOR_STALL_MS,
  WATCHDOG_EVERY_MS,
  WORKER_MAX_OLD_GENERATION_MB,
  type JobKind,
} from './constants.ts';
import {
  createEngine,
  dataAclTargets,
  hooksDirFailureCode,
  type Engine,
  type EngineConfig,
  type EngineHost,
  type QuarantineRange,
} from './engine.ts';
import type {
  DataQueries,
  EndedTarget,
  IngestService,
  IngestServiceOptions,
  IngestStateView,
  IngestedBatch,
  KnownSecret,
  SubmitOrigin,
} from './ports.ts';
import { createKnownSecretsApplier, type KnownSecretsApplier } from './known-secrets.ts';
import {
  INGEST_PROTOCOL_VERSION,
  KnownSecretSchema,
  MAX_KNOWN_SECRETS,
  MAX_SUBMIT_ITEMS,
  WorkerToMainSchema,
  type MainToWorker,
} from './protocol.ts';
import type { QueryMethod } from './queries.ts';
import { defaultDataAclGuard, type DataAclGuard } from '../secrets/data-acl.ts';

const KnownSecretsInputSchema = z.array(KnownSecretSchema).max(MAX_KNOWN_SECRETS);

/** `DataQueries` plus the extra lookups of this implementation (used by SessionDocuments when present). */
export interface IngestQueries extends DataQueries {
  /** Task id (`O1-DA-01.2`...) of the delegation a subagent executes, from the session metrics; `null` if unknown. */
  getAgentTaskId(input: { sessionId: string; agentId: string }): Promise<Result<string | null>>;
}

const INITIAL_STATE: IngestStateView = {
  ingest: 'catching_up',
  pendingEvents: 0,
  lastEventAt: null,
  lastErrorCode: null,
};

type Runner = (method: QueryMethod, input: unknown) => Promise<Result<unknown>>;

function queriesOf(run: Runner): IngestQueries {
  const call =
    <T>(method: QueryMethod) =>
    (input: unknown): Promise<Result<T>> =>
      run(method, input) as Promise<Result<T>>;
  return {
    listProjects: call('listProjects'),
    listSessions: call('listSessions'),
    getSession: call('getSession'),
    getSessionContext: call('getSessionContext'),
    listAgents: call('listAgents'),
    getSessionTimeline: call('getSessionTimeline'),
    getReplaySnapshots: call('getReplaySnapshots'),
    getMetrics: call('getMetrics'),
    getLastAssistantMessage: call('getLastAssistantMessage'),
    getProjectDeletionInfo: call('getProjectDeletionInfo'),
    deleteProject: call('deleteProject'),
    getAgentTaskId: call('getAgentTaskId'),
  };
}

/** Listener sets shared by both facades. A throwing listener is counted, never propagated. */
class Listeners {
  private readonly ingested = new Set<(batch: IngestedBatch) => void>();
  private readonly states = new Set<(state: IngestStateView) => void>();
  state: IngestStateView = INITIAL_STATE;
  private readonly warn: (code: string) => void;
  private readonly onTargetEnded: ((target: EndedTarget) => void) | undefined;

  constructor(
    warn: (code: string) => void,
    onTargetEnded: ((target: EndedTarget) => void) | undefined,
  ) {
    this.warn = warn;
    this.onTargetEnded = onTargetEnded;
  }

  onIngested(listener: (batch: IngestedBatch) => void): Unsubscribe {
    this.ingested.add(listener);
    return () => {
      this.ingested.delete(listener);
    };
  }

  onState(listener: (state: IngestStateView) => void): Unsubscribe {
    this.states.add(listener);
    return () => {
      this.states.delete(listener);
    };
  }

  emitIngested(batch: IngestedBatch): void {
    for (const listener of this.ingested) {
      try {
        listener(batch);
      } catch {
        this.warn('listener_failed');
      }
    }
  }

  emitState(state: IngestStateView): void {
    this.state = state;
    for (const listener of this.states) {
      try {
        listener(state);
      } catch {
        this.warn('listener_failed');
      }
    }
  }

  emitEnded(targets: readonly EndedTarget[]): void {
    if (this.onTargetEnded === undefined) return;
    for (const target of targets) {
      try {
        this.onTargetEnded(target);
      } catch {
        this.warn('listener_failed');
      }
    }
  }
}

/**
 * Waiters of `submitAndConfirm` (QA-240), resolved by the engine's cumulative acks ("every submit up to `seq` is
 * committed or dropped as invalid"). Sequence numbers only grow, so the waiters are kept in order.
 */
class Confirmations {
  private acked = 0;
  private readonly waiters: {
    readonly seq: number;
    readonly resolve: (stored: boolean) => void;
  }[] = [];

  wait(seq: number): Promise<boolean> {
    if (seq <= this.acked) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      this.waiters.push({ seq, resolve });
    });
  }

  ack(seq: number): void {
    if (seq > this.acked) this.acked = seq;
    while (this.waiters.length > 0 && (this.waiters[0]?.seq ?? Infinity) <= this.acked) {
      this.waiters.shift()?.resolve(true);
    }
  }

  /** Whatever is still waiting was not stored (the service stopped or gave up). */
  failAll(): void {
    for (const waiter of this.waiters.splice(0)) waiter.resolve(false);
  }
}

function defaultWarn(code: string): void {
  console.warn(`[ingest] ${code}`);
}

/** The lint allows `warn` and `error` only; boot timing is not a problem, but it goes to the same stream. */
function defaultInfo(line: string): void {
  console.warn(`[ingest] ${line}`);
}

// --------------------------------------------------------------------------------------------- inline

/** Extra knobs of the inline engine (tests only). */
export interface InlineInternals {
  readonly engine?: Partial<
    Pick<EngineConfig, 'tuning' | 'beforeBatch' | 'watch' | 'quarantine' | 'diskFreeBytes'>
  >;
  /** SR-012 guard of the data folders (default: the real one; `null` skips it). */
  readonly dataAcl?: DataAclGuard | null;
}

export class InlineIngestService implements IngestService {
  readonly queries: IngestQueries;
  private readonly listeners: Listeners;
  private readonly engine: Engine;
  private readonly warn: (code: string) => void;
  private starting: Promise<void> | null = null;
  private readonly knownSecrets: KnownSecretsApplier;
  private readonly confirmations = new Confirmations();
  private nextSeq = 1;
  private stopped = false;

  constructor(options: IngestServiceOptions, internals: InlineInternals = {}) {
    const warn = options.warn ?? defaultWarn;
    this.warn = warn;
    this.knownSecrets = createKnownSecretsApplier(warn);
    this.listeners = new Listeners(warn, options.onTargetEnded);
    const host: EngineHost = {
      ingested: (batch) => {
        this.listeners.emitIngested(batch);
      },
      targetsEnded: (targets) => {
        this.listeners.emitEnded(targets);
      },
      state: (view) => {
        this.listeners.emitState(view);
      },
      warn,
      busy: () => undefined,
      idle: () => undefined,
      submitAck: (seq) => {
        this.confirmations.ack(seq);
      },
    };
    this.engine = createEngine(
      {
        dataDir: options.dataDir,
        // USO-01: the inline engine checks the hooks folder itself (ensureHooksDirs) at start.
        ...(options.hooksDir === undefined ? {} : { hooksDir: options.hooksDir }),
        ...(options.packagesDir === undefined ? {} : { packagesDir: options.packagesDir }),
        databasePath: options.databasePath,
        ...(options.migrationsDir === undefined ? {} : { migrationsDir: options.migrationsDir }),
        ...(options.now === undefined ? {} : { now: options.now }),
        ...internals.engine,
        // The inline engine runs on this thread: it applies the SR-012 guard itself, right after ensureDataDirs.
        dataAcl: internals.dataAcl === undefined ? defaultDataAclGuard() : internals.dataAcl,
      },
      host,
    );
    this.queries = queriesOf((method, input) => Promise.resolve(this.engine.query(method, input)));
  }

  start(): Promise<void> {
    this.starting ??= this.engine.start();
    return this.starting;
  }

  setKnownSecrets(secrets: readonly KnownSecret[]): void {
    // Same thread as the engine: the core registry of this module instance is the one the redact uses.
    this.knownSecrets.apply(secrets);
  }

  submit(events: readonly unknown[], origin: SubmitOrigin): void {
    try {
      this.engine.submit(events, origin);
    } catch {
      // `submit` never throws (port contract): the engine counts its own failures, this is the last net.
      this.warn('submit_failed');
    }
  }

  submitAndConfirm(events: readonly unknown[], origin: SubmitOrigin): Promise<boolean> {
    if (this.stopped) return Promise.resolve(false);
    const seq = this.nextSeq;
    this.nextSeq += 1;
    try {
      // Dropped by back-pressure: acked like the invalid ones, but NOT stored (QA-240).
      if (this.engine.submit(events, origin, seq) > 0) return Promise.resolve(false);
    } catch {
      this.warn('submit_failed');
      return Promise.resolve(false);
    }
    return this.confirmations.wait(seq);
  }

  setNeedsAttention(input: {
    readonly sessionId: string;
    readonly needsAttention: boolean;
  }): Promise<Result<{ readonly applied: boolean }>> {
    return this.write('setNeedsAttention', input);
  }

  clearHostedAttention(): Promise<Result<{ readonly cleared: number }>> {
    return this.write('clearHostedAttention', {});
  }

  private write<T>(method: QueryMethod, input: unknown): Promise<Result<T>> {
    try {
      return Promise.resolve(this.engine.query(method, input) as Result<T>);
    } catch {
      return Promise.resolve({ ok: false, error: problem('INTERNAL_ERROR') });
    }
  }

  onIngested(listener: (batch: IngestedBatch) => void): Unsubscribe {
    return this.listeners.onIngested(listener);
  }

  onState(listener: (state: IngestStateView) => void): Unsubscribe {
    return this.listeners.onState(listener);
  }

  getState(): IngestStateView {
    return this.engine.getState();
  }

  /** Counters of the engine (tests and diagnostics; codes and numbers only). */
  stats(): ReturnType<Engine['stats']> {
    return this.engine.stats();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    try {
      // The final flush acks what it writes; whatever is left was not stored.
      await this.engine.stop();
    } finally {
      this.confirmations.failAll();
    }
  }
}

// --------------------------------------------------------------------------------------------- worker

/** Overrides of the watchdog (tests only). */
export interface WorkerInternals {
  readonly hangTimeoutMs?: number;
  readonly jobLimitMs?: Partial<Record<JobKind, number>>;
  readonly maxRestartsPerMinute?: number;
  readonly readyTimeoutMs?: number;
  /** A watchdog tick later than this since the previous one is a stalled supervisor (default `SUPERVISOR_STALL_MS`). */
  readonly stallMs?: number;
  /** SR-012 guard of the data folders (default: the real one; `null` skips it). */
  readonly dataAcl?: DataAclGuard | null;
}

interface PendingQuery {
  readonly resolve: (result: Result<unknown>) => void;
  readonly timer: NodeJS.Timeout;
}

interface Unacked {
  readonly seq: number;
  readonly origin: SubmitOrigin;
  readonly events: readonly unknown[];
}

const unavailable = (): Result<never> => ({
  ok: false,
  error: problem('HOST_UNAVAILABLE', { detail: 'A ingestão está reiniciando; tente de novo.' }),
});

export class WorkerIngestService implements IngestService {
  readonly queries: IngestQueries;
  private readonly listeners: Listeners;
  private readonly warn: (code: string) => void;
  private readonly info: (line: string) => void;
  private readonly hangTimeoutMs: number;
  private readonly jobLimits: Record<JobKind, number>;
  private readonly maxRestarts: number;
  private readonly readyTimeoutMs: number;
  private readonly stallMs: number;
  private readonly dataAcl: DataAclGuard | null;

  private worker: Worker | null = null;
  private port: MessagePort | null = null;
  private ready = false;
  private readyWaiters: (() => void)[] = [];
  private starting: Promise<void> | null = null;
  private stopping = false;
  private stoppedForGood = false;
  private spawnedAt = 0;
  /** Supervisor stalls forgiven since the last spawn: they do not count against the `ready` deadline. */
  private stallCreditMs = 0;
  private lastTickAt = 0;
  private lastMessageAt = 0;
  private busyJob: JobKind | null = null;
  private busySince = 0;
  private busyRanges: readonly QuarantineRange[] = [];
  /** `terminate()` was requested by the watchdog (it completes only when the worker leaves native code). */
  private killing = false;
  private quarantine: QuarantineRange[] = [];
  private restarts: number[] = [];
  private watchdog: NodeJS.Timeout | null = null;
  private nextQueryId = 1;
  private readonly pending = new Map<number, PendingQuery>();
  private nextSeq = 1;
  private unacked: Unacked[] = [];
  private unackedEvents = 0;
  private readonly confirmations = new Confirmations();
  private stopWaiter: (() => void) | null = null;
  /** Last set of known secrets (SR-065), re-sent in every `init` so a restarted worker masks with them too. */
  private knownSecrets: KnownSecret[] = [];
  /** USO-01: `options.hooksDir` once `ensureHooksDirs` accepted it (sent in every `init`); undefined otherwise. */
  private hooksDir: string | undefined;

  private readonly options: IngestServiceOptions & { readonly workerPath: string };

  constructor(
    options: IngestServiceOptions & { readonly workerPath: string },
    internals: WorkerInternals = {},
  ) {
    this.options = options;
    this.warn = options.warn ?? defaultWarn;
    this.info = options.info ?? defaultInfo;
    this.listeners = new Listeners(this.warn, options.onTargetEnded);
    this.hangTimeoutMs = internals.hangTimeoutMs ?? HANG_TIMEOUT_MS;
    this.stallMs = internals.stallMs ?? SUPERVISOR_STALL_MS;
    this.jobLimits = { ...JOB_LIMIT_MS, ...internals.jobLimitMs };
    this.maxRestarts = internals.maxRestartsPerMinute ?? MAX_RESTARTS_PER_MINUTE;
    this.dataAcl = internals.dataAcl === undefined ? defaultDataAclGuard() : internals.dataAcl;
    this.readyTimeoutMs = internals.readyTimeoutMs ?? 120_000;
    this.queries = queriesOf((method, input) => this.request(method, input));
  }

  start(): Promise<void> {
    this.starting ??= this.doStart();
    return this.starting;
  }

  private async doStart(): Promise<void> {
    // The spool folder exists before anything else, even if the worker never comes up (MSIX, spike (b)).
    try {
      await ensureDataDirs({ dataDir: this.options.dataDir });
    } catch {
      this.warn('data_dirs_failed');
    }
    // USO-01: the hooks folder is checked here, before the spawn; one that is a junction/link (or fails) is simply not
    // sent in `init`, so the worker reads `<dataDir>\spool` (the legacy root) and the imported spools only.
    if (this.options.hooksDir !== undefined) {
      try {
        await ensureHooksDirs({ hooksDir: this.options.hooksDir });
        this.hooksDir = this.options.hooksDir;
      } catch (error) {
        this.warn(hooksDirFailureCode(error));
      }
    }
    // SR-012, on this thread (the worker's engine gets no guard): protect/check the root and the spool. Never throws.
    await this.dataAcl?.secure(dataAclTargets(this.options.dataDir, this.hooksDir), this.warn);
    this.lastTickAt = Date.now();
    this.watchdog = setInterval(() => {
      this.checkWorker();
    }, WATCHDOG_EVERY_MS);
    this.watchdog.unref();
    this.spawn();
    await this.whenReady();
  }

  private whenReady(): Promise<void> {
    if (this.ready || this.stoppedForGood) return Promise.resolve();
    return new Promise((resolve) => {
      this.readyWaiters.push(resolve);
    });
  }

  private releaseWaiters(): void {
    const waiters = this.readyWaiters;
    this.readyWaiters = [];
    for (const resolve of waiters) resolve();
  }

  private spawn(): void {
    const { port1, port2 } = new MessageChannel();
    const worker = new Worker(this.options.workerPath, {
      workerData: { port: port2 },
      transferList: [port2],
      resourceLimits: { maxOldGenerationSizeMb: WORKER_MAX_OLD_GENERATION_MB },
      stdout: false,
      stderr: false,
    });
    this.worker = worker;
    this.port = port1;
    this.ready = false;
    this.killing = false;
    this.spawnedAt = Date.now();
    this.stallCreditMs = 0;
    this.lastMessageAt = this.spawnedAt;
    this.busyJob = null;
    port1.on('message', (raw: unknown) => {
      if (this.port === port1) this.onMessage(raw);
    });
    worker.on('error', () => {
      this.warn('worker_error');
    });
    worker.on('exit', () => {
      if (this.worker === worker) this.onWorkerGone();
    });
    const init: MainToWorker = {
      t: 'init',
      v: INGEST_PROTOCOL_VERSION,
      dataDir: this.options.dataDir,
      ...(this.hooksDir === undefined ? {} : { hooksDir: this.hooksDir }),
      ...(this.options.packagesDir === undefined ? {} : { packagesDir: this.options.packagesDir }),
      databasePath: this.options.databasePath,
      ...(this.options.migrationsDir === undefined
        ? {}
        : { migrationsDir: this.options.migrationsDir }),
      quarantine: this.quarantine.map((q) => ({ ...q })),
      secrets: this.knownSecrets.map((k) => ({ ...k })),
    };
    port1.postMessage(init);
  }

  private onMessage(raw: unknown): void {
    this.lastMessageAt = Date.now();
    const parsed = WorkerToMainSchema.safeParse(raw);
    if (!parsed.success) {
      this.warn('worker_reply_invalid');
      return;
    }
    const message = parsed.data;
    switch (message.t) {
      case 'ready':
        this.ready = true;
        // Boot timing for the diagnosis of slow starts under load (QA-214): a number, no data.
        this.info(`worker_ready +${String(Date.now() - this.spawnedAt)}ms`);
        this.resendUnacked();
        this.releaseWaiters();
        return;
      case 'heartbeat':
        return;
      case 'state':
        this.listeners.emitState(message.state);
        return;
      case 'ingested':
        // SR-051: the worker masked these events (engine.ts); the brand of `@escritorio/core` does not survive the thread
        // hop (a WeakSet per thread), so they are marked again at this boundary, as rows of the store.
        this.listeners.emitIngested({
          events: message.events.map((e) => trustRedacted(e, 'store')),
          sessionIds: message.sessionIds,
        });
        return;
      case 'ended':
        this.listeners.emitEnded(message.targets);
        return;
      case 'reply': {
        const pending = this.pending.get(message.id);
        if (pending === undefined) return;
        this.pending.delete(message.id);
        clearTimeout(pending.timer);
        pending.resolve(message.result);
        return;
      }
      case 'warn':
        this.warn(message.code);
        return;
      case 'busy':
        this.busyJob = message.job;
        this.busySince = this.lastMessageAt;
        this.busyRanges = message.ranges;
        return;
      case 'idle':
        this.busyJob = null;
        this.busyRanges = [];
        return;
      case 'ack':
        this.dropAcked(message.seq);
        return;
      case 'stopped':
        this.stopWaiter?.();
        return;
    }
  }

  private checkWorker(): void {
    const now = Date.now();
    const sinceLastTick = now - this.lastTickAt;
    this.lastTickAt = now;
    if (this.worker === null || this.stopping) return;
    if (sinceLastTick > this.stallMs) {
      // QA-214: this thread did not run for a while (CPU starvation, a long synchronous task). The worker's messages
      // are queued behind this timer, so its silence proves nothing: forgive the stall and judge it from now on.
      this.warn('supervisor_stalled');
      this.stallCreditMs += sinceLastTick;
      this.lastMessageAt = now;
      if (this.busyJob !== null) this.busySince = now;
      return;
    }
    if (!this.ready) {
      if (now - this.spawnedAt - this.stallCreditMs > this.readyTimeoutMs)
        this.kill('worker_ready_timeout');
      return;
    }
    if (this.busyJob !== null) {
      if (now - this.busySince > this.jobLimits[this.busyJob])
        this.kill(`worker_job_timeout_${this.busyJob}`);
      return;
    }
    if (now - this.lastMessageAt > this.hangTimeoutMs) this.kill('worker_hang');
  }

  private kill(code: string): void {
    if (this.killing) return;
    this.killing = true;
    this.warn(code);
    if (this.busyJob === 'batch') this.recordQuarantine(this.busyRanges);
    void this.worker?.terminate();
  }

  /** The batch in flight when the worker hung gets one more strike (1: isolate its lines; 2: fail closed). */
  private recordQuarantine(ranges: readonly QuarantineRange[]): void {
    for (const range of ranges) {
      const existing = this.quarantine.findIndex(
        (q) => q.key === range.key && range.start < q.end && range.end > q.start,
      );
      const strikes =
        Math.max(range.strikes, existing === -1 ? 0 : (this.quarantine[existing]?.strikes ?? 0)) +
        1;
      const entry: QuarantineRange = {
        key: range.key,
        start: range.start,
        end: range.end,
        strikes,
      };
      if (existing === -1) this.quarantine.push(entry);
      else this.quarantine[existing] = entry;
    }
    if (this.quarantine.length > 1000) this.quarantine = this.quarantine.slice(-1000);
  }

  private onWorkerGone(): void {
    this.worker = null;
    this.port?.close();
    this.port = null;
    this.ready = false;
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.resolve(unavailable());
      this.pending.delete(id);
    }
    if (this.stopping) {
      this.stopWaiter?.();
      return;
    }
    // An unexpected exit while a batch was in flight is treated like a hang of that batch (once).
    if (this.busyJob === 'batch' && !this.killing) this.recordQuarantine(this.busyRanges);
    this.busyJob = null;
    const now = Date.now();
    this.restarts = this.restarts.filter((t) => now - t < 60_000);
    if (this.restarts.length >= this.maxRestarts) {
      this.stoppedForGood = true;
      // Nothing still unacked will be stored (QA-240: the transcript reader reads it again next time).
      this.confirmations.failAll();
      this.warn('worker_crashed');
      this.listeners.emitState({
        ...this.listeners.state,
        ingest: 'stopped',
        lastErrorCode: 'worker_crashed',
      });
      this.releaseWaiters();
      return;
    }
    this.restarts.push(now);
    this.warn('worker_restarted');
    this.spawn();
  }

  private request(method: QueryMethod, input: unknown): Promise<Result<unknown>> {
    if (this.stoppedForGood || this.stopping) return Promise.resolve(unavailable());
    return this.whenReady().then(() => {
      const port = this.port;
      if (port === null || !this.ready) return unavailable();
      const id = this.nextQueryId;
      this.nextQueryId += 1;
      return new Promise<Result<unknown>>((resolve) => {
        const timer = setTimeout(() => {
          this.pending.delete(id);
          resolve(unavailable());
        }, QUERY_TIMEOUT_MS);
        this.pending.set(id, { resolve, timer });
        try {
          port.postMessage({ t: 'query', id, method, input } satisfies MainToWorker);
        } catch {
          clearTimeout(timer);
          this.pending.delete(id);
          resolve({ ok: false, error: problem('VALIDATION_FAILED') });
        }
      });
    });
  }

  setKnownSecrets(secrets: readonly KnownSecret[]): void {
    const parsed = KnownSecretsInputSchema.safeParse(secrets);
    if (!parsed.success) {
      this.warn('known_secrets_invalid');
      return;
    }
    this.knownSecrets = parsed.data.map((k) => ({ ...k }));
    // A worker being spawned gets them in `init`; a live one now (the port keeps the order after `init`).
    if (this.port !== null && !this.stoppedForGood) {
      const message: MainToWorker = {
        t: 'secrets',
        secrets: this.knownSecrets.map((k) => ({ ...k })),
      };
      try {
        this.port.postMessage(message);
      } catch {
        this.warn('known_secrets_post_failed');
      }
    }
  }

  submit(events: readonly unknown[], origin: SubmitOrigin): void {
    if (this.stoppedForGood) {
      this.warn('submit_dropped_stopped');
      return;
    }
    this.enqueue(events, origin);
  }

  submitAndConfirm(events: readonly unknown[], origin: SubmitOrigin): Promise<boolean> {
    if (this.stoppedForGood || this.stopping) return Promise.resolve(false);
    const last = this.enqueue(events, origin);
    if (last === null) return Promise.resolve(false);
    if (last === 0) return Promise.resolve(true);
    // Acked once the worker committed every chunk up to `last` (resent after a restart until then).
    return this.confirmations.wait(last);
  }

  setNeedsAttention(input: {
    readonly sessionId: string;
    readonly needsAttention: boolean;
  }): Promise<Result<{ readonly applied: boolean }>> {
    return this.request('setNeedsAttention', input) as Promise<
      Result<{ readonly applied: boolean }>
    >;
  }

  clearHostedAttention(): Promise<Result<{ readonly cleared: number }>> {
    return this.request('clearHostedAttention', {}) as Promise<
      Result<{ readonly cleared: number }>
    >;
  }

  /**
   * Queues the events in chunks (posted at once when the worker is ready, resent after a restart until acked).
   * Returns the sequence number of the last chunk, 0 when there was nothing to queue, `null` on back-pressure overflow
   * (the chunks from there on are dropped and counted).
   */
  private enqueue(events: readonly unknown[], origin: SubmitOrigin): number | null {
    let last = 0;
    for (let i = 0; i < events.length; i += MAX_SUBMIT_ITEMS) {
      const chunk = events.slice(i, i + MAX_SUBMIT_ITEMS);
      if (this.unackedEvents + chunk.length > SUBMIT_QUEUE_MAX) {
        this.warn('submit_overflow');
        return null;
      }
      const entry: Unacked = { seq: this.nextSeq, origin, events: chunk };
      this.nextSeq += 1;
      this.unacked.push(entry);
      this.unackedEvents += chunk.length;
      if (this.ready) this.post(entry);
      last = entry.seq;
    }
    return last;
  }

  private post(entry: Unacked): void {
    const port = this.port;
    if (port === null) return;
    const message = (events: readonly unknown[]): MainToWorker => ({
      t: 'submit',
      seq: entry.seq,
      origin: entry.origin,
      events: [...events],
    });
    try {
      port.postMessage(message(entry.events));
    } catch {
      // Not structured-cloneable (a function, a class instance...): keep only the JSON-safe copies.
      const safe: unknown[] = [];
      for (const item of entry.events) {
        const copy = toSafeJson(item);
        if (copy.ok) safe.push(copy.value);
        else this.warn('submit_not_cloneable');
      }
      try {
        port.postMessage(message(safe));
      } catch {
        this.warn('submit_not_cloneable');
      }
    }
  }

  private resendUnacked(): void {
    for (const entry of this.unacked) this.post(entry);
  }

  private dropAcked(seq: number): void {
    while (this.unacked.length > 0 && (this.unacked[0]?.seq ?? Infinity) <= seq) {
      const entry = this.unacked.shift();
      if (entry !== undefined) this.unackedEvents -= entry.events.length;
    }
    this.confirmations.ack(seq);
  }

  onIngested(listener: (batch: IngestedBatch) => void): Unsubscribe {
    return this.listeners.onIngested(listener);
  }

  onState(listener: (state: IngestStateView) => void): Unsubscribe {
    return this.listeners.onState(listener);
  }

  getState(): IngestStateView {
    return this.listeners.state;
  }

  /** Test seam (RNF-03): kills the worker like a crash would; the service restarts it. */
  terminateWorker(): Promise<number> {
    return this.worker?.terminate() ?? Promise.resolve(0);
  }

  async stop(): Promise<void> {
    if (this.stopping) return;
    this.stopping = true;
    if (this.watchdog !== null) clearInterval(this.watchdog);
    this.watchdog = null;
    this.releaseWaiters();
    try {
      const worker = this.worker;
      const port = this.port;
      if (worker === null || port === null) return;
      // The worker's final flush acks what it writes before it says `stopped` (same port, in order).
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          this.warn('worker_stop_timeout');
          void worker.terminate();
          resolve();
        }, STOP_TIMEOUT_MS);
        this.stopWaiter = () => {
          clearTimeout(timer);
          resolve();
        };
        port.postMessage({ t: 'stop' } satisfies MainToWorker);
      });
      this.stopWaiter = null;
      await worker.terminate();
    } finally {
      // QA-240: whatever was not acked by now was not stored.
      this.confirmations.failAll();
    }
  }
}

/** Builds the facade. `worker` without an existing `workerPath` falls back to inline (`worker_entry_missing`). */
export function buildIngestService(
  options: IngestServiceOptions,
  internals: { readonly worker?: WorkerInternals; readonly inline?: InlineInternals } = {},
): InlineIngestService | WorkerIngestService {
  const mode = options.mode ?? 'worker';
  if (mode === 'worker') {
    const workerPath = options.workerPath;
    if (workerPath !== undefined && existsSync(workerPath)) {
      return new WorkerIngestService({ ...options, workerPath }, internals.worker);
    }
    (options.warn ?? defaultWarn)('worker_entry_missing');
  }
  return new InlineIngestService(options, internals.inline);
}

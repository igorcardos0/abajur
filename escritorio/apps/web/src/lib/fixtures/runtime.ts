// Shared context of the fixture adapter: the things every method group needs (clock, bus, world, ids, the mutable state of
// the settings and the controls). Built once by `createFixtureApi`; the method groups only read it.
import type { InvokeMethodName, IpcInput, IpcOutput, Result } from '@escritorio/contracts';

import type { Bus } from './bus';
import type { FixtureClock } from './clock';
import type { EventContext } from './event-factory';
import type { InteractionRegistry } from './interactions';
import type { ScriptHandle } from './hosted-script';
import type { RateLimiter } from './rate-limit';
import type { FixtureApiOptions, FixtureScenario, HooksScenario } from './types';
import type { SessionRecord, World } from './world';

export type HookIssue = IpcOutput<'getHooksStatus'>['issues'][number];
export type MessagePayload = IpcOutput<'getMessageStatus'>;
export type SoundSettings = IpcOutput<'getSoundSettings'>;

export interface PauseEntry {
  readonly expiresAtMs: number;
  readonly timer: unknown;
}

/** The part of the world that changes while the API lives and is not a session event. */
export interface FixtureStore {
  ingest: 'live' | 'catching_up' | 'stopped';
  controlServer: 'up' | 'down';
  /** v1.2 (L-03): spool lines unread while catching up (reported only when `ingest` is `catching_up`). */
  pendingEvents: number;
  /** v1.2 (L-14). */
  electronSupport: 'supported' | 'eol';
  /** The simulated link between the window and the app (`FixtureHandle.setLink`). */
  link: 'up' | 'down';
  hooks: { state: HooksScenario; version: string | null; issues: HookIssue[] };
  /** Kept in memory only and never returned (SR-100). */
  apiKey: string | null;
  sound: SoundSettings;
  readonly messages: Map<string, MessagePayload>;
  /** v1.2: messages of a hosted session not delivered yet (`queued`/`sent`), by session; interrupt and stop cancel them. */
  readonly hostedQueue: Map<string, Set<string>>;
  readonly pauses: Map<string, PauseEntry>;
  /** Keys (`sessionId|agentId`) of the agents the user stopped, for `getControlState`. */
  readonly stoppedAgents: Set<string>;
  /** R29: external sessions stopped as a whole (`stopSession`), with the status they had and when, for `resumeSession`. */
  readonly stoppedSessions: Map<
    string,
    { readonly at: string; readonly status: SessionRecord['status'] }
  >;
  readonly folders: Map<string, { readonly displayPath: string }>;
  folderPickIndex: number;
  readonly scripts: Map<string, ScriptHandle>;
}

export interface ResolvedOptions {
  readonly speed: number | 'instant';
  readonly hostedStepDelayMs: number;
  readonly snapshotEvery: number;
  readonly validateOutput: boolean;
  readonly cardMinAgeMs: number;
  readonly source: FixtureApiOptions['source'];
}

export interface Runtime {
  readonly options: ResolvedOptions;
  readonly scenario: FixtureScenario;
  readonly clock: FixtureClock;
  readonly bus: Bus;
  readonly world: World;
  readonly registry: InteractionRegistry;
  readonly limiter: RateLimiter;
  readonly store: FixtureStore;
  readonly newId: () => string;
  /** Runs `fn` after `ms` on the adapter clock; every pending call is cancelled by `dispose()`. */
  readonly after: (ms: number, fn: () => void) => void;
  readonly eventContext: EventContext;
  /** Native confirmation dialog (REC-13): the registered host decides; none registered = cancelled. */
  readonly confirm: (method: InvokeMethodName, input: unknown) => Promise<boolean>;
}

export type Handler<K extends InvokeMethodName> = (
  input: IpcInput<K>,
) => Promise<Result<IpcOutput<K>>>;
export type Handlers = { readonly [K in InvokeMethodName]: Handler<K> };
export type HandlerGroup<K extends InvokeMethodName> = { readonly [P in K]: Handler<P> };

// Notifier of the main (O2-BE-03c.3): implements `Notifier` (ports.ts), RF-19, SR-087, SR-103.
//
// Derivation from masked, freshly ingested events (and from the session host):
//   needs_you  - hosted session cards (`notifyInteraction`, from the host: permission / question / plan);
//              - external sessions, from the hook events `Notification` (except `auth_success`), `PermissionRequest`
//                (`ExitPlanMode` = plan) and the `AskUserQuestion` call (`question`), ONLY for a confirmed session
//                (SR-103/LG-08: an event that exists only in the spool never says "precisa de você"). A session is
//                confirmed when `sessionTrust` says so (hosted, or known to the control channel) or after the user acted
//                on it through the app (`user_action`). Hook events of a hosted session are ignored (the host is the
//                source of truth). `externalNeedsYou: 'all'` lifts the rule (decision pending, see the report).
//   wave_done  - the "Onda N de M" header of the session's `docs/techlead/status.md` advanced (re-read after a
//                Write/Edit of that file and after each `Stop` of the main thread; the first reading is the baseline).
//   delivered  - once per session: a `Stop` of the main thread while the board is on its last wave, no subagent active
//                and at least one subagent finished since the wave changed (the TechLead's final report).
//   error      - the same agent failed 3 tool calls in a row within 2 min (`repeated`); a `StopFailure` hook or the host
//                ending a session with an error (`session`); a card expired and was denied (`expired`).
// Antirepetition: "precisa de você" of the same session within 2 s is one; the same notification (kind, subkind,
// session, agent) within 60 s is one; at most 6 per minute, the rest becomes one summary when the minute ends.
// Window focused => only the push (the UI shows its toast); otherwise a Windows notification AND the push. A click
// focuses the window and emits `onOpenSession` with the internal session id only (SR-087).
import type { NormalizedEvent, Unsubscribe } from '@escritorio/contracts';

import type { DataQueries } from '../ingest/ports.ts';
import type { SessionDocuments } from '../transcripts/ports.ts';
import type { AppNotification, NotificationKind, Notifier } from './ports.ts';
import {
  TEMPLATE_KIND,
  agentDisplay,
  render,
  renderSummary,
  type RenderedText,
  type TemplateId,
} from './templates.ts';

// ------------------------------------------------------------------------------------------ Electron slice

/** The slice of an Electron `Notification` used. */
export interface NotificationLike {
  show(): void;
  on(event: 'click' | 'close' | 'failed', listener: () => void): unknown;
}

/** Creates Windows notifications (`new Notification(...)` of Electron in production). */
export interface NotificationFactoryLike {
  isSupported(): boolean;
  create(options: {
    readonly title: string;
    readonly body: string;
    readonly silent: boolean;
  }): NotificationLike;
}

// ------------------------------------------------------------------------------------------ options

export type SessionTrust = 'hosted' | 'confirmed' | 'unconfirmed';

export interface NotifierLimits {
  /** Notifications per window (6). */
  readonly perWindow: number;
  /** Rate window (60 s). */
  readonly windowMs: number;
  /** "Precisa de você" of the same session closer than this is one (2 s). */
  readonly groupMs: number;
  /** The same notification closer than this is one (60 s). */
  readonly repeatMs: number;
  /** Failures in a row that make `error.repeated` (3) and the window they must fit in (2 min). */
  readonly failureCount: number;
  readonly failureWindowMs: number;
  /** Minimum interval between two board readings of a session (1 s). */
  readonly boardThrottleMs: number;
}

export const DEFAULT_LIMITS: NotifierLimits = {
  perWindow: 6,
  windowMs: 60_000,
  groupMs: 2_000,
  repeatMs: 60_000,
  failureCount: 3,
  failureWindowMs: 120_000,
  boardThrottleMs: 1_000,
};

export interface NotifierOptions {
  /** `null` = no Windows notifications (unsupported): only the push. */
  readonly notifications: NotificationFactoryLike | null;
  /** Main window exists, is visible, not minimized and focused. */
  readonly isWindowFocused: () => boolean;
  /** Restores/shows/focuses the main window (click on a Windows notification). */
  readonly focusWindow: () => void;
  readonly newId: () => string;
  readonly now: () => number;
  /** Who vouches for a session (SR-103). Default: everything unconfirmed. */
  readonly sessionTrust?: (sessionId: string) => SessionTrust;
  /** Board of the session (wave). Without it, no `wave_done`/`delivered`. */
  readonly documents?: Pick<SessionDocuments, 'getSessionBoard'>;
  /** Fallback for the project folder and the agent type when no event carried them yet. */
  readonly queries?: Pick<DataQueries, 'getSessionContext' | 'listAgents'>;
  /** Default `confirmed_only` (SR-103). */
  readonly externalNeedsYou?: 'confirmed_only' | 'all';
  readonly limits?: Partial<NotifierLimits>;
  /** Stable codes only (default `console.warn('[notifications] <code>')`). */
  readonly warn?: (code: string) => void;
}

export interface NotifierImpl extends Notifier {
  /** `agentId` (optional, beyond the port) gives the display name of the agent that asks. */
  notifyInteraction(input: {
    sessionId: string;
    kind: 'permission' | 'question' | 'plan';
    agentId?: string | null;
    /**
     * R29 (USO-15): the id of the card. Each card is its own "precisa de você": a 2nd card of the same session right
     * after the 1st one was answered is not swallowed by the 60 s antirepetition.
     */
    requestId?: string;
    /** R29 (USO-02): the session folder, known by the host before the first event is stored ("(sem projeto)"). */
    projectDir?: string | null;
  }): void;
  /** Problems reported by the session host: the session ended with an error, or a card expired (SR-095). */
  notifyHostProblem(input: {
    sessionId: string;
    problem: 'session_error' | 'request_expired';
  }): void;
  /** Resolves when the asynchronous work started so far is done (tests, shutdown). */
  idle(): Promise<void>;
}

// ------------------------------------------------------------------------------------------ state

interface Wave {
  readonly current: number;
  readonly total: number;
}

interface SessionState {
  projectDir: string | null;
  readonly agentTypes: Map<string, string>;
  readonly active: Set<string>;
  readonly failures: Map<string, number[]>;
  userActed: boolean;
  wave: Wave | null;
  waveKnown: boolean;
  agentEndsSinceWave: number;
  delivered: boolean;
  lastNeedsAt: number;
  boardRunning: boolean;
  boardAgain: boolean;
  deliveryCheck: boolean;
  lastBoardAt: number;
}

const MAX_SESSIONS = 500;
const MAX_LIVE_WINDOWS_NOTIFICATIONS = 20;
const MAX_AGENT_TYPES = 256;
const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const STATUS_FILE = /(^|[\\/])docs[\\/]techlead[\\/]status\.md$/i;
const PLAN_TOOL = 'ExitPlanMode';

interface Pending {
  readonly template: TemplateId;
  readonly sessionId: string;
  readonly agentId: string | null;
  readonly agentType: string | null | undefined;
  /** Distinguishes notifications that may legitimately repeat (the wave number of `wave_done`). */
  readonly discriminator?: string;
}

export function createNotifier(options: NotifierOptions): NotifierImpl {
  const limits: NotifierLimits = { ...DEFAULT_LIMITS, ...options.limits };
  const warn =
    options.warn ??
    ((code: string) => {
      console.warn(`[notifications] ${code}`);
    });
  const trust = options.sessionTrust ?? (() => 'unconfirmed' as const);
  const sessions = new Map<string, SessionState>();
  const lastByKey = new Map<string, number>();
  const sentAt: number[] = [];
  const notifyListeners = new Set<(n: AppNotification) => void>();
  const openListeners = new Set<(sessionId: string) => void>();
  const live = new Set<NotificationLike>();
  const inflight = new Set<Promise<void>>();
  let suppressed = 0;
  let summaryTarget: { sessionId: string; kind: NotificationKind } | null = null;
  let summaryTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  /** Read through a function: `disposed` changes across `await`s, which TypeScript's narrowing does not see. */
  const isDisposed = (): boolean => disposed;

  function session(sessionId: string): SessionState {
    let st = sessions.get(sessionId);
    if (st === undefined) {
      if (sessions.size >= MAX_SESSIONS) {
        const oldest = sessions.keys().next().value;
        if (oldest !== undefined) sessions.delete(oldest);
      }
      st = {
        projectDir: null,
        agentTypes: new Map(),
        active: new Set(),
        failures: new Map(),
        userActed: false,
        wave: null,
        waveKnown: false,
        agentEndsSinceWave: 0,
        delivered: false,
        lastNeedsAt: Number.NEGATIVE_INFINITY,
        boardRunning: false,
        boardAgain: false,
        deliveryCheck: false,
        lastBoardAt: Number.NEGATIVE_INFINITY,
      };
      sessions.set(sessionId, st);
    }
    return st;
  }

  function track(p: Promise<void>): void {
    inflight.add(p);
    void p.finally(() => inflight.delete(p));
  }

  function safe(code: string, fn: () => void): void {
    try {
      fn();
    } catch {
      warn(code);
    }
  }

  // ---------------------------------------------------------------------------------------- delivery

  function emitToListeners(n: AppNotification): void {
    for (const listener of [...notifyListeners]) {
      safe('notification_listener_failed', () => {
        listener(n);
      });
    }
  }

  function emitOpen(sessionId: string): void {
    for (const listener of [...openListeners]) {
      safe('open_listener_failed', () => {
        listener(sessionId);
      });
    }
  }

  function showWindows(text: RenderedText, sessionId: string): boolean {
    const factory = options.notifications;
    if (factory === null) return false;
    try {
      if (!factory.isSupported()) return false;
      // R29 (B9): no system sound. The user asked the app to stop beeping; the in-app sound is off by default too.
      const toast = factory.create({ title: text.title, body: text.body, silent: true });
      // A reference is kept: Windows drops the click handler of a garbage-collected notification.
      live.add(toast);
      if (live.size > MAX_LIVE_WINDOWS_NOTIFICATIONS) {
        const first = live.values().next().value;
        if (first !== undefined) live.delete(first);
      }
      toast.on('click', () => {
        live.delete(toast);
        if (disposed) return;
        safe('focus_window_failed', options.focusWindow);
        emitOpen(sessionId);
      });
      toast.on('close', () => live.delete(toast));
      toast.on('failed', () => {
        live.delete(toast);
        warn('windows_notification_failed');
      });
      toast.show();
      return true;
    } catch {
      warn('windows_notification_failed');
      return false;
    }
  }

  function deliver(
    kind: NotificationKind,
    subkind: string | undefined,
    sessionId: string,
    text: RenderedText,
  ): void {
    if (disposed) return;
    let focused = false;
    try {
      focused = options.isWindowFocused();
    } catch {
      warn('focus_check_failed');
    }
    // R29 (B9): the Windows notification is silent, so it never "played its own sound".
    if (!focused) showWindows(text, sessionId);
    const systemSound = false;
    emitToListeners({
      notificationId: options.newId(),
      kind,
      ...(subkind === undefined ? {} : { subkind }),
      sessionId,
      title: text.title,
      body: text.body,
      systemSound,
      createdAt: new Date(options.now()).toISOString(),
    });
  }

  function flushSummary(): void {
    summaryTimer = null;
    if (disposed || suppressed === 0 || summaryTarget === null) return;
    const n = suppressed;
    const target = summaryTarget;
    suppressed = 0;
    summaryTarget = null;
    deliver(target.kind, undefined, target.sessionId, renderSummary(n));
  }

  /** Rate limit (6 per minute): true = send now; false = counted into the next summary. */
  function admit(kind: NotificationKind, sessionId: string): boolean {
    const now = options.now();
    while (sentAt.length > 0 && now - (sentAt[0] ?? now) >= limits.windowMs) sentAt.shift();
    if (sentAt.length < limits.perWindow) {
      sentAt.push(now);
      return true;
    }
    suppressed += 1;
    // "Precisa de você" wins the kind of the summary.
    if (summaryTarget === null || kind === 'needs_you') summaryTarget = { sessionId, kind };
    if (summaryTimer === null) {
      const wait = Math.max(0, (sentAt[0] ?? now) + limits.windowMs - now);
      summaryTimer = setTimeout(flushSummary, wait);
      (summaryTimer as { unref?: () => void }).unref?.();
    }
    return false;
  }

  /** Antirepetition, decided synchronously when the event is seen (before any asynchronous lookup). */
  function gate(p: Pending): boolean {
    const now = options.now();
    const { kind, subkind } = TEMPLATE_KIND[p.template];
    if (kind === 'needs_you') {
      const st = session(p.sessionId);
      if (now - st.lastNeedsAt < limits.groupMs) return false;
      st.lastNeedsAt = now;
    }
    const key = `${kind}|${subkind ?? ''}|${p.sessionId}|${p.agentId ?? ''}|${p.discriminator ?? ''}`;
    const last = lastByKey.get(key);
    if (last !== undefined && now - last < limits.repeatMs) return false;
    lastByKey.set(key, now);
    if (lastByKey.size > 2_000) {
      for (const [k, at] of lastByKey) if (now - at >= limits.repeatMs) lastByKey.delete(k);
    }
    return true;
  }

  async function lookupProjectDir(sessionId: string): Promise<string | null> {
    const known = sessions.get(sessionId)?.projectDir ?? null;
    if (known !== null || options.queries === undefined) return known;
    try {
      const r = await options.queries.getSessionContext({ sessionId });
      return r.ok ? r.data.projectDir : null;
    } catch {
      warn('lookup_session_failed');
      return null;
    }
  }

  async function lookupAgentType(
    sessionId: string,
    agentId: string | null,
    hint: string | null | undefined,
  ): Promise<string | null> {
    if (agentId === null) return null;
    if (hint !== undefined && hint !== null) return hint;
    const known = sessions.get(sessionId)?.agentTypes.get(agentId);
    if (known !== undefined || options.queries === undefined) return known ?? null;
    try {
      const r = await options.queries.listAgents({ sessionId });
      return r.ok ? (r.data.find((a) => a.agentId === agentId)?.agentType ?? null) : null;
    } catch {
      warn('lookup_agents_failed');
      return null;
    }
  }

  function notify(p: Pending): void {
    if (disposed || !gate(p)) return;
    track(
      (async () => {
        const [projectDir, agentType] = await Promise.all([
          lookupProjectDir(p.sessionId),
          lookupAgentType(p.sessionId, p.agentId, p.agentType),
        ]);
        if (isDisposed()) return;
        const { kind, subkind } = TEMPLATE_KIND[p.template];
        if (!admit(kind, p.sessionId)) return;
        deliver(
          kind,
          subkind,
          p.sessionId,
          render(p.template, projectDir, agentDisplay(p.agentId, agentType)),
        );
      })().catch(() => {
        warn('notify_failed');
      }),
    );
  }

  // ---------------------------------------------------------------------------------------- board

  function scheduleBoard(sessionId: string, deliveryCheck: boolean): void {
    if (options.documents === undefined || disposed) return;
    const st = session(sessionId);
    if (deliveryCheck) st.deliveryCheck = true;
    if (st.boardRunning) {
      st.boardAgain = true;
      return;
    }
    st.boardRunning = true;
    track(runBoard(sessionId, st));
  }

  const requestedAgain = (st: SessionState): boolean => st.boardAgain;

  async function runBoard(sessionId: string, st: SessionState): Promise<void> {
    try {
      do {
        st.boardAgain = false;
        const wait = st.lastBoardAt + limits.boardThrottleMs - options.now();
        if (wait > 0) {
          await new Promise((resolve) => {
            const t = setTimeout(resolve, wait);
            (t as { unref?: () => void }).unref?.();
          });
        }
        if (isDisposed()) return;
        st.lastBoardAt = options.now();
        const deliveryCheck = st.deliveryCheck;
        st.deliveryCheck = false;
        await readBoard(sessionId, st);
        if (deliveryCheck) checkDelivered(sessionId, st);
        // `boardAgain` is set by `scheduleBoard` during the awaits above (read through a function, like `disposed`).
      } while (requestedAgain(st) && !isDisposed());
    } catch {
      warn('board_check_failed');
    } finally {
      st.boardRunning = false;
    }
  }

  async function readBoard(sessionId: string, st: SessionState): Promise<void> {
    const documents = options.documents;
    if (documents === undefined) return;
    const r = await documents.getSessionBoard({ sessionId });
    if (!r.ok || r.data.outcome !== 'available' || r.data.wave === null) return;
    const wave: Wave = { current: r.data.wave.current, total: r.data.wave.total };
    const previous = st.wave;
    st.wave = wave;
    if (!st.waveKnown) {
      st.waveKnown = true;
      return;
    }
    if (previous !== null && wave.current > previous.current) {
      st.agentEndsSinceWave = 0;
      notify({
        template: 'wave_done',
        sessionId,
        agentId: null,
        agentType: null,
        discriminator: `${String(previous.current)}/${String(previous.total)}`,
      });
    }
  }

  function checkDelivered(sessionId: string, st: SessionState): void {
    const wave = st.wave;
    if (st.delivered || wave === null || wave.current !== wave.total) return;
    if (st.active.size > 0 || st.agentEndsSinceWave === 0) return;
    st.delivered = true;
    notify({ template: 'delivered', sessionId, agentId: null, agentType: null });
  }

  // ---------------------------------------------------------------------------------------- derivation

  function needsYouAllowed(sessionId: string, st: SessionState): boolean {
    let t: SessionTrust;
    try {
      t = trust(sessionId);
    } catch {
      warn('session_trust_failed');
      t = 'unconfirmed';
    }
    if (t === 'hosted') return false; // the host's cards are the source of truth
    if (t === 'confirmed' || st.userActed) return true;
    return options.externalNeedsYou === 'all';
  }

  function onEvent(e: NormalizedEvent): void {
    const st = session(e.session_id);
    if (e.project_dir !== null) st.projectDir = e.project_dir;
    const agentId = e.agent_id ?? null;
    if (agentId !== null && e.agent_type !== undefined && st.agentTypes.size < MAX_AGENT_TYPES) {
      st.agentTypes.set(agentId, e.agent_type);
    }
    const agentKey = agentId ?? '';
    switch (e.kind) {
      case 'user_action':
        st.userActed = true;
        return;
      case 'agent_start':
        if (agentId !== null) st.active.add(agentId);
        return;
      case 'agent_end':
        if (agentId !== null) st.active.delete(agentId);
        st.agentEndsSinceWave += 1;
        return;
      case 'tool_end':
        st.failures.delete(agentKey);
        if (e.tool !== undefined && WRITE_TOOLS.has(e.tool) && STATUS_FILE.test(e.target ?? '')) {
          scheduleBoard(e.session_id, false);
        }
        return;
      case 'tool_error': {
        const now = options.now();
        const list = (st.failures.get(agentKey) ?? []).filter(
          (t) => now - t < limits.failureWindowMs,
        );
        list.push(now);
        if (list.length >= limits.failureCount) {
          st.failures.delete(agentKey);
          notify({
            template: 'error.repeated',
            sessionId: e.session_id,
            agentId,
            agentType: e.agent_type,
          });
        } else {
          st.failures.set(agentKey, list);
        }
        return;
      }
      case 'stop':
        if (e.source === 'hook' && e.hook_event_name === 'StopFailure') {
          notify({
            template: 'error.session',
            sessionId: e.session_id,
            agentId: null,
            agentType: null,
          });
          return;
        }
        if (agentId === null) scheduleBoard(e.session_id, true);
        return;
      case 'notification':
      case 'permission_request':
      case 'question': {
        // SDK cards arrive through `notifyInteraction`; only hook events are derived here.
        if (e.source !== 'hook' || !needsYouAllowed(e.session_id, st)) return;
        if (e.kind === 'notification' && e.target === 'auth_success') return;
        const template: TemplateId =
          e.kind === 'question'
            ? 'needs_you.question'
            : e.kind === 'permission_request'
              ? e.tool === PLAN_TOOL
                ? 'needs_you.plan'
                : 'needs_you.permission'
              : 'needs_you.external';
        // R29 (USO-15): each request is its own notification (the tool call, else the event); the 2 s grouping per
        // session still merges the permission_request + notification pair of one request.
        notify({
          template,
          sessionId: e.session_id,
          agentId,
          agentType: e.agent_type,
          discriminator: `req:${e.tool_use_id ?? e.event_id}`,
        });
        return;
      }
      default:
        return;
    }
  }

  return {
    observe(events) {
      if (disposed) return;
      for (const e of events) {
        safe('observe_failed', () => {
          onEvent(e);
        });
      }
    },

    notifyInteraction(input) {
      if (disposed) return;
      if (input.projectDir !== undefined && input.projectDir !== null) {
        const st = session(input.sessionId);
        st.projectDir ??= input.projectDir;
      }
      const template: TemplateId =
        input.kind === 'plan'
          ? 'needs_you.plan'
          : input.kind === 'question'
            ? 'needs_you.question'
            : 'needs_you.permission';
      notify({
        template,
        sessionId: input.sessionId,
        agentId: input.agentId ?? null,
        agentType: undefined,
        ...(input.requestId === undefined ? {} : { discriminator: `card:${input.requestId}` }),
      });
    },

    notifyHostProblem(input) {
      if (disposed) return;
      notify({
        template: input.problem === 'session_error' ? 'error.session' : 'error.expired',
        sessionId: input.sessionId,
        agentId: null,
        agentType: null,
      });
    },

    onNotification(listener): Unsubscribe {
      notifyListeners.add(listener);
      return () => {
        notifyListeners.delete(listener);
      };
    },

    onOpenSession(listener): Unsubscribe {
      openListeners.add(listener);
      return () => {
        openListeners.delete(listener);
      };
    },

    async idle() {
      while (inflight.size > 0) await Promise.allSettled([...inflight]);
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      if (summaryTimer !== null) clearTimeout(summaryTimer);
      summaryTimer = null;
      notifyListeners.clear();
      openListeners.clear();
      live.clear();
      sessions.clear();
    },
  };
}

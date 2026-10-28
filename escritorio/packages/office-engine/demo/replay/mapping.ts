// DEMO ONLY. Replay of the fixture event streams (tests/fixtures/events/*.jsonl) into the engine's `SceneState`.
//
// The real mapping of the app (normalized events → reducer → SceneState) belongs to apps/web with the reducer of
// packages/core (API.md §2.4). This file is a deliberately simple stand-in so the engine can be watched with the
// three fixtures without those packages. It does not import @escritorio/contracts (the engine package does not
// depend on it): `ReplayEvent` declares only the fields used here.
//
// Simplifications, all on purpose:
//   - one pass over the events builds a timeline of steps (real events and a few synthetic ones, such as the end
//     of the 1 s error pose); `ReplayModel` applies the steps up to a position. Seek = rebuild from the start;
//   - silences longer than `silenceThresholdMs` between two events become `silenceReplacementMs` of replay time;
//   - the TechLead "waves" are the moments when every lead running at the same time has delivered (celebrate 1);
//     the end of the project is the last `stop` of the main thread before `session_end` (celebrate 2);
//   - the wall board shows the wave, active agents and deliveries (not what the real app will show).

import type {
  AreaId,
  Role,
  SceneAgent,
  SceneBalloon,
  SceneState,
  StatusId,
} from '../../src/api.ts';
import { badgeLabelFor, isTeamAgent, recipeFor } from '@escritorio/brand-assets/pixel';

// ---------------------------------------------------------------------------------------------------- input

/** The fields of a normalized event (docs/contratos/eventos.md) that this replay reads. */
export interface ReplayEvent {
  readonly event_id: string;
  readonly kind: string;
  readonly ts: string;
  readonly agent_id?: string;
  readonly agent_type?: string;
  readonly parent_agent_id?: string;
  readonly spawned_agent_id?: string;
  readonly tool_use_id?: string;
  readonly tool?: string;
  readonly target?: string;
  readonly action?: string;
  readonly outcome?: string;
  readonly payload: Readonly<Record<string, unknown>>;
}

/** Parses a JSONL text. Lines that are not objects with the fields above are skipped (and counted). */
export function parseJsonl(text: string): { events: ReplayEvent[]; skipped: number } {
  const events: ReplayEvent[] = [];
  let skipped = 0;
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    try {
      const value: unknown = JSON.parse(line);
      if (isReplayEvent(value)) events.push(value);
      else skipped += 1;
    } catch {
      skipped += 1;
    }
  }
  return { events, skipped };
}

function isReplayEvent(value: unknown): value is ReplayEvent {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.event_id === 'string' &&
    typeof v.kind === 'string' &&
    typeof v.ts === 'string' &&
    !Number.isNaN(Date.parse(v.ts)) &&
    typeof v.payload === 'object' &&
    v.payload !== null
  );
}

// ------------------------------------------------------------------------------------------------ text rules

/** Longest balloon text (baloes.json). */
export const BALLOON_MAX_CHARS = 28;

/** Removes control characters and path separators, collapses spaces and cuts to `max` characters with "…". */
export function clipText(text: string, max = BALLOON_MAX_CHARS): string {
  const clean = text
    .replace(/\p{Cc}/gu, ' ')
    .replace(/[\\/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(clean);
  return chars.length <= max ? clean : `${chars.slice(0, max - 1).join('')}…`;
}

/** File name only: the part after the last `/` or `\` (never the directory, never arguments or content). */
export function baseName(target: string | undefined): string {
  const name =
    (target ?? '')
      .split(/[\\/]/)
      .filter((part) => part !== '')
      .pop() ?? '';
  return name === '' ? 'arquivo' : name;
}

type Activity = SceneAgent['activity'];

interface ToolLook {
  readonly activity: Activity;
  readonly text: string;
}

/** Tool → (animation, PT-BR phrase of at most 28 characters). */
export function describeTool(tool: string | undefined, target: string | undefined): ToolLook {
  switch (tool) {
    case 'Edit':
    case 'Write':
    case 'NotebookEdit':
    case 'MultiEdit':
      return { activity: 'type', text: clipText(`Editando ${baseName(target)}`) };
    case 'Read':
      return { activity: 'read', text: clipText(`Lendo ${baseName(target)}`) };
    case 'Grep':
    case 'Glob':
      return { activity: 'read', text: 'Procurando no código' };
    case 'Bash':
    case 'PowerShell':
      return { activity: 'type', text: 'Rodando um comando' };
    case 'Agent':
    case 'Task': {
      const who =
        target !== undefined && target !== ''
          ? isTeamAgent(target)
            ? badgeLabelFor(target)
            : target
          : 'agente';
      return { activity: 'type', text: clipText(`Delegando ao ${who}`) };
    }
    case 'WebFetch':
    case 'WebSearch':
      return { activity: 'read', text: 'Pesquisando na web' };
    default:
      return { activity: 'think', text: clipText(`Usando ${tool ?? 'ferramenta'}`) };
  }
}

// ----------------------------------------------------------------------------------------------- the reducer

interface Look {
  activity: Activity;
  status: StatusId;
  balloon: SceneBalloon | null;
}

interface PendingCall {
  readonly seq: number;
  readonly toolUseId: string | undefined;
  readonly target: string;
}

interface Rec {
  readonly id: string;
  readonly name: string;
  readonly role: Role;
  readonly area: AreaId | null;
  readonly instance: number;
  readonly parentId: string | null;
  presence: 'present' | 'gone';
  look: Look;
  delivery: { id: string; toId: string } | null;
  /** Between agent_start and agent_end (the main thread: until session_end). */
  running: boolean;
  paused: boolean;
  stopped: boolean;
  /** What to show when a pause ends (events keep updating it while paused). */
  held: Look | null;
  /** What was shown before needs-you, to return to it when the user answers. */
  beforeNeedsYou: Look | null;
  pendingCalls: PendingCall[];
  /** Incremented by every change of `look`; the end of the error pose only applies if nothing changed since. */
  version: number;
  errorMark: number;
}

const MAIN_ID = 'main';
const WAVE_CUE_PREFIX = 'wave-';

export class Reducer {
  private readonly recs = new Map<string, Rec>();
  private order: Rec[] = [];
  private seq = 0;
  private ended = false;
  private wave = 0;
  private deliveries = 0;
  private activeLeads = new Set<string>();
  private cues: { id: string; kind: 'celebrate'; cycles: 1 | 2 }[] = [];

  // ---- public

  apply(e: ReplayEvent): void {
    switch (e.kind) {
      case 'prompt':
        this.onPrompt(e);
        break;
      case 'agent_start':
        this.onAgentStart(e);
        break;
      case 'agent_end':
        this.onAgentEnd(e);
        break;
      case 'tool_start':
        if (e.tool === 'AskUserQuestion') this.needsYou(this.recOf(e));
        else this.onToolStart(e);
        break;
      case 'question':
        this.needsYou(this.recOf(e));
        break;
      case 'tool_end':
        this.onToolEnd(e);
        break;
      case 'tool_error':
        this.onToolError(e);
        break;
      case 'permission_request':
        this.needsYou(this.recOf(e));
        break;
      case 'notification':
        if (e.payload.notification_type === 'permission_prompt') this.needsYou(this.recOf(e));
        break;
      case 'stop':
        this.onMainStop(e);
        break;
      case 'user_action':
        this.onUserAction(e);
        break;
      case 'session_end':
        this.onSessionEnd();
        break;
      default:
        break;
    }
  }

  /** Called by the timeline once the 1 s error pose is over. */
  recoverFromError(agentId: string): void {
    const rec = this.recs.get(agentId);
    if (!rec || rec.errorMark !== rec.version || rec.paused || rec.stopped) return;
    this.show(rec, THINKING());
  }

  /** The state the engine takes in `update`. */
  scene(): SceneState {
    const running = this.order.filter((r) => r.running && r.id !== MAIN_ID).length;
    return {
      agents: this.order.map(toSceneAgent),
      board: {
        lines: [
          this.wave > 0 ? `Onda ${String(this.wave)}` : 'Planejando',
          `${String(running)} ativos`,
          `${String(this.deliveries)} entregas`,
        ],
      },
      ended: this.ended,
      cues: this.cues.map((c) => ({ ...c })),
    };
  }

  /** Adds the end-of-project cue (the timeline calls it at the last `stop` of the main thread). */
  celebrateProject(): void {
    this.cues.push({ id: 'project', kind: 'celebrate', cycles: 2 });
  }

  // ---- handlers

  private onPrompt(e: ReplayEvent): void {
    if (e.agent_id !== undefined) return;
    const text = typeof e.payload.prompt === 'string' ? e.payload.prompt : '';
    const existing = this.recs.get(MAIN_ID);
    if (!existing) {
      this.createMain(text.trimStart().startsWith('/techlead'));
      return;
    }
    if (!existing.stopped) this.show(existing, THINKING());
    existing.running = true;
  }

  private createMain(isTechlead: boolean): Rec {
    const name = isTechlead ? 'techlead' : 'general-purpose';
    const rec = this.add({
      id: MAIN_ID,
      name,
      role: isTechlead ? 'techlead' : 'visitor',
      area: isTechlead ? recipeFor('techlead').area : null,
      instance: 1,
      parentId: null,
    });
    rec.running = true;
    return rec;
  }

  private onAgentStart(e: ReplayEvent): void {
    const id = e.agent_id;
    const type = e.agent_type;
    if (id === undefined || type === undefined || type === '' || this.recs.has(id)) return;
    this.ensureMain();

    // A finished earlier run of the same agent leaves the office to free its desk for the new one.
    for (const old of this.order) {
      if (old.name === type && !old.running && old.presence === 'present' && old.id !== MAIN_ID) {
        old.presence = 'gone';
      }
    }
    const instance = 1 + this.order.filter((r) => r.name === type && r.running).length;
    const team = isTeamAgent(type);
    const recipe = team ? recipeFor(type) : null;
    const parentId = this.parentFor(e, type);
    const rec = this.add({
      id,
      name: type,
      role: recipe?.role ?? 'visitor',
      area: recipe?.area ?? null,
      instance,
      parentId,
    });
    rec.running = true;
    if (rec.role === 'lead') {
      if (this.activeLeads.size === 0) this.wave += 1;
      this.activeLeads.add(id);
    }
  }

  private parentFor(e: ReplayEvent, type: string): string {
    if (e.parent_agent_id !== undefined && this.recs.has(e.parent_agent_id))
      return e.parent_agent_id;
    let best: { rec: Rec; call: PendingCall } | undefined;
    for (const rec of this.order) {
      for (const call of rec.pendingCalls) {
        if (call.target === type && (!best || call.seq < best.call.seq)) best = { rec, call };
      }
    }
    if (best) {
      best.rec.pendingCalls = best.rec.pendingCalls.filter((c) => c !== best.call);
      return best.rec.id;
    }
    return MAIN_ID;
  }

  private onAgentEnd(e: ReplayEvent): void {
    const rec = e.agent_id === undefined ? undefined : this.recs.get(e.agent_id);
    if (!rec || e.agent_type === '' || !rec.running) return;
    rec.running = false;
    rec.pendingCalls = [];
    rec.beforeNeedsYou = null;
    rec.paused = false;
    rec.held = null;
    const report = e.payload.last_assistant_message;
    const hasReport = typeof report === 'string' && report !== '';
    if (hasReport) {
      rec.delivery = { id: e.event_id, toId: rec.parentId ?? MAIN_ID };
      this.deliveries += 1;
      this.set(rec, {
        activity: 'sit',
        status: 'delivered',
        balloon: { kind: 'status', status: 'delivered', key: 'status:delivered' },
      });
    } else {
      this.set(rec, { activity: 'sit', status: rec.stopped ? 'stopped' : 'idle', balloon: null });
    }
    // Visitors and second instances leave once they have reported; the others stay idle at their desk.
    if (rec.role === 'visitor' || rec.instance >= 2) rec.presence = 'gone';
    if (this.activeLeads.delete(rec.id) && this.activeLeads.size === 0) {
      this.cues.push({
        id: `${WAVE_CUE_PREFIX}${String(this.wave)}`,
        kind: 'celebrate',
        cycles: 1,
      });
    }
  }

  private onToolStart(e: ReplayEvent): void {
    const rec = this.recOf(e);
    if (!rec || rec.stopped) return;
    const look = describeTool(e.tool, e.target);
    if (e.tool === 'Agent' || e.tool === 'Task') {
      this.seq += 1;
      rec.pendingCalls.push({ seq: this.seq, toolUseId: e.tool_use_id, target: e.target ?? '' });
    }
    this.show(rec, {
      activity: look.activity,
      status: 'working',
      balloon: { kind: 'speech', text: look.text, key: `tool:${e.tool_use_id ?? look.text}` },
    });
  }

  private onToolEnd(e: ReplayEvent): void {
    const rec = this.recOf(e);
    if (!rec || rec.stopped) return;
    if (e.tool_use_id !== undefined) {
      rec.pendingCalls = rec.pendingCalls.filter((c) => c.toolUseId !== e.tool_use_id);
    }
    this.show(rec, THINKING());
  }

  private onToolError(e: ReplayEvent): void {
    const rec = this.recOf(e);
    if (!rec || rec.stopped) return;
    if (e.tool_use_id !== undefined) {
      rec.pendingCalls = rec.pendingCalls.filter((c) => c.toolUseId !== e.tool_use_id);
    }
    this.show(rec, {
      activity: 'error',
      status: 'error',
      balloon: { kind: 'status', status: 'error', key: `error:${e.tool_use_id ?? e.event_id}` },
    });
    rec.errorMark = rec.version;
  }

  private onMainStop(e: ReplayEvent): void {
    if (e.agent_id !== undefined) return;
    const rec = this.recs.get(MAIN_ID);
    if (!rec || rec.stopped) return;
    this.show(rec, { activity: 'sit', status: 'idle', balloon: null });
  }

  private onUserAction(e: ReplayEvent): void {
    const rec = e.agent_id === undefined ? undefined : this.recs.get(e.agent_id);
    if (!rec) return;
    if (e.action === 'pause' && e.outcome === 'applied' && !rec.stopped && !rec.paused) {
      rec.held = { ...rec.look };
      rec.paused = true;
      this.set(rec, {
        activity: 'paused',
        status: 'paused',
        balloon: { kind: 'status', status: 'paused', key: 'status:paused' },
      });
    } else if (e.action === 'resume' && e.outcome === 'applied' && rec.paused) {
      const back = rec.held ?? THINKING();
      rec.paused = false;
      rec.held = null;
      this.set(rec, back);
    } else if (e.action === 'stop_agent' && e.outcome === 'applied' && rec.running) {
      rec.paused = false;
      rec.held = null;
      rec.beforeNeedsYou = null;
      rec.stopped = true;
      this.set(rec, {
        activity: 'idle',
        status: 'stopped',
        balloon: { kind: 'status', status: 'stopped', key: 'status:stopped' },
      });
    } else if (
      (e.action === 'approve_once' ||
        e.action === 'approve_session' ||
        e.action === 'deny' ||
        e.action === 'answer_question') &&
      rec.beforeNeedsYou
    ) {
      const back = rec.beforeNeedsYou;
      rec.beforeNeedsYou = null;
      this.show(rec, back);
    }
  }

  private onSessionEnd(): void {
    this.ended = true;
    for (const rec of this.order) {
      rec.running = false;
      rec.presence = 'gone';
      rec.paused = false;
      rec.held = null;
    }
    this.activeLeads.clear();
  }

  // ---- helpers

  private needsYou(rec: Rec | undefined): void {
    if (!rec || rec.stopped || rec.look.status === 'needs-you') return;
    const before = rec.paused ? rec.held : { ...rec.look };
    this.show(rec, {
      activity: 'wave',
      status: 'needs-you',
      balloon: { kind: 'status', status: 'needs-you', key: 'status:needs-you' },
    });
    rec.beforeNeedsYou = before;
  }

  /** Shows a look (or keeps it for later when the agent is paused). Any new look ends a needs-you wait. */
  private show(rec: Rec, look: Look): void {
    rec.beforeNeedsYou = null;
    if (rec.paused) {
      rec.held = look;
      return;
    }
    this.set(rec, look);
  }

  private set(rec: Rec, look: Look): void {
    rec.look = look;
    rec.version += 1;
  }

  private recOf(e: ReplayEvent): Rec | undefined {
    if (e.agent_id === undefined) return this.ensureMain();
    return this.recs.get(e.agent_id);
  }

  /** The main thread seen without a prompt first: shown as a visitor (it is not the TechLead's session). */
  private ensureMain(): Rec {
    return this.recs.get(MAIN_ID) ?? this.createMain(false);
  }

  private add(init: {
    id: string;
    name: string;
    role: Role;
    area: AreaId | null;
    instance: number;
    parentId: string | null;
  }): Rec {
    const rec: Rec = {
      ...init,
      presence: 'present',
      look: THINKING(),
      delivery: null,
      running: false,
      paused: false,
      stopped: false,
      held: null,
      beforeNeedsYou: null,
      pendingCalls: [],
      version: 0,
      errorMark: -1,
    };
    this.recs.set(rec.id, rec);
    this.order.push(rec);
    return rec;
  }
}

const THINKING = (): Look => ({
  activity: 'think',
  status: 'thinking',
  balloon: { kind: 'thought', key: 'thought' },
});

function toSceneAgent(rec: Rec): SceneAgent {
  return {
    id: rec.id,
    name: rec.name,
    role: rec.role,
    area: rec.area,
    instance: rec.instance,
    parentId: rec.parentId,
    presence: rec.presence,
    activity: rec.look.activity,
    status: rec.look.status,
    balloon: rec.look.balloon,
    delivery: rec.delivery,
  };
}

// ------------------------------------------------------------------------------------------------ timeline

export interface ReplayOptions {
  /** Gaps between two events longer than this are shortened (default 5000 ms). */
  readonly silenceThresholdMs?: number;
  /** ...to this much replay time (default 1000 ms). */
  readonly silenceReplacementMs?: number;
  /** How long the error pose lasts before the agent goes back to thinking (default 1000 ms). */
  readonly errorPoseMs?: number;
}

export interface Step {
  /** Replay time (ms from the first event, silences already compressed). */
  readonly at: number;
  /** The event behind this step; synthetic steps have none. */
  readonly event: ReplayEvent | null;
  readonly run: (reducer: Reducer) => void;
}

/** Builds the steps of a stream, sorted by replay time (stable: equal times keep the order of the events). */
export function buildSteps(events: readonly ReplayEvent[], options: ReplayOptions = {}): Step[] {
  const threshold = options.silenceThresholdMs ?? 5000;
  const replacement = options.silenceReplacementMs ?? 1000;
  const errorPose = options.errorPoseMs ?? 1000;
  const steps: Step[] = [];

  const lastMainStop = lastIndexOfMainStopBeforeEnd(events);
  let at = 0;
  let previous = events[0] ? Date.parse(events[0].ts) : 0;
  events.forEach((e, index) => {
    const time = Date.parse(e.ts);
    const gap = Math.max(0, time - previous);
    previous = Math.max(previous, time);
    at += gap > threshold ? replacement : gap;
    steps.push({
      at,
      event: e,
      run: (r) => {
        r.apply(e);
      },
    });
    if (e.kind === 'tool_error') {
      const agentId = e.agent_id ?? MAIN_ID;
      steps.push({
        at: at + errorPose,
        event: null,
        run: (r) => {
          r.recoverFromError(agentId);
        },
      });
    }
    if (index === lastMainStop) {
      steps.push({
        at,
        event: null,
        run: (r) => {
          r.celebrateProject();
        },
      });
    }
  });
  return steps.sort((a, b) => a.at - b.at);
}

function lastIndexOfMainStopBeforeEnd(events: readonly ReplayEvent[]): number {
  const end = events.findLastIndex((e) => e.kind === 'session_end');
  if (end < 0) return -1;
  return events.findLastIndex((e, i) => i < end && e.kind === 'stop' && e.agent_id === undefined);
}

// ----------------------------------------------------------------------------------------------- the model

/** A replay positioned in time. Moving forward applies steps; moving back rebuilds from the start. */
export class ReplayModel {
  readonly steps: readonly Step[];
  readonly durationMs: number;
  private reducer = new Reducer();
  private next = 0;
  private position = 0;

  constructor(events: readonly ReplayEvent[], options: ReplayOptions = {}) {
    this.steps = buildSteps(events, options);
    this.durationMs = this.steps.at(-1)?.at ?? 0;
  }

  get positionMs(): number {
    return this.position;
  }

  /** Number of steps applied so far. */
  get applied(): number {
    return this.next;
  }

  get finished(): boolean {
    return this.next >= this.steps.length;
  }

  /** Moves to `ms` (clamped to the duration) and returns the scene there. */
  seek(ms: number): SceneState {
    const target = Math.min(Math.max(0, ms), this.durationMs);
    if (target < this.position) this.reset();
    this.position = target;
    while (this.next < this.steps.length) {
      const step = this.steps[this.next];
      if (!step || step.at > target) break;
      step.run(this.reducer);
      this.next += 1;
    }
    return this.reducer.scene();
  }

  advance(deltaMs: number): SceneState {
    return this.seek(this.position + Math.max(0, deltaMs));
  }

  scene(): SceneState {
    return this.reducer.scene();
  }

  reset(): void {
    this.reducer = new Reducer();
    this.next = 0;
    this.position = 0;
  }

  /** Plays the whole stream from the start, calling `visit` with the scene after each step. */
  forEachStep(visit: (scene: SceneState, step: Step) => void): void {
    this.reset();
    for (const step of this.steps) {
      step.run(this.reducer);
      this.next += 1;
      this.position = step.at;
      visit(this.reducer.scene(), step);
    }
  }
}

// SEAM: view-model of the office scene, shared by the screens (subs A and C) and the data layer (sub B).
// Sub B produces these values from the events (reducer of @escritorio/core, or the interim projection while the
// reducer is missing) and maps them to the engine SceneState. Screens never read raw events for these facts.
//
// Adding a field: consumers add it as OPTIONAL here and note it in apps/web/SEAMS.md; sub B fills it before the end.
import type {
  AgentArea,
  AgentEntry,
  AgentRole,
  NormalizedEvent,
  Problem,
} from '@escritorio/contracts';
import type { SceneState } from '@escritorio/office-engine';

/** Ids of the `status-<id>` icons (packages/brand-assets/icons). */
export type AgentUiStatus =
  'working' | 'thinking' | 'idle' | 'error' | 'paused' | 'stopped' | 'needs-you' | 'delivered';

export interface AgentView {
  /** `null` = the session main thread (TechLead). Unique inside a session. */
  readonly agentId: string | null;
  /** Stable key for React and selection: `agentId ?? 'main'`. */
  readonly key: string;
  readonly agentType: string | null;
  /** Catalog entry, or `null` for a visitor (agent outside the team, docs/design/ux/README.md section 8). */
  readonly catalog: AgentEntry | null;
  readonly isVisitor: boolean;
  /** Catalog label ("UI") or "Visitante". The technical name stays in `agentType` (shown in mono). */
  readonly label: string;
  readonly area: AgentArea | null;
  readonly role: AgentRole | null;
  /** `key` of the lead/TechLead that launched this agent (`null` for the main thread). */
  readonly parentKey: string | null;
  readonly status: AgentUiStatus;
  /** Epoch ms when it entered `status` (drives "ha 3 min"). */
  readonly statusSinceMs: number;
  /** Present in the office now (false = left the office). */
  readonly present: boolean;
  /** Dictionary phrase, 60-char budget, app text (never agent content). `null` when idle without action. */
  readonly actionText: string | null;
  /** Scene balloon text, 28-char budget. `null` = no balloon. */
  readonly balloonText: string | null;
  readonly needsYou: null | {
    readonly kind: 'permission' | 'question' | 'plan';
    readonly requestId: string | null;
  };
  /** 1 = first instance of its catalog name; 2, 3... = simultaneous instances (badge "·2", "UI (2ª instância)"). Added by B. */
  readonly instance?: number;
}

export type MarkerKind = 'spawn' | 'delivered' | 'error' | 'permission' | 'user-action' | 'wave';

export interface TimelineMarker {
  readonly id: string;
  readonly kind: MarkerKind;
  /** Position inside the run, ms from the first event. */
  readonly atMs: number;
  readonly agentKey: string | null;
  /** App-composed label only (agent label + tool + dictionary phrase), never tool content. */
  readonly label: string;
}

export interface IdleGap {
  readonly fromMs: number;
  readonly toMs: number;
}

export interface SceneClock {
  readonly mode: 'live' | 'replay';
  readonly playing: boolean;
  /** 0.5 | 1 | 2 | 4 | 8 | 16. Always 1 in live mode. */
  readonly speed: number;
  /** Replay position, ms from the first event. In live mode: elapsed since the session started. */
  readonly positionMs: number;
  readonly durationMs: number;
  /** Wall-clock epoch ms of the run first event (to print "21:40"). */
  readonly startedAtMs: number;
  readonly markers: readonly TimelineMarker[];
  /** Replay: ms (from the first event) up to which the events are already loaded; the rest of the track is hatched. Added by B. */
  readonly loadedMs?: number;
  /** Replay: the position reached the last event of a finished session ("Fim da execução"). Added by B. */
  readonly atEnd?: boolean;
  /** Replay: stretches longer than 30 s with no event (ms from the first event), for "Pular tempos parados". Added by B. */
  readonly idleGaps?: readonly IdleGap[];
  /** Replay: the head crosses the idle gaps in 1 s each. Off by default. Added by B. */
  readonly skipIdle?: boolean;
  readonly setSkipIdle?: (skip: boolean) => void;
  readonly play: () => void;
  readonly pause: () => void;
  readonly seek: (positionMs: number) => void;
  readonly setSpeed: (speed: number) => void;
}

/** Progress of loading the events of a session ("Carregando 20.412 eventos..."). `total` is `null` while unknown (L-17). Added by B. */
export interface SceneLoadProgress {
  readonly loaded: number;
  readonly total: number | null;
}

/** Counts for the HUD, from the same state as `agents`. Added by B. */
export interface SceneSummary {
  /** Session status at the clock position. */
  readonly sessionStatus: 'active' | 'turn-ended' | 'stopped' | 'ended' | 'stopping';
  /** No event for 10 minutes: everybody left the office. */
  readonly inactive: boolean;
  /** Agents in the scene, per status chip. */
  readonly statusCounts: Readonly<Record<AgentUiStatus, number>>;
  readonly activeAgents: number;
  readonly needsYouCount: number;
  readonly visitorOverflow: number;
  readonly totals: {
    readonly agents: number;
    readonly toolCalls: number;
    readonly toolErrors: number;
  };
}

/**
 * Translation between the ids of the engine scene and the agent keys of the rest of the screen (list, panel, selection).
 * Added by FE-A R29: every catalog agent owns a desk with the stable id `desk:<name>` whatever execution sits there, while
 * visitors and second instances keep the core key.
 */
export interface SceneIds {
  /** Agent key (core) → scene id. The live owner of a desk → `desk:<name>`; everybody else → its own key. */
  readonly toScene: ReadonlyMap<string, string>;
  /** Scene id → agent key (core). Only ids backed by a core agent: a synthetic sleeper has none. */
  readonly toAgent: ReadonlyMap<string, string>;
}

export interface SceneRosterEntry {
  /** Scene id. */
  readonly key: string;
  /** Catalog label for the team ("Editor e Roteirista"), the core label for a visitor ("Claude Códigos"). */
  readonly label: string;
}

/** Who is awake in the scene (text alternative of the container, `aria-describedby`). Added by FE-A R29. */
export interface SceneRoster {
  /** Awake and present agents, in the order of the scene (the focus order). */
  readonly awake: readonly SceneRosterEntry[];
  /** Present agents asleep (synthetic sleepers included). */
  readonly asleepCount: number;
}

export type SceneControllerStatus = 'loading' | 'ready' | 'empty' | 'error';

export interface SceneController {
  readonly status: SceneControllerStatus;
  /** Hierarchy order: TechLead, then each area (lead and its subs), visitors last. Includes agents that left. */
  readonly agents: readonly AgentView[];
  readonly selectedKey: string | null;
  readonly select: (key: string | null) => void;
  readonly clock: SceneClock;
  /** Events of the session up to the clock position (already masked by the main). Panels may filter these. */
  readonly events: readonly NormalizedEvent[];
  /** View-model for the isometric engine (`OfficeCanvas` reads it; screens do not need it). Added by B. */
  readonly engineState?: SceneState;
  /** Added by B. */
  readonly summary?: SceneSummary;
  /** Added by B: set while `status` is `loading`, and in replay until every event is in. */
  readonly progress?: SceneLoadProgress;
  /** Added by B: the problem behind `status: 'error'` (`SESSION_NOT_FOUND` -> `replay.not-found.*`). */
  readonly problem?: Problem | null;
  /** Added by B: the snapshots were written by another version of the state: the replay rebuilds from the start. */
  readonly oldVersion?: boolean;
  /** Added by B: the session is still running (replay may follow it: "Ir para o ao vivo"). */
  readonly sessionActive?: boolean;
  /** Added by FE-A R29: ids of `engineState` ↔ agent keys. Missing (mocks) = the same ids on both sides. */
  readonly sceneIds?: SceneIds;
  /** Added by FE-A R29: who is awake in `engineState`, for the accessible description of the scene. */
  readonly sceneRoster?: SceneRoster;
}

export interface SceneControllerOptions {
  readonly sessionId: string;
  readonly mode: 'live' | 'replay';
}

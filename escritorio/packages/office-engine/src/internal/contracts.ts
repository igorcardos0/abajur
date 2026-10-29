// INTERNAL contract between the three parts of the engine (task O1-FE-01a). Not exported by the package.
//
//   office.ts (createOffice, O1-FE-01a.2) ── owns the ticker, input, camera, lighting choice, stats
//     ├── sim/**    (O1-FE-01a.1)  pure simulation: places, A*, choreography, animation state machine, display rules
//     ├── render/** (O1-FE-01a.2)  PixiJS view: atlas, layers, depth sort, culling, light pipeline, scene UI
//     └── audio/**  (O1-FE-01a.3)  WebAudio synthesis from sounds.json, voices, crowd, ducking, repeats
//
// Each part is written against these interfaces only. Change them only through the lead-frontend.

import type {
  AnimId,
  AreaId,
  Dir,
  LayoutFile,
  Posture,
  Role,
  StatusId,
} from '@escritorio/brand-assets/pixel';

import type {
  BalloonKind,
  Clock,
  SceneState,
  SoundBus,
  SoundSettings,
  UiSoundId,
  UpdateOptions,
} from '../api.ts';

/** RNG in [0, 1). Always injected (deterministic mode = seeded). */
export type Random = () => number;

// ---------------------------------------------------------------------------------------------------------
// Simulation (src/sim/**). Pure TypeScript: no DOM, no PixiJS, no WebAudio, no Date.now / Math.random.

export interface SimulationOptions {
  readonly layout: LayoutFile;
  readonly random: Random;
  readonly reducedMotion: boolean;
}

/** Projection used by the simulation for screen-space rules (focus by arrows). World tiles → CSS px. */
export type Project = (x: number, y: number) => { readonly x: number; readonly y: number };

export interface SimFrameOptions {
  /** Current integer camera zoom (badge visibility at 1×). */
  readonly zoom: number;
  /** API 1.2.0 `showNames` (default true). False: badges only on the selected and the hovered agent. */
  readonly showNames?: boolean;
}

/** Where a hover comes from: the pointer over the canvas, or `office.hover(id)` (a list row). */
export type HoverSource = 'pointer' | 'api';

export interface Simulation {
  /** Applies the view model (API.md §2). Diffing, dedup of deliveries/cues and seat allocation happen here. */
  update(state: SceneState, opts?: UpdateOptions): void;
  /**
   * Advances simulated time by `dtMs` (already multiplied by the time scale; may be 0). Returns the events that
   * happened during this step, in order. With animations paused, time of animations/movement does not advance but
   * the call is still valid.
   */
  step(dtMs: number): readonly SimEvent[];
  /**
   * Snapshot for the renderer. Must be cheap (called every frame) and allocates nothing per agent: the frame, the
   * actor views and their balloons are the same objects from call to call (valid until the next call).
   */
  frame(opts: SimFrameOptions): SimFrame;

  setReducedMotion(reduced: boolean): void;
  setAnimationsPaused(paused: boolean): void;

  select(agentId: string | null): void;
  getSelection(): string | null;
  /**
   * Hovered agent (default source "api"). A pointer hover of an asleep agent shows its badge but no ring (API 1.2.0:
   * sleepers are not interactive); a hover from the API (list row) shows the ring on anybody.
   */
  hover(agentId: string | null, source?: HoverSource): void;
  getHover(): string | null;

  /** Ids of the AWAKE agents currently drawn, in the order of `state.agents` (focus order; sleepers are skipped). */
  focusOrder(): readonly string[];
  /**
   * Next/previous awake drawn agent from the selection in the order of `state.agents` (null at the end). From an
   * asleep selection (set through the list), the next awake one after it. Does not select.
   */
  nextInOrder(step: 1 | -1): string | null;
  /** Nearest awake drawn agent in a screen direction from the selection (or the first in focus order). Does not select. */
  nearestToward(direction: 'up' | 'down' | 'left' | 'right', project: Project): string | null;
  /** Continuous world position of an agent's feet (tiles), or null when not drawn. */
  positionOf(agentId: string): { readonly x: number; readonly y: number } | null;
}

export type CreateSimulation = (opts: SimulationOptions) => Simulation;

export interface SimBalloon {
  readonly kind: BalloonKind;
  /** Final text (≤ 28 chars) or undefined (status balloon, thinking dots). */
  readonly text: string | undefined;
  readonly status: StatusId | undefined;
  /** Display priority (higher = more important), used by the renderer to resolve screen collisions. */
  readonly priority: number;
  /** Animation frame of the balloon decoration (thinking dots 3 frames at 3 fps; needs-you icon 2 frames). */
  readonly frame: number;
  /** Never hidden by a collision (selected agent). */
  readonly pinned: boolean;
}

export interface ActorView {
  readonly id: string;
  readonly name: string;
  readonly role: Role;
  readonly area: AreaId | null;
  readonly instance: number;
  /** Continuous world position of the feet, in tiles (tile center = i + 0.5, j + 0.5). */
  readonly x: number;
  readonly y: number;
  readonly dir: Dir;
  readonly anim: AnimId;
  /** Frame index inside the animation, already resolved with posture and reduced motion (frameInfo). */
  readonly frame: number;
  readonly posture: Posture;
  readonly reducedMotion: boolean;
  /** Badge drawn above the head (visibility rules already applied). */
  readonly badge: boolean;
  /** At most one balloon after the display rules (max visible, min/max duration, thought rule). */
  readonly balloon: SimBalloon | null;
  /** Ring on the floor. A sleeper hovered by the pointer gets none (API 1.2.0); selection and API hover still show. */
  readonly ring: 'none' | 'hover' | 'selected';
  /** needs-you halo alpha (0 = none; pulse 1 → 0.6 in 1.6 s; fixed with reduced motion). */
  readonly halo: number;
  /** "Zzz" frame (at the place, playing `sleep`) or null. */
  readonly zzz: number | null;
  /** 0–1: fade while crossing the door (optional; 1 = opaque). */
  readonly alpha: number;
  /**
   * API 1.2.0: asleep (`SceneAgent.asleep`). Not interactive: the pointer clicks go through it and the hand cursor
   * never shows over it. Always filled by the simulation; optional for frames built by hand (visual test plan).
   */
  readonly asleep?: boolean;
}

export interface SimFrame {
  /** Simulated time in ms since creation. */
  readonly time: number;
  /** Drawn agents (inside the office or crossing the door). Order is irrelevant: the renderer depth-sorts. */
  readonly actors: readonly ActorView[];
  /**
   * State overrides of placed objects by layout id (`layout.objects[].id`, plus "door"): door open/closed,
   * CRT off/on/code/error, desk lamps on/off (occupancy, `ended`). Objects not listed keep the layout state.
   */
  readonly objectStates: Readonly<Record<string, string>>;
  /** Frame of animated objects (CRT "code": 4 frames at 4 fps; 0 with reduced motion or paused). */
  readonly objectFrame: number;
  /** Board lines already truncated (≤ 3 × 12). Empty = blank board. */
  readonly board: readonly string[];
  /** Visitors beyond seats + waiting points ("+N" plate). 0 = no plate. */
  readonly visitorsOverflow: number;
  /** Session ended (renderer may dim); object states already reflect it. */
  readonly ended: boolean;
}

export type SimEvent =
  | {
      readonly type: 'footstep';
      readonly agentId: string;
      readonly foot: 'left' | 'right';
      readonly x: number;
      readonly y: number;
    }
  /** One audible key (bursts and pauses of sons.md §3.1 already applied by the simulation). */
  | { readonly type: 'keypress'; readonly agentId: string; readonly x: number; readonly y: number }
  | {
      readonly type: 'delivered';
      readonly agentId: string;
      readonly toId: string;
      readonly deliveryId: string;
      readonly x: number;
      readonly y: number;
    }
  | { readonly type: 'arrived'; readonly agentId: string }
  | { readonly type: 'left'; readonly agentId: string }
  | {
      readonly type: 'status';
      readonly agentId: string;
      readonly from: StatusId | null;
      readonly to: StatusId;
    };

// ---------------------------------------------------------------------------------------------------------
// Audio (src/audio/**). WebAudio only; AudioContext injected through a factory so tests use a fake.

export interface AudioEngineOptions {
  readonly clock: Clock;
  readonly random: Random;
  readonly settings: SoundSettings;
  /** Engine plays erro / precisa-de-voce from `status` events (API.md §8). */
  readonly autoAlerts: boolean;
  /** Creates the context on `unlock()` (default: `new AudioContext({ latencyHint: 'interactive' })`). */
  readonly createContext?: () => AudioContext;
}

export interface AudioListenerView {
  /** World point at the camera center (crowd rule: the 4 typing agents nearest to it). */
  readonly center: { readonly x: number; readonly y: number };
  /** Is the agent inside the visible area (culling)? Invisible agents make no scene sound. */
  readonly isVisible: (agentId: string) => boolean;
}

export interface AudioEngine {
  unlock(): Promise<void>;
  /** Consumes the simulation events of a frame (scene sounds and auto alerts). */
  handle(events: readonly SimEvent[], listener: AudioListenerView): void;
  /** Called every frame with the clock time (repeats of precisa-de-voce, ambient loop). */
  tick(): void;
  play(id: UiSoundId, opts?: { readonly key?: string }): void;
  silenceNeedsYou(key?: string): void;
  get(): SoundSettings;
  setMuted(muted: boolean): void;
  setVolume(volume: number): void;
  setBusEnabled(bus: SoundBus, enabled: boolean): void;
  /** Scene in view (office screen open): ambient may play. */
  setSceneActive(active: boolean): void;
  setWindowFocused(focused: boolean): void;
  setTimeScale(scale: number): void;
  destroy(): void;
}

export type CreateAudioEngine = (opts: AudioEngineOptions) => AudioEngine;

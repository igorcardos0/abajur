// Public contract of @escritorio/office-engine (documented in ../API.md). Types only: the implementation lives in
// office.ts (createOffice), sim/**, render/** and audio/**. Changing anything here is a contract change with
// apps/web (lead-frontend #2): bump API.md's version and changelog.

import type {
  AnimId,
  AreaId,
  Dir,
  LayoutFile,
  LightingMode,
  Role,
  StatusId,
} from '@escritorio/brand-assets/pixel';

export type { AnimId, AreaId, Dir, LayoutFile, LightingMode, Role, StatusId };

/** Version of this contract (semver). Also exported as the runtime constant `OFFICE_API_VERSION`. */
export type OfficeApiVersion = '1.2.0';

// ---------------------------------------------------------------------------------------------------------
// Input: the view model (SceneState). The engine never reads the core reducer; apps/web maps it.

/** What the agent is doing while it is NOT moving. Movement (walk, carry, handover) is driven by the engine. */
export type SceneActivity = Exclude<AnimId, 'walk' | 'carry' | 'handover'>;

export type BalloonKind = 'speech' | 'thought' | 'status';

export interface SceneBalloon {
  readonly kind: BalloonKind;
  /** Already cleaned and ≤ 28 characters (baloes.json). The engine truncates with "…" as a safety net. */
  readonly text?: string;
  /** Icon inside the balloon (speech: optional; status: required). */
  readonly status?: StatusId;
  /**
   * Identity of the balloon content. A different key = a new balloon (subject to the minimum duration); the same
   * key with another text only updates the text. Default: `kind + text + status`.
   */
  readonly key?: string;
}

export interface SceneDelivery {
  /** Unique id: the engine performs each delivery once (carry → handover → back to the seat). */
  readonly id: string;
  /** Instance id of the receiver (normally `parentId`). Missing or absent receiver → the TechLead delivery point. */
  readonly toId: string;
}

export interface SceneAgent {
  /** Stable instance id (the event `agent_id`; the session's main thread uses "main"). */
  readonly id: string;
  /** `agent_type` (catalog name such as "frontend-ui") or the visitor type ("general-purpose"). Picks the art. */
  readonly name: string;
  readonly role: Role;
  /** Area of the catalog; `null` for visitors. */
  readonly area: AreaId | null;
  /** 1 (default) = owns the desk; ≥ 2 = second simultaneous instance: badge "·N", sits in the visitors' area. */
  readonly instance?: number;
  /** Instance id of the caller (sub → lead, lead → TechLead). */
  readonly parentId?: string | null;
  /** present: comes in through the door (or appears, with `instant`); gone: walks to the door and leaves. */
  readonly presence: 'present' | 'gone';
  /** Activity at the place (from baloes.json `animation`). walk/carry/handover are ignored here (engine-driven). */
  readonly activity: SceneActivity;
  readonly status: StatusId;
  readonly balloon?: SceneBalloon | null;
  /** Latest pending delivery; keep it in the state until the agent leaves (the engine dedups by id). */
  readonly delivery?: SceneDelivery | null;
  /**
   * 1.2.0 (R29): asleep. The host sends the whole team all the time (one desk owner per catalog name) and marks
   * `asleep: true` everyone without a live instance in an active state. Default false. The engine then:
   * - spawns it directly at its place, even in a non-instant update (no walk through the door, no `arrived`);
   * - at a seated place plays `sleep` whatever `activity` says, with the floating "Zzz" (one still "z" with reduced
   *   motion); at a standing place it stands `idle` (no "Zzz"). Walking (a delivery, the way back) animates as usual;
   * - never shows its balloon, needs-you halo or pointer hover ring; its CRT is off; it does not join celebrations;
   * - makes it NOT interactive: pointer click and double click go through it (to an awake agent behind it, the board
   *   or the empty floor), the hand cursor never shows over it, `focusNext` / `focusToward` skip it. The pointer hover
   *   still emits `hover` with `asleep: true` (the host shows a tooltip with the name only);
   * - still accepts `select(id)` / `hover(id)` from the API (a list row shows where the agent sits).
   */
  readonly asleep?: boolean;
}

export interface SceneCue {
  /** Unique id; each cue plays once. */
  readonly id: string;
  /** Wave completed (1 cycle) or project delivered (2 cycles): everybody present celebrates, then resumes. */
  readonly kind: 'celebrate';
  readonly cycles: 1 | 2;
}

export interface SceneBoard {
  /** Up to 3 lines × 12 characters (pixel-art.md §7); longer lines end with "…". Untrusted text: plain only. */
  readonly lines: readonly string[];
}

export interface SceneState {
  /**
   * Agents in the order of the accessible list (RF-22). That order is also the keyboard focus order of the scene.
   * Agents removed from the array are treated as `presence: "gone"`.
   */
  readonly agents: readonly SceneAgent[];
  /** Wall board (RF-11). `null`/absent = blank board (frame only). */
  readonly board?: SceneBoard | null;
  /** Session ended (C18): island lamps go off (one step darker); the TechLead room keeps its floor lamp. */
  readonly ended?: boolean;
  /** One-shot choreography cues. Keep recent cues in the state; the engine dedups by id. */
  readonly cues?: readonly SceneCue[];
}

export interface UpdateOptions {
  /**
   * Jump to the state without animating arrivals, deliveries or exits (opening a session in progress, replay
   * seek, "catching up"). New agents appear at their places, gone agents vanish, pending deliveries are skipped.
   */
  readonly instant?: boolean;
}

// ---------------------------------------------------------------------------------------------------------
// Options

export interface Insets {
  readonly top?: number;
  readonly right?: number;
  readonly bottom?: number;
  readonly left?: number;
}

export type SoundBus = 'ui' | 'cena' | 'ambiente';
export type SoundId =
  | 'teclado'
  | 'passos'
  | 'entrega'
  | 'erro'
  | 'precisa-de-voce'
  | 'onda-concluida'
  | 'projeto-entregue'
  | 'ambiente';
/** Sounds the host may trigger directly (the scene sounds are played by the engine from the animation). */
export type UiSoundId = 'erro' | 'precisa-de-voce' | 'onda-concluida' | 'projeto-entregue';

export interface SoundSettings {
  /** Master volume 0–1 (default 0.7). */
  readonly volume: number;
  readonly muted: boolean;
  /** Bus switches (default: ui on, cena on, ambiente OFF). */
  readonly buses: Readonly<Record<SoundBus, boolean>>;
}

export interface SoundOptions extends Partial<Omit<SoundSettings, 'buses'>> {
  /** false = no AudioContext is ever created (tests, perf). Default true. */
  readonly enabled?: boolean;
  readonly buses?: Partial<Readonly<Record<SoundBus, boolean>>>;
  /**
   * The engine plays `erro` when an agent enters status "error" and `precisa-de-voce` (with its repeat rules) when
   * one enters "needs-you". false = the host triggers them with `sound.play`. Default true.
   */
  readonly autoAlerts?: boolean;
}

export interface Clock {
  /** Epoch ms. Only differences are used, plus the local minute of the day for the lighting. */
  now(): number;
}

export interface DeterministicOptions {
  /** Seed of every random choice (keystroke bursts, sound variants, visitor seat ties…). */
  readonly seed: number;
  /** Fixed minute of the day (0–1439) for `lighting: "auto"`; default: from the clock. */
  readonly minuteOfDay?: number;
  /** No requestAnimationFrame: time only moves with `office.advance(ms)`; draw with `office.renderNow()`. */
  readonly manualTicker?: boolean;
}

export interface OfficeOptions {
  /** Element whose size the canvas follows (ResizeObserver). Default: the canvas' parent element. */
  readonly resizeTo?: HTMLElement;
  /** Integer zoom 1–4, or "auto" = clamp(round(physicalHeight / 540), 1, 4), limited to what fits. */
  readonly zoom?: number | 'auto';
  /** Day/night mode (pixel-art.md §4.1). Default "auto". */
  readonly lighting?: LightingMode;
  /** prefers-reduced-motion or the app setting. Default: matchMedia('(prefers-reduced-motion: reduce)'). */
  readonly reducedMotion?: boolean;
  /** Areas covered by the HUD / panel, in CSS px: the camera and balloons avoid them. */
  readonly insets?: Insets;
  /** Mouse and wheel on the canvas (select, hover, pan, zoom). Default true. */
  readonly interactive?: boolean;
  readonly sound?: SoundOptions;
  /** Injected clock (default: Date.now / performance.now). */
  readonly clock?: Clock;
  /** Injected RNG in [0, 1) (default: seeded from `deterministic.seed`, else Math.random). */
  readonly random?: () => number;
  readonly deterministic?: DeterministicOptions;
  /** Office layout (default: the kit's office-default.json). */
  readonly layout?: LayoutFile;
  /**
   * 1.2.0 (R29): name badges over the agents ("Esconder os nomes" / "Mostrar os nomes"). Default true. With false, only
   * the selected agent and the hovered one (pointer or `hover(id)`) show their badge.
   */
  readonly showNames?: boolean;
}

// ---------------------------------------------------------------------------------------------------------
// Output: events

export interface ScreenBox {
  /** CSS px relative to the canvas' top-left corner. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type SelectSource = 'pointer' | 'keyboard' | 'api';

export interface CameraState {
  readonly zoom: number;
  /** World point (tiles, floor plane) at the center of the free area (canvas minus insets). */
  readonly center: { readonly x: number; readonly y: number };
  /** Agent the camera keeps centered, if any. */
  readonly following: string | null;
  /** True after the user changed the zoom (auto zoom on resize stops). */
  readonly userZoomed: boolean;
}

export interface OfficeEvents {
  /** Selection changed (click, keyboard helpers or `select`). `null` = deselected (click on empty floor). */
  select: { readonly agentId: string | null; readonly source: SelectSource };
  /** Double click on an agent (the host opens the panel / follows). */
  activate: { readonly agentId: string };
  /**
   * Pointer hover (for the HTML tooltip). `box` is the agent's sprite box. 1.2.0: `asleep` tells the host the agent
   * under the pointer is asleep (tooltip with the name only, no action); false when `agentId` is null. An awake agent
   * wins over an asleep one under the same pointer.
   */
  hover: {
    readonly agentId: string | null;
    readonly box: ScreenBox | null;
    readonly asleep: boolean;
  };
  /** Click on the wall board (opens the board popover, RF-11). */
  board: Record<string, never>;
  camera: CameraState;
  /** Arrived at its place after coming in through the door. */
  arrived: { readonly agentId: string };
  /** Handover done (sound "entrega" already played by the engine). */
  delivered: { readonly agentId: string; readonly toId: string; readonly deliveryId: string };
  /** Left through the door (it is no longer drawn). */
  left: { readonly agentId: string };
  /** WebGL context lost / restored. The host may show the text fallback while lost. */
  context: { readonly state: 'lost' | 'restored' };
}

export type OfficeEventType = keyof OfficeEvents;

// ---------------------------------------------------------------------------------------------------------
// Output: the instance

export interface OfficeCamera {
  get(): CameraState;
  /** Integer zoom 1–4, anchored at a CSS point of the canvas (default: center of the free area). */
  setZoom(zoom: number, anchor?: { readonly x: number; readonly y: number }): void;
  /** ±1 level (wheel). */
  zoomBy(delta: number, anchor?: { readonly x: number; readonly y: number }): void;
  /** Back to the automatic zoom ("0" in the HUD). */
  resetZoom(): void;
  /** Moves by CSS px (drag, Shift+arrows). Turns `follow` off. */
  panBy(dx: number, dy: number): void;
  /** Centers an agent (eased; cut with reduced motion). */
  centerOn(agentId: string): void;
  /** Keeps an agent centered until the user moves the camera (F / double click). `null` = stop. */
  follow(agentId: string | null): void;
  /** Largest integer zoom that fits the whole office, centered ("Mostrar o escritório inteiro", Home). */
  fitAll(): void;
  /** Minimal pan so the agent is inside the free area (panel opening). */
  ensureVisible(agentId: string): void;
}

export interface OfficeSound {
  /** Creates/resumes the AudioContext. Call it from a user gesture (Chromium autoplay rule). */
  unlock(): Promise<void>;
  get(): SoundSettings;
  setMuted(muted: boolean): void;
  setVolume(volume: number): void;
  setBusEnabled(bus: SoundBus, enabled: boolean): void;
  /** Host-triggered alert. `key` groups repeats of `precisa-de-voce` (e.g. the request id). */
  play(id: UiSoundId, opts?: { readonly key?: string }): void;
  /** Stops the repeats of `precisa-de-voce` (answered, session opened, user silenced). No key = all. */
  silenceNeedsYou(key?: string): void;
}

export interface OfficeStats {
  /** Frames per second over the last second. */
  readonly fps: number;
  /** CPU + GPU submit time per frame over the last 300 frames (ms). */
  readonly frameMs: { readonly p50: number; readonly p95: number; readonly max: number };
  readonly agents: number;
  readonly visibleSprites: number;
  readonly drawCalls: number | null;
  readonly textures: number;
}

export interface PixelSnapshot {
  readonly width: number;
  readonly height: number;
  /** RGBA, row-major, non-premultiplied. */
  readonly data: Uint8ClampedArray;
}

export interface Office {
  /** Applies a new view model. Cheap: call it on every reducer change. */
  update(state: SceneState, opts?: UpdateOptions): void;
  on<K extends OfficeEventType>(type: K, listener: (event: OfficeEvents[K]) => void): () => void;
  readonly camera: OfficeCamera;
  readonly sound: OfficeSound;

  /** Single selection, synchronized with the list and the panel. Emits `select` with source "api". */
  select(agentId: string | null): void;
  getSelection(): string | null;
  /** Hover from outside (list row hover): shows ring, balloon and badge like the pointer does. */
  hover(agentId: string | null): void;
  /** Keyboard focus helpers (Tab / Shift+Tab, arrows). Select the result and return it (null = none). */
  focusNext(step: 1 | -1): string | null;
  focusToward(direction: 'up' | 'down' | 'left' | 'right'): string | null;
  /** Sprite box of an agent in CSS px relative to the canvas, or null when not drawn / off screen. */
  getAgentScreenBox(agentId: string): ScreenBox | null;

  setLighting(mode: LightingMode): void;
  setReducedMotion(reduced: boolean): void;
  /** "Pausar as animações da cena" (WCAG 2.2.2): freezes every animation and movement; state stays readable. */
  setAnimationsPaused(paused: boolean): void;
  /** Window focus: unfocused = scene sounds silent and frame rate capped at 30 fps. */
  setWindowFocused(focused: boolean): void;
  /** Replay speed 0.5–16 (time of the choreography). Above 2×, only `ui` sounds play. */
  setTimeScale(scale: number): void;
  setInsets(insets: Insets): void;
  /** 1.2.0 (R29): name badges on/off ("Esconder os nomes"). Same rule as `OfficeOptions.showNames`. */
  setShowNames(show: boolean): void;
  /** Forces a size check (the engine also observes `resizeTo`). */
  resize(): void;

  /** Deterministic mode with `manualTicker`: advances the simulation by `ms` (fixed 1000/60 ms steps). */
  advance(ms: number): void;
  /** Draws one frame now (manual ticker; also fine otherwise). */
  renderNow(): void;
  /** Reads the canvas back (after `renderNow`). For visual tests. */
  readPixels(): Promise<PixelSnapshot>;
  getStats(): OfficeStats;

  /** Stops the ticker, removes listeners and observers, closes the AudioContext, frees GPU textures. Idempotent. */
  destroy(): void;
}

export type OfficeErrorCode = 'webgl-unavailable' | 'init-failed' | 'destroyed';

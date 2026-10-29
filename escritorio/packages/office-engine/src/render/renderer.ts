// PixiJS renderer of the office: reproduces composeScene's light pipeline (pixel-art.md §4.3) on the GPU.
//
//   canvas cleared to transparent (alpha 0 = "not an office pixel")
//   world (art px × integer zoom, integer origin):
//     floor + rugs     tint = mul (emissive pixels: gray(emissive))           alpha → 1 on office pixels
//     walls            base × mul, emissive × gray(emissive)
//     floor UI         selection / hover ring, needs-you halo (unlit, like composeScene's floor overlays)
//     pools            'office-light' blend: rgb += src × dstAlpha (only office pixels), alpha unchanged
//     sorted           objects (base + emissive right after) and characters, depth-sorted
//     glows            'office-light'
//     lift             'office-light' rectangle of `ambient.add`
//   behind             'office-behind' blend: neutral.950 where alpha is still 0 (outside the office), alpha → 1
//   UI                 board text (world scale), badges, "Zzz", balloons, "+N" (screen scale max(2, zoom))
//
// The destination-alpha trick is the mask of composeScene (`office[]`): pools/glows/lift never touch the background.
// It costs nothing: two extra GL blend-factor pairs, no render texture, no filter.

import {
  balloonData,
  bandById,
  bodyData,
  composeBadge,
  composeBalloon,
  composeZzz,
  isoToScreen,
  layoutData,
  objectDef,
  objectState,
  renderPixelText,
  rgbOf,
  type LayoutFile,
  type LightingState,
  type PixelImage,
  type PlacedObject,
} from '@escritorio/brand-assets/pixel';
import type * as PIXI from 'pixi.js';

import type { PixelSnapshot } from '../api.ts';
import type { ActorView, SimFrame } from '../internal/contracts.ts';
import type { Bounds, Point, Rect } from './camera.ts';
import { objectKey } from './atlas.ts';
import {
  characterFrameRef,
  characterImages,
  composeOverflowPlate,
  composeRing,
  objectImages,
  objectSpriteSpecs,
  partFrames,
  usesWindowSlots,
  type RingKind,
} from './compose.ts';
import {
  characterKey,
  characterZIndices,
  objectZ,
  sortedObjectDrawables,
  type ObjectDrawable,
} from './depth.ts';
import { composeFloor } from './floor.ts';
import { bakeLight, collectLights, lightIsOn, wallSegments, type LightInstance } from './lights.ts';
import { emissiveTint, liftTint, mulTint, rgbToNumber } from './tint.ts';
import type { AtlasEntry, Pixi } from './textures.ts';
import { TextureStore } from './textures.ts';
import { CharacterLooks } from './character-looks.ts';
import { layoutBalloons, type BalloonBox } from './ui-layout.ts';

export const LIGHT_BLEND = 'office-light';
export const BEHIND_BLEND = 'office-behind';

/** Badge 1 px above the opaque top of the frame (pixel-art.md §9.3, scene-ui.json badge.gapAboveHead). */
const BADGE_GAP = 1;
/** Balloon tail tip `gapAboveHead` px above the badge top (pixel-art.md §9.1). */
const BALLOON_GAP = balloonData.gapAboveHead;
/** Character frame size (pixel-art.md §0): coarse culling box. */
const FRAME_W = bodyData.frame.width;
const FRAME_H = bodyData.frame.height;
/** "Zzz" placement relative to the feet / head top (same as the design previews). */
const ZZZ_DX = 6;
const ZZZ_DY = -2;

export interface FrameView {
  /** Integer world zoom. */
  readonly zoom: number;
  /** Physical px of the art origin (integers). */
  readonly originX: number;
  readonly originY: number;
  /** Physical canvas size. */
  readonly width: number;
  readonly height: number;
  /** Physical px per art px of the scene UI: max(2, zoom). */
  readonly uiScale: number;
  /** Free area (canvas minus insets), physical px: balloons stay inside. */
  readonly free: Rect;
}

export interface DrawnActor {
  readonly id: string;
  /** Opaque sprite box, physical px. */
  readonly box: Rect;
  /** Draw order (zIndex in the sorted layer). */
  readonly depth: number;
  /** API 1.2.0: asleep (not interactive: clicks and the hand cursor go through it). */
  readonly asleep: boolean;
}

/** Screen rects of the scene UI of the last frame (visual test masks, diagnostics). */
export interface UiDebug {
  readonly balloons: readonly {
    readonly id: string;
    readonly natural: Rect;
    readonly placed: Rect | null;
  }[];
  readonly badges: readonly { readonly id: string; readonly rect: Rect }[];
  readonly zzz: readonly { readonly id: string; readonly rect: Rect }[];
}

export interface RendererStats {
  readonly visibleSprites: number;
  readonly drawCalls: number | null;
  readonly textures: number;
  /** Images composed since creation (atlas, lights, texts). Stable while nothing new appears. */
  readonly composed: number;
  readonly atlasPages: number;
}

export interface RendererOptions {
  readonly canvas: HTMLCanvasElement;
  readonly width: number;
  readonly height: number;
  readonly layout?: LayoutFile;
  /** Keeps the drawing buffer between frames (not needed: readPixels renders and reads in one go). */
  readonly preserveDrawingBuffer?: boolean;
}

export class WebGlUnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'WebGlUnavailableError';
  }
}

// ------------------------------------------------------------------------------------------- internal types

interface ObjSlot {
  readonly d: ObjectDrawable;
  readonly base: PIXI.Sprite;
  readonly emissive: PIXI.Sprite;
  /** Art px of the object anchor (top vertex of the footprint). */
  readonly ax: number;
  readonly ay: number;
  /** Union of the art rects of every texture this slot can show (culling). */
  bounds: Bounds;
  stamp: string;
  has: [boolean, boolean];
}

interface PlacedState {
  readonly o: PlacedObject;
  readonly lamp: boolean;
  /** Layout state, or the face's first state when the layout has none (objectState). */
  readonly defaultState: string;
  /** States the face defines (an unknown override falls back to the default). */
  readonly known: ReadonlySet<string>;
  readonly slots: ObjSlot[];
}

interface WallSlot {
  readonly id: string;
  readonly object: string;
  readonly layoutState: string;
  readonly base: PIXI.Sprite;
  readonly emissive: PIXI.Sprite;
  readonly ax: number;
  readonly ay: number;
  readonly banded: boolean;
  stamp: string;
  has: [boolean, boolean];
  rects: [Bounds, Bounds];
}

interface LightSlot {
  readonly light: LightInstance;
  readonly sprite: PIXI.Sprite;
  lit: boolean;
  bounds: Bounds | null;
}

interface ActorSprite {
  readonly id: string;
  readonly sprite: PIXI.Sprite;
  readonly seq: number;
  z: number;
  seen: number;
}

const EMPTY_BOUNDS: Bounds = { minX: 0, minY: 0, maxX: 0, maxY: 0 };

function intersects(a: Bounds, b: Bounds): boolean {
  return a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;
}

function unionBounds(a: Bounds | null, b: Bounds): Bounds {
  if (!a) return b;
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

/** Art rect of an atlas entry drawn with its anchor at (ax, ay). */
function entryBounds(e: AtlasEntry, ax: number, ay: number): Bounds {
  const x = ax - e.anchorX + e.trimX;
  const y = ay - e.anchorY + e.trimY;
  return { minX: x, minY: y, maxX: x + e.trimW, maxY: y + e.trimH };
}

/** Places a sprite (anchor 0) so that the entry's anchor lands on (ax, ay) at `scale`. */
function placeSprite(s: PIXI.Sprite, e: AtlasEntry, ax: number, ay: number, scale = 1): void {
  if (s.texture !== e.texture) s.texture = e.texture;
  s.position.set(ax + (e.trimX - e.anchorX) * scale, ay + (e.trimY - e.anchorY) * scale);
}

// ------------------------------------------------------------------------------------------- renderer

export class OfficeRenderer {
  readonly pixi: Pixi;
  readonly app: PIXI.Application;
  readonly gl: WebGLRenderingContext | WebGL2RenderingContext;
  readonly layout: LayoutFile;
  readonly store: TextureStore;

  private band: LightingState = bandById('noite');
  private readonly world: PIXI.Container;
  private readonly floorUi: PIXI.Container;
  private readonly pools: PIXI.Container;
  private readonly sorted: PIXI.Container;
  private readonly glows: PIXI.Container;
  private readonly lift: PIXI.Sprite;
  private readonly behind: PIXI.Sprite;
  private readonly uiWorld: PIXI.Container;
  private readonly uiScreen: PIXI.Container;

  private floorBase: PIXI.Sprite | null = null;
  private floorEmissive: PIXI.Sprite | null = null;
  private floorEntries: (AtlasEntry | null)[] = [];
  private floorBounds: Bounds = EMPTY_BOUNDS;

  private readonly placed: PlacedState[] = [];
  private readonly objectKeys: Float64Array;
  private readonly walls: WallSlot[] = [];
  private readonly lights: LightSlot[] = [];
  private readonly bakedLights = new Map<
    string,
    { readonly entry: AtlasEntry; readonly x: number; readonly y: number } | null
  >();
  private readonly stateById = new Map<string, string>();
  private readonly actors = new Map<string, ActorSprite>();
  private actorSeq = 0;
  private frameNo = 0;
  private readonly composedAgents = new Set<string>();
  /** Bounds the composed characters whatever the number of agent names (SEC-057). */
  private readonly looks = new CharacterLooks();

  private readonly ringPool: PIXI.Sprite[] = [];
  private readonly uiPool: PIXI.Sprite[] = [];
  private readonly boardPool: PIXI.Sprite[] = [];
  private readonly boardObject: PlacedObject | undefined;

  private drawnActors: DrawnActor[] = [];
  private lastUi: UiDebug = { balloons: [], badges: [], zzz: [] };
  private lastBoardBox: Rect | null = null;
  private visibleSprites = 0;
  private drawCallCounter = 0;
  private lastDrawCalls: number | null = null;
  private lastView: FrameView | null = null;
  private viewKey = '';
  private destroyed = false;

  private constructor(
    pixi: Pixi,
    app: PIXI.Application,
    gl: WebGLRenderingContext,
    layout: LayoutFile,
  ) {
    this.pixi = pixi;
    this.app = app;
    this.gl = gl;
    this.layout = layout;
    this.store = new TextureStore(pixi);

    const C = pixi.Container;
    this.world = new C({ isRenderGroup: true });
    this.floorUi = new C();
    this.pools = new C();
    this.sorted = new C({ sortableChildren: true });
    this.glows = new C();
    this.lift = new pixi.Sprite(pixi.Texture.WHITE);
    this.lift.blendMode = LIGHT_BLEND as PIXI.BLEND_MODES;
    this.behind = new pixi.Sprite(pixi.Texture.WHITE);
    this.behind.blendMode = BEHIND_BLEND as PIXI.BLEND_MODES;
    this.behind.tint = rgbToNumber(rgbOf('neutral.950'));
    this.uiWorld = new C();
    this.uiScreen = new C();

    app.stage.addChild(this.world, this.behind, this.uiWorld, this.uiScreen);
    this.boardObject = layout.objects.find((o) => o.id === layout.board);

    this.buildFloor();
    this.buildWalls();
    this.world.addChild(this.floorUi, this.pools, this.sorted, this.glows, this.lift);
    const drawables = this.buildObjects();
    this.objectKeys = Float64Array.from(drawables.map((d) => d.key));
    this.buildLights();
    this.applyBand();
  }

  /** Initializes PixiJS on the canvas (WebGL only). Rejects with WebGlUnavailableError when WebGL does not start. */
  static async create(pixi: Pixi, opts: RendererOptions): Promise<OfficeRenderer> {
    if (!pixi.isWebGLSupported(false)) throw new WebGlUnavailableError('WebGL is not supported');
    pixi.TextureSource.defaultOptions.scaleMode = 'nearest';
    const app = new pixi.Application();
    try {
      await app.init({
        canvas: opts.canvas,
        width: opts.width,
        height: opts.height,
        preference: ['webgl'],
        antialias: false,
        roundPixels: true,
        resolution: 1,
        autoDensity: false,
        backgroundAlpha: 0,
        premultipliedAlpha: true,
        preserveDrawingBuffer: opts.preserveDrawingBuffer ?? false,
        powerPreference: 'high-performance',
        clearBeforeRender: true,
        autoStart: false,
        sharedTicker: false,
        hello: false,
      });
    } catch (error) {
      // WebGL itself is supported (checked above): a failure here (CSP, shader compile…) is an init failure, not
      // "no WebGL", so createOffice reports init-failed instead of the misleading webgl-unavailable.
      throw new Error('PixiJS could not initialize the WebGL renderer', { cause: error });
    }
    const webgl: number = pixi.RendererType.WEBGL;
    if (app.renderer.type !== webgl) {
      app.destroy({ removeView: false });
      throw new WebGlUnavailableError('PixiJS did not pick WebGL');
    }
    app.ticker.stop();
    const renderer = app.renderer as PIXI.WebGLRenderer;
    const gl = renderer.gl as WebGLRenderingContext;
    const r = new OfficeRenderer(pixi, app, gl, opts.layout ?? layoutData);
    r.installBlendModes();
    renderer.runners.contextChange.add({
      contextChange: () => {
        r.installBlendModes();
      },
    });
    r.instrumentDrawCalls();
    return r;
  }

  // ----------------------------------------------------------------------------------------- GL hooks

  private installBlendModes(): void {
    const gl = this.gl;
    const state = (this.app.renderer as PIXI.WebGLRenderer).state as unknown as {
      blendModesMap: Record<string, number[]>;
    };
    // rgb: src × dstAlpha + dst (adds only over office pixels); alpha: kept.
    state.blendModesMap[LIGHT_BLEND] = [gl.DST_ALPHA, gl.ONE, gl.ZERO, gl.ONE];
    // Fills what is still transparent (outside the office) and makes the canvas opaque.
    state.blendModesMap[BEHIND_BLEND] = [
      gl.ONE_MINUS_DST_ALPHA,
      gl.ONE,
      gl.ONE_MINUS_DST_ALPHA,
      gl.ONE,
    ];
  }

  private instrumentDrawCalls(): void {
    const gl = this.gl;
    const elements = gl.drawElements.bind(gl);
    const arrays = gl.drawArrays.bind(gl);
    gl.drawElements = (mode, count, type, offset) => {
      this.drawCallCounter++;
      elements(mode, count, type, offset);
    };
    gl.drawArrays = (mode, first, count) => {
      this.drawCallCounter++;
      arrays(mode, first, count);
    };
  }

  // ----------------------------------------------------------------------------------------- build

  private newSprite(container: PIXI.Container): PIXI.Sprite {
    const s = new this.pixi.Sprite(this.pixi.Texture.EMPTY);
    s.visible = false;
    container.addChild(s);
    return s;
  }

  private buildFloor(): void {
    for (const e of this.floorEntries) this.store.free(e);
    this.floorBase?.destroy();
    this.floorEmissive?.destroy();
    const f = composeFloor(this.layout);
    const base = this.store.single(f.base, true);
    const emissive = f.hasEmissive ? this.store.single(f.emissive, true) : null;
    this.floorEntries = [base, emissive];
    const mk = (e: AtlasEntry | null) => {
      const s = new this.pixi.Sprite(e?.texture ?? this.pixi.Texture.EMPTY);
      s.visible = e !== null;
      if (e) s.position.set(f.x + e.trimX, f.y + e.trimY);
      this.world.addChildAt(s, 0);
      return s;
    };
    this.floorEmissive = mk(emissive);
    this.floorBase = mk(base);
    this.floorBounds = {
      minX: f.x,
      minY: f.y,
      maxX: f.x + f.base.width,
      maxY: f.y + f.base.height,
    };
  }

  private buildWalls(): void {
    const container = new this.pixi.Container();
    for (const spec of objectSpriteSpecs(this.layout)) {
      if (objectDef(spec.object).layer !== 'wall') continue;
      if (usesWindowSlots(spec.object)) continue; // composed per band in applyBand
      for (const img of objectImages(spec)) this.store.add(img.key, img.image, true);
    }
    for (const w of wallSegments(this.layout)) {
      const p = isoToScreen(w.x, w.y);
      this.walls.push({
        id: w.id,
        object: w.object,
        layoutState: w.state,
        base: this.newSprite(container),
        emissive: this.newSprite(container),
        ax: Math.round(p.x),
        ay: Math.round(p.y),
        banded: usesWindowSlots(w.object),
        stamp: '',
        has: [false, false],
        rects: [EMPTY_BOUNDS, EMPTY_BOUNDS],
      });
    }
    this.world.addChild(container);
  }

  private buildObjects(): ObjectDrawable[] {
    for (const spec of objectSpriteSpecs(this.layout)) {
      if (objectDef(spec.object).layer !== 'sorted') continue;
      for (const img of objectImages(spec)) this.store.add(img.key, img.image, true);
    }
    const drawables = sortedObjectDrawables(this.layout);
    const byId = new Map<string, PlacedState>();
    for (const o of this.layout.objects) {
      if (objectDef(o.object).layer !== 'sorted') continue;
      const def = objectDef(o.object);
      const ps: PlacedState = {
        o,
        lamp: def.category === 'lamp',
        defaultState: objectState(o.object, o.face, o.state).state,
        known: new Set(Object.keys(def.faces[o.face]?.states ?? {})),
        slots: [],
      };
      byId.set(o.id, ps);
      this.placed.push(ps);
    }
    drawables.forEach((d, rank) => {
      const ps = byId.get(d.id);
      if (!ps) return;
      const p = isoToScreen(ps.o.x, ps.o.y);
      const base = this.newSprite(this.sorted);
      const emissive = this.newSprite(this.sorted);
      base.zIndex = objectZ(rank, 0);
      emissive.zIndex = objectZ(rank, 1);
      const ax = Math.round(p.x);
      const ay = Math.round(p.y);
      let bounds: Bounds | null = null;
      const face = objectDef(d.object).faces[d.face];
      for (const [state, st] of Object.entries(face?.states ?? {})) {
        const part = st.parts[d.part];
        if (!part) continue;
        for (let f = 0; f < part.frames.length; f++) {
          for (const layer of ['base', 'emissive'] as const) {
            const e = this.store.get(objectKey(d.object, d.face, state, d.part, f, layer));
            if (e) bounds = unionBounds(bounds, entryBounds(e, ax, ay));
          }
        }
      }
      ps.slots.push({
        d,
        base,
        emissive,
        ax,
        ay,
        bounds: bounds ?? EMPTY_BOUNDS,
        stamp: '',
        has: [false, false],
      });
    });
    return drawables;
  }

  private buildLights(): void {
    for (const light of collectLights(this.layout)) {
      const container = light.source.layer === 'pool' ? this.pools : this.glows;
      const sprite = this.newSprite(container);
      sprite.blendMode = LIGHT_BLEND as PIXI.BLEND_MODES;
      this.lights.push({ light, sprite, lit: false, bounds: null });
    }
  }

  // ----------------------------------------------------------------------------------------- band

  /** Lighting band (pixel-art.md §4.1). Re-bakes the lights and the window glass; nothing else is recomposed. */
  setBand(band: LightingState): void {
    if (band.id === this.band.id) return;
    this.band = band;
    this.applyBand();
  }

  getBand(): LightingState {
    return this.band;
  }

  private applyBand(): void {
    const band = this.band;
    const mul = mulTint(band);
    const emi = emissiveTint(band);
    if (this.floorBase) this.floorBase.tint = mul;
    if (this.floorEmissive) this.floorEmissive.tint = emi;
    // Window glass of this band (composed once per band, kept in the atlas).
    for (const spec of objectSpriteSpecs(this.layout)) {
      if (!usesWindowSlots(spec.object)) continue;
      for (const img of objectImages(spec, band)) this.store.add(img.key, img.image, true);
    }
    for (const w of this.walls) {
      w.base.tint = mul;
      w.emissive.tint = emi;
      w.stamp = '';
    }
    for (const ps of this.placed)
      for (const s of ps.slots) {
        s.base.tint = mul;
        s.emissive.tint = emi;
        s.stamp = '';
      }
    for (const a of this.actors.values()) a.sprite.tint = mul;
    for (const b of this.bakedLights.values()) this.store.free(b?.entry);
    this.bakedLights.clear();
    for (const l of this.lights) {
      let b = this.bakedLights.get(l.light.bakeKey);
      if (b === undefined) {
        const baked = bakeLight(l.light, band);
        const entry = baked ? this.store.single(baked.image) : null;
        b = baked && entry ? { entry, x: baked.x, y: baked.y } : null;
        this.bakedLights.set(l.light.bakeKey, b);
      }
      if (b) {
        // Same sub-pixel phase → same image; the integer offset of this instance places it.
        const x = Math.floor(l.light.cx - l.light.source.radius) + b.entry.trimX;
        const y = Math.floor(l.light.cy - l.light.source.radius / 2) + b.entry.trimY;
        l.sprite.texture = b.entry.texture;
        l.sprite.position.set(x, y);
        l.bounds = { minX: x, minY: y, maxX: x + b.entry.trimW, maxY: y + b.entry.trimH };
      } else {
        l.bounds = null;
      }
      l.lit = b !== null;
    }
    this.lift.tint = liftTint(band);
    this.viewKey = '';
  }

  // ----------------------------------------------------------------------------------------- frame

  private effectiveState(ps: PlacedState, states: Readonly<Record<string, string>>): string {
    if (ps.lamp && this.band.lights.lamp <= 0 && ps.known.has('off')) return 'off';
    const st = states[ps.o.id];
    return st !== undefined && ps.known.has(st) ? st : ps.defaultState;
  }

  private wallState(w: WallSlot, states: Readonly<Record<string, string>>): string {
    const door = this.layout.door.object === w.id ? states.door : undefined;
    return states[w.id] ?? door ?? w.layoutState;
  }

  /** Composes the frames this agent is drawn with, once; returns the atlas name to look them up with (SEC-057). */
  private ensureAgent(name: string): string {
    const drawn = this.looks.drawnAs(name);
    if (this.composedAgents.has(drawn)) return drawn;
    this.composedAgents.add(drawn);
    try {
      for (const img of characterImages(drawn)) this.store.add(img.key, img.image, true);
    } catch {
      // A composition that fails (an atlas that cannot grow) leaves this character undrawn; the frame goes on.
    }
    return drawn;
  }

  private uiEntry(key: string, make: () => PixelImage): AtlasEntry | null {
    const hit = this.store.get(key);
    if (hit !== undefined) return hit;
    return this.store.add(key, make());
  }

  private takeUi(pool: PIXI.Sprite[], container: PIXI.Container, i: number): PIXI.Sprite {
    let s = pool[i];
    if (!s) {
      s = new this.pixi.Sprite(this.pixi.Texture.EMPTY);
      container.addChild(s);
      pool.push(s);
    }
    s.visible = true;
    return s;
  }

  private hideFrom(pool: PIXI.Sprite[], n: number): void {
    for (let i = n; i < pool.length; i++) {
      const s = pool[i];
      if (s) s.visible = false;
    }
  }

  /** Updates the stage for a frame and renders it. */
  draw(frame: SimFrame, view: FrameView): void {
    if (this.destroyed) return;
    this.frameNo++;
    let visible = 0;
    const { zoom, originX, originY } = view;
    const renderer = this.app.renderer;
    if (renderer.width !== view.width || renderer.height !== view.height)
      renderer.resize(view.width, view.height);

    // Camera transform and the visible art rect.
    this.world.scale.set(zoom);
    this.world.position.set(originX, originY);
    this.uiWorld.scale.set(zoom);
    this.uiWorld.position.set(originX, originY);
    const vis: Bounds = {
      minX: -originX / zoom - 1,
      minY: -originY / zoom - 1,
      maxX: (view.width - originX) / zoom + 1,
      maxY: (view.height - originY) / zoom + 1,
    };
    const key = `${String(zoom)}|${String(originX)}|${String(originY)}|${String(view.width)}|${String(view.height)}`;
    this.viewKey = key;
    this.lastView = view;
    this.behind.position.set(0, 0);
    this.behind.width = view.width;
    this.behind.height = view.height;
    this.behind.visible = true;
    const add = this.band.addRgb;
    this.lift.visible = add[0] + add[1] + add[2] > 0;
    if (this.lift.visible) {
      this.lift.position.set(Math.floor(vis.minX), Math.floor(vis.minY));
      this.lift.width = Math.ceil(vis.maxX - vis.minX) + 2;
      this.lift.height = Math.ceil(vis.maxY - vis.minY) + 2;
      visible++;
    }
    visible++; // behind

    // Floor.
    const floorIn = intersects(this.floorBounds, vis);
    if (this.floorBase) {
      this.floorBase.visible = floorIn && this.floorEntries[0] !== null;
      if (this.floorBase.visible) visible++;
    }
    if (this.floorEmissive) {
      this.floorEmissive.visible = floorIn && (this.floorEntries[1] ?? null) !== null;
      if (this.floorEmissive.visible) visible++;
    }

    const states = frame.objectStates;
    // Walls (door state, window glass of the band).
    for (const w of this.walls) {
      const st = this.wallState(w, states);
      const band = w.banded ? this.band.id : undefined;
      const stamp = `${st}|${band ?? ''}`;
      if (stamp !== w.stamp) {
        w.stamp = stamp;
        ([w.base, w.emissive] as const).forEach((sprite, li) => {
          const layer = li === 0 ? 'base' : 'emissive';
          const e = this.store.get(objectKey(w.object, 'default', st, 'main', 0, layer, band));
          w.has[li] = !!e;
          if (e) {
            placeSprite(sprite, e, w.ax, w.ay);
            w.rects[li] = entryBounds(e, w.ax, w.ay);
          }
        });
      }
      ([w.base, w.emissive] as const).forEach((sprite, li) => {
        const on = w.has[li] === true && intersects(w.rects[li] ?? EMPTY_BOUNDS, vis);
        sprite.visible = on;
        if (on) visible++;
      });
    }

    // Sorted objects: state/frame changes only swap textures (CRT code: 4 frames, door, lamps).
    const objectFrame = frame.objectFrame;
    for (const ps of this.placed) {
      const st = this.effectiveState(ps, states);
      for (const s of ps.slots) {
        const inView = intersects(s.bounds, vis);
        if (!inView) {
          s.base.visible = false;
          s.emissive.visible = false;
          continue;
        }
        const n = partFrames(s.d.object, s.d.face, st, s.d.part);
        const f = n > 1 ? ((objectFrame % n) + n) % n : 0;
        const stamp = `${st}|${String(f)}`;
        if (stamp !== s.stamp) {
          s.stamp = stamp;
          ([s.base, s.emissive] as const).forEach((sprite, li) => {
            const layer = li === 0 ? 'base' : 'emissive';
            const e =
              n > 0
                ? this.store.get(objectKey(s.d.object, s.d.face, st, s.d.part, f, layer))
                : null;
            s.has[li] = !!e;
            if (e) placeSprite(sprite, e, s.ax, s.ay);
          });
        }
        s.base.visible = s.has[0];
        s.emissive.visible = s.has[1];
        if (s.has[0]) visible++;
        if (s.has[1]) visible++;
      }
    }

    // Lights: on/off from the owner state; band zeroes are already baked out.
    const stateById = this.stateById;
    stateById.clear();
    for (const ps of this.placed) stateById.set(ps.o.id, this.effectiveState(ps, states));
    for (const l of this.lights) {
      const on =
        l.lit &&
        l.bounds !== null &&
        intersects(l.bounds, vis) &&
        lightIsOn(l.light, stateById.get(l.light.owner));
      l.sprite.visible = on;
      if (on) visible++;
    }

    // Characters.
    const mul = mulTint(this.band);
    const drawn: {
      a: ActorView;
      s: ActorSprite;
      e: AtlasEntry;
      ax: number;
      ay: number;
      b: Bounds;
    }[] = [];
    for (const a of frame.actors) {
      const drawnAs = this.ensureAgent(a.name);
      let as = this.actors.get(a.id);
      if (!as) {
        const sprite = new this.pixi.Sprite(this.pixi.Texture.EMPTY);
        sprite.tint = mul;
        this.sorted.addChild(sprite);
        as = { id: a.id, sprite, seq: this.actorSeq++, z: Number.NaN, seen: 0 };
        this.actors.set(a.id, as);
      }
      as.seen = this.frameNo;
      const p = isoToScreen(a.x, a.y);
      const ax = Math.round(p.x);
      const ay = Math.round(p.y);
      // Coarse culling on the whole 24 × 40 frame before resolving the animation frame.
      const coarse: Bounds = {
        minX: ax - FRAME_W,
        minY: ay - FRAME_H,
        maxX: ax + FRAME_W,
        maxY: ay + FRAME_H,
      };
      if (!intersects(coarse, vis) || a.alpha <= 0) {
        as.sprite.visible = false;
        continue;
      }
      const ref = characterFrameRef(drawnAs, a.anim, a.dir, a.frame, a.posture, a.reducedMotion);
      const e = this.store.get(ref.key);
      if (!e) {
        as.sprite.visible = false;
        continue;
      }
      const y = ay - e.anchorY + e.trimY;
      const x = ref.mirrored ? ax + e.anchorX - e.trimX - e.trimW : ax - e.anchorX + e.trimX;
      const b: Bounds = { minX: x, minY: y, maxX: x + e.trimW, maxY: y + e.trimH };
      const inView = intersects(b, vis) && a.alpha > 0;
      as.sprite.visible = inView;
      if (!inView) continue;
      visible++;
      const s = as.sprite;
      if (s.texture !== e.texture) s.texture = e.texture;
      if (ref.mirrored) {
        s.scale.set(-1, 1);
        s.position.set(x + e.trimW, y);
      } else {
        s.scale.set(1, 1);
        s.position.set(x, y);
      }
      s.alpha = a.alpha;
      drawn.push({ a, s: as, e, ax, ay, b });
    }
    for (const [id, as] of this.actors) {
      if (as.seen === this.frameNo) continue;
      as.sprite.destroy();
      this.actors.delete(id);
    }
    // Depth: only touch zIndex when an actor changes slot (Pixi re-sorts only then).
    const zs = characterZIndices(
      this.objectKeys,
      drawn.map((d) => ({ key: characterKey(d.a.x, d.a.y), seq: 1e9 + d.s.seq })),
    );
    drawn.forEach((d, i) => {
      const z = zs[i] ?? 0;
      if (z !== d.s.z) {
        d.s.z = z;
        d.s.sprite.zIndex = z;
      }
    });

    // Floor UI: halo then ring under each visible actor (world scale, unlit).
    let ri = 0;
    for (const d of drawn) {
      if (d.a.halo > 0) {
        const e = this.uiEntry('ring|halo', () => composeRing('halo'));
        if (e) {
          const s = this.takeUi(this.ringPool, this.floorUi, ri++);
          placeSprite(s, e, d.ax, d.ay);
          s.alpha = Math.min(1, d.a.halo);
          visible++;
        }
      }
      if (d.a.ring !== 'none') {
        const kind: RingKind = d.a.ring === 'selected' ? 'selected' : 'hover';
        const e = this.uiEntry(`ring|${kind}`, () => composeRing(kind));
        if (e) {
          const s = this.takeUi(this.ringPool, this.floorUi, ri++);
          placeSprite(s, e, d.ax, d.ay);
          s.alpha = 1;
          visible++;
        }
      }
    }
    this.hideFrom(this.ringPool, ri);

    // Board text (world scale, unlit, untrusted text through the pixel font only).
    let bi = 0;
    this.lastBoardBox = null;
    const board = this.boardObject;
    if (board) {
      const content = objectDef(board.object).content;
      const bp = isoToScreen(board.x, board.y);
      const slot = this.placed.find((ps) => ps.o.id === board.id)?.slots[0];
      if (slot && intersects(slot.bounds, vis)) {
        this.lastBoardBox = {
          x: originX + slot.bounds.minX * zoom,
          y: originY + slot.bounds.minY * zoom,
          width: (slot.bounds.maxX - slot.bounds.minX) * zoom,
          height: (slot.bounds.maxY - slot.bounds.minY) * zoom,
        };
        if (content) {
          const lines = frame.board.slice(0, content.lines);
          lines.forEach((line, i) => {
            if (line === '') return;
            const e = this.store.text(`board|${content.color}|${line}`, () =>
              renderPixelText(line, { color: content.color }),
            );
            if (!e) return;
            const s = this.takeUi(this.boardPool, this.uiWorld, bi++);
            placeSprite(s, e, Math.round(bp.x + content.x), Math.round(bp.y + content.y + i * 11));
            visible++;
          });
        }
      }
    }
    this.hideFrom(this.boardPool, bi);

    // Screen UI: badges, "Zzz", balloons (collisions resolved in screen space), "+N".
    const ui = view.uiScale;
    let ui0 = 0;
    const balloonBoxes: BalloonBox[] = [];
    const balloonDraw = new Map<string, { e: AtlasEntry; qx: number; qy: number }>();
    const drawnOut: DrawnActor[] = [];
    const badgeRects: { id: string; rect: Rect }[] = [];
    const zzzRects: { id: string; rect: Rect }[] = [];
    for (const d of drawn) {
      const fx = originX + d.ax * zoom;
      const fy = originY + d.ay * zoom;
      const top = d.e.trimY - d.e.anchorY;
      const headY = fy + top * zoom;
      drawnOut.push({
        id: d.a.id,
        box: {
          x: originX + d.b.minX * zoom,
          y: originY + d.b.minY * zoom,
          width: (d.b.maxX - d.b.minX) * zoom,
          height: (d.b.maxY - d.b.minY) * zoom,
        },
        depth: d.s.z,
        asleep: d.a.asleep === true,
      });
      let tipY = headY - BALLOON_GAP * ui;
      if (d.a.badge) {
        const inst = d.a.instance;
        // Keyed by the drawn character, not the raw name: every visitor badge is the same picture (SEC-057).
        const badgeOf = this.looks.drawnAs(d.a.name);
        const e = this.uiEntry(`badge|${badgeOf}|${String(inst)}`, () =>
          composeBadge(badgeOf, inst),
        );
        if (e) {
          const s = this.takeUi(this.uiPool, this.uiScreen, ui0++);
          const py = headY - BADGE_GAP * ui;
          placeSprite(s, e, fx, py, ui);
          s.scale.set(ui);
          s.alpha = 1;
          visible++;
          tipY = py - (e.height + 1) * ui;
          badgeRects.push({
            id: d.a.id,
            rect: { x: s.x, y: s.y, width: e.trimW * ui, height: e.trimH * ui },
          });
        }
      }
      if (d.a.zzz !== null) {
        const f = d.a.zzz;
        const e = this.uiEntry(`zzz|${String(f)}`, () => composeZzz(f));
        if (e) {
          const s = this.takeUi(this.uiPool, this.uiScreen, ui0++);
          placeSprite(s, e, fx + ZZZ_DX * zoom, headY + ZZZ_DY * ui, ui);
          s.scale.set(ui);
          s.alpha = 1;
          visible++;
          zzzRects.push({
            id: d.a.id,
            rect: { x: s.x, y: s.y, width: e.trimW * ui, height: e.trimH * ui },
          });
        }
      }
      const bl = d.a.balloon;
      if (bl) {
        const text = bl.text;
        const status = bl.status;
        const k = `balloon|${bl.kind}|${text ?? ''}|${status ?? ''}|${String(bl.frame)}`;
        const e = this.store.text(k, () =>
          composeBalloon(bl.kind, {
            ...(text !== undefined ? { text } : {}),
            ...(status !== undefined ? { status } : {}),
            frame: bl.frame,
          }),
        );
        if (e) {
          balloonDraw.set(d.a.id, { e, qx: fx, qy: tipY });
          balloonBoxes.push({
            id: d.a.id,
            rect: {
              x: fx + (e.trimX - e.anchorX) * ui,
              y: tipY + (e.trimY - e.anchorY) * ui,
              width: e.trimW * ui,
              height: e.trimH * ui,
            },
            priority: bl.priority,
            pinned: bl.pinned,
          });
        }
      }
    }
    const placedBalloons = layoutBalloons(balloonBoxes, view.free);
    // Lower priority first so the more important balloon is drawn on top.
    const prio = new Map(balloonBoxes.map((b) => [b.id, b.priority]));
    placedBalloons.sort((p, q) => (prio.get(p.id) ?? 0) - (prio.get(q.id) ?? 0));
    for (const pb of placedBalloons) {
      const bd = balloonDraw.get(pb.id);
      if (!bd) continue;
      const s = this.takeUi(this.uiPool, this.uiScreen, ui0++);
      if (s.texture !== bd.e.texture) s.texture = bd.e.texture;
      s.position.set(pb.rect.x, pb.rect.y);
      s.scale.set(ui);
      s.alpha = 1;
      visible++;
    }
    if (frame.visitorsOverflow > 0) {
      const at = this.overflowAnchor();
      const n = frame.visitorsOverflow;
      const e = this.store.text(`overflow|${String(n)}`, () => composeOverflowPlate(n));
      if (e && intersects({ minX: at.x - 20, minY: at.y - 20, maxX: at.x + 20, maxY: at.y }, vis)) {
        const s = this.takeUi(this.uiPool, this.uiScreen, ui0++);
        placeSprite(s, e, originX + at.x * zoom, originY + at.y * zoom, ui);
        s.scale.set(ui);
        s.alpha = 1;
        visible++;
      }
    }
    this.hideFrom(this.uiPool, ui0);
    const placedById = new Map(placedBalloons.map((p) => [p.id, p.rect]));
    this.lastUi = {
      balloons: balloonBoxes.map((b) => ({
        id: b.id,
        natural: b.rect,
        placed: placedById.get(b.id) ?? null,
      })),
      badges: badgeRects,
      zzz: zzzRects,
    };
    this.drawnActors = drawnOut;
    this.visibleSprites = visible;

    this.store.flush();
    this.drawCallCounter = 0;
    this.app.renderer.render(this.app.stage);
    this.lastDrawCalls = this.drawCallCounter;
  }

  /** Art point above the visitors' area where the "+N" plate sits. */
  private overflowAnchor(): Point {
    const seats = this.layout.visitors.seats;
    if (seats.length === 0) return { x: 0, y: 0 };
    let sx = 0;
    let sy = 0;
    for (const s of seats) {
      sx += s.x + 0.5;
      sy += s.y + 0.5;
    }
    const p = isoToScreen(sx / seats.length, sy / seats.length);
    return { x: Math.round(p.x), y: Math.round(p.y) - 44 };
  }

  /** Renders the current stage again and reads the canvas back (RGBA, top row first, opaque). */
  readPixels(): PixelSnapshot {
    const r = this.app.renderer;
    this.store.flush();
    r.render(this.app.stage);
    const gl = this.gl;
    const w = r.width;
    const h = r.height;
    const raw = new Uint8Array(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, raw);
    const out = new Uint8ClampedArray(w * h * 4);
    const row = w * 4;
    for (let y = 0; y < h; y++) out.set(raw.subarray((h - 1 - y) * row, (h - y) * row), y * row);
    // The canvas is opaque after the "behind" pass, so premultiplied = straight alpha; be safe anyway.
    for (let i = 0; i < out.length; i += 4) {
      const a = out[i + 3] ?? 0;
      if (a > 0 && a < 255) {
        const k = 255 / a;
        out[i] = Math.min(255, Math.round((out[i] ?? 0) * k));
        out[i + 1] = Math.min(255, Math.round((out[i + 1] ?? 0) * k));
        out[i + 2] = Math.min(255, Math.round((out[i + 2] ?? 0) * k));
      }
    }
    return { width: w, height: h, data: out };
  }

  drawn(): readonly DrawnActor[] {
    return this.drawnActors;
  }

  uiDebug(): UiDebug {
    return this.lastUi;
  }

  boardBox(): Rect | null {
    return this.lastBoardBox;
  }

  view(): FrameView | null {
    return this.lastView;
  }

  stats(): RendererStats {
    return {
      visibleSprites: this.visibleSprites,
      drawCalls: this.lastDrawCalls,
      textures: this.store.count(),
      composed: this.store.composed,
      atlasPages: this.store.atlasPages(),
    };
  }

  /**
   * Frees every GPU texture (atlas pages, floor, lights, texts) and the PixiJS renderer. The WebGL context itself
   * is NOT lost on purpose: PixiJS would call WEBGL_lose_context.loseContext(), and a canvas reused by the host
   * (React StrictMode mounts, destroys and mounts again on the same <canvas>) would then only give back a dead
   * context. The context goes away with the canvas.
   */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.store.destroy();
    const ctx = (this.app.renderer as PIXI.WebGLRenderer).context as unknown as {
      extensions: { loseContext?: WEBGL_lose_context | null };
    };
    ctx.extensions.loseContext = null;
    this.app.destroy(
      { removeView: false },
      { children: true, texture: false, textureSource: false },
    );
  }
}

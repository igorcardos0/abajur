// createOffice (API.md): wires the simulation (sim/**), the PixiJS renderer (render/**) and the audio engine
// (audio/**) through the internal contract, and owns the ticker, input, camera, lighting choice and stats.
// Nothing runs at import time: PixiJS is loaded with a dynamic import inside createOffice.
//
// Each frame: sim.step(dt × timeScale) → audio.handle(events, { center, isVisible }) → audio.tick() →
// sim.frame({ zoom }) → renderer.draw(frame, view). Public `arrived` / `delivered` / `left` come from the SimEvents.

import {
  isoToScreen,
  layoutData,
  lightingAt,
  screenToIso,
  type LightingMode,
  type LightingState,
} from '@escritorio/brand-assets/pixel';
import { cubicBezier as easingTokens, durationMs } from '@escritorio/design-tokens';

import type {
  CameraState,
  Insets,
  Office,
  OfficeEvents,
  OfficeOptions,
  OfficeStats,
  PixelSnapshot,
  ScreenBox,
  SceneState,
  SelectSource,
  SoundSettings,
  UpdateOptions,
} from './api.ts';
import { createAudioEngine } from './audio/index.ts';
import { OfficeError } from './errors.ts';
import type { AudioEngine, SimEvent, SimFrame, Simulation } from './internal/contracts.ts';
import { Camera, officeBounds, sameCameraState, type Point, type Rect } from './render/camera.ts';
import { contains, hitTest, HIT_MARGIN_ART, pointerTarget } from './render/hit.ts';
import { OfficeRenderer, WebGlUnavailableError, type FrameView } from './render/renderer.ts';
import { minuteOfDay, systemClock } from './runtime/clock.ts';
import { Emitter } from './runtime/emitter.ts';
import { createNullAudio } from './runtime/null-audio.ts';
import { resolveRandom } from './runtime/rng.ts';
import { FrameStats } from './runtime/stats.ts';
import {
  FIXED_STEP_MS,
  FixedStepper,
  rafScheduler,
  Ticker,
  type FrameScheduler,
} from './runtime/ticker.ts';
import { createSimulation } from './sim/index.ts';

/** Out-of-focus frame cap (API.md §6). */
export const UNFOCUSED_MAX_FPS = 30;
const MIN_TIME_SCALE = 0.5;
const MAX_TIME_SCALE = 16;
/** Pointer travel (CSS px) before a press on empty floor becomes a pan. */
const DRAG_THRESHOLD_CSS = 3;
/** Wheel travel (px) per zoom level on trackpads (line/page wheels step on every event). */
const WHEEL_STEP_PX = 100;

type CanvasEvents = HTMLElementEventMap & {
  webglcontextlost: WebGLContextEvent;
  webglcontextrestored: WebGLContextEvent;
};

/** Internal hooks for the bench page and tests (not part of the public API). */
export interface OfficeHooks {
  /** Called after every drawn frame with its start time and CPU time (sim + audio + render submit). */
  readonly onFrame?: (startMs: number, cpuMs: number) => void;
  readonly scheduler?: FrameScheduler;
  readonly now?: () => number;
}

function defaultSound(opts: OfficeOptions['sound']): SoundSettings {
  return {
    volume: Math.max(0, Math.min(1, opts?.volume ?? 0.7)),
    muted: opts?.muted ?? false,
    buses: { ui: true, cena: true, ambiente: false, ...opts?.buses },
  };
}

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** Public entry point (API.md §1). */
export function createOffice(canvas: HTMLCanvasElement, options?: OfficeOptions): Promise<Office> {
  return createOfficeWith(canvas, options ?? {}, {});
}

export async function createOfficeWith(
  canvas: HTMLCanvasElement,
  options: OfficeOptions,
  hooks: OfficeHooks,
): Promise<Office> {
  if (typeof window === 'undefined' || typeof document === 'undefined')
    throw new OfficeError('init-failed', 'office-engine: createOffice needs a browser window');
  if (!(canvas instanceof HTMLCanvasElement))
    throw new OfficeError('init-failed', 'office-engine: createOffice needs a <canvas> element');

  const layout = options.layout ?? layoutData;
  const clock = options.clock ?? systemClock;
  const det = options.deterministic;
  const random = resolveRandom(options.random, det?.seed);
  const manual = det?.manualTicker === true;
  const perfNow = hooks.now ?? (() => performance.now());
  const target = options.resizeTo ?? canvas.parentElement ?? canvas;

  const camera = new Camera({ bounds: officeBounds(layout.grid), zoom: options.zoom ?? 'auto' });
  camera.setInsets(options.insets ?? {});
  let showNames = options.showNames ?? true;
  const measure = (): boolean => {
    const r = target.getBoundingClientRect();
    const w =
      r.width > 0 ? r.width : canvas.clientWidth || canvas.width / (window.devicePixelRatio || 1);
    const h =
      r.height > 0
        ? r.height
        : canvas.clientHeight || canvas.height / (window.devicePixelRatio || 1);
    const changed = camera.setViewport(w, h, window.devicePixelRatio || 1);
    canvas.style.width = `${String(w)}px`;
    canvas.style.height = `${String(h)}px`;
    return changed;
  };
  measure();
  canvas.setAttribute('aria-hidden', 'true');

  let renderer: OfficeRenderer;
  try {
    const pixi = await import('pixi.js');
    // The app runs under a strict CSP without 'unsafe-eval' (RNF-08). PixiJS 8 generates shader/uniform code with
    // `new Function` unless this polyfill module is loaded; with it, nothing is evaluated at runtime.
    await import('pixi.js/unsafe-eval');
    renderer = await OfficeRenderer.create(pixi, {
      canvas,
      width: camera.physicalWidth,
      height: camera.physicalHeight,
      layout,
    });
  } catch (error) {
    if (error instanceof WebGlUnavailableError)
      throw new OfficeError('webgl-unavailable', error.message, { cause: error });
    throw new OfficeError('init-failed', 'office-engine: initialization failed', { cause: error });
  }

  try {
    return wire();
  } catch (error) {
    renderer.destroy();
    throw new OfficeError('init-failed', 'office-engine: initialization failed', { cause: error });
  }

  function wire(): Office {
    let reducedMotion = options.reducedMotion ?? prefersReducedMotion();
    const sim: Simulation = createSimulation({ layout, random, reducedMotion });
    const soundSettings = defaultSound(options.sound);
    const audio: AudioEngine =
      options.sound?.enabled === false
        ? createNullAudio(soundSettings)
        : createAudioEngine({
            clock,
            random,
            settings: soundSettings,
            autoAlerts: options.sound?.autoAlerts ?? true,
          });
    audio.setSceneActive(true);

    const emitter = new Emitter<OfficeEvents>();
    const stats = new FrameStats(300);
    const stepper = new FixedStepper();
    let destroyed = false;
    let contextLost = false;
    let timeScale = 1;
    let lightingMode: LightingMode = options.lighting ?? 'auto';
    let band: LightingState = resolveBand();
    let bandCheckedAt = Number.NEGATIVE_INFINITY;
    let manualNow = 0;
    let lastFrame: SimFrame | null = null;
    let lastCamera: CameraState | null = null;
    let centerTarget: string | null = null;
    let visibleIds = new Set<string>();
    renderer.setBand(band);

    const nowMs = () => (manual ? manualNow : perfNow());

    function resolveBand(): LightingState {
      if (lightingMode !== 'auto') return lightingAt(lightingMode);
      const minute = det?.minuteOfDay ?? minuteOfDay(clock.now());
      return lightingAt('auto', minute);
    }

    function refreshBand(force: boolean): void {
      const now = nowMs();
      if (!force && now - bandCheckedAt < 1000) return;
      bandCheckedAt = now;
      const next = resolveBand();
      if (next.id !== band.id) {
        band = next;
        renderer.setBand(band);
      }
    }

    // ----------------------------------------------------------------------------------- frame

    const listener = {
      center: { x: 0, y: 0 },
      isVisible: (agentId: string) => visibleIds.has(agentId),
    };

    function simulate(dtMs: number): void {
      const events = sim.step(dtMs);
      const c = screenToIso(camera.center.x, camera.center.y);
      listener.center = { x: c.x, y: c.y };
      audio.handle(events, listener);
      audio.tick();
      for (const e of events) forward(e);
    }

    function forward(e: SimEvent): void {
      if (e.type === 'arrived') emitter.emit('arrived', { agentId: e.agentId });
      else if (e.type === 'left') emitter.emit('left', { agentId: e.agentId });
      else if (e.type === 'delivered')
        emitter.emit('delivered', { agentId: e.agentId, toId: e.toId, deliveryId: e.deliveryId });
    }

    function artOf(agentId: string): Point | null {
      const p = sim.positionOf(agentId);
      if (!p) return null;
      const s = isoToScreen(p.x, p.y);
      return { x: Math.round(s.x), y: Math.round(s.y) };
    }

    function frameView(): FrameView {
      const o = camera.origin();
      return {
        zoom: camera.zoom,
        originX: o.x,
        originY: o.y,
        width: camera.physicalWidth,
        height: camera.physicalHeight,
        uiScale: Math.max(2, camera.zoom),
        free: camera.freeRect(),
      };
    }

    function emitCamera(): void {
      const s = camera.state();
      if (sameCameraState(lastCamera, s)) return;
      lastCamera = s;
      emitter.emit('camera', s);
    }

    function draw(): void {
      if ((window.devicePixelRatio || 1) !== camera.devicePixelRatio) measure();
      refreshBand(false);
      if (centerTarget !== null) {
        const t = artOf(centerTarget);
        if (t && camera.animating) camera.retarget(t);
        if (!camera.animating) centerTarget = null;
      }
      const follow = camera.following;
      camera.tick(nowMs(), follow === null ? null : artOf(follow));
      const frame = sim.frame({ zoom: camera.zoom, showNames });
      lastFrame = frame;
      if (!contextLost) renderer.draw(frame, frameView());
      const ids = new Set<string>();
      for (const d of renderer.drawn()) ids.add(d.id);
      visibleIds = ids;
      emitCamera();
    }

    function onTick(dt: number): void {
      if (destroyed) return;
      const start = perfNow();
      simulate(dt * timeScale);
      draw();
      const cpu = perfNow() - start;
      stats.record(start, cpu);
      hooks.onFrame?.(start, cpu);
    }

    const ticker = new Ticker(hooks.scheduler ?? rafScheduler, onTick);
    if (!manual) ticker.start();

    // ----------------------------------------------------------------------------------- selection & boxes

    function toCss(r: Rect): ScreenBox {
      const k = camera.devicePixelRatio;
      return { x: r.x / k, y: r.y / k, width: r.width / k, height: r.height / k };
    }

    function screenBox(agentId: string): ScreenBox | null {
      const d = renderer.drawn().find((x) => x.id === agentId);
      if (!d) return null;
      const b = d.box;
      const onScreen =
        b.x < camera.physicalWidth &&
        b.y < camera.physicalHeight &&
        b.x + b.width > 0 &&
        b.y + b.height > 0;
      return onScreen ? toCss(b) : null;
    }

    /** Front-most AWAKE agent under the point (API 1.2.0: sleepers are not interactive). */
    function pickAgent(cssX: number, cssY: number): string | null {
      const k = camera.devicePixelRatio;
      return hitTest(renderer.drawn(), cssX * k, cssY * k, HIT_MARGIN_ART * camera.zoom, true);
    }

    /** The whole pointer rule at a point (hover target, sleeper flag, cursor). */
    function pointerAt(cssX: number, cssY: number) {
      const k = camera.devicePixelRatio;
      return pointerTarget(
        renderer.drawn(),
        cssX * k,
        cssY * k,
        HIT_MARGIN_ART * camera.zoom,
        pickBoard(cssX, cssY),
      );
    }

    function pickBoard(cssX: number, cssY: number): boolean {
      const b = renderer.boardBox();
      const k = camera.devicePixelRatio;
      return b !== null && contains(b, cssX * k, cssY * k);
    }

    function doSelect(agentId: string | null, source: SelectSource): void {
      sim.select(agentId);
      emitter.emit('select', { agentId: sim.getSelection(), source });
    }

    let hoverId: string | null = null;
    let cursor = '';
    function pointerHover(agentId: string | null, asleep = false): void {
      if (agentId === hoverId) return;
      hoverId = agentId;
      sim.hover(agentId, 'pointer');
      emitter.emit('hover', {
        agentId,
        box: agentId === null ? null : screenBox(agentId),
        asleep: agentId !== null && asleep,
      });
    }
    function setCursor(next: 'pointer' | 'default'): void {
      const value = next === 'pointer' ? 'pointer' : '';
      if (value === cursor) return;
      cursor = value;
      canvas.style.cursor = value;
    }

    // ----------------------------------------------------------------------------------- input

    const cleanups: (() => void)[] = [];
    const listen = <K extends keyof CanvasEvents>(
      el: HTMLCanvasElement,
      type: K,
      fn: (e: CanvasEvents[K]) => void,
      opts?: AddEventListenerOptions,
    ) => {
      const handler = fn as EventListener;
      el.addEventListener(type, handler, opts);
      cleanups.push(() => {
        el.removeEventListener(type, handler, opts);
      });
    };

    if (options.interactive !== false) {
      canvas.style.touchAction = 'none';
      let press: {
        id: number;
        button: number;
        x: number;
        y: number;
        lastX: number;
        lastY: number;
        agent: string | null;
        panning: boolean;
      } | null = null;
      const local = (e: MouseEvent) => {
        const r = canvas.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top };
      };
      listen(canvas, 'pointerdown', (e) => {
        if (destroyed || (e.button !== 0 && e.button !== 1)) return;
        const p = local(e);
        const agent = e.button === 0 ? pickAgent(p.x, p.y) : null;
        press = {
          id: e.pointerId,
          button: e.button,
          x: p.x,
          y: p.y,
          lastX: p.x,
          lastY: p.y,
          agent,
          panning: e.button === 1,
        };
        if (e.button === 1) e.preventDefault();
        try {
          canvas.setPointerCapture(e.pointerId);
        } catch {
          // capture is best effort
        }
      });
      listen(canvas, 'pointermove', (e) => {
        if (destroyed) return;
        const p = local(e);
        if (press?.id === e.pointerId) {
          const moved = Math.hypot(p.x - press.x, p.y - press.y);
          if (!press.panning && press.agent === null && moved > DRAG_THRESHOLD_CSS)
            press.panning = true;
          if (press.panning) {
            camera.panBy(p.x - press.lastX, p.y - press.lastY);
            emitCamera();
          }
          press.lastX = p.x;
          press.lastY = p.y;
          return;
        }
        const t = pointerAt(p.x, p.y);
        pointerHover(t.hover, t.hoverAsleep);
        setCursor(t.cursor);
      });
      const end = (e: PointerEvent, cancelled: boolean) => {
        const pr = press;
        if (pr?.id !== e.pointerId) return;
        press = null;
        try {
          canvas.releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        if (cancelled || destroyed || pr.panning || pr.button !== 0) return;
        const p = local(e);
        const agent = pickAgent(p.x, p.y);
        if (agent !== null) doSelect(agent, 'pointer');
        else if (pickBoard(p.x, p.y)) emitter.emit('board', {});
        else doSelect(null, 'pointer');
      };
      listen(canvas, 'pointerup', (e) => {
        end(e, false);
      });
      listen(canvas, 'pointercancel', (e) => {
        end(e, true);
      });
      listen(canvas, 'pointerleave', () => {
        if (!press) {
          pointerHover(null);
          setCursor('default');
        }
      });
      listen(canvas, 'dblclick', (e) => {
        if (destroyed) return;
        const p = local(e);
        const agent = pickAgent(p.x, p.y);
        if (agent !== null) emitter.emit('activate', { agentId: agent });
      });
      let wheelAcc = 0;
      listen(
        canvas,
        'wheel',
        (e) => {
          if (destroyed) return;
          e.preventDefault();
          if (e.shiftKey) {
            const d = e.deltaX !== 0 ? e.deltaX : e.deltaY;
            camera.panBy(-d * (e.deltaMode === 1 ? 16 : 1), 0);
            emitCamera();
            return;
          }
          const p = local(e);
          let steps = 0;
          if (e.deltaMode !== 0) steps = -Math.sign(e.deltaY);
          else {
            wheelAcc += e.deltaY;
            if (Math.abs(wheelAcc) >= WHEEL_STEP_PX) {
              steps = -Math.sign(wheelAcc);
              wheelAcc = 0;
            }
          }
          if (steps !== 0) {
            camera.zoomBy(steps, p);
            emitCamera();
          }
        },
        { passive: false },
      );
      listen(canvas, 'auxclick', (e) => {
        if (e.button === 1) e.preventDefault();
      });
    }

    // Context loss: PixiJS re-creates its GL objects and re-uploads every texture from the CPU copies.
    listen(canvas, 'webglcontextlost', () => {
      contextLost = true;
      emitter.emit('context', { state: 'lost' });
    });
    listen(canvas, 'webglcontextrestored', () => {
      contextLost = false;
      emitter.emit('context', { state: 'restored' });
    });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        if (destroyed) return;
        if (measure()) emitCamera();
      });
      observer.observe(target);
    }

    let mediaQuery: MediaQueryList | null = null;
    let reducedPinned = options.reducedMotion !== undefined;
    const onMedia = (e: MediaQueryListEvent) => {
      if (reducedPinned) return;
      reducedMotion = e.matches;
      sim.setReducedMotion(reducedMotion);
    };
    if (!reducedPinned) {
      try {
        mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
        mediaQuery.addEventListener('change', onMedia);
      } catch {
        mediaQuery = null;
      }
    }

    // ----------------------------------------------------------------------------------- API

    const alive = () => {
      if (destroyed) throw new OfficeError('destroyed', 'office-engine: the office was destroyed');
    };

    const office: Office = {
      update(state: SceneState, opts?: UpdateOptions) {
        if (destroyed) return;
        sim.update(state, opts);
      },
      on(type, fn) {
        alive();
        return emitter.on(type, fn);
      },
      camera: {
        get() {
          alive();
          return camera.state();
        },
        setZoom(zoom, anchor) {
          alive();
          camera.setZoom(zoom, anchor);
          emitCamera();
        },
        zoomBy(delta, anchor) {
          alive();
          camera.zoomBy(delta, anchor);
          emitCamera();
        },
        resetZoom() {
          alive();
          camera.resetZoom();
          emitCamera();
        },
        panBy(dx, dy) {
          alive();
          camera.panBy(dx, dy);
          emitCamera();
        },
        centerOn(agentId) {
          alive();
          const t = artOf(agentId);
          if (!t) return;
          const duration = reducedMotion ? 0 : durationMs['motion.duration.slow'];
          camera.centerOnArt(t, nowMs(), duration, easingTokens['motion.easing.move']);
          centerTarget = duration > 0 ? agentId : null;
          emitCamera();
        },
        follow(agentId) {
          alive();
          camera.follow(agentId);
          if (agentId !== null) this.centerOn(agentId);
          emitCamera();
        },
        fitAll() {
          alive();
          camera.fitAll();
          emitCamera();
        },
        ensureVisible(agentId) {
          alive();
          const d = renderer.drawn().find((x) => x.id === agentId);
          if (d) camera.ensureVisibleBox(d.box);
          else {
            const t = artOf(agentId);
            if (!t) return;
            const p = camera.artToPhysical(t.x, t.y);
            camera.ensureVisibleBox({
              x: p.x - 12 * camera.zoom,
              y: p.y - 40 * camera.zoom,
              width: 24 * camera.zoom,
              height: 40 * camera.zoom,
            });
          }
          emitCamera();
        },
      },
      sound: {
        unlock() {
          alive();
          return audio.unlock();
        },
        get() {
          alive();
          return audio.get();
        },
        setMuted(muted) {
          alive();
          audio.setMuted(muted);
        },
        setVolume(volume) {
          alive();
          audio.setVolume(volume);
        },
        setBusEnabled(bus, enabled) {
          alive();
          audio.setBusEnabled(bus, enabled);
        },
        play(id, opts) {
          alive();
          audio.play(id, opts);
        },
        silenceNeedsYou(key) {
          alive();
          audio.silenceNeedsYou(key);
        },
      },
      select(agentId) {
        alive();
        doSelect(agentId, 'api');
      },
      getSelection() {
        alive();
        return sim.getSelection();
      },
      hover(agentId) {
        alive();
        hoverId = agentId;
        sim.hover(agentId, 'api');
      },
      focusNext(step) {
        alive();
        const id = sim.nextInOrder(step);
        if (id !== null) doSelect(id, 'keyboard');
        return id;
      },
      focusToward(direction) {
        alive();
        const id = sim.nearestToward(direction, (x, y) => camera.worldToCss(x, y));
        if (id !== null) doSelect(id, 'keyboard');
        return id;
      },
      getAgentScreenBox(agentId) {
        alive();
        return screenBox(agentId);
      },
      setLighting(mode) {
        alive();
        lightingMode = mode;
        refreshBand(true);
      },
      setReducedMotion(reduced) {
        alive();
        reducedPinned = true;
        reducedMotion = reduced;
        sim.setReducedMotion(reduced);
      },
      setAnimationsPaused(paused) {
        alive();
        sim.setAnimationsPaused(paused);
      },
      setWindowFocused(focused) {
        alive();
        ticker.setMaxFps(focused ? 0 : UNFOCUSED_MAX_FPS);
        audio.setWindowFocused(focused);
      },
      setTimeScale(scale) {
        alive();
        const k = Number.isFinite(scale)
          ? Math.max(MIN_TIME_SCALE, Math.min(MAX_TIME_SCALE, scale))
          : 1;
        timeScale = k;
        audio.setTimeScale(k);
      },
      setInsets(insets: Insets) {
        alive();
        camera.setInsets(insets);
        emitCamera();
      },
      setShowNames(show: boolean) {
        alive();
        showNames = show;
      },
      resize() {
        alive();
        if (measure()) emitCamera();
      },
      advance(ms) {
        alive();
        const n = stepper.steps(ms);
        for (let i = 0; i < n; i++) {
          manualNow += FIXED_STEP_MS;
          simulate(FIXED_STEP_MS * timeScale);
        }
      },
      renderNow() {
        alive();
        const start = perfNow();
        draw();
        const cpu = perfNow() - start;
        stats.record(start, cpu);
        hooks.onFrame?.(start, cpu);
      },
      readPixels(): Promise<PixelSnapshot> {
        alive();
        if (lastFrame === null) draw();
        return Promise.resolve(renderer.readPixels());
      },
      getStats(): OfficeStats {
        alive();
        const r = renderer.stats();
        return {
          fps: stats.fps(perfNow()),
          frameMs: stats.frameMs(),
          agents: lastFrame?.actors.length ?? 0,
          visibleSprites: r.visibleSprites,
          drawCalls: r.drawCalls,
          textures: r.textures,
        };
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        ticker.stop();
        for (const c of cleanups) c();
        cleanups.length = 0;
        observer?.disconnect();
        mediaQuery?.removeEventListener('change', onMedia);
        emitter.clear();
        try {
          audio.destroy();
        } finally {
          renderer.destroy();
        }
      },
    };
    internals.set(office, { renderer, camera, sim });
    return office;
  }
}

/** Internal access for the demo pages (bench, visual) and tests. Not exported by the package. */
export interface OfficeInternals {
  readonly renderer: OfficeRenderer;
  readonly camera: Camera;
  readonly sim: Simulation;
}

const internals = new WeakMap<Office, OfficeInternals>();

export function officeInternals(office: Office): OfficeInternals | undefined {
  return internals.get(office);
}

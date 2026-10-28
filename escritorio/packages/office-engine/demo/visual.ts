// Deterministic visual test page (test/visual/run.ts drives it in Electron).
//   1. The renderer alone (no simulation) draws the design previews' plan (test/visual/plan.ts) in the 4 bands,
//      aligned on the world origin of composeScene, and keeps the pixels for the comparison with the PNGs.
//   2. Determinism: two draws of the same frame, and two offices with the same seed and the same
//      update/advance (createOffice in deterministic mode with the manual ticker) must give the same pixels.
//   3. WebGL context loss: lose and restore the context, draw again, same pixels.
// Result: window.__visual = { done, error?, width, height, bands, shot(name) → base64 RGBA, checks }.

import { recipeFor, TEAM_AGENTS } from '@escritorio/brand-assets/pixel';

import type { PixelSnapshot, SceneAgent, SceneState } from '../src/api.ts';
import { createOfficeWith } from '../src/office.ts';
import { OfficeRenderer, type FrameView, type UiDebug } from '../src/render/renderer.ts';
import { previewGeometry, VISUAL_BANDS, visualFrame } from '../test/visual/plan.ts';

interface VisualCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

interface VisualResult {
  done: boolean;
  error?: string;
  width: number;
  height: number;
  bands: string[];
  ui: Record<string, UiDebug>;
  checks: VisualCheck[];
  shot: (name: string) => string;
  stats: Record<string, unknown>;
}

declare global {
  interface Window {
    __visual?: VisualResult;
  }
}

const status = document.getElementById('status');
const say = (t: string) => {
  if (status) status.textContent = t;
};

function fnv(data: Uint8ClampedArray): string {
  let h = 0x811c9dc5;
  for (const b of data) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function base64(data: Uint8ClampedArray): string {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < data.length; i += chunk)
    s += String.fromCharCode(...data.subarray(i, Math.min(data.length, i + chunk)));
  return btoa(s);
}

function waitFor(target: EventTarget, type: string, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const t = setTimeout(() => {
      resolve(false);
    }, ms);
    target.addEventListener(
      type,
      () => {
        clearTimeout(t);
        resolve(true);
      },
      { once: true },
    );
  });
}

function teamScene(): SceneState {
  const agents: SceneAgent[] = TEAM_AGENTS.map((name, i) => {
    const r = recipeFor(name);
    return {
      id: name === 'techlead' ? 'main' : name,
      name,
      role: r.role,
      area: r.area,
      presence: 'present',
      activity: i % 5 === 0 ? 'read' : i % 7 === 0 ? 'think' : 'type',
      status: 'working',
      balloon:
        i % 6 === 0 ? { kind: 'speech', text: `Tarefa ${String(i)}`, status: 'working' } : null,
    };
  });
  return { agents, board: { lines: ['Onda 1/3', '• Motor', '• Sons'] } };
}

async function officeHash(
  seed: number,
  reuse?: HTMLCanvasElement,
): Promise<{ a: string; b: string; canvas: HTMLCanvasElement }> {
  const holder = document.createElement('div');
  holder.style.cssText = 'position:absolute;left:0;top:0;width:960px;height:540px;';
  const canvas = reuse ?? document.createElement('canvas');
  holder.append(canvas);
  document.body.append(holder);
  const office = await createOfficeWith(
    canvas,
    {
      deterministic: { seed, minuteOfDay: 21 * 60, manualTicker: true },
      clock: { now: () => 1_792_000_000_000 },
      sound: { enabled: false },
      zoom: 1,
      interactive: false,
      reducedMotion: false,
    },
    {},
  );
  try {
    office.update(teamScene(), { instant: true });
    office.advance(1500);
    office.renderNow();
    const a = fnv((await office.readPixels()).data);
    office.renderNow();
    const b = fnv((await office.readPixels()).data);
    return { a, b, canvas };
  } finally {
    office.destroy();
    holder.remove();
  }
}

async function run(): Promise<void> {
  const geo = previewGeometry();
  const shots = new Map<string, PixelSnapshot>();
  const result: VisualResult = {
    done: false,
    width: geo.width,
    height: geo.height,
    bands: VISUAL_BANDS.map((b) => b.name),
    ui: {},
    checks: [],
    shot: (name) => {
      const s = shots.get(name);
      return s ? base64(s.data) : '';
    },
    stats: {},
  };
  window.__visual = result;

  const stage = document.getElementById('stage') ?? document.body;
  const canvas = document.createElement('canvas');
  canvas.style.width = `${String(geo.width / 2)}px`;
  canvas.style.height = `${String(geo.height / 2)}px`;
  stage.append(canvas);
  const pixi = await import('pixi.js');
  const renderer = await OfficeRenderer.create(pixi, {
    canvas,
    width: geo.width,
    height: geo.height,
  });
  const view: FrameView = {
    zoom: 2,
    originX: geo.originX,
    originY: geo.originY,
    width: geo.width,
    height: geo.height,
    uiScale: 2,
    free: { x: 0, y: 0, width: geo.width, height: geo.height },
  };
  const frame = visualFrame();
  for (const { name, band } of VISUAL_BANDS) {
    say(`Renderizando ${name}…`);
    renderer.setBand(band);
    renderer.draw(frame, view);
    shots.set(name, renderer.readPixels());
    result.ui[name] = renderer.uiDebug();
  }
  result.stats = { ...renderer.stats() };

  // Determinism of the renderer: same frame twice → same pixels.
  {
    const band = VISUAL_BANDS[0];
    if (band) renderer.setBand(band.band);
    renderer.draw(frame, view);
    const h1 = fnv(renderer.readPixels().data);
    renderer.draw(frame, view);
    const h2 = fnv(renderer.readPixels().data);
    const ref = shots.get('night');
    const h0 = ref ? fnv(ref.data) : '';
    result.checks.push({
      name: 'renderer: same frame twice → same pixels',
      ok: h1 === h2 && h1 === h0,
      detail: `${h0} ${h1} ${h2}`,
    });
  }

  // WebGL context loss and restore: textures come back from the CPU copies.
  {
    const ext = renderer.gl.getExtension('WEBGL_lose_context');
    if (ext) {
      say('Perdendo o contexto WebGL…');
      const before = fnv(renderer.readPixels().data);
      const lost = waitFor(canvas, 'webglcontextlost', 3000);
      ext.loseContext();
      await lost;
      // Let the lost event finish dispatching before asking for the context back.
      await new Promise((r) => setTimeout(r, 50));
      const restored = waitFor(canvas, 'webglcontextrestored', 5000);
      ext.restoreContext();
      const ok = await restored;
      await new Promise((r) => setTimeout(r, 50));
      renderer.draw(frame, view);
      const after = fnv(renderer.readPixels().data);
      result.checks.push({
        name: 'context lost → restored → same pixels',
        ok: ok && before === after,
        detail: `restored=${String(ok)} ${before} ${after}`,
      });
    } else {
      result.checks.push({
        name: 'context lost → restored → same pixels',
        ok: true,
        detail: 'WEBGL_lose_context unavailable: skipped',
      });
    }
  }

  // Determinism of createOffice: same seed + same update/advance → same pixels.
  try {
    say('createOffice determinístico…');
    const one = await officeHash(42);
    const two = await officeHash(42);
    result.checks.push({
      name: 'createOffice: renderNow twice → same pixels',
      ok: one.a === one.b,
      detail: `${one.a} ${one.b}`,
    });
    result.checks.push({
      name: 'createOffice: same seed and inputs → same pixels',
      ok: one.a === two.a,
      detail: `${one.a} ${two.a}`,
    });
    // React StrictMode: create → destroy → create again on the same <canvas>.
    const again = await officeHash(42, two.canvas);
    result.checks.push({
      name: 'createOffice → destroy → createOffice on the same canvas',
      ok: again.a === one.a,
      detail: `${one.a} ${again.a}`,
    });
  } catch (error) {
    result.checks.push({
      name: 'createOffice determinism',
      ok: false,
      detail: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    });
  }

  say('Pronto');
  result.done = true;
}

run().catch((error: unknown) => {
  const r = window.__visual;
  const message =
    error instanceof Error
      ? `${error.name}: ${error.message}\n${error.stack ?? ''}`
      : String(error);
  if (r) {
    r.error = message;
    r.done = true;
  } else {
    window.__visual = {
      done: true,
      error: message,
      width: 0,
      height: 0,
      bands: [],
      ui: {},
      checks: [],
      shot: () => '',
      stats: {},
    };
  }
  say(`Erro: ${message}`);
});

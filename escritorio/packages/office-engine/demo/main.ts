// Replay page of the office engine: plays the event fixtures (tests/fixtures/events) into `createOffice`.
// Only the public API of the package is used (API.md). The event → SceneState mapping is a demo stand-in
// (./replay/mapping.ts); the app's own mapping lives in apps/web with the reducer of packages/core.
//
// Automation: `window.__demo = { office, load(name), play(), pause(), seek(ms), speed(k), state() }`.
// Text from the fixtures is untrusted: it is only ever put on the page with `textContent`.

import '@escritorio/design-tokens/css/tokens.css';
import './replay/demo.css';

import {
  createOffice,
  exposePerfHook,
  OfficeError,
  type LightingMode,
  type Office,
  type OfficeStats,
  type SceneState,
  type StatusId,
} from '../src/index.ts';

import { ReplayModel, parseJsonl } from './replay/mapping.ts';

// ---------------------------------------------------------------------------------------------- fixtures

interface FixtureInfo {
  readonly label: string;
  /** Lazy: the biggest fixture is 6.5 MB of text. */
  readonly load: () => Promise<{ default: string }>;
}

const FIXTURES = {
  'landing-pequena': {
    label: 'Landing pequena (Café Aurora)',
    load: () => import('../../../tests/fixtures/events/landing-pequena.jsonl?raw'),
  },
  'produto-medio': {
    label: 'Produto médio (Bistrô Ponto)',
    load: () => import('../../../tests/fixtures/events/produto-medio.jsonl?raw'),
  },
  'com-erro-e-correcao': {
    label: 'Com erro e correção (Clínica Patas)',
    load: () => import('../../../tests/fixtures/events/com-erro-e-correcao.jsonl?raw'),
  },
} satisfies Record<string, FixtureInfo>;

type FixtureName = keyof typeof FIXTURES;

const isFixtureName = (name: string): name is FixtureName => Object.hasOwn(FIXTURES, name);

const STATUS_PT: Record<StatusId, string> = {
  working: 'trabalhando',
  thinking: 'pensando',
  idle: 'ocioso',
  paused: 'em pausa',
  stopped: 'parado',
  error: 'com erro',
  delivered: 'entregou',
  'needs-you': 'precisa de você',
};

const MIN_SPEED = 0.5;
const MAX_SPEED = 16;
/** A long frame (hidden tab) never skips more than this much real time. */
const MAX_FRAME_MS = 250;

// ------------------------------------------------------------------------------------------------- the DOM

function find<T extends HTMLElement>(id: string, type: new () => T): T {
  const node = document.getElementById(id);
  if (!(node instanceof type)) throw new Error(`#${id} is missing from index.html`);
  return node;
}

const dom = {
  stage: find('stage', HTMLElement),
  canvas: find('office', HTMLCanvasElement),
  alert: find('alert', HTMLElement),
  fixture: find('fixture', HTMLSelectElement),
  play: find('play', HTMLButtonElement),
  restart: find('restart', HTMLButtonElement),
  speed: find('speed', HTMLSelectElement),
  lighting: find('lighting', HTMLSelectElement),
  mute: find('mute', HTMLButtonElement),
  volume: find('volume', HTMLInputElement),
  sceneSounds: find('scene-sounds', HTMLInputElement),
  ambient: find('ambient', HTMLInputElement),
  reduced: find('reduced', HTMLInputElement),
  freeze: find('freeze', HTMLInputElement),
  progress: find('progress', HTMLInputElement),
  time: find('time', HTMLElement),
  stats: find('stats', HTMLElement),
  selected: find('selected', HTMLElement),
  board: find('board', HTMLElement),
};

// ------------------------------------------------------------------------------------------------- state

let office: Office | null = null;
let model: ReplayModel | null = null;
let fixtureName: FixtureName = 'landing-pequena';
let playing = false;
let speed = 1;
let scene: SceneState = { agents: [] };
let loadToken = 0;
let lastError: string | null = null;
let seeking = false;

const formatTime = (ms: number): string => {
  const total = Math.floor(ms / 1000);
  return `${String(Math.floor(total / 60))}:${String(total % 60).padStart(2, '0')}`;
};

function showAlert(text: string | null): void {
  lastError = text;
  dom.alert.hidden = text === null;
  dom.alert.textContent = text ?? '';
}

/** Gives the scene to the engine: animated while playing, in one jump on seek, load and restart. */
function push(next: SceneState, instant: boolean): void {
  scene = next;
  if (instant) office?.update(next, { instant: true });
  else office?.update(next);
  dom.board.textContent = next.board?.lines.join(' · ') ?? '';
}

function updateTransport(): void {
  const ready = model !== null;
  dom.play.disabled = !ready;
  dom.restart.disabled = !ready;
  dom.progress.disabled = !ready;
  dom.play.textContent = playing ? 'Pausar' : 'Tocar';
  const duration = model?.durationMs ?? 0;
  const position = model?.positionMs ?? 0;
  if (!seeking)
    dom.progress.value = duration > 0 ? String(Math.round((position / duration) * 1000)) : '0';
  dom.time.textContent = `${formatTime(position)} / ${formatTime(duration)}`;
}

function setPlaying(next: boolean): void {
  if (next && model && model.positionMs >= model.durationMs) restart(false);
  playing = next && model !== null;
  updateTransport();
}

function restart(play: boolean): void {
  if (!model) return;
  model.reset();
  push(model.seek(0), true);
  playing = play;
  updateTransport();
}

function seek(ms: number): void {
  if (!model) return;
  push(model.seek(ms), true);
  updateTransport();
}

function setSpeed(value: number): void {
  speed = Math.min(MAX_SPEED, Math.max(MIN_SPEED, value));
  office?.setTimeScale(speed);
  const label = String(speed);
  if ([...dom.speed.options].some((o) => o.value === label)) dom.speed.value = label;
}

async function load(name: string): Promise<void> {
  if (!isFixtureName(name)) throw new Error(`unknown fixture "${name}"`);
  const token = ++loadToken;
  fixtureName = name;
  dom.fixture.value = name;
  playing = false;
  model = null;
  updateTransport();
  dom.time.textContent = 'carregando…';
  try {
    const raw = (await FIXTURES[name].load()).default;
    if (token !== loadToken) return;
    const { events, skipped } = parseJsonl(raw);
    if (skipped > 0)
      showAlert(`${String(skipped)} linhas da fixture foram ignoradas por não serem eventos.`);
    else if (office || lastError === null) showAlert(null);
    model = new ReplayModel(events);
    push(model.seek(0), true);
  } catch (error) {
    showAlert(`Não foi possível carregar a fixture: ${errorText(error)}`);
  }
  updateTransport();
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

// ----------------------------------------------------------------------------------------------- frame loop

let lastFrame = performance.now();

function frame(now: number): void {
  const dt = Math.min(now - lastFrame, MAX_FRAME_MS);
  lastFrame = now;
  if (playing && model) {
    const before = model.applied;
    const next = model.advance(dt * speed);
    if (model.applied !== before) push(next, false);
    if (model.positionMs >= model.durationMs) playing = false;
    updateTransport();
  }
  requestAnimationFrame(frame);
}

function updateStats(): void {
  let stats: OfficeStats | null = null;
  try {
    stats = office?.getStats() ?? null;
  } catch {
    stats = null;
  }
  const present = scene.agents.filter((a) => a.presence === 'present').length;
  const fps = stats ? stats.fps.toFixed(0) : '–';
  const drawn = stats ? String(stats.agents) : '–';
  dom.stats.textContent = `fps: ${fps} · agentes na cena: ${drawn} · presentes no estado: ${String(present)}/${String(scene.agents.length)}`;
}

function describeSelection(agentId: string | null): void {
  const agent = agentId === null ? undefined : scene.agents.find((a) => a.id === agentId);
  if (!agent) {
    dom.selected.textContent = 'Nenhum agente selecionado';
    return;
  }
  const instance = (agent.instance ?? 1) > 1 ? ` ·${String(agent.instance)}` : '';
  dom.selected.textContent = `${agent.name}${instance} (${agent.role}): ${STATUS_PT[agent.status]}`;
}

// ------------------------------------------------------------------------------------------------- controls

dom.fixture.replaceChildren(
  ...Object.entries(FIXTURES).map(([name, info]) => {
    const option = document.createElement('option');
    option.value = name;
    option.textContent = info.label;
    return option;
  }),
);

dom.fixture.addEventListener('change', () => {
  void load(dom.fixture.value);
});
dom.play.addEventListener('click', () => {
  setPlaying(!playing);
});
dom.restart.addEventListener('click', () => {
  restart(true);
});
dom.speed.addEventListener('change', () => {
  setSpeed(Number(dom.speed.value));
});
dom.progress.addEventListener('pointerdown', () => {
  seeking = true;
});
dom.progress.addEventListener('input', () => {
  if (model) seek((Number(dom.progress.value) / 1000) * model.durationMs);
});
dom.progress.addEventListener('change', () => {
  seeking = false;
  updateTransport();
});

const isLighting = (value: string): value is LightingMode =>
  value === 'auto' || value === 'day' || value === 'night';

dom.lighting.addEventListener('change', () => {
  if (isLighting(dom.lighting.value)) office?.setLighting(dom.lighting.value);
});

function toggleMute(): void {
  if (!office) return;
  const muted = !office.sound.get().muted;
  office.sound.setMuted(muted);
  dom.mute.setAttribute('aria-pressed', String(muted));
}
dom.mute.addEventListener('click', toggleMute);
dom.volume.addEventListener('input', () => {
  office?.sound.setVolume(Number(dom.volume.value) / 100);
});
dom.sceneSounds.addEventListener('change', () => {
  office?.sound.setBusEnabled('cena', dom.sceneSounds.checked);
});
dom.ambient.addEventListener('change', () => {
  office?.sound.setBusEnabled('ambiente', dom.ambient.checked);
});
dom.reduced.addEventListener('change', () => {
  office?.setReducedMotion(dom.reduced.checked);
});
dom.freeze.addEventListener('change', () => {
  office?.setAnimationsPaused(dom.freeze.checked);
});

// The first gesture unlocks the audio (Chromium autoplay rule); the engine is silent until then.
function unlockAudio(): void {
  if (!office) return;
  void office.sound.unlock();
  document.removeEventListener('pointerdown', unlockAudio, { capture: true });
  document.removeEventListener('keydown', unlockAudio, { capture: true });
}
document.addEventListener('pointerdown', unlockAudio, { capture: true });
document.addEventListener('keydown', unlockAudio, { capture: true });

window.addEventListener('blur', () => {
  office?.setWindowFocused(false);
});
window.addEventListener('focus', () => {
  office?.setWindowFocused(true);
});
document.addEventListener('visibilitychange', () => {
  office?.setWindowFocused(!document.hidden && document.hasFocus());
});
window.addEventListener('pagehide', () => {
  office?.destroy();
});

// Keyboard of the scene container (API.md section 5). Tab leaves the container when the engine has no next agent.
dom.stage.addEventListener('keydown', (event) => {
  const o = office;
  if (!o || event.altKey || event.ctrlKey || event.metaKey) return;
  const zoom = o.camera.get().zoom;
  const arrow = {
    ArrowUp: { dir: 'up', dx: 0, dy: -1 },
    ArrowDown: { dir: 'down', dx: 0, dy: 1 },
    ArrowLeft: { dir: 'left', dx: -1, dy: 0 },
    ArrowRight: { dir: 'right', dx: 1, dy: 0 },
  } as const;
  switch (event.key) {
    case 'Tab': {
      const id = o.focusNext(event.shiftKey ? -1 : 1);
      if (id !== null) event.preventDefault();
      return;
    }
    case 'ArrowUp':
    case 'ArrowDown':
    case 'ArrowLeft':
    case 'ArrowRight': {
      const a = arrow[event.key];
      if (event.shiftKey) o.camera.panBy(a.dx * 64 * zoom, a.dy * 64 * zoom);
      else o.focusToward(a.dir);
      break;
    }
    case '+':
    case '=':
      o.camera.zoomBy(1);
      break;
    case '-':
      o.camera.zoomBy(-1);
      break;
    case '0':
      o.camera.resetZoom();
      break;
    case 'Home':
      o.camera.fitAll();
      break;
    case 'f':
    case 'F':
      o.camera.follow(o.getSelection());
      break;
    case 'Enter':
      describeSelection(o.getSelection());
      break;
    case 'Escape':
      o.select(null);
      break;
    case 'm':
    case 'M':
      toggleMute();
      break;
    default:
      return;
  }
  event.preventDefault();
});

// ------------------------------------------------------------------------------------------- automation API

export interface DemoState {
  readonly fixture: FixtureName;
  readonly loaded: boolean;
  readonly playing: boolean;
  readonly speed: number;
  readonly positionMs: number;
  readonly durationMs: number;
  readonly scene: SceneState;
  readonly stats: OfficeStats | null;
  readonly error: string | null;
}

export interface DemoApi {
  readonly office: Office | null;
  load(name: string): Promise<void>;
  play(): void;
  pause(): void;
  seek(ms: number): void;
  speed(k: number): void;
  state(): DemoState;
}

declare global {
  interface Window {
    __demo?: DemoApi;
  }
}

window.__demo = {
  get office() {
    return office;
  },
  load,
  play: () => {
    setPlaying(true);
  },
  pause: () => {
    setPlaying(false);
  },
  seek,
  speed: setSpeed,
  state: () => ({
    fixture: fixtureName,
    loaded: model !== null,
    playing,
    speed,
    positionMs: model?.positionMs ?? 0,
    durationMs: model?.durationMs ?? 0,
    scene,
    stats: office?.getStats() ?? null,
    error: lastError,
  }),
};

// ------------------------------------------------------------------------------------------------- start

async function start(): Promise<void> {
  void load(fixtureName);
  try {
    office = await createOffice(dom.canvas, { resizeTo: dom.stage, lighting: 'auto' });
  } catch (error) {
    // The renderer is built in parallel: until it exists createOffice rejects with init-failed. Say so.
    const reason =
      error instanceof OfficeError
        ? error.code === 'webgl-unavailable'
          ? 'WebGL não está disponível neste navegador.'
          : `${error.code}: ${error.message}`
        : errorText(error);
    showAlert(
      `O escritório não pôde ser desenhado (${reason}). O replay continua calculando a cena.`,
    );
    return;
  }
  const o = office;
  // Dev page: tests/perf hook (request P-8). The agent count follows the replay, so no expected count.
  exposePerfHook(o);
  dom.reduced.checked = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const sound = o.sound.get();
  dom.volume.value = String(Math.round(sound.volume * 100));
  dom.sceneSounds.checked = sound.buses.cena;
  dom.ambient.checked = sound.buses.ambiente;
  o.setTimeScale(speed);
  o.on('select', ({ agentId }) => {
    describeSelection(agentId);
  });
  o.on('activate', ({ agentId }) => {
    o.camera.follow(agentId);
  });
  o.on('context', ({ state }) => {
    showAlert(state === 'lost' ? 'O contexto gráfico foi perdido; recompondo…' : null);
  });
  if (model) o.update(scene, { instant: true });
}

requestAnimationFrame(frame);
setInterval(updateStats, 250);
void start();

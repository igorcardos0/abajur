import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  NOW,
  PROJECT_ID,
  failed,
  ipcState,
  makeAgent,
  makeController,
  makeMarker,
  makeProject,
  makeSession,
  makeTeam,
  must,
  page,
  ready,
  renderScreen,
  resetIpc,
  resetScene,
  sceneState,
  setQuery,
  setViewportWidth,
} from '@/components/shell/test-support';
import { formatClockSeconds } from '@/lib/format';
import { resetPrefsForTests } from '@/lib/prefs';
import type { SceneClock, SceneController, TimelineMarker } from '@/lib/scene/types';
import { seriousViolations } from '@/test/axe';

import {
  GROUP_GAP_PX,
  MARKER_KINDS,
  followPlayhead,
  fullView,
  groupMarkers,
  markerAfter,
  markerBefore,
  replayAction,
  stepSpeed,
  ticks,
  viewAround,
  zoomView,
} from './marker-model';
import { ReplayScreen } from './replay-screen';

const nav = vi.hoisted(() => ({ search: 'id=sess-e' }));
const shell = vi.hoisted(() => ({ openShortcuts: vi.fn() }));

vi.mock('@/lib/ipc', async () => (await import('@/components/shell/test-support')).ipcModuleMock);
vi.mock(
  '@/lib/scene',
  async () => (await import('@/components/shell/test-support')).sceneModuleMock,
);
vi.mock(
  '@/lib/engine/office-canvas',
  async () => (await import('@/components/shell/test-support')).officeCanvasModuleMock,
);
vi.mock(
  '@/components/agent-panel/agent-panel',
  async () => (await import('@/components/shell/test-support')).agentPanelModuleMock,
);
vi.mock('@/components/shell/app-shell', () => ({
  useShellActions: () => ({ openShortcuts: shell.openShortcuts }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.search),
  usePathname: () => '/replay/',
}));

const iso = (ms: number) => new Date(ms).toISOString();
const MIN = 60_000;
const DURATION = 2 * 3_600_000 + 13 * MIN + 20_000; // 02:13:20
const STARTED = new Date(2026, 9, 26, 9, 12, 0).getTime();

const markers: TimelineMarker[] = [
  makeMarker({ id: 'm-spawn', kind: 'spawn', atMs: 10 * MIN, label: 'UI chegou (frontend-ui)' }),
  makeMarker({
    id: 'm-del',
    kind: 'delivered',
    atMs: 50 * MIN,
    label: 'UI entregou ao lead-frontend',
    agentKey: 'frontend-ui',
  }),
  makeMarker({
    id: 'm-err',
    kind: 'error',
    atMs: 60 * MIN,
    label: 'Erro no Bash (backend-api)',
    agentKey: 'backend-api',
  }),
  makeMarker({
    id: 'm-perm',
    kind: 'permission',
    atMs: 70 * MIN,
    label: 'Pedido de permissão (Bash)',
    agentKey: 'lead-backend',
  }),
  makeMarker({
    id: 'm-act',
    kind: 'user-action',
    atMs: 80 * MIN,
    label: 'Você pausou o UI',
    agentKey: 'frontend-ui',
  }),
  makeMarker({
    id: 'm-wave',
    kind: 'wave',
    atMs: 90 * MIN,
    label: 'Onda 2 concluída',
    agentKey: null,
  }),
];

function clock(overrides: Partial<SceneClock> = {}): SceneClock {
  return {
    mode: 'replay',
    playing: false,
    speed: 1,
    positionMs: 40 * MIN + 4_000,
    durationMs: DURATION,
    startedAtMs: STARTED,
    markers,
    play: vi.fn(),
    pause: vi.fn(),
    seek: vi.fn(),
    setSpeed: vi.fn(),
    ...overrides,
  };
}

function setController(
  overrides: Partial<SceneController> = {},
  clockOverrides: Partial<SceneClock> = {},
) {
  sceneState.controller = makeController({ clock: clock(clockOverrides), ...overrides });
}

const ended = makeSession({
  sessionId: 'sess-e',
  status: 'ended',
  title: null,
  projectId: PROJECT_ID,
  startedAt: iso(STARTED),
  lastEventAt: iso(STARTED + DURATION),
});
const live = makeSession({ sessionId: 'sess-l', status: 'active' });

function load(sessions = [ended, live]) {
  setQuery('listSessions', ready(page(sessions)));
  setQuery('listProjects', ready(page([makeProject({ name: 'blog' })])));
  setQuery('getSoundSettings', ready({ muted: false, volume: 0.6 }));
  setQuery('getSessionBoard', ready({ outcome: 'unavailable', reason: 'no_file' }));
}

beforeEach(() => {
  resetIpc();
  resetScene();
  resetPrefsForTests();
  window.localStorage.clear();
  nav.search = 'id=sess-e';
  shell.openShortcuts.mockClear();
  setViewportWidth(1440);
  Element.prototype.setPointerCapture = vi.fn();
  ipcState.connection = {
    ingest: 'live',
    controlServer: 'up',
    hooks: 'installed',
    lastEventAt: null,
  };
  load();
  setController();
});
afterEach(() => {
  vi.useRealTimers();
});

// ----------------------------------------------------------------------------------------------- model

describe('marker model', () => {
  const all = new Set(MARKER_KINDS);
  const view = fullView(10_000); // 10 s over 1000 px: 10 ms per px

  it('groups markers closer than 6 px under one number and keeps the first position', () => {
    const items = [
      makeMarker({ id: 'a', atMs: 1_000 }),
      makeMarker({ id: 'b', atMs: 1_040 }), // 4 px
      makeMarker({ id: 'c', atMs: 1_100 }), // 10 px from the first
      makeMarker({ id: 'd', atMs: 5_000 }),
    ];
    const groups = groupMarkers(items, all, view, 1000);
    expect(GROUP_GAP_PX).toBe(6);
    expect(groups.map((g) => g.items.map((m) => m.id))).toEqual([['a', 'b'], ['c'], ['d']]);
    expect(groups[0]?.ratio).toBeCloseTo(0.1);
  });

  it('hides disabled kinds and markers outside the window', () => {
    const items = [
      makeMarker({ id: 'a', kind: 'error', atMs: 1_000 }),
      makeMarker({ id: 'b', kind: 'spawn', atMs: 2_000 }),
    ];
    expect(groupMarkers(items, new Set(['spawn']), view, 1000).map((g) => g.id)).toEqual(['b']);
    expect(
      groupMarkers(items, all, { startMs: 1_500, endMs: 3_000 }, 1000).map((g) => g.id),
    ).toEqual(['b']);
  });

  it('zooms around an anchor and never leaves the run', () => {
    const zoomed = zoomView(fullView(600_000), 600_000, 0.5, 0.5);
    expect(zoomed).toEqual({ startMs: 150_000, endMs: 450_000 });
    const edge = zoomView(fullView(600_000), 600_000, 0.1, 0);
    expect(edge.startMs).toBe(0);
    const tiny = zoomView({ startMs: 0, endMs: 6_000 }, 600_000, 0.01, 0.5);
    expect(tiny.endMs - tiny.startMs).toBeGreaterThanOrEqual(5_000);
    expect(zoomView(zoomed, 600_000, 100, 0.5)).toEqual(fullView(600_000));
  });

  it('frames a group and follows the playhead', () => {
    const around = viewAround(600_000, 100_000, 101_000);
    expect(around.startMs).toBeLessThanOrEqual(100_000);
    expect(around.endMs).toBeGreaterThanOrEqual(101_000);
    expect(followPlayhead({ startMs: 0, endMs: 100_000 }, 50_000, 600_000)).toEqual({
      startMs: 0,
      endMs: 100_000,
    });
    const paged = followPlayhead({ startMs: 0, endMs: 100_000 }, 300_000, 600_000);
    expect(paged.endMs - paged.startMs).toBe(100_000);
    expect(paged.startMs).toBeLessThanOrEqual(300_000);
    expect(paged.endMs).toBeGreaterThan(300_000);
  });

  it('puts tick labels at least 90 px apart at round offsets', () => {
    const t = ticks(fullView(3_600_000), 900);
    expect(t.length).toBeGreaterThan(1);
    const gaps = t.slice(1).map((tick, i) => (tick.ratio - (t[i]?.ratio ?? 0)) * 900);
    for (const gap of gaps) expect(gap).toBeGreaterThanOrEqual(90);
    expect(ticks(fullView(60_000), 900)[0]?.withSeconds).toBe(true);
  });

  it('finds the previous and next markers with a small tolerance', () => {
    const at = 60 * MIN;
    expect(markerBefore(markers, all, at)?.id).toBe('m-del');
    expect(markerAfter(markers, all, at)?.id).toBe('m-perm');
    expect(markerAfter(markers, all, 95 * MIN)).toBeNull();
    expect(markerBefore(markers, new Set(['spawn']), at)?.id).toBe('m-spawn');
    expect(markerAfter(markers, new Set(['error']), at)).toBeNull();
  });

  it('steps through the speeds and clamps at both ends', () => {
    expect(stepSpeed(1, 1)).toBe(2);
    expect(stepSpeed(1, -1)).toBe(0.5);
    expect(stepSpeed(0.5, -1)).toBe(0.5);
    expect(stepSpeed(16, 1)).toBe(16);
  });

  it('maps the replay keys', () => {
    expect(replayAction(' ', false, 100)).toEqual({ type: 'toggle' });
    expect(replayAction('ArrowRight', false, 100)).toEqual({ type: 'seek-by', deltaMs: 5_000 });
    expect(replayAction('ArrowLeft', true, 100)).toEqual({ type: 'seek-by', deltaMs: -30_000 });
    expect(replayAction('PageUp', false, 100)).toEqual({ type: 'seek-by', deltaMs: 60_000 });
    expect(replayAction('End', false, 100)).toEqual({ type: 'seek-to', positionMs: 100 });
    expect(replayAction('[', false, 100)).toEqual({ type: 'marker', direction: -1 });
    expect(replayAction('.', false, 100)).toEqual({ type: 'speed', direction: 1 });
    expect(replayAction('x', false, 100)).toBeNull();
  });
});

// ------------------------------------------------------------------------------------------ the screen

describe('ReplayScreen layout and routing', () => {
  it('without an id or for a session that is gone: "Esta execução não existe mais"', () => {
    nav.search = '';
    const view = renderScreen(<ReplayScreen />);
    expect(
      screen.getByRole('heading', { level: 2, name: 'Esta execução não existe mais' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Voltar ao histórico' })).toBeInTheDocument();
    view.unmount();
    nav.search = 'id=ghost';
    setQuery('getSession', failed('SESSION_NOT_FOUND'));
    renderScreen(<ReplayScreen />);
    expect(
      screen.getByText('Ela pode ter sido apagada com o histórico do projeto.'),
    ).toBeInTheDocument();
  });

  it('header: back link to the history, project · date, Métricas and the ⋯ menu', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    const user = userEvent.setup({ advanceTimers: () => undefined });
    renderScreen(<ReplayScreen />);
    expect(screen.getByRole('link', { name: 'Histórico' }).getAttribute('href')).toMatch(
      /\/historico\/?$/,
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('blog · ontem, 09:12');
    expect(screen.getByRole('link', { name: 'Métricas' }).getAttribute('href')).toMatch(
      /aba=metricas/,
    );
    await user.click(screen.getByRole('button', { name: 'Mais opções do replay' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Atalhos' }));
    expect(shell.openShortcuts).toHaveBeenCalled();
  });

  it('HUD: Replay seal with the time of the instant instead of the connection; no agent controls offered', () => {
    renderScreen(<ReplayScreen />);
    const hud = screen.getByRole('toolbar', { name: 'Painel da sessão' });
    expect(
      within(hud).getByText(`Replay · ${formatClockSeconds(STARTED + 40 * MIN + 4_000)}`),
    ).toBeInTheDocument();
    expect(within(hud).queryByText('Ao vivo')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Ir para o ao vivo' })).toBeNull();
  });

  it('a live session offers "Ir para o ao vivo"', () => {
    nav.search = 'id=sess-l';
    renderScreen(<ReplayScreen />);
    expect(screen.getByRole('link', { name: 'Ir para o ao vivo' }).getAttribute('href')).toMatch(
      /\/sessao\/?\?id=sess-l$/,
    );
  });

  it('opens the panel read-only (mode replay) when an agent is picked', () => {
    renderScreen(<ReplayScreen />);
    fireEvent.click(screen.getByTestId('canvas-agent-frontend-ui'));
    expect(screen.getByTestId('agent-panel')).toHaveAttribute('data-mode', 'replay');
  });

  it('passes the playback speed to the engine', () => {
    setController({}, { speed: 4 });
    renderScreen(<ReplayScreen />);
    expect(screen.getByTestId('office-canvas')).toHaveAttribute('data-time-scale', '4');
  });

  it('opens at the instant of ?t=', () => {
    nav.search = `id=sess-e&t=${encodeURIComponent(iso(STARTED + 15 * MIN))}`;
    renderScreen(<ReplayScreen />);
    expect(sceneState.controller.clock.seek).toHaveBeenCalledWith(15 * MIN);
  });

  // QA-202: an instant past the first page waits for the rest of the run instead of being clamped to what is loaded.
  it('?t= past what is loaded waits for the rest of the run, then opens at that instant', () => {
    nav.search = `id=sess-e&t=${encodeURIComponent(iso(STARTED + 34 * MIN + 18_000))}`;
    setController({ progress: { loaded: 500, total: null } }, { durationMs: 15 * MIN + 1_000 });
    const view = renderScreen(<ReplayScreen />);
    expect(sceneState.controller.clock.seek).not.toHaveBeenCalled();
    const seek = sceneState.controller.clock.seek;
    setController({ progress: { loaded: 2_000, total: 2_000 } }, { durationMs: DURATION, seek });
    view.rerender(<ReplayScreen />);
    expect(seek).toHaveBeenCalledTimes(1);
    expect(seek).toHaveBeenCalledWith(34 * MIN + 18_000);
  });

  it('?t= inside what is loaded opens at once, even while the rest is still arriving', () => {
    nav.search = `id=sess-e&t=${encodeURIComponent(iso(STARTED + 5 * MIN))}`;
    setController({ progress: { loaded: 500, total: null } }, { durationMs: 15 * MIN });
    renderScreen(<ReplayScreen />);
    expect(sceneState.controller.clock.seek).toHaveBeenCalledWith(5 * MIN);
  });

  it('ignores an invalid ?t=', () => {
    nav.search = 'id=sess-e&t=nonsense';
    renderScreen(<ReplayScreen />);
    expect(sceneState.controller.clock.seek).not.toHaveBeenCalled();
  });
});

describe('ReplayTransport', () => {
  it('is a toolbar with start, markers, play/pause (flipping name), speed and the time', async () => {
    const { container } = renderScreen(<ReplayScreen />);
    const bar = screen.getByRole('toolbar', { name: 'Controles do replay' });
    for (const name of ['Voltar ao início', 'Marcador anterior', 'Tocar', 'Próximo marcador']) {
      expect(within(bar).getByRole('button', { name })).toBeInTheDocument();
    }
    expect(within(bar).getByText('00:40:04 / 02:13:20')).toBeInTheDocument();
    expect(
      within(bar).getByText(formatClockSeconds(STARTED + 40 * MIN + 4_000)),
    ).toBeInTheDocument();
    expect(await seriousViolations(container)).toEqual([]);
  });

  it('the play button says "Pausar" while playing and toggles the clock', () => {
    const { rerender } = renderScreen(<ReplayScreen />);
    fireEvent.click(screen.getByRole('button', { name: 'Tocar' }));
    expect(sceneState.controller.clock.play).toHaveBeenCalled();
    setController({}, { playing: true });
    rerender(<ReplayScreen />);
    fireEvent.click(screen.getByRole('button', { name: 'Pausar' }));
    expect(sceneState.controller.clock.pause).toHaveBeenCalled();
  });

  it('start, previous and next marker', () => {
    renderScreen(<ReplayScreen />);
    fireEvent.click(screen.getByRole('button', { name: 'Voltar ao início' }));
    expect(sceneState.controller.clock.seek).toHaveBeenLastCalledWith(0);
    fireEvent.click(screen.getByRole('button', { name: 'Próximo marcador' }));
    expect(sceneState.controller.clock.seek).toHaveBeenLastCalledWith(50 * MIN);
    expect(sceneState.selectCalls.at(-1)).toBe('frontend-ui');
    fireEvent.click(screen.getByRole('button', { name: 'Marcador anterior' }));
    expect(sceneState.controller.clock.seek).toHaveBeenLastCalledWith(10 * MIN);
  });

  it('speed menu offers 0,5x to 16x and sets the speed', async () => {
    const user = userEvent.setup();
    renderScreen(<ReplayScreen />);
    await user.click(screen.getByRole('button', { name: 'Velocidade: 1×' }));
    const items = (await screen.findAllByRole('menuitemradio')).map((i) => i.textContent);
    expect(items).toEqual(['0,5×', '1×', '2×', '4×', '8×', '16×']);
    await user.click(screen.getByRole('menuitemradio', { name: '4×' }));
    expect(sceneState.controller.clock.setSpeed).toHaveBeenCalledWith(4);
  });

  it('the markers popover has a legend with on/off per type and a list to jump to', async () => {
    const user = userEvent.setup();
    renderScreen(<ReplayScreen />);
    await user.click(screen.getByRole('button', { name: 'Marcadores' }));
    const legend = await screen.findByRole('region', { name: 'Legenda dos marcadores' });
    for (const label of [
      'Entrada de agente',
      'Entrega',
      'Erro',
      'Permissão ou pergunta',
      'Ação sua',
      'Onda',
    ]) {
      expect(within(legend).getByRole('switch', { name: label })).toBeChecked();
    }
    const jump = screen.getByRole('region', { name: 'Ir para…' });
    expect(within(jump).getAllByRole('button')).toHaveLength(6);
    await user.click(within(jump).getByRole('button', { name: /Erro no Bash/ }));
    expect(sceneState.controller.clock.seek).toHaveBeenLastCalledWith(60 * MIN);
    expect(sceneState.selectCalls.at(-1)).toBe('backend-api');
    // turning a type off removes it from the timeline and from the list
    await user.click(within(legend).getByRole('switch', { name: 'Erro' }));
    expect(within(jump).queryByRole('button', { name: /Erro no Bash/ })).toBeNull();
    expect(document.querySelector('[data-markers] [data-marker="error"]')).toBeNull();
  });
});

describe('Timeline', () => {
  const slider = () => screen.getByRole('slider', { name: 'Linha do tempo da execução' });

  it('is a slider in seconds with the time of day and elapsed/total as its value text', async () => {
    const { container } = renderScreen(<ReplayScreen />);
    expect(slider()).toHaveAttribute('aria-valuemin', '0');
    expect(slider()).toHaveAttribute('aria-valuemax', String(Math.round(DURATION / 1000)));
    expect(slider()).toHaveAttribute('aria-valuenow', String(40 * 60 + 4));
    expect(slider().getAttribute('aria-valuetext')).toContain('00:40:04 / 02:13:20');
    expect(await seriousViolations(container)).toEqual([]);
  });

  it('draws one marker per event with its own shape, an accessible name and the played fill below them', () => {
    const { container } = renderScreen(<ReplayScreen />);
    for (const kind of MARKER_KINDS)
      expect(container.querySelector(`[data-marker="${kind}"]`)).not.toBeNull();
    const button = screen.getByRole('button', { name: /Erro no Bash \(backend-api\)/ });
    expect(button.getAttribute('aria-label')).toMatch(/^\d\d:\d\d · Erro no Bash \(backend-api\)$/);
    expect(button).toHaveAttribute('tabindex', '-1');
    expect(container.querySelector('[data-progress]')).not.toBeNull();
    expect(container.querySelector('[data-playhead]')).not.toBeNull();
  });

  it('a click on a marker jumps there, selects its agent and announces it', () => {
    renderScreen(<ReplayScreen />);
    fireEvent.click(screen.getByRole('button', { name: /Erro no Bash/ }));
    expect(sceneState.controller.clock.seek).toHaveBeenLastCalledWith(60 * MIN);
    expect(sceneState.selectCalls.at(-1)).toBe('backend-api');
  });

  it('keyboard on the track: arrows, Shift, PageUp/Down, Home/End, Space, [ ], comma/period', async () => {
    const user = userEvent.setup();
    renderScreen(<ReplayScreen />);
    const c = sceneState.controller.clock;
    const pos = 40 * MIN + 4_000;
    slider().focus();
    await user.keyboard('{ArrowRight}');
    expect(c.seek).toHaveBeenLastCalledWith(pos + 5_000);
    await user.keyboard('{ArrowLeft}');
    expect(c.seek).toHaveBeenLastCalledWith(pos - 5_000);
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
    expect(c.seek).toHaveBeenLastCalledWith(pos + 30_000);
    await user.keyboard('{PageUp}');
    expect(c.seek).toHaveBeenLastCalledWith(pos + MIN);
    await user.keyboard('{Home}');
    expect(c.seek).toHaveBeenLastCalledWith(0);
    await user.keyboard('{End}');
    expect(c.seek).toHaveBeenLastCalledWith(DURATION);
    await user.keyboard(' ');
    expect(c.play).toHaveBeenCalled();
    await user.keyboard(']');
    expect(c.seek).toHaveBeenLastCalledWith(50 * MIN);
    await user.keyboard('[[');
    expect(c.seek).toHaveBeenLastCalledWith(10 * MIN);
    await user.keyboard('.');
    expect(c.setSpeed).toHaveBeenLastCalledWith(2);
    await user.keyboard(',');
    expect(c.setSpeed).toHaveBeenLastCalledWith(0.5);
  });

  it('clamps seeking to the run', async () => {
    const user = userEvent.setup();
    setController({}, { positionMs: 2_000 });
    renderScreen(<ReplayScreen />);
    slider().focus();
    await user.keyboard('{ArrowLeft}');
    expect(sceneState.controller.clock.seek).toHaveBeenLastCalledWith(0);
  });

  it('seeks on click and while dragging (at most every 100 ms), exact on release', () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    renderScreen(<ReplayScreen />);
    slider().getBoundingClientRect = () => ({
      left: 0,
      width: 1000,
      right: 1000,
      top: 0,
      bottom: 10,
      height: 10,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    const c = sceneState.controller.clock;
    fireEvent.pointerDown(slider(), { clientX: 500, pointerId: 1 });
    expect(c.seek).toHaveBeenLastCalledWith(DURATION / 2);
    const calls = vi.mocked(c.seek).mock.calls.length;
    fireEvent.pointerMove(slider(), { clientX: 600, pointerId: 1 });
    expect(vi.mocked(c.seek).mock.calls.length).toBe(calls); // inside the 100 ms throttle
    vi.setSystemTime(NOW + 150);
    fireEvent.pointerMove(slider(), { clientX: 700, pointerId: 1 });
    expect(c.seek).toHaveBeenLastCalledWith(DURATION * 0.7);
    fireEvent.pointerUp(slider(), { clientX: 800, pointerId: 1 });
    expect(c.seek).toHaveBeenLastCalledWith(DURATION * 0.8);
  });

  it('Ctrl+wheel zooms the track so close markers separate; the reset button shows everything again', () => {
    const close = [
      makeMarker({ id: 'a', kind: 'error', atMs: DURATION / 2, label: 'um' }),
      makeMarker({ id: 'b', kind: 'error', atMs: DURATION / 2 + 2_000, label: 'dois' }),
    ];
    setController({}, { markers: close });
    const { container } = renderScreen(<ReplayScreen />);
    expect(container.querySelector('[data-marker-group="2"]')).not.toBeNull();
    for (let i = 0; i < 18; i += 1) fireEvent.wheel(slider(), { ctrlKey: true, deltaY: -100 });
    expect(container.querySelector('[data-marker-group]')).toBeNull();
    expect(screen.getAllByRole('button', { name: /^\d\d:\d\d · (um|dois)$/ })).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Linha do tempo inteira' }));
    expect(container.querySelector('[data-marker-group="2"]')).not.toBeNull();
  });

  it('clicking a numbered group zooms into it', () => {
    const close = [
      makeMarker({ id: 'a', kind: 'error', atMs: 30 * MIN, label: 'um' }),
      makeMarker({ id: 'b', kind: 'error', atMs: 30 * MIN + 2_000, label: 'dois' }),
    ];
    setController({}, { markers: close });
    const { container } = renderScreen(<ReplayScreen />);
    fireEvent.click(must(container.querySelector('[data-marker-group="2"]')));
    expect(container.querySelector('[data-marker-group]')).toBeNull();
  });

  it('hatches the part that is not loaded yet', () => {
    setController({}, { loadedMs: 30 * MIN });
    const { container } = renderScreen(<ReplayScreen />);
    expect(container.querySelector('[data-loading-rest]')).not.toBeNull();
  });

  it('no hatch when everything is loaded', () => {
    const { container } = renderScreen(<ReplayScreen />);
    expect(container.querySelector('[data-loading-rest]')).toBeNull();
  });
});

describe('Replay keys on the scene', () => {
  it('Space and [ ] work with the focus on the scene but not on a control inside it', async () => {
    const user = userEvent.setup();
    renderScreen(<ReplayScreen />);
    const c = sceneState.controller.clock;
    // The scene stand-in is a div; give it the focus like the real scene container.
    const scene = screen.getByTestId('office-canvas');
    scene.setAttribute('tabindex', '0');
    scene.focus();
    await user.keyboard(' ');
    expect(c.play).toHaveBeenCalledTimes(1);
    await user.keyboard(']');
    expect(c.seek).toHaveBeenLastCalledWith(50 * MIN);
    // On a button, Space is the button's own click and must not also toggle playback.
    screen.getByTestId('canvas-agent-main').focus();
    await user.keyboard(' ');
    expect(c.play).toHaveBeenCalledTimes(1);
  });

  it('Home on the scene goes to the start of the run (not "show everything")', async () => {
    const user = userEvent.setup();
    renderScreen(<ReplayScreen />);
    const scene = screen.getByTestId('office-canvas');
    scene.setAttribute('tabindex', '0');
    scene.focus();
    await user.keyboard('{Home}');
    expect(sceneState.controller.clock.seek).toHaveBeenLastCalledWith(0);
  });
});

describe('Replay states', () => {
  it('loading: nothing before 300 ms, then the number of events with a determinate progress bar', () => {
    vi.useFakeTimers({ now: NOW });
    setController(
      { status: 'loading', agents: [], progress: { loaded: 8_400, total: 20_412 } },
      { durationMs: 0, markers: [] },
    );
    renderScreen(<ReplayScreen />);
    expect(screen.queryByText('Carregando 20.412 eventos…')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(screen.getByText('Carregando 20.412 eventos…')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '41');
  });

  it('loading with an unknown total: "Carregando eventos… 8.400" and an indeterminate bar', () => {
    vi.useFakeTimers({ now: NOW });
    setController(
      { status: 'loading', agents: [], progress: { loaded: 8_400, total: null } },
      { durationMs: 0, markers: [] },
    );
    renderScreen(<ReplayScreen />);
    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(screen.getByText('Carregando eventos… 8.400')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');
  });

  it('ready but still receiving events: "Carregando o resto da execução…"', () => {
    setController({ progress: { loaded: 100, total: null } });
    renderScreen(<ReplayScreen />);
    expect(screen.getByText('Carregando o resto da execução…')).toBeInTheDocument();
  });

  // QA-201: the store always reports a progress; once it knows the total the notice goes away.
  it('the notice goes away when the whole run is loaded (progress with a known total)', () => {
    setController({ progress: { loaded: 2_000, total: 2_000 } });
    renderScreen(<ReplayScreen />);
    expect(screen.queryByText('Carregando o resto da execução…')).toBeNull();
  });

  it('empty run', () => {
    setController({ status: 'empty', agents: [] }, { durationMs: 0, markers: [] });
    renderScreen(<ReplayScreen />);
    expect(screen.getByText('Esta sessão não tem eventos para rever.')).toBeInTheDocument();
  });

  it('error: retry remounts the controller; "Voltar ao histórico" is a link', () => {
    setController({ status: 'error', problem: failed().problem });
    renderScreen(<ReplayScreen />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Não deu para abrir esta execução');
    const before = sceneState.calls.length;
    fireEvent.click(within(alert).getByRole('button', { name: 'Tentar de novo' }));
    expect(sceneState.calls.length).toBeGreaterThan(before);
    expect(
      within(screen.getByRole('alert')).getByRole('link', { name: 'Voltar ao histórico' }),
    ).toBeInTheDocument();
  });

  it('SESSION_NOT_FOUND from the data layer is the "não existe mais" page', () => {
    setController({ status: 'error', problem: failed('SESSION_NOT_FOUND').problem });
    renderScreen(<ReplayScreen />);
    expect(
      screen.getByRole('heading', { level: 2, name: 'Esta execução não existe mais' }),
    ).toBeInTheDocument();
  });

  it('end of the run: message and "Voltar ao início"', () => {
    setController({}, { positionMs: DURATION, atEnd: true });
    renderScreen(<ReplayScreen />);
    expect(screen.getByText('Fim da execução.')).toBeInTheDocument();
    const buttons = screen.getAllByRole('button', { name: 'Voltar ao início' });
    fireEvent.click(must(buttons.at(-1)));
    expect(sceneState.controller.clock.seek).toHaveBeenLastCalledWith(0);
  });

  it('old snapshot version and very large runs show a notice', () => {
    setController({ oldVersion: true, progress: { loaded: 1, total: 250_000 } });
    renderScreen(<ReplayScreen />);
    expect(screen.getByText(/gravada numa versão antiga do Abajur/)).toBeInTheDocument();
    expect(
      screen.getByText(
        'Esta execução tem 250.000 eventos. Ela abre aos poucos; você já pode tocar o começo.',
      ),
    ).toBeInTheDocument();
  });

  it('the list is silent while playing and speaks again when paused', () => {
    vi.useFakeTimers({ now: NOW });
    const team = makeTeam();
    setController({ agents: team }, { playing: true });
    const view = renderScreen(<ReplayScreen />);
    const regions = () =>
      screen
        .getAllByRole('status')
        .filter(
          (el) => el.className.includes('sr-only') && el.getAttribute('aria-live') === 'polite',
        );
    const changed = team.map((a) =>
      a.key === 'frontend-ui' ? { ...a, status: 'error' as const, actionText: 'Erro no Bash' } : a,
    );
    setController({ agents: changed }, { playing: true });
    view.rerender(<ReplayScreen />);
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(
      regions()
        .map((r) => r.textContent)
        .join(''),
    ).not.toContain('UI (Frontend)');
    // pausing and then changing again is announced
    setController({ agents: team }, { playing: false });
    view.rerender(<ReplayScreen />);
    setController({ agents: changed }, { playing: false });
    view.rerender(<ReplayScreen />);
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(
      regions()
        .map((r) => r.textContent)
        .join(''),
    ).toContain('UI (Frontend) erro: Erro no Bash.');
  });

  it('the full screen has no serious axe violations', async () => {
    const { container } = renderScreen(<ReplayScreen />);
    expect(await seriousViolations(container)).toEqual([]);
  });

  it('keeps unused fixtures honest', () => {
    expect(makeAgent(null).key).toBe('main');
  });
});

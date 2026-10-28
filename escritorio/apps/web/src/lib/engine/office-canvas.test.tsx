import { AGENT_CATALOG } from '@escritorio/contracts';
import type { Office, OfficeEvents, SceneState } from '@escritorio/office-engine';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { must } from '@/lib/fixtures/testing';
import { seriousViolations } from '@/test/axe';
import type { AgentView, SceneController } from '@/lib/scene/types';

import { loadOffice } from './engine-loader';
import { OfficeCanvas } from './office-canvas';
import { fitView, hitTest, layoutAgents, screenPosition, stepKey } from './placeholder-layout';

vi.mock('./engine-loader', () => ({ loadOffice: vi.fn() }));

const loadOfficeMock = vi.mocked(loadOffice);

function agent(key: string, name: string, overrides: Partial<AgentView> = {}): AgentView {
  const catalog = AGENT_CATALOG.find((e) => e.name === name) ?? null;
  return {
    agentId: key === 'main' ? null : key,
    key,
    agentType: key === 'main' ? null : name,
    catalog,
    isVisitor: catalog === null,
    label: catalog?.label ?? 'Visitante',
    area: catalog?.area ?? null,
    role: catalog?.role ?? null,
    parentKey: key === 'main' ? null : 'main',
    status: 'working',
    statusSinceMs: 0,
    present: true,
    actionText: null,
    balloonText: null,
    needsYou: null,
    instance: 1,
    ...overrides,
  };
}

const AGENTS: AgentView[] = [
  agent('main', 'techlead'),
  agent('a1', 'lead-frontend'),
  agent('a2', 'frontend-ui'),
  agent('a3', 'backend-api', {
    status: 'needs-you',
    needsYou: { kind: 'permission', requestId: null },
  }),
  agent('v1', 'general-purpose'),
  agent('gone', 'qa-unit-integracao', { present: false }),
];

function controller(overrides: Partial<SceneController> = {}): SceneController {
  return {
    status: 'ready',
    agents: AGENTS,
    selectedKey: null,
    select: vi.fn(),
    clock: {
      mode: 'live',
      playing: true,
      speed: 1,
      positionMs: 0,
      durationMs: 0,
      startedAtMs: 0,
      markers: [],
      play: vi.fn(),
      pause: vi.fn(),
      seek: vi.fn(),
      setSpeed: vi.fn(),
    },
    events: [],
    ...overrides,
  };
}

let context: Record<string, ReturnType<typeof vi.fn>> & { fillStyle?: unknown };
// What `canvas.getContext()` answers: the recording context, or `null` for a browser without 2D canvas.
let contextFactory: () => unknown;

beforeEach(() => {
  context = new Proxy({} as Record<string, ReturnType<typeof vi.fn>>, {
    get: (target, prop: string) => (prop in target ? target[prop] : (target[prop] = vi.fn())),
    set: () => true,
  });
  contextFactory = () => context;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() =>
    contextFactory()) as never);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 800,
    bottom: 600,
    width: 800,
    height: 600,
    toJSON: () => ({}),
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  loadOfficeMock.mockReset();
});

describe('the placeholder', () => {
  beforeEach(() => {
    loadOfficeMock.mockRejectedValue(new Error('webgl-unavailable'));
  });

  it('stands in when the engine cannot start, draws the scene and is decorative for assistive technology', async () => {
    const { container } = render(
      <OfficeCanvas
        controller={controller()}
        onSelectAgent={vi.fn()}
        ariaLabel="Escritório de teste"
      />,
    );
    const group = screen.getByRole('group', { name: 'Escritório de teste' });
    await waitFor(() => {
      expect(group).toHaveAttribute('data-engine', 'placeholder');
    });
    const canvas = container.querySelector('canvas');
    expect(canvas).toHaveAttribute('aria-hidden', 'true');
    // physical pixels: the backing store is the CSS size times the pixel ratio
    await waitFor(() => {
      expect(canvas?.width).toBe(800);
    });
    expect(canvas?.height).toBe(600);
    expect(context.fillRect).toHaveBeenCalled();
    // one body per agent in the scene (five present, the one that left is not drawn)
    const labels = new Set(
      must(context.fillText).mock.calls.flatMap(([text]) =>
        typeof text === 'string' && text.length > 1 ? [text] : [],
      ),
    );
    expect([...labels].sort()).toEqual(['API', 'Lead de Front…', 'TechLead', 'UI', 'Visitante']);
    expect(await seriousViolations(container)).toEqual([]);
  });

  it('a click on an agent selects it; a click on the empty floor does nothing', async () => {
    const onSelect = vi.fn();
    const { container } = render(
      <OfficeCanvas controller={controller()} onSelectAgent={onSelect} ariaLabel="x" />,
    );
    await waitFor(() => {
      expect(container.querySelector('canvas')?.width).toBe(800);
    });
    const layout = layoutAgents(AGENTS);
    const view = fitView(layout, 800, 600);
    const target = layout.agents.find((a) => a.key === 'a2');
    if (target === undefined) throw new Error('layout');
    const at = screenPosition(target, view);
    const canvas = container.querySelector('canvas');
    if (canvas === null) throw new Error('canvas');
    fireEvent.click(canvas, { clientX: at.x, clientY: at.y });
    expect(onSelect).toHaveBeenCalledWith('a2');
    onSelect.mockClear();
    fireEvent.click(canvas, { clientX: 1, clientY: 1 });
    expect(onSelect).not.toHaveBeenCalled();
    expect(hitTest(layout, view, at.x + 400, at.y + 300)).toBeNull();
  });

  it('the keyboard moves through the agents and Enter selects the one in focus', async () => {
    const onSelect = vi.fn();
    render(<OfficeCanvas controller={controller()} onSelectAgent={onSelect} ariaLabel="x" />);
    await waitFor(() => {
      expect(screen.getByRole('group')).toHaveAttribute('data-engine', 'placeholder');
    });
    const group = screen.getByRole('group');
    group.focus();
    fireEvent.keyDown(group, { key: 'ArrowRight' });
    fireEvent.keyDown(group, { key: 'ArrowRight' });
    fireEvent.keyDown(group, { key: 'Enter' });
    const order = layoutAgents(AGENTS).agents.map((a) => a.key);
    expect(onSelect).toHaveBeenLastCalledWith(order[1]);
    fireEvent.keyDown(group, { key: 'ArrowLeft' });
    fireEvent.keyDown(group, { key: ' ' });
    expect(onSelect).toHaveBeenLastCalledWith(order[0]);
    fireEvent.keyDown(group, { key: 'End' });
    fireEvent.keyDown(group, { key: 'Enter' });
    expect(onSelect).toHaveBeenLastCalledWith(order.at(-1));
    // keys the scene does not use are left alone (Tab leaves the scene)
    const tab = fireEvent.keyDown(group, { key: 'Tab' });
    expect(tab).toBe(true);
    expect(stepKey(layoutAgents(AGENTS), null, -1)).toBe(order.at(-1));
    expect(stepKey(layoutAgents([]), null, 1)).toBeNull();
  });

  it('does not fail without a 2D context, and keeps still when motion is reduced', async () => {
    contextFactory = () => null;
    const interval = vi.spyOn(globalThis, 'setInterval');
    render(
      <OfficeCanvas
        controller={controller()}
        onSelectAgent={vi.fn()}
        ariaLabel="x"
        reducedMotion
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole('group')).toHaveAttribute('data-engine', 'placeholder');
    });
    expect(interval.mock.calls.filter(([, ms]) => ms === 700)).toHaveLength(0);
  });

  it('can be forced for tests and never calls the engine then', () => {
    render(
      <OfficeCanvas
        controller={controller()}
        onSelectAgent={vi.fn()}
        ariaLabel="x"
        forcePlaceholder
      />,
    );
    expect(screen.getByRole('group')).toHaveAttribute('data-engine', 'placeholder');
    expect(loadOfficeMock).not.toHaveBeenCalled();
  });
});

function fakeOffice() {
  const listeners = new Map<keyof OfficeEvents, (event: never) => void>();
  let selection: string | null = null;
  const camera = {
    get: vi.fn(() => ({ zoom: 2, center: { x: 0, y: 0 }, following: null, userZoomed: false })),
    setZoom: vi.fn(),
    zoomBy: vi.fn(),
    resetZoom: vi.fn(),
    panBy: vi.fn(),
    centerOn: vi.fn(),
    follow: vi.fn(),
    fitAll: vi.fn(),
    ensureVisible: vi.fn(),
  };
  const office = {
    update: vi.fn(),
    on: vi.fn(
      <K extends keyof OfficeEvents>(type: K, listener: (event: OfficeEvents[K]) => void) => {
        listeners.set(type, listener);
        return () => {
          listeners.delete(type);
        };
      },
    ),
    camera,
    sound: {},
    select: vi.fn((id: string | null) => {
      selection = id;
    }),
    getSelection: vi.fn(() => selection),
    hover: vi.fn(),
    focusNext: vi.fn(() => null),
    focusToward: vi.fn(() => null),
    getAgentScreenBox: vi.fn(() => null),
    setLighting: vi.fn(),
    setReducedMotion: vi.fn(),
    setAnimationsPaused: vi.fn(),
    setWindowFocused: vi.fn(),
    setTimeScale: vi.fn(),
    setInsets: vi.fn(),
    resize: vi.fn(),
    advance: vi.fn(),
    renderNow: vi.fn(),
    readPixels: vi.fn(),
    getStats: vi.fn(),
    destroy: vi.fn(),
  };
  return {
    office: office as unknown as Office,
    mocks: office,
    camera,
    emit: <K extends keyof OfficeEvents>(type: K, event: OfficeEvents[K]) =>
      listeners.get(type)?.(event as never),
  };
}

describe('the engine', () => {
  const scene: SceneState = {
    agents: [
      {
        id: 'main',
        name: 'techlead',
        role: 'techlead',
        area: 'techlead',
        presence: 'present',
        activity: 'type',
        status: 'working',
      },
    ],
  };

  it('is loaded on demand, gets the scene (instantly the first time), and is destroyed on unmount', async () => {
    const fake = fakeOffice();
    loadOfficeMock.mockResolvedValue({ office: fake.office, release: vi.fn() });
    const ready = vi.fn();
    const { rerender, unmount, container } = render(
      <OfficeCanvas
        controller={controller({ engineState: scene })}
        onSelectAgent={vi.fn()}
        ariaLabel="x"
        onOfficeReady={ready}
        insets={{ top: 48 }}
        lighting="night"
        timeScale={4}
      />,
    );
    await waitFor(() => {
      expect(ready).toHaveBeenCalledWith(fake.office);
    });
    expect(screen.getByRole('group')).toHaveAttribute('data-engine', 'engine');
    expect(loadOfficeMock).toHaveBeenCalledTimes(1);
    expect(loadOfficeMock.mock.calls[0]?.[0]).toBe(container.querySelector('canvas'));
    expect(fake.mocks.update).toHaveBeenCalledWith(scene, { instant: true });
    expect(fake.mocks.setInsets).toHaveBeenCalledWith({ top: 48 });
    expect(fake.mocks.setLighting).toHaveBeenCalledWith('night');
    expect(fake.mocks.setTimeScale).toHaveBeenCalledWith(4);

    const next: SceneState = {
      agents: [
        ...scene.agents,
        {
          id: 'a1',
          name: 'lead-frontend',
          role: 'lead',
          area: 'frontend',
          presence: 'present',
          activity: 'type',
          status: 'working',
        },
      ],
    };
    rerender(
      <OfficeCanvas
        controller={controller({ engineState: next })}
        onSelectAgent={vi.fn()}
        ariaLabel="x"
        onOfficeReady={ready}
      />,
    );
    expect(fake.mocks.update).toHaveBeenLastCalledWith(next, undefined);

    unmount();
    expect(fake.mocks.destroy).toHaveBeenCalledTimes(1);
    expect(ready).toHaveBeenLastCalledWith(null);
  });

  it('a seek in the replay jumps instead of animating', async () => {
    const fake = fakeOffice();
    loadOfficeMock.mockResolvedValue({ office: fake.office, release: vi.fn() });
    const clock = (positionMs: number, playing: boolean): SceneController['clock'] => ({
      ...controller().clock,
      mode: 'replay',
      playing,
      positionMs,
      durationMs: 600_000,
    });
    const a: SceneState = { agents: [] };
    const b: SceneState = {
      agents: [
        {
          id: 'a',
          name: 'techlead',
          role: 'techlead',
          area: 'techlead',
          presence: 'present',
          activity: 'idle',
          status: 'idle',
        },
      ],
    };
    const c: SceneState = {
      agents: [
        ...b.agents,
        {
          id: 'z',
          name: 'qa-e2e-visual-a11y',
          role: 'sub',
          area: 'qa',
          presence: 'present',
          activity: 'idle',
          status: 'idle',
        },
      ],
    };
    const { rerender } = render(
      <OfficeCanvas
        controller={controller({ engineState: a, clock: clock(0, true) })}
        onSelectAgent={vi.fn()}
        ariaLabel="x"
      />,
    );
    await waitFor(() => {
      expect(fake.mocks.update).toHaveBeenCalledTimes(1);
    });
    rerender(
      <OfficeCanvas
        controller={controller({ engineState: b, clock: clock(500, true) })}
        onSelectAgent={vi.fn()}
        ariaLabel="x"
      />,
    );
    expect(fake.mocks.update).toHaveBeenLastCalledWith(b, undefined);
    rerender(
      <OfficeCanvas
        controller={controller({ engineState: c, clock: clock(300_000, true) })}
        onSelectAgent={vi.fn()}
        ariaLabel="x"
      />,
    );
    expect(fake.mocks.update).toHaveBeenLastCalledWith(c, { instant: true });
  });

  it('selection goes both ways: the engine tells the screen, the screen tells the engine', async () => {
    const fake = fakeOffice();
    loadOfficeMock.mockResolvedValue({ office: fake.office, release: vi.fn() });
    const onSelect = vi.fn();
    const { rerender } = render(
      <OfficeCanvas
        controller={controller({ engineState: scene })}
        onSelectAgent={onSelect}
        ariaLabel="x"
      />,
    );
    await waitFor(() => {
      expect(fake.mocks.update).toHaveBeenCalled();
    });
    fake.emit('select', { agentId: 'main', source: 'pointer' });
    expect(onSelect).toHaveBeenCalledWith('main');
    onSelect.mockClear();
    fake.emit('select', { agentId: 'main', source: 'api' });
    fake.emit('select', { agentId: null, source: 'pointer' });
    expect(onSelect).not.toHaveBeenCalled();
    fake.emit('activate', { agentId: 'main' });
    expect(onSelect).toHaveBeenCalledWith('main');
    rerender(
      <OfficeCanvas
        controller={controller({ engineState: scene, selectedKey: 'main' })}
        onSelectAgent={onSelect}
        ariaLabel="x"
      />,
    );
    expect(fake.mocks.select).toHaveBeenCalledWith('main');
  });

  it('the container turns keys into engine calls (API.md section 5)', async () => {
    const fake = fakeOffice();
    loadOfficeMock.mockResolvedValue({ office: fake.office, release: vi.fn() });
    const onSelect = vi.fn();
    render(
      <OfficeCanvas
        controller={controller({ engineState: scene })}
        onSelectAgent={onSelect}
        ariaLabel="x"
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole('group')).toHaveAttribute('data-engine', 'engine');
      expect(fake.mocks.update).toHaveBeenCalled();
    });
    const group = screen.getByRole('group');
    fireEvent.keyDown(group, { key: 'ArrowDown' });
    expect(fake.mocks.focusToward).toHaveBeenCalledWith('down');
    fireEvent.keyDown(group, { key: 'ArrowLeft', shiftKey: true });
    expect(fake.camera.panBy).toHaveBeenCalledWith(-128, 0);
    fireEvent.keyDown(group, { key: '+' });
    expect(fake.camera.zoomBy).toHaveBeenCalledWith(1);
    fireEvent.keyDown(group, { key: '-' });
    expect(fake.camera.zoomBy).toHaveBeenCalledWith(-1);
    fireEvent.keyDown(group, { key: '0' });
    expect(fake.camera.resetZoom).toHaveBeenCalled();
    fireEvent.keyDown(group, { key: 'Home' });
    expect(fake.camera.fitAll).toHaveBeenCalled();
    fake.mocks.select('main');
    fireEvent.keyDown(group, { key: 'f' });
    expect(fake.camera.follow).toHaveBeenCalledWith('main');
    fireEvent.keyDown(group, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith('main');
    fireEvent.keyDown(group, { key: 'Escape' });
    expect(fake.mocks.select).toHaveBeenLastCalledWith(null);
    // Tab walks the scene while there is somebody to go to, then lets the focus leave
    const tab = fireEvent.keyDown(group, { key: 'Tab' });
    expect(fake.mocks.focusNext).toHaveBeenCalledWith(1);
    expect(tab).toBe(true);
  });

  it('a reduced-motion setting reaches the engine', async () => {
    const fake = fakeOffice();
    loadOfficeMock.mockResolvedValue({ office: fake.office, release: vi.fn() });
    render(
      <OfficeCanvas
        controller={controller({ engineState: scene })}
        onSelectAgent={vi.fn()}
        ariaLabel="x"
        reducedMotion
      />,
    );
    await waitFor(() => {
      expect(fake.mocks.setReducedMotion).toHaveBeenCalledWith(true);
    });
    expect(loadOfficeMock.mock.calls[0]?.[1]).toMatchObject({ reducedMotion: true });
  });
});

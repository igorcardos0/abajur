// Test support for the screens of sub A (never imported by production code).
// The data layer, scene controller and engine host are owned by sub B and sub C (seams, apps/web/SEAMS.md). Their
// bodies may still throw, so every screen test mocks them with the modules below:
//
//   vi.mock('@/lib/ipc', async () => (await import('@/components/shell/test-support')).ipcModuleMock);
//   vi.mock('@/lib/scene', async () => (await import('@/components/shell/test-support')).sceneModuleMock);
//
// Then drive the state with `setQuery`, `ipcState.connection`, `sceneState.controller` and `emit`.
import {
  AGENT_CATALOG,
  problem,
  type AgentEntry,
  type ProblemCode,
  type SessionSummarySchema,
} from '@escritorio/contracts';
import type { Office } from '@escritorio/office-engine';
import type { ReactNode } from 'react';
import { act, render, type RenderOptions } from '@testing-library/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { vi, type Mock } from 'vitest';
import type { z } from 'zod';

import { ToastProvider } from '@/components/feedback/toast';
import { TooltipProvider } from '@/components/ui/tooltip';

import type { IpcLink, QueryResult, QueryState } from '@/lib/ipc';
import type { AgentView, SceneController, TimelineMarker } from '@/lib/scene/types';

type Session = z.infer<typeof SessionSummarySchema>;

// ------------------------------------------------------------------------------------------ data layer

type Responder = QueryState<unknown> | ((input: unknown) => QueryState<unknown>);

interface IpcState {
  responses: Map<string, Responder>;
  connection: unknown;
  /** What `useIpcLink()` returns (O2-FE-02): force `reconnecting` / `unavailable` in a test. */
  link: IpcLink;
  /** What `isFixtureAdapter()` returns. */
  fixtureAdapter: boolean;
  listeners: Map<string, Set<(payload: unknown) => void>>;
  calls: { method: string; input: unknown }[];
  refetch: Mock;
  api: Record<string, Mock>;
}

function createApi(): Record<string, Mock> {
  return new Proxy({} as Record<string, Mock>, {
    get(target, prop: string) {
      target[prop] ??= vi.fn(() => Promise.resolve({ ok: true, data: {} }));
      return target[prop];
    },
  });
}

export const ipcState: IpcState = {
  responses: new Map(),
  connection: { ingest: 'live', controlServer: 'up', hooks: 'installed', lastEventAt: null },
  link: 'connected',
  fixtureAdapter: false,
  listeners: new Map(),
  calls: [],
  refetch: vi.fn(),
  api: createApi(),
};

export function resetIpc(): void {
  ipcState.responses.clear();
  ipcState.connection = {
    ingest: 'live',
    controlServer: 'up',
    hooks: 'installed',
    lastEventAt: null,
  };
  ipcState.link = 'connected';
  ipcState.fixtureAdapter = false;
  ipcState.listeners.clear();
  ipcState.calls = [];
  ipcState.refetch = vi.fn();
  ipcState.api = createApi();
}

export function ready<T>(data: T, refreshing = false): QueryState<T> {
  return { status: 'ready', data, refreshing };
}

export const LOADING: QueryState<never> = { status: 'loading' };

export function failed(
  code: ProblemCode = 'INTERNAL_ERROR',
): Extract<QueryState<never>, { status: 'error' }> {
  return { status: 'error', problem: problem(code) };
}

/** Sets the answer of one invoke-method (a state, or a function of the input). */
export function setQuery(method: string, value: Responder): void {
  ipcState.responses.set(method, value);
}

/** Pushes a payload to the subscribers of a channel (wrapped in act). */
export function emit(method: string, payload: unknown): void {
  act(() => {
    for (const listener of ipcState.listeners.get(method) ?? []) listener(payload);
  });
}

export const ipcModuleMock = {
  EscritorioProvider: ({ children }: { children: ReactNode }) => children,
  useEscritorio: () => ipcState.api,
  useIpcQuery: (method: string, input: unknown): QueryResult<unknown> => {
    ipcState.calls.push({ method, input });
    const responder = ipcState.responses.get(method);
    const state: QueryState<unknown> =
      responder === undefined
        ? LOADING
        : typeof responder === 'function'
          ? responder(input)
          : responder;
    return { ...state, refetch: ipcState.refetch };
  },
  useIpcSubscription: (method: string, listener: (payload: never) => void) => {
    const latest = useRef(listener);
    latest.current = listener;
    useEffect(() => {
      const bucket = ipcState.listeners.get(method) ?? new Set();
      const wrapped = (payload: unknown) => {
        latest.current(payload as never);
      };
      bucket.add(wrapped);
      ipcState.listeners.set(method, bucket);
      return () => {
        bucket.delete(wrapped);
      };
    }, [method]);
  },
  // Paged reads (the "Conversa do time" in the shell): the answer set with `setQuery` is the whole list, already complete.
  useIpcPages: (method: string, input: unknown) => {
    if (input !== null) ipcState.calls.push({ method, input });
    const responder = input === null ? undefined : ipcState.responses.get(method);
    const state: QueryState<unknown> =
      responder === undefined
        ? LOADING
        : typeof responder === 'function'
          ? responder(input)
          : responder;
    const base = { truncated: false, refetch: ipcState.refetch };
    if (state.status === 'ready') {
      const data = state.data as { readonly items?: readonly unknown[] };
      return { ...base, status: 'ready', items: data.items ?? [], complete: true, problem: null };
    }
    if (state.status === 'error') {
      return { ...base, status: 'error', items: [], complete: true, problem: state.problem };
    }
    return { ...base, status: 'loading', items: [], complete: false, problem: null };
  },
  useConnectionState: () => ipcState.connection,
  useIpcLink: (): IpcLink => ipcState.link,
  isFixtureAdapter: (): boolean => ipcState.fixtureAdapter,
};

// ------------------------------------------------------------------------------------ session builders

/** Narrows `T | null | undefined` in tests (the lint rules forbid both `!` and `as`). */
export function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('expected a value');
  return value;
}

export const NOW = new Date(2026, 9, 27, 21, 50, 0).getTime();
const iso = (ms: number) => new Date(ms).toISOString();

export const PROJECT_ID = '0192f0c0-0000-7000-8000-000000000001';
export const PROJECT_B_ID = '0192f0c0-0000-7000-8000-000000000002';

export function makeProject(
  overrides: Partial<{ projectId: string; name: string; dir: string }> = {},
) {
  return {
    projectId: PROJECT_ID,
    name: 'loja',
    dir: 'C:\\Users\\voce\\loja',
    lastActivityAt: iso(NOW),
    sessionCount: 3,
    activeSessionCount: 1,
    ...overrides,
  };
}

export function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    sessionId: 'sess-a',
    projectId: PROJECT_ID,
    origin: 'external',
    status: 'active',
    title: null,
    startedAt: iso(NOW - 10 * 60_000),
    lastEventAt: iso(NOW - 30_000),
    activeAgents: 3,
    needsAttention: false,
    ...overrides,
  };
}

export function page<T>(items: readonly T[], nextCursor: string | null = null) {
  return { items, nextCursor };
}

// ----------------------------------------------------------------------------------- scene builders

function entryOf(name: string): AgentEntry | null {
  return AGENT_CATALOG.find((entry) => entry.name === name) ?? null;
}

export function makeAgent(name: string | null, overrides: Partial<AgentView> = {}): AgentView {
  const catalog = name === null ? entryOf('techlead') : entryOf(name);
  const agentType = name ?? 'techlead';
  const key = name ?? 'main';
  return {
    agentId: name === null ? null : `id-${name}`,
    key,
    agentType,
    catalog,
    isVisitor: catalog === null,
    label: catalog?.label ?? 'Visitante',
    area: catalog?.area ?? null,
    role: catalog?.role ?? null,
    parentKey: catalog?.lead ? (catalog.lead === 'techlead' ? 'main' : catalog.lead) : null,
    status: 'idle',
    statusSinceMs: NOW - 3 * 60_000,
    present: true,
    actionText: null,
    balloonText: null,
    needsYou: null,
    ...overrides,
  };
}

export function makeTeam(): AgentView[] {
  return [
    makeAgent(null, { status: 'thinking', actionText: 'Pensando…' }),
    makeAgent('lead-frontend', { status: 'working', actionText: 'Delegando ao frontend-ui' }),
    makeAgent('frontend-ui', {
      status: 'working',
      actionText: 'Editando apps/web/src/app/page.tsx',
    }),
    makeAgent('lead-backend', {
      status: 'needs-you',
      actionText: 'Esperando sua permissão',
      needsYou: { kind: 'permission', requestId: 'req-1' },
    }),
    makeAgent('backend-api', { status: 'error', actionText: 'Erro no Bash' }),
    makeAgent('qa-unit-integracao', { status: 'idle', present: false }),
    makeAgent('general-purpose', { status: 'working', actionText: 'Lendo arquivos' }),
  ];
}

export function makeMarker(overrides: Partial<TimelineMarker> = {}): TimelineMarker {
  return {
    id: 'm1',
    kind: 'spawn',
    atMs: 60_000,
    agentKey: 'frontend-ui',
    label: 'UI chegou (frontend-ui)',
    ...overrides,
  };
}

export const sceneState: {
  controller: SceneController;
  calls: unknown[];
  selectCalls: (string | null)[];
} = {
  controller: makeController(),
  calls: [],
  selectCalls: [],
};

export function makeController(overrides: Partial<SceneController> = {}): SceneController {
  return {
    status: 'ready',
    agents: makeTeam(),
    selectedKey: null,
    select: vi.fn(),
    clock: {
      mode: 'live',
      playing: false,
      speed: 1,
      positionMs: 0,
      durationMs: 0,
      startedAtMs: NOW - 10 * 60_000,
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

export function resetScene(): void {
  officeState.fake = makeFakeOffice();
  sceneState.controller = makeController();
  sceneState.calls = [];
  sceneState.selectCalls = [];
}

// Selection is kept in React state so lists, the scene and the panel stay in sync like the real controller; every
// `select` call is recorded in `sceneState.selectCalls`.
export const sceneModuleMock = {
  useSceneController: (options: unknown): SceneController => {
    sceneState.calls.push(options);
    const base = sceneState.controller;
    const [selectedKey, setSelectedKey] = useState(base.selectedKey);
    return useMemo(
      () => ({
        ...base,
        selectedKey,
        select: (key: string | null) => {
          sceneState.selectCalls.push(key);
          setSelectedKey(key);
        },
      }),
      [base, selectedKey],
    );
  },
};

// ----------------------------------------------------------------------------- engine/panel stand-ins

/** A stand-in for the engine `Office` (packages/office-engine API.md) with the calls the HUD makes. */
export function makeFakeOffice() {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const state = { zoom: 2, following: null as string | null, selection: null as string | null };
  const emitEvent = (type: string, payload: unknown) => {
    for (const listener of listeners.get(type) ?? []) listener(payload);
  };
  const cameraEvent = () => {
    act(() => {
      emitEvent('camera', { zoom: state.zoom, following: state.following });
    });
  };
  const office = {
    camera: {
      get: () => ({
        zoom: state.zoom,
        center: { x: 0, y: 0 },
        following: state.following,
        userZoomed: false,
      }),
      zoomBy: vi.fn((delta: number) => {
        state.zoom = Math.min(4, Math.max(1, state.zoom + delta));
        cameraEvent();
      }),
      setZoom: vi.fn((zoom: number) => {
        state.zoom = zoom;
      }),
      resetZoom: vi.fn(() => {
        state.zoom = 2;
        cameraEvent();
      }),
      fitAll: vi.fn(),
      follow: vi.fn((id: string | null) => {
        state.following = id;
      }),
      panBy: vi.fn(),
    },
    on: vi.fn((type: string, listener: (payload: unknown) => void) => {
      const bucket = listeners.get(type) ?? new Set();
      bucket.add(listener);
      listeners.set(type, bucket);
      return () => {
        bucket.delete(listener);
      };
    }),
    getSelection: vi.fn(() => state.selection),
    setAnimationsPaused: vi.fn(),
    sound: { setMuted: vi.fn(), setVolume: vi.fn(), unlock: vi.fn(() => Promise.resolve()) },
  };
  return { office, state, emit: emitEvent };
}

export const officeState = { fake: makeFakeOffice() };

export const officeCanvasModuleMock = {
  OfficeCanvas: (props: {
    controller: SceneController;
    onSelectAgent: (key: string) => void;
    ariaLabel: string;
    onOfficeReady?: (office: Office | null) => void;
    lighting?: string;
    timeScale?: number;
    insets?: { left?: number; right?: number };
  }) => (
    <div
      data-testid="office-canvas"
      aria-label={props.ariaLabel}
      data-lighting={props.lighting}
      data-time-scale={props.timeScale}
      data-insets={JSON.stringify(props.insets ?? {})}
    >
      <OfficeReadyProbe onOfficeReady={props.onOfficeReady} />
      {props.controller.agents.map((agent) => (
        <button
          key={agent.key}
          type="button"
          data-testid={`canvas-agent-${agent.key}`}
          onClick={() => {
            props.onSelectAgent(agent.key);
          }}
        >
          {agent.key}
        </button>
      ))}
    </div>
  ),
};

function OfficeReadyProbe({
  onOfficeReady,
}: {
  onOfficeReady: ((office: Office | null) => void) | undefined;
}) {
  useEffect(() => {
    onOfficeReady?.(officeState.fake.office as unknown as Office);
    return () => {
      onOfficeReady?.(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

export const agentPanelModuleMock = {
  AgentPanel: (props: { mode: string; layout: string; onClose: () => void }) => (
    <aside data-testid="agent-panel" data-mode={props.mode} data-layout={props.layout}>
      <button type="button" onClick={props.onClose}>
        fechar painel
      </button>
    </aside>
  ),
};

export const consoleModuleMock = {
  SessionConsole: (props: { sessionId: string }) => (
    <div data-testid="session-console">{props.sessionId}</div>
  ),
};

export const metricsModuleMock = {
  MetricsView: (props: { scope: string }) => <div data-testid="metrics-view">{props.scope}</div>,
};

// ------------------------------------------------------------------------------------------ viewport

/** Sets the window width (CSS px) and tells `useBand` listeners. */
export function setViewportWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
  act(() => {
    window.dispatchEvent(new Event('resize'));
  });
}

// ---------------------------------------------------------------------------------------------- render

function AllProviders({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <TooltipProvider>{children}</TooltipProvider>
    </ToastProvider>
  );
}

/** Testing Library `render` with the providers every screen expects (tooltips). */
export function renderScreen(ui: ReactNode, options: Omit<RenderOptions, 'wrapper'> = {}) {
  return render(ui, { wrapper: AllProviders, ...options });
}

import { AGENT_CATALOG, type NormalizedEvent } from '@escritorio/contracts';
import { deriveSessionView, reduceAll } from '@escritorio/core';
import { trustRedacted } from '@escritorio/core/trusted';
import { configure, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { createTestApi, expectedOf, loadFixtureEvents } from '@/lib/fixtures/testing';
import type { FixtureApi } from '@/lib/fixtures/types';
import { EscritorioProvider } from '@/lib/ipc';

import { boardLines } from './board';
import { createMarkerBuilder } from './markers';
import { stabilizeAgents, toAgentViews } from './project';
import { sceneFromAgents, toSceneState } from './scene-state';
import type { AgentView } from './types';
import { useSceneController } from './use-scene-controller';

// The fixture adapter parses megabytes on first use; a busy machine needs more than the 1 s default.
configure({ asyncUtilTimeout: 10_000 });

const apis: FixtureApi[] = [];
afterEach(() => {
  for (const a of apis.splice(0)) a.fixture.dispose();
});

describe('boardLines', () => {
  it('keeps three plain lines, strips Markdown and invisible characters, cuts long lines', () => {
    const lines = boardLines(
      '# Onda 2 de 4\n\n- **Backend**: API `pedidos`\n  \n> 1. Revisar‮ o plano\u0007 com calma e muita atenção ao detalhe\nquarta linha',
    );
    expect(lines).toEqual(['Onda 2 de 4', 'Backend: API pedidos', 'Revisar o plano com calm']);
    expect(lines.every((l) => Array.from(l).length <= 24)).toBe(true);
    expect(boardLines('')).toEqual([]);
    expect(boardLines('   \n\n')).toEqual([]);
  });
});

describe('markers', () => {
  const event = (partial: Record<string, unknown>): NormalizedEvent =>
    ({
      event_id: '018f0000-0000-7000-8000-000000000000',
      schema_version: 1,
      source: 'hook',
      session_id: 'abcdefgh-1',
      project_dir: null,
      ts: '2026-10-28T10:00:10.000Z',
      redact_version: 'x',
      payload: {},
      ...partial,
    }) as NormalizedEvent;

  it('names arrivals, deliveries, errors and requests with app text, and follows the waves one event at a time', () => {
    const b = createMarkerBuilder();
    const first = Date.parse('2026-10-28T10:00:00.000Z');
    expect(b.add(event({ kind: 'prompt', target: '/techlead faça' }), first)).toEqual([]);
    expect(
      b.add(
        event({
          kind: 'tool_start',
          tool: 'Agent',
          target: 'lead-frontend',
          tool_use_id: 'toolu_1',
        }),
        first,
      ),
    ).toEqual([]);
    const [spawn] = b.add(
      event({ kind: 'agent_start', agent_id: 'a1', agent_type: 'lead-frontend' }),
      first,
    );
    expect(spawn).toMatchObject({ kind: 'spawn', agentKey: 'a1', atMs: 10_000 });
    expect(spawn?.label).toMatch(/Lead de Frontend chegou \(lead-frontend\)/);
    expect(b.add(event({ kind: 'agent_start', agent_id: 'a2', agent_type: '' }), first)).toEqual(
      [],
    );
    const [error] = b.add(
      event({ kind: 'tool_error', agent_id: 'a1', agent_type: 'lead-frontend', tool: 'Bash' }),
      first,
    );
    expect(error).toMatchObject({ kind: 'error' });
    expect(error?.label).toMatch(/Erro no Bash \(lead-frontend\)/);
    const [ask] = b.add(event({ kind: 'permission_request', agent_id: 'a1', tool: 'Edit' }), first);
    expect(ask).toMatchObject({ kind: 'permission' });
    expect(
      b.add(
        event({ kind: 'agent_end', agent_id: 'a1', payload: { last_assistant_message: '' } }),
        first,
      ),
    ).toEqual([]);
    const [delivered] = b.add(
      event({ kind: 'agent_end', agent_id: 'a1', payload: { last_assistant_message: 'ok' } }),
      first,
    );
    expect(delivered?.label).toMatch(/Lead de Frontend entregou ao techlead/);
    const closing = b.add(
      event({ kind: 'tool_end', tool: 'Agent', target: 'lead-frontend', tool_use_id: 'toolu_1' }),
      first,
    );
    expect(closing).toEqual([expect.objectContaining({ kind: 'wave', id: 'wave-O-1' }) as unknown]);
    expect(closing[0]?.label).toMatch(/Onda 1 concluída/);
    // only user actions that took effect count; a message counts once, when queued
    expect(
      b.add(
        event({
          kind: 'user_action',
          source: 'app',
          action: 'message',
          outcome: 'delivered',
          confirmation: 'none',
        }),
        first,
      ),
    ).toEqual([]);
    expect(
      b.add(
        event({
          kind: 'user_action',
          source: 'app',
          action: 'message',
          outcome: 'queued',
          confirmation: 'none',
        }),
        first,
      )[0]?.kind,
    ).toBe('user-action');
    expect(
      b.add(
        event({
          kind: 'user_action',
          source: 'app',
          action: 'pause',
          outcome: 'cancelled',
          confirmation: 'none',
        }),
        first,
      ),
    ).toEqual([]);
  });

  it('two overlapping calls to leads are one wave', () => {
    const b = createMarkerBuilder();
    const first = Date.parse('2026-10-28T10:00:00.000Z');
    const waves: string[] = [];
    const feed = (e: NormalizedEvent) => {
      for (const m of b.add(e, first)) if (m.kind === 'wave') waves.push(m.label);
    };
    feed(event({ kind: 'tool_start', tool: 'Agent', target: 'lead-frontend', tool_use_id: 'a' }));
    feed(event({ kind: 'tool_start', tool: 'Agent', target: 'lead-backend', tool_use_id: 'b' }));
    feed(event({ kind: 'tool_end', tool: 'Agent', tool_use_id: 'a' }));
    expect(waves).toHaveLength(0);
    feed(event({ kind: 'tool_end', tool: 'Agent', tool_use_id: 'b' }));
    expect(waves).toHaveLength(1);
    feed(event({ kind: 'tool_start', tool: 'Agent', target: 'frontend-ui', tool_use_id: 'c' }));
    feed(event({ kind: 'tool_end', tool: 'Agent', tool_use_id: 'c' }));
    expect(waves).toHaveLength(1);
  });
});

describe('the projection of the reducer view', () => {
  it('keeps the hierarchy order of the catalog and the identity of what did not change', async () => {
    const events = await loadFixtureEvents('landing-pequena');
    const sessionId = expectedOf('landing-pequena').sessions[0] ?? '';
    const at = Date.parse('2026-10-19T12:40:00.000Z');
    const upTo = events.filter((e) => Date.parse(e.ts) <= at);
    const view = deriveSessionView(
      reduceAll(upTo.map((e) => trustRedacted(e, 'fixture'))),
      sessionId,
      at,
    );
    if (view === null) throw new Error('no view');
    const agents = toAgentViews(view);
    expect(agents[0]).toMatchObject({
      key: 'main',
      label: 'TechLead',
      role: 'techlead',
      area: 'techlead',
      parentKey: null,
    });
    const catalogOrder = AGENT_CATALOG.map((e) => e.name);
    const teamIndexes = agents.flatMap((a) =>
      a.catalog === null ? [] : [catalogOrder.indexOf(a.catalog.name)],
    );
    expect(teamIndexes).toEqual([...teamIndexes].sort((x, y) => x - y));
    const visitors = agents.filter((a) => a.isVisitor);
    expect(visitors.length).toBeGreaterThan(0);
    expect(agents.slice(-visitors.length).every((a) => a.isVisitor)).toBe(true);
    expect(
      visitors.every((a) => a.catalog === null && a.area === null && a.label === 'Visitante'),
    ).toBe(true);

    const again = toAgentViews(view);
    expect(stabilizeAgents(agents, again)).toBe(agents);
    const changed = again.map((a, i) => (i === 1 ? { ...a, status: 'error' as const } : a));
    const merged = stabilizeAgents(agents, changed);
    expect(merged).not.toBe(agents);
    expect(merged[0]).toBe(agents[0]);
    expect(merged[1]?.status).toBe('error');
  });

  it('maps to the engine state: ids, roles, balloons within 28 characters, deliveries only for finished agents', async () => {
    const events = await loadFixtureEvents('produto-medio');
    const sessionId = expectedOf('produto-medio').sessions[0] ?? '';
    const at = Date.parse('2026-10-20T12:20:00.000Z');
    const upTo = events.filter((e) => Date.parse(e.ts) <= at);
    const view = deriveSessionView(
      reduceAll(upTo.map((e) => trustRedacted(e, 'fixture'))),
      sessionId,
      at,
    );
    if (view === null) throw new Error('no view');
    const scene = toSceneState(view, { board: ['a', 'b', 'c', 'd'] });
    expect(scene.board).toEqual({ lines: ['a', 'b', 'c'] });
    // R29: the whole catalog is always at the desks (a sleeper for whoever has no execution), plus the visitors and the
    // second instances, which still come in through the door.
    const extras = view.agents.filter(
      (a) => a.inScene && !(a.identity.kind === 'team' && a.badge.instance === 1),
    ).length;
    expect(scene.agents.length).toBe(AGENT_CATALOG.length + extras);
    for (const agent of scene.agents) {
      expect(agent.name.length).toBeGreaterThan(0);
      expect((agent.balloon?.text ?? '').length).toBeLessThanOrEqual(28);
      if (agent.delivery) expect(agent.delivery.toId).toBe(agent.parentId);
      expect(['walk', 'carry', 'handover']).not.toContain(agent.activity);
    }
    const names = scene.agents.map((a) => a.name);
    expect(names).toContain('techlead');
  });

  it('a controller without engineState still gets a scene (the fallback for mocks)', () => {
    const base: AgentView = {
      agentId: 'a1',
      key: 'a1',
      agentType: 'frontend-ui',
      catalog: AGENT_CATALOG.find((e) => e.name === 'frontend-ui') ?? null,
      isVisitor: false,
      label: 'UI',
      area: 'frontend',
      role: 'sub',
      parentKey: 'main',
      status: 'working',
      statusSinceMs: 0,
      present: true,
      actionText: 'Editando a tela',
      balloonText: 'Editando a tela',
      needsYou: null,
      instance: 2,
    };
    const scene = sceneFromAgents([base, { ...base, key: 'gone', present: false }]);
    expect(scene.agents).toHaveLength(1);
    expect(scene.agents[0]).toMatchObject({
      id: 'a1',
      name: 'frontend-ui',
      role: 'sub',
      area: 'frontend',
      activity: 'type',
      instance: 2,
    });
  });
});

describe('useSceneController', () => {
  it('loads a session through the provider and gives the view-model', async () => {
    const { api } = createTestApi();
    apis.push(api);
    const sessionId = expectedOf('landing-pequena').sessions[0] ?? '';
    function Probe() {
      const c = useSceneController({ sessionId, mode: 'replay' });
      return (
        <p data-testid="probe">
          {c.status}|{c.agents.length}|{c.events.length}|{c.clock.mode}|
          {c.progress?.total ?? 'unknown'}
        </p>
      );
    }
    render(
      <EscritorioProvider api={api}>
        <Probe />
      </EscritorioProvider>,
    );
    expect(screen.getByTestId('probe')).toHaveTextContent('loading|0|0|replay|unknown');
    // a replay opens at the start: one event and the TechLead at the door; the total arrives with the last page
    await waitFor(() => {
      expect(screen.getByTestId('probe')).toHaveTextContent('ready|1|1|replay|1182');
    });
  });
});

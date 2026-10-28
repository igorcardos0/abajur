import { readFileSync } from 'node:fs';

import { isTeamAgent } from '@escritorio/brand-assets/pixel';
import { describe, expect, it } from 'vitest';

import type { SceneState } from '../../src/api.ts';

import {
  BALLOON_MAX_CHARS,
  ReplayModel,
  baseName,
  clipText,
  describeTool,
  parseJsonl,
  type ReplayEvent,
} from './mapping.ts';

const FIXTURES = ['landing-pequena', 'produto-medio', 'com-erro-e-correcao'] as const;

function load(name: (typeof FIXTURES)[number]): ReplayEvent[] {
  const url = new URL(`../../../../tests/fixtures/events/${name}.jsonl`, import.meta.url);
  const { events, skipped } = parseJsonl(readFileSync(url, 'utf8'));
  expect(skipped).toBe(0);
  return events;
}

interface Expected {
  agents: Record<string, { agent_id: string; parent: string | null }>;
  waves: unknown[];
}

function expected(name: (typeof FIXTURES)[number]): Expected {
  const url = new URL(`../../../../tests/fixtures/events/${name}.expected.json`, import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8')) as Expected;
}

/** Plays a whole fixture, collecting what the tests below look at. */
function play(name: (typeof FIXTURES)[number]) {
  const events = load(name);
  const model = new ReplayModel(events);
  const presentNames = new Set<string>();
  const statuses = new Set<string>();
  const balloons: string[] = [];
  const instances = new Map<string, number>();
  let maxAgents = 0;
  model.forEachStep((scene) => {
    maxAgents = Math.max(maxAgents, scene.agents.length);
    for (const a of scene.agents) {
      if (a.presence === 'present') presentNames.add(a.name);
      statuses.add(`${a.name}:${a.status}`);
      statuses.add(a.status);
      instances.set(a.id, a.instance ?? 1);
      if (a.balloon?.text !== undefined) balloons.push(a.balloon.text);
    }
  });
  return {
    events,
    model,
    final: model.scene(),
    presentNames,
    statuses,
    balloons,
    instances,
    maxAgents,
  };
}

const results = new Map(FIXTURES.map((name) => [name, play(name)]));
const result = (name: (typeof FIXTURES)[number]): ReturnType<typeof play> => {
  const r = results.get(name);
  if (!r) throw new Error('missing result');
  return r;
};

describe.each(FIXTURES)('fixture %s', (name) => {
  it('plays from the first to the last event without exceptions and ends the session', () => {
    const { final, model } = result(name);
    expect(model.finished).toBe(true);
    expect(final.ended).toBe(true);
    expect(final.agents.length).toBeGreaterThan(5);
    expect(final.agents.every((a) => a.presence === 'gone')).toBe(true);
  });

  it('every team agent that appears is present at some moment', () => {
    const { events, presentNames } = result(name);
    const team = new Set(
      events
        .filter(
          (e) =>
            e.kind === 'agent_start' && e.agent_type !== undefined && isTeamAgent(e.agent_type),
        )
        .flatMap((e) => (e.agent_type === undefined ? [] : [e.agent_type])),
    );
    expect(team.size).toBeGreaterThan(5);
    for (const type of team) expect(presentNames.has(type), type).toBe(true);
    expect(presentNames.has('techlead')).toBe(true);
  });

  it('has one delivery per agent_end with a report (internal agents excluded)', () => {
    const { events, final } = result(name);
    const started = new Set(
      events.filter((e) => e.kind === 'agent_start' && e.agent_type !== '').map((e) => e.agent_id),
    );
    const ends = events.filter(
      (e) =>
        e.kind === 'agent_end' &&
        e.agent_type !== '' &&
        e.agent_id !== undefined &&
        started.has(e.agent_id) &&
        typeof e.payload.last_assistant_message === 'string' &&
        e.payload.last_assistant_message !== '',
    );
    const deliveries = final.agents.filter((a) => a.delivery);
    expect(deliveries).toHaveLength(ends.length);
    expect(new Set(deliveries.map((a) => a.delivery?.id))).toEqual(
      new Set(ends.map((e) => e.event_id)),
    );
    const ids = new Set(final.agents.map((a) => a.id));
    for (const a of deliveries)
      expect(ids.has(a.delivery?.toId ?? ''), `receiver of ${a.id}`).toBe(true);
  });

  it('parents follow the Agent calls (same as the fixture ground truth)', () => {
    const { final } = result(name);
    for (const truth of Object.values(expected(name).agents)) {
      if (truth.agent_id === 'main' || truth.parent === null) continue; // main thread, internal agents
      const agent = final.agents.find((a) => a.id === truth.agent_id);
      expect(agent?.parentId, truth.agent_id).toBe(truth.parent);
    }
  });

  it('balloon texts have at most 28 characters and never a path separator', () => {
    const { balloons } = result(name);
    expect(balloons.length).toBeGreaterThan(50);
    for (const text of balloons) {
      expect(Array.from(text).length).toBeLessThanOrEqual(BALLOON_MAX_CHARS);
      expect(text).not.toMatch(/[\\/]/);
    }
  });

  it('the TechLead waves become celebrate cues and the end of the project the double one', () => {
    const { final } = result(name);
    const waves = (final.cues ?? []).filter((c) => c.id.startsWith('wave-'));
    expect(waves.length).toBe(expected(name).waves.length);
    expect(waves.every((c) => c.cycles === 1)).toBe(true);
    expect(final.cues?.filter((c) => c.cycles === 2)).toEqual([
      { id: 'project', kind: 'celebrate', cycles: 2 },
    ]);
  });

  it('seeking forward step by step and seeking straight there give the same scene', () => {
    const { events, model } = result(name);
    const incremental = new ReplayModel(events);
    const direct = new ReplayModel(events);
    const target = model.durationMs * 0.6;
    for (let t = 0; t < target; t += 700) incremental.advance(700);
    incremental.seek(target);
    expect(incremental.scene()).toEqual(direct.seek(target));
    // and going back rebuilds from the start
    expect(incremental.seek(0).agents.length).toBeLessThanOrEqual(1);
  });

  it('compresses silences: the replay is much shorter than the recorded session', () => {
    const { events, model } = result(name);
    const real = Date.parse(events.at(-1)?.ts ?? '') - Date.parse(events[0]?.ts ?? '');
    expect(model.durationMs).toBeLessThan(real / 1.5);
  });
});

describe('produto-medio', () => {
  const { final, statuses, instances } = result('produto-medio');

  it('Explore is a visitor without area; the team has its roles and areas', () => {
    const explore = final.agents.filter((a) => a.name === 'Explore');
    expect(explore.length).toBeGreaterThanOrEqual(1);
    for (const a of explore) {
      expect(a.role).toBe('visitor');
      expect(a.area).toBeNull();
      expect(a.presence).toBe('gone');
    }
    const lead = final.agents.find((a) => a.name === 'lead-backend');
    expect([lead?.role, lead?.area]).toEqual(['lead', 'backend']);
    const sub = final.agents.find((a) => a.name === 'backend-api');
    expect([sub?.role, sub?.area]).toEqual(['sub', 'backend']);
    const main = final.agents.find((a) => a.id === 'main');
    expect([main?.name, main?.role, main?.area]).toEqual(['techlead', 'techlead', 'techlead']);
  });

  it('the internal /compact agent never enters the scene', () => {
    expect(final.agents.some((a) => a.name === '')).toBe(false);
  });

  it('shows needs-you (permission), paused and error states along the way', () => {
    expect(statuses.has('needs-you')).toBe(true);
    expect(statuses.has('paused')).toBe(true);
    expect(statuses.has('error')).toBe(true);
    expect(instances.size).toBeGreaterThan(25);
  });
});

describe('com-erro-e-correcao', () => {
  it('shows the agent stopped by the user', () => {
    expect(result('com-erro-e-correcao').statuses.has('frontend-performance-seo:stopped')).toBe(
      true,
    );
  });

  it('runs of the same agent one after the other are always instance 1 (the old one leaves)', () => {
    const { instances } = result('com-erro-e-correcao');
    expect([...instances.values()].every((n) => n === 1)).toBe(true);
  });
});

// ---------------------------------------------------------------------------------- small synthetic streams

let counter = 0;
function ev(offsetMs: number, partial: Partial<ReplayEvent> & { kind: string }): ReplayEvent {
  counter += 1;
  return {
    event_id: `e${String(counter)}`,
    ts: new Date(Date.UTC(2026, 9, 27, 12, 0, 0) + offsetMs).toISOString(),
    payload: {},
    ...partial,
  };
}

const base = (): ReplayEvent[] => [
  ev(0, { kind: 'session_start' }),
  ev(10, { kind: 'prompt', payload: { prompt: '/techlead faça uma landing' } }),
];

describe('rules on small streams', () => {
  it('main thread: /techlead makes the TechLead, anything else a visitor', () => {
    const lead = new ReplayModel(base());
    lead.seek(1000);
    expect(lead.scene().agents[0]).toMatchObject({
      id: 'main',
      name: 'techlead',
      role: 'techlead',
      area: 'techlead',
    });
    const other = new ReplayModel([ev(0, { kind: 'prompt', payload: { prompt: 'oi' } })]);
    other.seek(1000);
    expect(other.scene().agents[0]).toMatchObject({ id: 'main', role: 'visitor', area: null });
  });

  it('second simultaneous instance of the same agent type is instance 2 and leaves when it reports', () => {
    const events = [
      ...base(),
      ev(100, { kind: 'agent_start', agent_id: 'a1', agent_type: 'frontend-ui' }),
      ev(200, { kind: 'agent_start', agent_id: 'a2', agent_type: 'frontend-ui' }),
      ev(300, {
        kind: 'agent_end',
        agent_id: 'a2',
        agent_type: 'frontend-ui',
        payload: { last_assistant_message: 'pronto' },
      }),
      ev(400, {
        kind: 'agent_end',
        agent_id: 'a1',
        agent_type: 'frontend-ui',
        payload: { last_assistant_message: 'pronto' },
      }),
    ];
    const model = new ReplayModel(events);
    const at = (ms: number): SceneState => model.seek(ms);
    const s1 = at(250);
    expect(s1.agents.filter((a) => a.name === 'frontend-ui').map((a) => a.instance)).toEqual([
      1, 2,
    ]);
    const s2 = at(350);
    const second = s2.agents.find((a) => a.id === 'a2');
    expect([second?.presence, second?.status, second?.delivery?.toId]).toEqual([
      'gone',
      'delivered',
      'main',
    ]);
    const s3 = at(450);
    const first = s3.agents.find((a) => a.id === 'a1');
    expect([first?.presence, first?.activity, first?.status]).toEqual([
      'present',
      'sit',
      'delivered',
    ]);
  });

  it('parent comes from parent_agent_id, else from the pending Agent call of the matching type', () => {
    const events = [
      ...base(),
      ev(100, { kind: 'tool_start', tool: 'Agent', target: 'lead-frontend', tool_use_id: 't1' }),
      ev(110, { kind: 'agent_start', agent_id: 'L', agent_type: 'lead-frontend' }),
      ev(200, {
        kind: 'tool_start',
        agent_id: 'L',
        tool: 'Agent',
        target: 'frontend-ui',
        tool_use_id: 't2',
      }),
      ev(210, { kind: 'agent_start', agent_id: 'S', agent_type: 'frontend-ui' }),
      ev(220, {
        kind: 'agent_start',
        agent_id: 'P',
        agent_type: 'qa-unit-integracao',
        parent_agent_id: 'L',
      }),
    ];
    const model = new ReplayModel(events);
    const agents = model.seek(1000).agents;
    expect(agents.find((a) => a.id === 'L')?.parentId).toBe('main');
    expect(agents.find((a) => a.id === 'S')?.parentId).toBe('L');
    expect(agents.find((a) => a.id === 'P')?.parentId).toBe('L');
  });

  it('tool_start gives animation and balloon, tool_end thinks, tool_error shows the error for ~1 s', () => {
    const events = [
      ...base(),
      ev(100, { kind: 'agent_start', agent_id: 'S', agent_type: 'frontend-ui' }),
      ev(200, {
        kind: 'tool_start',
        agent_id: 'S',
        tool: 'Edit',
        target: 'C:\\Users\\usuario\\app\\src\\Header.tsx',
        tool_use_id: 'u1',
      }),
      ev(300, { kind: 'tool_end', agent_id: 'S', tool: 'Edit', tool_use_id: 'u1' }),
      ev(400, {
        kind: 'tool_start',
        agent_id: 'S',
        tool: 'Read',
        target: '/home/x/y/z.ts',
        tool_use_id: 'u2',
      }),
      ev(500, { kind: 'tool_error', agent_id: 'S', tool: 'Read', tool_use_id: 'u2' }),
      ev(5000, { kind: 'tool_start', agent_id: 'S', tool: 'Bash', tool_use_id: 'u3' }),
    ];
    const model = new ReplayModel(events);
    const s = (ms: number) => model.seek(ms).agents.find((a) => a.id === 'S');
    expect(s(250)).toMatchObject({
      activity: 'type',
      status: 'working',
      balloon: { kind: 'speech', text: 'Editando Header.tsx' },
    });
    expect(s(350)).toMatchObject({
      activity: 'think',
      status: 'thinking',
      balloon: { kind: 'thought' },
    });
    expect(s(450)).toMatchObject({ activity: 'read', balloon: { text: 'Lendo z.ts' } });
    expect(s(520)).toMatchObject({
      activity: 'error',
      status: 'error',
      balloon: { kind: 'status', status: 'error' },
    });
    expect(s(1400)).toMatchObject({ activity: 'error' }); // the pose lasts 1 s of replay time
    expect(s(1600)).toMatchObject({ activity: 'think', status: 'thinking' });
    expect(s(5100)).toMatchObject({ activity: 'type', balloon: { text: 'Rodando um comando' } });
  });

  it('the error pose is not undone if something else happened to the agent in the meantime', () => {
    const events = [
      ...base(),
      ev(100, { kind: 'agent_start', agent_id: 'S', agent_type: 'frontend-ui' }),
      ev(200, { kind: 'tool_error', agent_id: 'S', tool: 'Read', tool_use_id: 'u1' }),
      ev(400, { kind: 'tool_start', agent_id: 'S', tool: 'Grep', tool_use_id: 'u2' }),
    ];
    const model = new ReplayModel(events);
    expect(model.seek(1500).agents.find((a) => a.id === 'S')).toMatchObject({
      activity: 'read',
      status: 'working',
    });
  });

  it('permission request, question and permission_prompt → wave + needs-you; the next tool event returns', () => {
    const events = [
      ...base(),
      ev(100, { kind: 'agent_start', agent_id: 'S', agent_type: 'backend-api' }),
      ev(200, { kind: 'permission_request', agent_id: 'S', tool: 'Bash' }),
      ev(300, { kind: 'tool_end', agent_id: 'S', tool: 'Bash' }),
      ev(400, { kind: 'question', tool: 'AskUserQuestion', target: 'Qual?' }),
      ev(600, { kind: 'tool_end', tool: 'AskUserQuestion' }),
      ev(700, { kind: 'notification', payload: { notification_type: 'idle_prompt' } }),
      ev(800, { kind: 'notification', payload: { notification_type: 'permission_prompt' } }),
    ];
    const model = new ReplayModel(events);
    const at = (ms: number, id: string) => model.seek(ms).agents.find((a) => a.id === id);
    expect(at(250, 'S')).toMatchObject({
      activity: 'wave',
      status: 'needs-you',
      balloon: { kind: 'status', status: 'needs-you' },
    });
    expect(at(350, 'S')).toMatchObject({ status: 'thinking' });
    expect(at(450, 'main')).toMatchObject({ activity: 'wave', status: 'needs-you' });
    expect(at(650, 'main')).toMatchObject({ status: 'thinking' });
    expect(at(750, 'main')).toMatchObject({ status: 'thinking' }); // idle_prompt is not a request
    expect(at(850, 'main')).toMatchObject({ status: 'needs-you' });
  });

  it('pause → paused, resume → back to what it was doing; stop_agent → idle/stopped', () => {
    const events = [
      ...base(),
      ev(100, { kind: 'agent_start', agent_id: 'S', agent_type: 'backend-api' }),
      ev(200, {
        kind: 'tool_start',
        agent_id: 'S',
        tool: 'Write',
        target: 'a/b/c.ts',
        tool_use_id: 'u1',
      }),
      ev(300, { kind: 'user_action', agent_id: 'S', action: 'pause', outcome: 'applied' }),
      ev(400, { kind: 'user_action', agent_id: 'S', action: 'resume', outcome: 'applied' }),
      ev(500, { kind: 'user_action', agent_id: 'S', action: 'stop_agent', outcome: 'queued' }),
      ev(600, { kind: 'user_action', agent_id: 'S', action: 'stop_agent', outcome: 'applied' }),
      ev(700, { kind: 'tool_start', agent_id: 'S', tool: 'Read', target: 'x', tool_use_id: 'u2' }),
    ];
    const model = new ReplayModel(events);
    const s = (ms: number) => model.seek(ms).agents.find((a) => a.id === 'S');
    expect(s(350)).toMatchObject({
      activity: 'paused',
      status: 'paused',
      balloon: { status: 'paused' },
    });
    expect(s(450)).toMatchObject({
      activity: 'type',
      status: 'working',
      balloon: { text: 'Editando c.ts' },
    });
    expect(s(550)).toMatchObject({ status: 'working' }); // only "applied" counts
    expect(s(650)).toMatchObject({ activity: 'idle', status: 'stopped' });
    expect(s(750)).toMatchObject({ activity: 'idle', status: 'stopped' }); // a stopped agent is not revived
  });

  it('agent_end without a report → idle, no delivery; session_end → everybody gone and ended', () => {
    const events = [
      ...base(),
      ev(100, { kind: 'agent_start', agent_id: 'S', agent_type: 'backend-api' }),
      ev(200, { kind: 'agent_end', agent_id: 'S', agent_type: 'backend-api' }),
      ev(300, { kind: 'agent_start', agent_id: 'X', agent_type: '' }),
      ev(310, {
        kind: 'agent_end',
        agent_id: 'X',
        agent_type: '',
        payload: { last_assistant_message: 'resumo' },
      }),
      ev(400, { kind: 'session_end' }),
    ];
    const model = new ReplayModel(events);
    const mid = model.seek(350);
    expect(mid.agents.map((a) => a.id)).toEqual(['main', 'S']);
    expect(mid.agents[1]).toMatchObject({
      activity: 'sit',
      status: 'idle',
      delivery: null,
      presence: 'present',
    });
    expect(mid.ended).toBe(false);
    const end = model.seek(1000);
    expect(end.ended).toBe(true);
    expect(end.agents.every((a) => a.presence === 'gone')).toBe(true);
  });

  it('long silences become 1 s; short gaps stay as they are', () => {
    const model = new ReplayModel([
      ev(0, { kind: 'session_start' }),
      ev(2000, { kind: 'prompt', payload: { prompt: '/techlead' } }),
      ev(60_000, { kind: 'stop' }),
      ev(60_500, { kind: 'session_end' }),
    ]);
    expect(model.steps.filter((s) => s.event).map((s) => s.at)).toEqual([0, 2000, 3000, 3500]);
    expect(model.durationMs).toBe(3500);
  });

  it('lines that are not events are skipped and counted', () => {
    const good = JSON.stringify(ev(0, { kind: 'session_start' }));
    const { events, skipped } = parseJsonl(`${good}\n\nnot json\n{"kind":1}\n[1]\n${good}\n`);
    expect(events).toHaveLength(2);
    expect(skipped).toBe(3);
  });
});

describe('balloon phrases', () => {
  it('follows the tool table of the briefing', () => {
    const t = (tool: string, target?: string) => describeTool(tool, target);
    expect(t('Edit', 'a/b/Foo.tsx')).toEqual({ activity: 'type', text: 'Editando Foo.tsx' });
    expect(t('Write', 'C:\\x\\y.md')).toEqual({ activity: 'type', text: 'Editando y.md' });
    expect(t('NotebookEdit', 'n.ipynb').activity).toBe('type');
    expect(t('MultiEdit', 'm.ts').text).toBe('Editando m.ts');
    expect(t('Read', 'src/app.ts')).toEqual({ activity: 'read', text: 'Lendo app.ts' });
    expect(t('Grep', 'foo')).toEqual({ activity: 'read', text: 'Procurando no código' });
    expect(t('Glob', '**/*')).toEqual({ activity: 'read', text: 'Procurando no código' });
    expect(t('Bash', 'rm -rf /')).toEqual({ activity: 'type', text: 'Rodando um comando' });
    expect(t('PowerShell', 'dir')).toEqual({ activity: 'type', text: 'Rodando um comando' });
    expect(t('Agent', 'lead-qa')).toEqual({ activity: 'type', text: 'Delegando ao QA' });
    expect(t('Task', 'Explore')).toEqual({ activity: 'type', text: 'Delegando ao Explore' });
    expect(t('WebFetch', 'https://x.test')).toEqual({
      activity: 'read',
      text: 'Pesquisando na web',
    });
    expect(t('WebSearch', 'q').text).toBe('Pesquisando na web');
    expect(t('TodoWrite')).toEqual({ activity: 'think', text: 'Usando TodoWrite' });
  });

  it('only the file name, never the path, arguments or content; at most 28 characters', () => {
    expect(baseName('C:\\Users\\usuario\\projetos\\x\\apps\\web\\Header.tsx')).toBe('Header.tsx');
    expect(baseName('/a/b/')).toBe('b');
    expect(baseName(undefined)).toBe('arquivo');
    const long = describeTool('Edit', 'a/b/um-nome-de-arquivo-realmente-muito-comprido.tsx').text;
    expect(Array.from(long)).toHaveLength(28);
    expect(long.endsWith('…')).toBe(true);
    expect(
      describeTool('Agent', 'general-purpose-with-a-very-long-name').text.length,
    ).toBeLessThanOrEqual(28);
    expect(
      describeTool('mcp__server__a_very_long_tool_name_here', undefined).text.length,
    ).toBeLessThanOrEqual(28);
    expect(clipText('a/b\\c\nd')).toBe('a b c d');
  });
});

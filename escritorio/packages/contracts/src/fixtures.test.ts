import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkFixture } from '../../../tests/fixtures/generator/check.ts';
import { formatJson } from '../../../tests/fixtures/generator/json-format.ts';
import { generate } from '../../../tests/fixtures/generator/run.ts';
import { scenarioByName } from '../../../tests/fixtures/generator/scenarios/index.ts';
import type { AgentSummary, FixtureSummary } from '../../../tests/fixtures/generator/summary.ts';
import type { NormalizedEvent } from './events.ts';

/*
 * Event fixtures of tests/fixtures/events (generator: tests/fixtures/generator, README: tests/fixtures/README.md).
 * Every line must be valid in the contract, ids/ordering/pairing/hierarchy invariants must hold, the aggregates
 * recomputed from the JSONL must equal `<name>.expected.json`, and regenerating with the default seed must give
 * the same bytes.
 */
const EVENTS = fileURLToPath(new URL('../../../tests/fixtures/events/', import.meta.url));
const CORPUS = fileURLToPath(
  new URL('../../../docs/seguranca/corpus-segredos.md', import.meta.url),
);
const MAX_BYTES = 8 * 1024 * 1024;
const MIN = 60_000;

interface Loaded {
  readonly name: string;
  readonly text: string;
  readonly expectedText: string;
  readonly expected: FixtureSummary;
}

function load(name: string): Loaded {
  const text = readFileSync(`${EVENTS}${name}.jsonl`, 'utf8');
  const expectedText = readFileSync(`${EVENTS}${name}.expected.json`, 'utf8');
  return { name, text, expectedText, expected: JSON.parse(expectedText) as FixtureSummary };
}

/** `mascarar` snippets of the secrets corpus (values are never printed: only the case id). */
function corpusSnippets(): { id: string; snippet: string }[] {
  const md = readFileSync(CORPUS, 'utf8');
  const block =
    /^<!-- corpus:begin -->\r?\n([\s\S]*?)^<!-- corpus:end -->\r?$/m.exec(md)?.[1] ?? '';
  const body = block.slice(block.indexOf('```jsonl') + 8, block.lastIndexOf('```'));
  return body
    .split(/\r?\n/)
    .filter((l) => l.trim() !== '')
    .flatMap((l) => {
      const c = JSON.parse(l) as { id: string; mascarar: string[] };
      return c.mascarar.map((snippet) => ({ id: c.id, snippet }));
    });
}

const team = (s: FixtureSummary): AgentSummary[] =>
  Object.values(s.agents).filter((a) => a.role !== 'visitor');
const subsOf = (s: FixtureSummary): AgentSummary[] =>
  Object.values(s.agents).filter((a) => a.role === 'sub');
const leadsOf = (s: FixtureSummary): AgentSummary[] =>
  Object.values(s.agents).filter((a) => a.role === 'lead');
const stoppedAgents = (s: FixtureSummary): Set<string> =>
  new Set(
    s.pending_tool_uses.filter((p) => p.reason === 'denied_by_stop_agent').map((p) => p.agent),
  );

const FIXTURES = ['landing-pequena', 'produto-medio', 'com-erro-e-correcao'] as const;
const loaded = new Map(FIXTURES.map((n) => [n, load(n)]));
const events = new Map<string, NormalizedEvent[]>();
const get = (name: (typeof FIXTURES)[number]): Loaded => {
  const l = loaded.get(name);
  if (!l) throw new Error(`fixture ${name} not loaded`);
  return l;
};

describe.each(FIXTURES)('fixture %s', (name) => {
  const fixture = get(name);

  it('passes every invariant and matches the expected aggregates', () => {
    const result = checkFixture(fixture.text, fixture.expected);
    expect(result.errors).toEqual([]);
    expect(result.events).toHaveLength(fixture.expected.events);
    events.set(name, result.events);
  });

  it('regenerates byte for byte with the default seed (deterministic)', () => {
    const scenario = scenarioByName(name);
    if (!scenario) throw new Error(`no scenario ${name}`);
    const again = generate(scenario, scenario.defaultSeed);
    const sha = (t: string): string => createHash('sha256').update(t, 'utf8').digest('hex');
    expect(sha(again.jsonl)).toBe(sha(fixture.text));
    expect(formatJson(again.expected)).toBe(fixture.expectedText);
  });

  it('stays within 8 MB, has masked markers, usage and a single fictitious user', () => {
    expect(statSync(`${EVENTS}${name}.jsonl`).size).toBeLessThanOrEqual(MAX_BYTES);
    expect(fixture.expected.redacted_events).toBeGreaterThanOrEqual(2);
    expect(fixture.expected.kinds.usage).toBeGreaterThan(0);
    expect(fixture.text).not.toMatch(/C:\\\\Users\\\\(?!usuario\\\\)/);
    expect(fixture.text).not.toMatch(/@(?!example\.test)[a-z0-9-]+\.[a-z]{2,}/i);
  });

  it('copies no value of the secrets corpus', () => {
    const leaked = corpusSnippets()
      .filter((c) => fixture.text.includes(c.snippet))
      .map((c) => c.id);
    expect(leaked).toEqual([]);
  });

  it('has realistic durations (subs 2–20 min, delegating leads 10–60 min)', () => {
    const s = fixture.expected;
    const stopped = stoppedAgents(s);
    for (const sub of subsOf(s).filter((a) => a.agent_id === null || !stopped.has(a.agent_id))) {
      expect(sub.duration_ms, sub.name).toBeGreaterThanOrEqual(2 * MIN);
      expect(sub.duration_ms, sub.name).toBeLessThanOrEqual(20 * MIN);
    }
    const delegating = new Set(Object.values(s.agents).map((a) => a.parent));
    for (const lead of leadsOf(s)) {
      const min = delegating.has(lead.agent_id) ? 10 : 5;
      expect(lead.duration_ms, lead.name).toBeGreaterThanOrEqual(min * MIN);
      expect(lead.duration_ms, lead.name).toBeLessThanOrEqual(60 * MIN);
    }
  });
});

describe('scenario coverage', () => {
  it('landing-pequena: ~10 team agents, 3 waves, a visitor', () => {
    const s = get('landing-pequena').expected;
    expect(s.events).toBeGreaterThanOrEqual(800);
    expect(s.events).toBeLessThanOrEqual(2000);
    expect(team(s)).toHaveLength(10);
    expect(s.waves).toHaveLength(3);
    expect(s.totals.visitors).toBeGreaterThanOrEqual(1);
    expect(s.kinds.question).toBeGreaterThan(0);
  });

  it('produto-medio: ~25 team agents, 4 waves, question, permission, compact, notification, user actions', () => {
    const s = get('produto-medio').expected;
    expect(s.events).toBeGreaterThanOrEqual(4000);
    expect(s.events).toBeLessThanOrEqual(8000);
    expect(team(s)).toHaveLength(25);
    expect(s.waves).toHaveLength(4);
    expect(s.kinds.question).toBeGreaterThan(0);
    expect(s.kinds.permission_request).toBeGreaterThan(0);
    expect(s.kinds.compact).toBeGreaterThan(0);
    expect(s.kinds.notification).toBeGreaterThan(0);
    expect(s.internal_agents.length).toBeGreaterThan(0);
    expect(s.totals.visitors).toBeGreaterThanOrEqual(1);
    const actions = (events.get('produto-medio') ?? []).flatMap((e) =>
      e.kind === 'user_action' ? [`${e.action}/${e.outcome}`] : [],
    );
    expect(actions).toEqual(
      expect.arrayContaining([
        'message/queued',
        'message/delivered',
        'pause/applied',
        'resume/applied',
      ]),
    );
  });

  it('com-erro-e-correcao: failure, lead correction, reverification by QA and a stop by the user', () => {
    const s = get('com-erro-e-correcao').expected;
    const list = events.get('com-erro-e-correcao') ?? [];
    expect(s.events).toBeGreaterThanOrEqual(1500);
    expect(s.events).toBeLessThanOrEqual(4000);
    expect(s.kinds.tool_error).toBeGreaterThan(0);
    expect(s.corrections.length).toBeGreaterThanOrEqual(1);
    expect(s.corrections.every((c) => c.agent_type?.startsWith('lead-') === true)).toBe(true);
    expect(s.reverifications.length).toBeGreaterThanOrEqual(1);
    expect(s.reverifications.every((r) => r.agent_type?.startsWith('qa-') === true)).toBe(true);
    const caveats = list.filter(
      (e) =>
        e.kind === 'agent_end' &&
        typeof e.payload.last_assistant_message === 'string' &&
        e.payload.last_assistant_message.includes('CONCLUIDO_COM_RESSALVAS'),
    );
    expect(caveats.length).toBeGreaterThan(0);
    const stops = list.filter((e) => e.kind === 'user_action' && e.action === 'stop_agent');
    expect(stops.map((e) => (e.kind === 'user_action' ? e.outcome : ''))).toEqual([
      'queued',
      'applied',
    ]);
    expect(s.pending_tool_uses).toEqual([
      expect.objectContaining({ reason: 'denied_by_stop_agent', agent: stops[0]?.agent_id }),
    ]);
  });
});

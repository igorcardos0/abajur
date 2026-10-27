import {
  NormalizedEventSchema,
  isUuidV7,
  resolveAgent,
  type NormalizedEvent,
} from '../../../packages/contracts/src/index.ts';
import { summarizeEvents, type FixtureSummary } from './summary.ts';

/*
 * Fixture validator (used by validate.ts and by packages/contracts/src/fixtures.test.ts). Error messages carry the
 * line number and the reason (field path, ids), never the payload.
 */

export interface CheckResult {
  readonly errors: string[];
  readonly events: NormalizedEvent[];
  readonly recomputed: FixtureSummary | undefined;
}

const MAX_ERRORS = 50;

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    const obj = value as Record<string, unknown>;
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Lists the paths where two JSON values differ (values only for short scalars: never payloads). */
export function diffPaths(
  expected: unknown,
  actual: unknown,
  path = '$',
  out: string[] = [],
): string[] {
  if (out.length >= MAX_ERRORS) return out;
  if (canonical(expected) === canonical(actual)) return out;
  const isObj = (v: unknown): v is Record<string, unknown> =>
    v !== null && typeof v === 'object' && !Array.isArray(v);
  if (isObj(expected) && isObj(actual)) {
    const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
    for (const k of [...keys].sort()) diffPaths(expected[k], actual[k], `${path}.${k}`, out);
    return out;
  }
  if (Array.isArray(expected) && Array.isArray(actual) && expected.length === actual.length) {
    expected.forEach((v, i) => diffPaths(v, actual[i], `${path}[${String(i)}]`, out));
    return out;
  }
  const show = (v: unknown): string => {
    const s = canonical(v);
    return s.length <= 80 ? s : `${s.slice(0, 77)}...`;
  };
  out.push(`${path}: esperado ${show(expected)}, recalculado ${show(actual)}`);
  return out;
}

export function checkFixture(text: string, expected: FixtureSummary): CheckResult {
  const errors: string[] = [];
  const fail = (msg: string): void => {
    if (errors.length < MAX_ERRORS) errors.push(msg);
  };
  const events: NormalizedEvent[] = [];
  const lineOf = new Map<NormalizedEvent, number>();

  // 1. Every line valid in NormalizedEventSchema.
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  lines.forEach((line, i) => {
    const n = i + 1;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      fail(`linha ${String(n)}: JSON inválido`);
      return;
    }
    const parsed = NormalizedEventSchema.safeParse(raw);
    if (!parsed.success) {
      fail(
        `linha ${String(n)}: fora do schema (${parsed.error.issues.map((x) => x.path.join('.') || x.code).join(', ')})`,
      );
      return;
    }
    events.push(parsed.data);
    lineOf.set(parsed.data, n);
  });
  const at = (e: NormalizedEvent): number => lineOf.get(e) ?? 0;

  // 2. event_id unique and UUIDv7.
  const ids = new Map<string, number>();
  for (const e of events) {
    if (!isUuidV7(e.event_id)) fail(`linha ${String(at(e))}: event_id não é UUIDv7`);
    const seen = ids.get(e.event_id);
    if (seen !== undefined)
      fail(`linha ${String(at(e))}: event_id repetido (linha ${String(seen)})`);
    else ids.set(e.event_id, at(e));
  }

  // 3. ts non-decreasing per session.
  const lastTs = new Map<string, string>();
  for (const e of events) {
    const prev = lastTs.get(e.session_id);
    if (prev !== undefined && e.ts < prev)
      fail(`linha ${String(at(e))}: ts decrescente na sessão ${e.session_id}`);
    lastTs.set(e.session_id, e.ts);
  }

  // 4. Every tool_start/question has its tool_end/tool_error later (except the documented pending ones).
  const pending = new Map(expected.pending_tool_uses.map((p) => [p.tool_use_id, p.reason]));
  const starts = new Map<string, NormalizedEvent>();
  const ended = new Set<string>();
  for (const e of events) {
    if (e.tool_use_id === undefined) continue;
    const key = `${e.session_id}|${e.tool_use_id}`;
    if (e.kind === 'tool_start' || e.kind === 'question') {
      if (starts.has(key))
        fail(`linha ${String(at(e))}: tool_use_id ${e.tool_use_id} iniciado duas vezes`);
      starts.set(key, e);
    } else if (e.kind === 'tool_end' || e.kind === 'tool_error') {
      if (!starts.has(key))
        fail(`linha ${String(at(e))}: ${e.kind} sem tool_start antes (${e.tool_use_id})`);
      if (ended.has(key))
        fail(`linha ${String(at(e))}: tool_use_id ${e.tool_use_id} encerrado duas vezes`);
      ended.add(key);
    }
  }
  for (const [key, e] of starts) {
    const id = e.tool_use_id ?? '';
    if (!ended.has(key) && !pending.has(id))
      fail(
        `linha ${String(at(e))}: ${e.kind} sem tool_end/tool_error (${id}) e fora da lista de pendentes`,
      );
    if (ended.has(key) && pending.has(id))
      fail(`tool_use_id ${id} listado como pendente mas foi encerrado`);
  }

  // 5. Every agent with events has agent_start before and agent_end after them (internal agents: only agent_end).
  const internal = new Set(expected.internal_agents.map((a) => a.agent_id));
  const byAgent = new Map<string, NormalizedEvent[]>();
  for (const e of events) {
    if (e.agent_id === undefined) continue;
    const list = byAgent.get(e.agent_id) ?? [];
    list.push(e);
    byAgent.set(e.agent_id, list);
  }
  for (const [agent, list] of byAgent) {
    const first = list[0];
    const last = list[list.length - 1];
    if (!first || !last) continue;
    if (internal.has(agent)) {
      if (list.length !== 1 || first.kind !== 'agent_end' || first.agent_type !== '')
        fail(
          `linha ${String(at(first))}: agente interno ${agent} deveria ter só um agent_end com agent_type ""`,
        );
      continue;
    }
    if (first.kind !== 'agent_start')
      fail(`linha ${String(at(first))}: primeiro evento do agente ${agent} não é agent_start`);
    if (last.kind !== 'agent_end')
      fail(`linha ${String(at(last))}: último evento do agente ${agent} não é agent_end`);
    if (list.filter((x) => x.kind === 'agent_start').length !== 1)
      fail(`agente ${agent}: agent_start repetido`);
    if (list.filter((x) => x.kind === 'agent_end').length !== 1)
      fail(`agente ${agent}: agent_end repetido`);
  }

  // 6. Hierarchy coherent with the catalog: lead <- main (techlead); sub <- its lead; spawn target = child type.
  const agentType = new Map<string, string>();
  for (const e of events)
    if (e.kind === 'agent_start' && e.agent_id) agentType.set(e.agent_id, e.agent_type ?? '');
  const spawnTarget = new Map<string, string>();
  for (const e of events)
    if (e.kind === 'tool_start' && e.tool === 'Agent' && e.tool_use_id)
      spawnTarget.set(e.tool_use_id, e.target ?? '');
  const parentOf = new Map<string, string>();
  for (const e of events) {
    if (e.kind !== 'tool_end' || e.spawned_agent_id === undefined) continue;
    const child = e.spawned_agent_id;
    const parent = e.agent_id ?? 'main';
    parentOf.set(child, parent);
    const childType = agentType.get(child);
    if (childType === undefined) {
      fail(`linha ${String(at(e))}: spawned_agent_id ${child} sem agent_start`);
      continue;
    }
    if (spawnTarget.get(e.tool_use_id ?? '') !== childType)
      fail(`linha ${String(at(e))}: subagent_type do Agent difere do agent_type do filho ${child}`);
    const resolved = resolveAgent(childType);
    if (resolved.kind !== 'team') continue;
    if (resolved.role === 'lead' && parent !== 'main')
      fail(
        `linha ${String(at(e))}: lead ${childType} lançado por ${parent} (esperado: techlead/main)`,
      );
    if (resolved.role === 'sub') {
      const parentType = parent === 'main' ? undefined : agentType.get(parent);
      if (parentType !== resolved.lead)
        fail(
          `linha ${String(at(e))}: sub ${childType} lançado por ${parentType ?? parent} (esperado: ${resolved.lead ?? '?'})`,
        );
    }
  }
  for (const [agent, type] of agentType) {
    if (!parentOf.has(agent))
      fail(`agente ${agent} (${type}) sem PostToolUse(Agent) do pai com spawned_agent_id`);
  }
  for (const e of events) {
    if (e.kind === 'usage' && e.agent_id && e.parent_agent_id !== undefined) {
      if (parentOf.get(e.agent_id) !== e.parent_agent_id)
        fail(
          `linha ${String(at(e))}: parent_agent_id do transcript difere do pai derivado dos hooks`,
        );
    }
  }

  // 7. Aggregates recomputed from the JSONL equal the expected values of the scenario.
  let recomputed: FixtureSummary | undefined;
  if (events.length === lines.length) {
    recomputed = summarizeEvents(
      events,
      { fixture: expected.fixture, seed: expected.seed, scale: expected.scale },
      pending,
    );
    for (const d of diffPaths(expected, recomputed)) fail(`agregado difere: ${d}`);
  }
  return { errors, events, recomputed };
}

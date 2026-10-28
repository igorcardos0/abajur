// Test helpers (excluded from coverage by vitest.config.ts): schema-valid events, fixtures, deep freeze.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NormalizedEventSchema, type EventKind, type UserAction } from '@escritorio/contracts';
import type { RedactedEvent } from '../../ports.ts';
import { assumeRedacted } from '../../trusted.ts';

export const SID = 'sess-test-0001';
export const PROJECT = 'C:\\Users\\usuario\\projetos\\loja';
export const T0 = Date.parse('2026-10-27T12:00:00.000Z');

let counter = 0;

/** Valid, unique, increasing lowercase UUIDv7. */
export function nextEventId(): string {
  counter += 1;
  return `01900000-0000-7000-8000-${counter.toString(16).padStart(12, '0')}`;
}

export function iso(ms: number): string {
  return new Date(ms).toISOString();
}

type ObservedKind = Exclude<EventKind, 'user_action'>;
type Extra = Record<string, unknown>;

/** An observed event at `T0 + t` ms; `fields` override any field (validated by the contract schema). */
export function ev(kind: ObservedKind, t: number, fields: Extra = {}): RedactedEvent {
  const raw = {
    event_id: nextEventId(),
    schema_version: 1,
    source: 'hook',
    session_id: SID,
    project_dir: PROJECT,
    ts: iso(T0 + t),
    redact_version: 'test',
    payload: {},
    ...fields,
    kind,
  };
  return assumeRedacted(NormalizedEventSchema.parse(raw));
}

/** A `user_action` (`source: "app"`). */
export function act(
  action: UserAction,
  outcome: 'queued' | 'delivered' | 'unconfirmed' | 'failed' | 'applied' | 'cancelled' | 'rejected',
  t: number,
  fields: Extra = {},
): RedactedEvent {
  const raw = {
    event_id: nextEventId(),
    schema_version: 1,
    source: 'app',
    session_id: SID,
    project_dir: PROJECT,
    ts: iso(T0 + t),
    redact_version: 'test',
    payload: {},
    confirmation: 'none',
    ...fields,
    kind: 'user_action',
    action,
    outcome,
  };
  return assumeRedacted(NormalizedEventSchema.parse(raw));
}

/** Same event (same `event_id`) again. */
export function again(e: RedactedEvent): RedactedEvent {
  return assumeRedacted({ ...e });
}

export interface ExpectedAgent {
  agent_id: string | null;
  agent_type: string | null;
  name: string;
  role: string;
  parent: string | null;
  start: string;
  end: string;
  duration_ms: number;
  tool_calls: number;
  tool_errors: number;
  messages: number;
  tokens: { input: number; output: number; cache_creation: number; cache_read: number };
  files_written: string[];
  files_read: number;
}

export interface Expected {
  fixture: string;
  sessions: string[];
  events: number;
  agents: Record<string, ExpectedAgent>;
  pending_tool_uses: { tool_use_id: string; agent: string; tool: string; reason: string }[];
  internal_agents: { agent_id: string; end: string }[];
  totals: {
    agents: number;
    team_agents: number;
    visitors: number;
    tool_calls: number;
    tool_errors: number;
    tokens: { input: number; output: number; cache_creation: number; cache_read: number };
  };
}

export const FIXTURES = ['landing-pequena', 'produto-medio', 'com-erro-e-correcao'] as const;
export type FixtureName = (typeof FIXTURES)[number];

const cache = new Map<string, { events: RedactedEvent[]; expected: Expected }>();

function fixturePath(file: string): string {
  return fileURLToPath(new URL(`../../../../../tests/fixtures/events/${file}`, import.meta.url));
}

/** Reads a versioned fixture (masked data: `assumeRedacted` is legitimate here). */
export function loadFixture(name: FixtureName): { events: RedactedEvent[]; expected: Expected } {
  const hit = cache.get(name);
  if (hit !== undefined) return hit;
  const events = readFileSync(fixturePath(`${name}.jsonl`), 'utf8')
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => assumeRedacted(NormalizedEventSchema.parse(JSON.parse(line))));
  const expected = JSON.parse(
    readFileSync(fixturePath(`${name}.expected.json`), 'utf8'),
  ) as Expected;
  const loaded = { events, expected };
  cache.set(name, loaded);
  return loaded;
}

/** Recursive `Object.freeze` (skips what is already frozen: shared structure is frozen once). */
export function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
  return value;
}

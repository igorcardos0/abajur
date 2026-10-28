// SEC-009 / AUT-06 (revisão O3 antecipada): a `RedactedEvent` cannot be fabricated by a cast. Only the redact engine
// and the explicit trust boundary (`@escritorio/core/trusted`) register events; the reducer and the metrics drop the
// free text of anything else. Synthetic values only.
import { NormalizedEventSchema, type NormalizedEvent } from '@escritorio/contracts';
import { describe, expect, it } from 'vitest';
import * as core from './index.ts';
import { computeSessionMetrics, deriveSessionView, reduceAll } from './index.ts';
import type { RedactedEvent } from './ports.ts';
import { redactNormalizedEvent } from './redact/index.ts';
import { assumeRedacted, isRedacted, trustRedacted } from './trusted.ts';

const RAW_TEXT = 'deploy --senha EXEMPLOFALSO-nao-pode-aparecer-0001';
const SID = 'sess-forja-0001';

function raw(kind: string, t: number, fields: Record<string, unknown> = {}): NormalizedEvent {
  return NormalizedEventSchema.parse({
    event_id: `01900000-0000-7000-8888-${t.toString(16).padStart(12, '0')}`,
    schema_version: 1,
    source: 'hook',
    session_id: SID,
    project_dir: null,
    ts: new Date(Date.parse('2026-10-28T10:00:00.000Z') + t).toISOString(),
    redact_version: 'forjado',
    payload: {},
    ...fields,
    kind,
  });
}

function at(i: number): NormalizedEvent {
  const e = stream()[i];
  if (e === undefined) throw new Error(`no event ${String(i)}`);
  return e;
}

const stream = (): NormalizedEvent[] => [
  raw('session_start', 0),
  raw('prompt', 10, { payload: { prompt: RAW_TEXT } }),
  raw('tool_start', 20, {
    tool: 'Bash',
    tool_use_id: 'b1',
    target: RAW_TEXT,
    payload: { tool_input: { command: RAW_TEXT } },
  }),
  raw('tool_end', 30, { tool: 'Write', tool_use_id: 'w1', target: `C:/x/${RAW_TEXT}.env` }),
  raw('tool_error', 40, { tool: 'Bash', tool_use_id: 'b2', target: RAW_TEXT }),
];

describe('RedactedEvent is not forgeable (SEC-009)', () => {
  it('a cast does not verify an event', () => {
    const forged = stream().map((e) => e as RedactedEvent);
    expect(forged.some(isRedacted)).toBe(false);
    expect(isRedacted({ ...trustRedacted(at(0), 'fixture') })).toBe(false);
    expect(isRedacted(null)).toBe(false);
    expect(isRedacted('x')).toBe(false);
  });

  it('forged events are reduced without their free text: state, views and metrics never show it', () => {
    const forged = stream().map((e) => e as RedactedEvent);
    const state = reduceAll(forged);
    const view = deriveSessionView(state, SID, Date.parse('2026-10-28T10:00:00.035Z'));
    const metrics = computeSessionMetrics(forged);
    const surface = JSON.stringify([state, view, metrics]);
    expect(surface.includes('EXEMPLOFALSO')).toBe(false);
    // Structural fields still count: the scene and the metrics keep moving.
    expect(state.events).toBe(forged.length);
    expect(view?.totals.toolCalls).toBe(1);
    expect(view?.totals.toolErrors).toBe(1);
    expect(metrics).not.toBeNull();
  });

  it('control: the same events through the trust boundary keep their text', () => {
    const trusted = stream().map((e) => trustRedacted(e, 'fixture'));
    expect(JSON.stringify(reduceAll(trusted)).includes('EXEMPLOFALSO')).toBe(true);
  });

  it('redactNormalizedEvent output is verified and frozen', () => {
    const out = redactNormalizedEvent(at(2));
    expect(isRedacted(out)).toBe(true);
    expect(Object.isFrozen(out)).toBe(true);
  });

  it('trustRedacted gives a frozen copy, the same one for the same object, without freezing the input', () => {
    const input = at(1);
    const a = trustRedacted(input, 'store');
    const b = trustRedacted(input, 'ipc');
    expect(a).toBe(b);
    expect(a).not.toBe(input);
    expect(a).toEqual(input);
    expect(Object.isFrozen(a)).toBe(true);
    expect(Object.isFrozen(input)).toBe(false);
    expect(trustRedacted(a, 'store')).toBe(a);
    expect(assumeRedacted(input)).toBe(a);
  });

  it('the main entry exports no way to register an event (SEC-044: not even the legacy assumeRedacted)', () => {
    const names = Object.keys(core);
    expect(names).toContain('isRedacted');
    for (const hidden of ['assumeRedacted', 'markRedacted', 'trustRedacted', 'verifiedEvent']) {
      expect(names).not.toContain(hidden);
    }
  });
});

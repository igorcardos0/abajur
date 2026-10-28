// Integration redact → reducer → views → balloon (O1-BE-02a, RF-04/RNF-09): every positive case of the secrets corpus
// (docs/seguranca/corpus-segredos.md) and of the regression file goes through the hook path (`redactNormalizedEvent`),
// is reduced into the office-state and derived at several instants with the balloon phrases (`phrase`, both budgets).
// The serialized state, the snapshot and the views must hold 0 occurrences of any secret span. Output lists ids only.
import {
  NormalizedEventSchema,
  TARGET_MAX_LENGTH,
  type NormalizedEvent,
} from '@escritorio/contracts';
import { describe, expect, it } from 'vitest';
import { balloonFor } from '../balloon/index.ts';
import { BALLOON_PHASES, type RedactedEvent } from '../ports.ts';
import { assumeRedacted } from '../trusted.ts';
import { redactNormalizedEvent } from '../redact/index.ts';
import { loadCorpus, loadRegression, type CorpusCase } from '../redact/test-utils/corpus.ts';
import { createSnapshot, deriveAgentView, deriveSessionView, reduceAll } from './index.ts';
import type { OfficeState } from './types.ts';

const T0 = Date.parse('2026-10-28T09:00:00.000Z');
const LEAD = 'a1111111111111111';
const POSITIVES = [...loadCorpus(), ...loadRegression()].filter(
  (c) => c.polaridade === 'positivo' && c.mascarar.length > 0,
);

let seq = 0;
function eventId(): string {
  seq += 1;
  return `01900000-0000-7000-9000-${seq.toString(16).padStart(12, '0')}`;
}

/** Raw (unmasked) events of one case: the secret goes in `target` and in the payload of every kind that carries one. */
function rawEvents(c: CorpusCase): NormalizedEvent[] {
  const sid = `corpus-${c.id}`;
  const text = c.entrada;
  const target = text.length <= TARGET_MAX_LENGTH ? { target: text } : {};
  const base = (kind: string, t: number, fields: Record<string, unknown> = {}): NormalizedEvent =>
    NormalizedEventSchema.parse({
      event_id: eventId(),
      schema_version: 1,
      source: 'hook',
      session_id: sid,
      project_dir: 'C:\\Users\\usuario\\projetos\\loja',
      ts: new Date(T0 + t).toISOString(),
      redact_version: 'raw',
      payload: {},
      ...fields,
      kind,
    });
  const sub = { agent_id: LEAD, agent_type: 'lead-backend' };
  return [
    base('session_start', 0),
    base('prompt', 100, { payload: { prompt: text } }),
    base('tool_start', 200, {
      tool: 'Bash',
      tool_use_id: 'b1',
      ...target,
      payload: { tool_input: { command: text } },
    }),
    base('permission_request', 300, { tool: 'Bash', tool_use_id: 'b1', ...target }),
    base('tool_end', 400, {
      tool: 'Bash',
      tool_use_id: 'b1',
      ...target,
      payload: { tool_response: { stdout: text } },
    }),
    base('tool_start', 500, { tool: 'Agent', tool_use_id: 'a1', target: 'lead-backend' }),
    base('agent_start', 600, sub),
    base('tool_start', 700, {
      ...sub,
      tool: 'Write',
      tool_use_id: 'w1',
      ...target,
      payload: { tool_input: { file_path: 'a.env', content: text } },
    }),
    base('tool_error', 800, {
      ...sub,
      tool: 'Write',
      tool_use_id: 'w1',
      ...target,
      payload: { error: text },
    }),
    base('question', 900, { ...sub, tool: 'AskUserQuestion', tool_use_id: 'q1', ...target }),
    base('notification', 1_000, { payload: { message: text } }),
    base('agent_end', 1_100, { ...sub, payload: { last_assistant_message: text } }),
    base('tool_end', 1_200, { tool: 'Agent', tool_use_id: 'a1', target: 'lead-backend' }),
    base('stop', 1_300, { payload: { last_assistant_message: text } }),
  ];
}

/** Hook path: mask, then the result must still be a valid NormalizedEvent. */
function masked(e: NormalizedEvent): RedactedEvent {
  return assumeRedacted(NormalizedEventSchema.parse(redactNormalizedEvent(e)));
}

const INSTANTS = [150, 250, 350, 450, 650, 750, 850, 950, 1_050, 1_150, 1_250, 1_400, 600_000];

/** Everything a consumer can read from the reduced state: state, snapshot, session and agent views (with phrases). */
function surface(state: OfficeState): string {
  const parts: string[] = [JSON.stringify(createSnapshot(state))];
  for (const sid of Object.keys(state.sessions)) {
    for (const dt of INSTANTS) {
      const view = deriveSessionView(state, sid, T0 + dt);
      parts.push(JSON.stringify(view));
      for (const a of [...(view?.agents ?? []), ...(view?.internalAgents ?? [])]) {
        parts.push(JSON.stringify(deriveAgentView(state, sid, a.key, T0 + dt)));
      }
    }
  }
  return parts.join('\n');
}

/** Ids (never values) of the cases whose secret spans appear in `text`. */
function leaksIn(text: string): string[] {
  return POSITIVES.filter((c) => c.mascarar.some((s) => text.includes(s))).map((c) => c.id);
}

describe('office-state × redact × balloon: corpus secrets never reach the state', () => {
  const raw = POSITIVES.flatMap(rawEvents);
  const state = reduceAll(raw.map(masked));
  const text = surface(state);

  it('reduces every positive case (corpus + regression) through the hook path', () => {
    expect(POSITIVES.length).toBeGreaterThanOrEqual(98);
    expect(Object.keys(state.sessions)).toHaveLength(POSITIVES.length);
    expect(state.events).toBe(raw.length);
    process.stdout.write(
      `secrets × office-state: ${String(POSITIVES.length)} casos, ${String(raw.length)} eventos, ` +
        `${String(text.length)} caracteres de estado/visões\n`,
    );
  });

  it('has 0 occurrences of any secret span in state, snapshot and views', () => {
    expect(leaksIn(text)).toEqual([]);
  });

  it('control: the same stream without redact does leak (the test can fail)', () => {
    const unmasked = surface(reduceAll(raw.map((e) => assumeRedacted(e))));
    expect(leaksIn(unmasked).length).toBeGreaterThan(POSITIVES.length / 2);
  });

  it('views carry both balloon budgets, equal to balloonFor on the same input', () => {
    let checked = 0;
    for (const sid of Object.keys(state.sessions)) {
      for (const dt of INSTANTS) {
        for (const a of deriveSessionView(state, sid, T0 + dt)?.agents ?? []) {
          expect(a.phrase.scene).toEqual(balloonFor(a.balloon, 28));
          expect(a.phrase.panel).toEqual(balloonFor(a.balloon, 60));
          checked += 1;
        }
      }
    }
    expect(checked).toBeGreaterThan(POSITIVES.length * INSTANTS.length);
  });

  // balloonFor has no secret detection of its own: by contract its `target` is already masked (BalloonInput, ports.ts),
  // and with a raw target it may show a file or command token (e.g. the basename in Read/Write). The guarantee is
  // therefore on the masked path, which is the only one the reducer feeds.
  it('phrases from masked targets never show a secret nor a [REDACTED: marker, in every phase and tool', () => {
    for (const c of POSITIVES) {
      // Long inputs (> TARGET_MAX_LENGTH) have no target: use the masked prompt payload as the target text instead.
      const [, prompt, toolStart] = rawEvents(c).map(masked);
      const target = toolStart?.target ?? JSON.stringify(prompt?.payload ?? {});
      for (const phase of BALLOON_PHASES) {
        for (const tool of [
          'Bash',
          'Write',
          'Edit',
          'Read',
          'WebFetch',
          'Grep',
          'Glob',
          'AskUserQuestion',
        ]) {
          for (const budget of [28, 60] as const) {
            const input = { phase, tool, target, parent: 'lead-backend' };
            const shown = balloonFor(input, budget).text ?? '';
            expect(shown.includes('[REDACTED:'), c.id).toBe(false);
            expect(
              c.mascarar.some((s) => shown.includes(s)),
              c.id,
            ).toBe(false);
          }
        }
      }
    }
  });
});

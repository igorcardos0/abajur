/**
 * Roll-ups of docs/dados/metricas.md: M-15d (by agent type), M-13 and M-16 at project scope, M-06 average.
 * The M-15d figures are cross-checked against the durations of the `expected.json` (the generator's ground truth),
 * not against our own session result.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { NormalizedEvent } from '@escritorio/contracts';
import { describe, expect, it } from 'vitest';

import { assumeRedacted } from '../trusted.ts';
import {
  averageTokensPerMessage,
  computeSessionMetrics,
  percentile,
  rollupByAgentType,
  rollupCorrections,
  rollupUserActions,
  type SessionMetrics,
} from './index.ts';

const FIXTURES = join(import.meta.dirname, '../../../../tests/fixtures/events');

function session(name: string): SessionMetrics {
  const events = readFileSync(join(FIXTURES, `${name}.jsonl`), 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => assumeRedacted(JSON.parse(line) as NormalizedEvent));
  const metrics = computeSessionMetrics(events);
  if (metrics === null) throw new Error('expected a session');
  return metrics;
}

interface ExpectedFile {
  agents: Record<string, { agent_type: string | null; role: string; duration_ms: number | null }>;
}

function expectedDurations(name: string): Map<string, number[]> {
  const expected = JSON.parse(
    readFileSync(join(FIXTURES, `${name}.expected.json`), 'utf8'),
  ) as ExpectedFile;
  const byType = new Map<string, number[]>();
  for (const agent of Object.values(expected.agents)) {
    if (agent.role !== 'lead' && agent.role !== 'sub') continue;
    if (agent.agent_type === null || agent.duration_ms === null) continue;
    byType.set(agent.agent_type, [...(byType.get(agent.agent_type) ?? []), agent.duration_ms]);
  }
  return byType;
}

const NAMES = ['landing-pequena', 'produto-medio', 'com-erro-e-correcao'] as const;

describe('M-15d rollupByAgentType', () => {
  it.each(NAMES)('%s: runs, total, avg, p50 and p95 match the expected.json durations', (name) => {
    const expected = expectedDurations(name);
    const rows = rollupByAgentType([session(name)]);
    expect(rows.map((row) => row.agent_type).sort()).toEqual([...expected.keys()].sort());
    for (const row of rows) {
      const list = [...(expected.get(row.agent_type) ?? [])].sort((a, b) => a - b);
      const total = list.reduce((sum, value) => sum + value, 0);
      expect(row).toMatchObject({
        runs: list.length,
        total_ms: total,
        avg_ms: total / list.length,
        p50_ms: percentile(list, 50),
        p95_ms: percentile(list, 95),
      });
    }
  });

  it('share adds up to 1; rows are sorted by total descending, ties by type in code-unit order', () => {
    const rows = rollupByAgentType([session('produto-medio')]);
    expect(rows.reduce((sum, row) => sum + (row.share ?? 0), 0)).toBeCloseTo(1, 12);
    for (let index = 1; index < rows.length; index++) {
      const a = rows[index - 1];
      const b = rows[index];
      if (a === undefined || b === undefined) throw new Error('hole');
      expect(
        a.total_ms > b.total_ms || (a.total_ms === b.total_ms && a.agent_type < b.agent_type),
      ).toBe(true);
    }
  });

  it('leaves out the main thread, the visitors and the internal agent', () => {
    const types = rollupByAgentType([session('produto-medio')]).map((row) => row.agent_type);
    expect(types).not.toContain('Explore');
    expect(types).not.toContain('general-purpose');
    expect(types).not.toContain('');
  });

  it('adds up several sessions', () => {
    const one = session('com-erro-e-correcao');
    const single = rollupByAgentType([one]);
    const twice = rollupByAgentType([one, one]);
    expect(twice.map((row) => row.runs)).toEqual(single.map((row) => row.runs * 2));
    expect(twice.map((row) => row.total_ms)).toEqual(single.map((row) => row.total_ms * 2));
    expect(twice.map((row) => row.avg_ms)).toEqual(single.map((row) => row.avg_ms));
    expect(twice.map((row) => row.share)).toEqual(single.map((row) => row.share));
  });

  it('an empty list gives an empty table', () => {
    expect(rollupByAgentType([])).toEqual([]);
  });
});

describe('M-13 rollupCorrections (project)', () => {
  it('com-erro-e-correcao: 2 corrected tasks, 7 files, lead-frontend ran twice', () => {
    expect(rollupCorrections([session('com-erro-e-correcao')])).toEqual({
      correction_tasks: 2,
      correction_files: 7,
      by_agent_type: {
        'lead-backend': { tasks: 1, files: 2, runs: 1 },
        'lead-frontend': { tasks: 1, files: 5, runs: 2 },
      },
    });
  });

  it('produto-medio: one task, one file; landing-pequena: none', () => {
    expect(rollupCorrections([session('produto-medio')])).toEqual({
      correction_tasks: 1,
      correction_files: 1,
      by_agent_type: { 'lead-backend': { tasks: 1, files: 1, runs: 1 } },
    });
    expect(rollupCorrections([session('landing-pequena')])).toEqual({
      correction_tasks: 0,
      correction_files: 0,
      by_agent_type: {},
    });
  });

  it('counts a file once across sessions, but every corrected task', () => {
    const one = session('com-erro-e-correcao');
    expect(rollupCorrections([one, one])).toEqual({
      correction_tasks: 4,
      correction_files: 7,
      by_agent_type: {
        'lead-backend': { tasks: 2, files: 2, runs: 2 },
        'lead-frontend': { tasks: 2, files: 5, runs: 4 },
      },
    });
  });

  it('the file comparison ignores case and the slash direction (convention 9)', () => {
    const base = session('produto-medio');
    const file = base.corrections[0]?.files[0];
    if (file === undefined) throw new Error('expected a corrected file');
    const other: SessionMetrics = {
      ...base,
      corrections: base.corrections.map((correction) => ({
        ...correction,
        files: [file.toUpperCase().replaceAll('/', '\\')],
      })),
    };
    expect(rollupCorrections([base, other]).correction_files).toBe(1);
  });
});

describe('M-16 rollupUserActions (project)', () => {
  it('adds the counts of the sessions and computes the delivered ratio of the sum', () => {
    expect(rollupUserActions([session('produto-medio'), session('com-erro-e-correcao')])).toEqual({
      user_actions: {
        message: { delivered: 1, queued: 1 },
        pause: { applied: 1 },
        resume: { applied: 1 },
        stop_agent: { applied: 1, queued: 1 },
      },
      messages_delivered_ratio: 1,
    });
  });

  it('no message queued is a null ratio, never 0 or NaN', () => {
    expect(rollupUserActions([session('landing-pequena')])).toEqual({
      user_actions: {},
      messages_delivered_ratio: null,
    });
    expect(rollupUserActions([]).messages_delivered_ratio).toBeNull();
  });
});

describe('M-06 averageTokensPerMessage', () => {
  it('is total / messages, and null without tokens or messages', () => {
    expect(averageTokensPerMessage({ tokens: { total: 300 }, messages: 4 })).toBe(75);
    expect(averageTokensPerMessage({ tokens: null, messages: 0 })).toBeNull();
    expect(averageTokensPerMessage({ tokens: { total: 5 }, messages: 0 })).toBeNull();
  });

  it('works on a real agent', () => {
    for (const agent of Object.values(session('landing-pequena').agents)) {
      const average = averageTokensPerMessage(agent);
      if (agent.tokens === null) expect(average).toBeNull();
      else expect(average).toBe(agent.tokens.total / agent.messages);
    }
  });
});

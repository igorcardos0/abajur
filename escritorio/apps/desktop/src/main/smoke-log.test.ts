import { describe, expect, it } from 'vitest';

import { summarizeMainLog } from '../../scripts/lib/smoke-log.ts';

describe('summarizeMainLog', () => {
  it('a clean run: one "[control] server up" and no [runtime] line', () => {
    const summary = summarizeMainLog(['', '[control] server up']);
    expect(summary).toMatchObject({
      runtime: [],
      control: ['server up'],
      controlUpCount: 1,
      controlDown: [],
      unexpectedRuntime: [],
      ingestFailures: [],
      hostFailures: [],
    });
  });

  it('names the ingestor failures of the runtime composition', () => {
    const summary = summarizeMainLog([
      '[runtime] ingest_worker_missing',
      '[runtime] ingest_start_failed',
      '[runtime] start_failed',
      '[runtime] ingest:worker_crashed',
      '[runtime] transcripts:poll_failed',
    ]);
    expect(summary.ingestFailures).toEqual([
      'ingest_worker_missing',
      'ingest_start_failed',
      'start_failed',
      'ingest:worker_crashed',
    ]);
    expect(summary.hostFailures).toEqual([]);
    expect(summary.unexpectedRuntime).toHaveLength(5);
  });

  it('names the session host failures', () => {
    const summary = summarizeMainLog([
      '[runtime] session_host_start_failed',
      '[runtime] host_fatal:spawn_failed',
    ]);
    expect(summary.hostFailures).toEqual(['session_host_start_failed', 'host_fatal:spawn_failed']);
  });

  it('separates a server down (with its code) from server up', () => {
    const summary = summarizeMainLog([
      '[control] server down (control_entry_missing)',
      '[control] server up',
    ]);
    expect(summary.controlDown).toEqual(['server down (control_entry_missing)']);
    expect(summary.controlUpCount).toBe(1);
  });

  it('counts "server up" lines (the observer must log it once)', () => {
    expect(summarizeMainLog(['[control] server up', '[control] server up']).controlUpCount).toBe(2);
  });

  it('ignores lines of other prefixes and tolerates a marker before the prefix', () => {
    const summary = summarizeMainLog([
      '[main] something',
      '[security] blocked navigation',
      'stderr: [runtime] hooks:status_failed',
    ]);
    expect(summary.runtime).toEqual(['hooks:status_failed']);
    expect(summary.control).toEqual([]);
  });
});

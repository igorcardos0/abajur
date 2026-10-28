import { describe, expect, it } from 'vitest';
import * as db from './index.ts';

describe('@escritorio/db', () => {
  it('exposes the public API of every area from the entry point', () => {
    for (const name of [
      'openDatabase',
      'migrateUp',
      'migrateDown',
      'ingestBatch',
      'readTimelinePage',
      'iterateTimeline',
      'loadReplay',
      'saveSnapshot',
      'deleteProject',
      'reprocessRedaction',
      'countPendingRedaction',
      'refreshSessionAggregates',
      'getProjectMetrics',
      'getSessionMetrics',
      'checkIntegrity',
      'verifyAggregates',
      'projectKey',
    ]) {
      expect(typeof (db as Record<string, unknown>)[name], name).toBe('function');
    }
  });
});

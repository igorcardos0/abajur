import { describe, expect, it } from 'vitest';

import {
  createSafeLogger,
  guardLogger,
  MAX_LOG_STRING,
  sanitizeLogEvent,
  sanitizeLogFields,
  type LogEntry,
} from './logger.ts';
import { LogFieldsSchema } from './protocol.ts';
import { createRecordingLogger, KEY_CANARY } from './test-support.ts';

describe('sanitizeLogFields', () => {
  it('keeps only the allowlisted fields', () => {
    const fields = sanitizeLogFields({
      hostedSessionId: 'h1',
      sessionId: 's1',
      requestId: 'r1',
      toolUseId: 't1',
      kind: 'permission',
      code: 'X',
      state: 'running',
      durationMs: 12,
      count: 3,
      input: { command: 'rm -rf /' },
      prompt: 'segredo',
      message: 'mensagem',
      content: 'conteúdo',
      env: { PATH: 'x' },
      apiKey: KEY_CANARY,
    });
    expect(Object.keys(fields).sort()).toEqual(
      ['code', 'count', 'durationMs', 'hostedSessionId', 'kind', 'requestId', 'sessionId', 'state', 'toolUseId'].sort(),
    );
    expect(LogFieldsSchema.safeParse(fields).success).toBe(true);
  });

  it('cuts strings at 200 characters and masks secrets', () => {
    const fields = sanitizeLogFields({ code: 'c'.repeat(500), state: `x ${KEY_CANARY} y` });
    expect(fields.code).toHaveLength(MAX_LOG_STRING);
    expect(fields.state).toBeDefined();
    expect(fields.state).not.toContain('CANARIO');
  });

  it('drops values of the wrong type and negative or fractional numbers', () => {
    const fields = sanitizeLogFields({
      code: 5,
      state: { a: 1 },
      kind: '',
      durationMs: -1,
      count: 1.5,
    });
    expect(fields).toEqual({});
    expect(sanitizeLogFields(undefined)).toEqual({});
  });
});

describe('sanitizeLogEvent', () => {
  it('produces a stable snake_case name', () => {
    expect(sanitizeLogEvent('Session Started!')).toBe('session_started_');
    expect(sanitizeLogEvent('9bad')).toBe('log');
    expect(sanitizeLogEvent('a'.repeat(100))).toHaveLength(64);
    expect(sanitizeLogEvent('host_exit')).toBe('host_exit');
  });
});

describe('createSafeLogger / guardLogger', () => {
  it('sanitises every record before the sink sees it', () => {
    const entries: LogEntry[] = [];
    const logger = createSafeLogger((e) => entries.push(e));
    logger.warn('Algo Falhou', { code: KEY_CANARY, input: 'x' } as never);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.level).toBe('warn');
    expect(entries[0]?.event).toBe('algo_falhou');
    expect(JSON.stringify(entries)).not.toContain('CANARIO');
    expect(entries[0]?.fields).not.toHaveProperty('input');
  });

  it('never throws when the sink does', () => {
    const logger = createSafeLogger(() => {
      throw new Error('disk full');
    });
    expect(() => {
      logger.error('x');
    }).not.toThrow();
  });

  it('guardLogger wraps an injected logger', () => {
    const { logger, entries } = createRecordingLogger();
    guardLogger(logger).info('Ok', { count: 2, prompt: 'x' } as never);
    expect(entries).toEqual([{ level: 'info', event: 'ok', fields: { count: 2 } }]);
  });
});

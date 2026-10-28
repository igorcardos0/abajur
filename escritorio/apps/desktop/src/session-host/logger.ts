// Structured logger of the session host (SR-102, LG-01). Allowlisted fields only, strings cut at 200 characters
// and masked, no free-form objects: a payload, prompt, message, content, env or key cannot be logged by mistake
// because there is no field to put it in. The host sends records to the main as `log` messages; the main hands
// them to an injected `Logger` (the app's single logger, O2-BE-03c).
import { redactText } from '@escritorio/core/redact';

import { LOG_FIELD_NAMES, type LogFields, type LogLevel } from './protocol.ts';

export const MAX_LOG_STRING = 200;

/** Narrow logging interface used across the session host. */
export interface Logger {
  debug(event: string, fields?: LogFields): void;
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
}

export interface LogEntry {
  readonly level: LogLevel;
  readonly event: string;
  readonly fields: LogFields;
}

const STRING_FIELDS = [
  'hostedSessionId',
  'sessionId',
  'requestId',
  'toolUseId',
  'kind',
  'code',
  'state',
] as const;
const NUMBER_FIELDS = ['durationMs', 'count'] as const;

/**
 * Keeps only the allowlisted fields of an untyped record: strings are masked and cut at 200 characters, numbers
 * must be non-negative integers. Everything else (including any `input`, `prompt`, `env`, key) is dropped.
 */
export function sanitizeLogFields(fields: Readonly<Record<string, unknown>> | undefined): LogFields {
  const out: LogFields = {};
  if (fields === undefined) return out;
  for (const name of STRING_FIELDS) {
    const value = fields[name];
    if (typeof value === 'string' && value.length > 0) {
      out[name] = redactText(value.slice(0, MAX_LOG_STRING)).slice(0, MAX_LOG_STRING);
    }
  }
  for (const name of NUMBER_FIELDS) {
    const value = fields[name];
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) out[name] = value;
  }
  return out;
}

/** Normalises an event name to the stable `snake_case` form the protocol accepts. */
export function sanitizeLogEvent(event: string): string {
  const cleaned = event
    .toLowerCase()
    .replace(/[^a-z0-9_.]/g, '_')
    .slice(0, 64);
  return /^[a-z]/.test(cleaned) ? cleaned : 'log';
}

/** Wraps a sink so every record is sanitised first and a failing sink never throws into the caller. */
export function createSafeLogger(sink: (entry: LogEntry) => void): Logger {
  const write =
    (level: LogLevel) =>
    (event: string, fields?: LogFields): void => {
      try {
        sink({ level, event: sanitizeLogEvent(event), fields: sanitizeLogFields(fields) });
      } catch {
        // Logging must never break the session.
      }
    };
  return {
    debug: write('debug'),
    info: write('info'),
    warn: write('warn'),
    error: write('error'),
  };
}

/** A logger that discards everything. */
export const NOOP_LOGGER: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

/** Adapts an injected `Logger` so it only ever sees sanitised records. */
export function guardLogger(inner: Logger): Logger {
  return createSafeLogger((entry) => {
    inner[entry.level](entry.event, entry.fields);
  });
}

export { LOG_FIELD_NAMES };

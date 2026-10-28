// Test helpers: capture ControlLogRecords and check that no form of a secret key leaks into logs or errors.
import type { ControlLogRecord, ControlLogSink } from '../shared/ports.ts';

export interface LogCapture {
  readonly sink: ControlLogSink;
  readonly records: ControlLogRecord[];
  statuses(): string[];
  count(status: string): number;
}

export function captureLog(): LogCapture {
  const records: ControlLogRecord[] = [];
  return {
    sink: (r) => {
      records.push(r);
    },
    records,
    statuses: () => records.map((r) => r.status),
    count: (status) => records.filter((r) => r.status === status).length,
  };
}

/** Encodings of a key that would reveal it if they showed up in text. */
export function secretForms(key: Uint8Array): string[] {
  const b = Buffer.from(key);
  return [
    b.toString('hex'),
    b.toString('hex').toUpperCase(),
    b.toString('base64'),
    b.toString('base64url'),
    b.toString('latin1'),
    // Any 8-byte window in hex (a partial dump is a leak too).
    ...Array.from({ length: b.length - 7 }, (_, i) => b.subarray(i, i + 8).toString('hex')),
  ];
}

/** Returns the forms of `key` found in `haystack` (empty = no leak). */
export function findSecret(key: Uint8Array, haystack: string): string[] {
  return secretForms(key).filter((f) => f.length > 0 && haystack.includes(f));
}

/** Text of everything a test observed: log records and error name/message/code/stack. */
export function observedText(
  records: readonly ControlLogRecord[],
  errors: readonly unknown[] = [],
): string {
  const errText = errors.map((e) => {
    if (e instanceof Error) {
      const code = (e as { code?: unknown }).code;
      return `${e.name}|${e.message}|${String(code)}|${e.stack ?? ''}`;
    }
    return String(e);
  });
  return [JSON.stringify(records), ...errText].join('\n');
}

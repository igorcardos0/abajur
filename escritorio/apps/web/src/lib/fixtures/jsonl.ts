// Incremental JSONL reader of the fixture adapter. Splits the text stream into lines, parses and validates every line with
// `NormalizedEventSchema` and hands the events over in batches, giving the main thread back whenever a time slice is used
// up: parsing 10 MB never blocks the UI for more than about one slice (RNF-05, "sem bloqueio de UI > 50 ms").
import { NormalizedEventSchema, type NormalizedEvent } from '@escritorio/contracts';

/** A fixture line that is not valid JSON or not a valid `NormalizedEvent`. The message never carries event content. */
export class FixtureParseError extends Error {
  readonly line: number;

  constructor(line: number, reason: string) {
    super(`fixture line ${String(line)}: ${reason}`);
    this.name = 'FixtureParseError';
    this.line = line;
  }
}

export interface ParseJsonlOptions {
  /** Longest stretch of synchronous work before yielding to the event loop. Default 8 ms. */
  readonly sliceMs?: number;
  /** Events per batch handed to the consumer. Default 500. */
  readonly batchSize?: number;
  /** Replaces the event-loop yield (tests). */
  readonly yieldToMain?: () => Promise<void>;
  /** Skips schema validation (only for data that was already validated). Default false. */
  readonly skipValidation?: boolean;
}

interface SchedulerLike {
  readonly yield?: () => Promise<void>;
}

/** Gives the event loop a turn: `scheduler.yield()` where it exists, a macrotask otherwise. */
export function yieldToMain(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: SchedulerLike }).scheduler;
  if (scheduler?.yield) return scheduler.yield();
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, 0);
  });
}

const now = (): number => globalThis.performance.now();

/**
 * Parses a stream of text chunks (any size, lines may be split across chunks) into validated events.
 * Yields arrays of at most `batchSize` events; lines are numbered from 1 for error messages.
 */
export async function* parseJsonl(
  chunks: AsyncIterable<string>,
  options: ParseJsonlOptions = {},
): AsyncGenerator<NormalizedEvent[]> {
  const sliceMs = options.sliceMs ?? 8;
  const batchSize = options.batchSize ?? 500;
  const yieldNow = options.yieldToMain ?? yieldToMain;
  let sliceStart = now();
  let lineNumber = 0;
  let carry = '';
  let batch: NormalizedEvent[] = [];

  const readLine = (line: string): void => {
    lineNumber += 1;
    if (line.trim() === '') return;
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch {
      throw new FixtureParseError(lineNumber, 'not valid JSON');
    }
    if (options.skipValidation === true) {
      batch.push(json as NormalizedEvent);
      return;
    }
    const parsed = NormalizedEventSchema.safeParse(json);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const where = issue === undefined ? '' : ` at ${issue.path.join('.') || '(root)'}`;
      throw new FixtureParseError(lineNumber, `does not match NormalizedEvent${where}`);
    }
    batch.push(parsed.data);
  };

  for await (const chunk of chunks) {
    const text = carry + chunk;
    let start = 0;
    for (;;) {
      const end = text.indexOf('\n', start);
      if (end < 0) break;
      readLine(text.slice(start, end));
      start = end + 1;
      if (batch.length >= batchSize) {
        yield batch;
        batch = [];
      }
      if (now() - sliceStart >= sliceMs) {
        await yieldNow();
        sliceStart = now();
      }
    }
    carry = text.slice(start);
  }
  if (carry.trim() !== '') readLine(carry);
  if (batch.length > 0) yield batch;
}

/** Reads the whole stream into one array (convenience for small inputs and tests). */
export async function readAllEvents(
  chunks: AsyncIterable<string>,
  options?: ParseJsonlOptions,
): Promise<NormalizedEvent[]> {
  const all: NormalizedEvent[] = [];
  for await (const batch of parseJsonl(chunks, options)) {
    for (const event of batch) all.push(event);
  }
  return all;
}

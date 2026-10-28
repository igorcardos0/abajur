// Where the fixture adapter gets its JSONL from. In the app: `fetch` of the own origin (`/fixtures/<name>.jsonl`, copied
// by scripts/sync-fixtures.mjs). In tests: any `FixtureSource` (e.g. the files of tests/fixtures/events read by Node).

/** One fixture, as summarized by `public/fixtures/manifest.json` (scripts/sync-fixtures.mjs). */
export interface FixtureEntry {
  readonly name: string;
  readonly file: string;
  readonly bytes: number;
  readonly sessionId: string;
  readonly projectDir: string | null;
  readonly firstTs: string;
  readonly lastTs: string;
  readonly events: number;
  readonly agents: number;
  /** [ms since the first event, agents working] at every change. */
  readonly activity: readonly (readonly [number, number])[];
}

export interface FixtureManifest {
  readonly version: number;
  readonly fixtures: readonly FixtureEntry[];
}

export interface FixtureSource {
  manifest(): Promise<FixtureManifest>;
  /** Text of one fixture file, in chunks of any size. */
  open(file: string): AsyncIterable<string>;
}

export const MANIFEST_VERSION = 1;

export class FixtureSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FixtureSourceError';
  }
}

/** Only a path of the own origin is accepted: the fixture adapter never reaches the network (CSP `connect-src 'self'`). */
function assertOwnOrigin(baseUrl: string): void {
  if (!baseUrl.startsWith('/') || baseUrl.startsWith('//')) {
    throw new FixtureSourceError(
      'the fixture base URL must be a path of the own origin (for example "/fixtures")',
    );
  }
}

function isManifest(value: unknown): value is FixtureManifest {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { version?: unknown; fixtures?: unknown };
  return candidate.version === MANIFEST_VERSION && Array.isArray(candidate.fixtures);
}

/** Streams a `fetch` response body as decoded text. */
async function* streamText(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      yield decoder.decode(value, { stream: true });
    }
    const tail = decoder.decode();
    if (tail !== '') yield tail;
  } finally {
    reader.releaseLock();
  }
}

export function createFetchFixtureSource(
  baseUrl = '/fixtures',
  fetchImpl: typeof fetch = (...args) => globalThis.fetch(...args),
): FixtureSource {
  assertOwnOrigin(baseUrl);
  const base = baseUrl.replace(/\/+$/, '');
  return {
    async manifest() {
      const response = await fetchImpl(`${base}/manifest.json`);
      if (!response.ok) {
        throw new FixtureSourceError(
          `fixtures not found at ${base}/manifest.json (run "pnpm --filter @escritorio/web sync")`,
        );
      }
      const json: unknown = await response.json();
      if (!isManifest(json)) throw new FixtureSourceError('unsupported fixture manifest');
      return json;
    },
    async *open(file) {
      const response = await fetchImpl(`${base}/${encodeURIComponent(file)}`);
      if (!response.ok)
        throw new FixtureSourceError(
          `fixture ${file} could not be loaded (${String(response.status)})`,
        );
      if (response.body === null) {
        yield await response.text();
        return;
      }
      yield* streamText(response.body);
    },
  };
}

/** A source over text already in memory (tests, Storybook-like demos). Chunks of `chunkChars` exercise line splitting. */
export function createTextFixtureSource(
  manifest: FixtureManifest,
  files: Readonly<Record<string, string>>,
  chunkChars = 64 * 1024,
): FixtureSource {
  return {
    manifest: () => Promise.resolve(manifest),
    // eslint-disable-next-line @typescript-eslint/require-await -- an async generator keeps the AsyncIterable shape.
    async *open(file) {
      const text = files[file];
      if (text === undefined) throw new FixtureSourceError(`fixture ${file} is not in memory`);
      for (let i = 0; i < text.length; i += chunkChars) yield text.slice(i, i + chunkChars);
    },
  };
}

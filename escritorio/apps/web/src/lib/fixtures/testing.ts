// Helpers for TESTS ONLY (they use Node's `fs`): the real fixtures of tests/fixtures/events as a `FixtureSource`, their
// `expected.json`, and the generated 20 thousand event session when it exists. Never imported by the app.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { NormalizedEvent } from '@escritorio/contracts';

import { buildManifest } from '../../../scripts/sync-fixtures.mjs';

import { createManualClock, type ManualClock } from './clock';
import { createFixtureApi } from './create-api';
import { readAllEvents } from './jsonl';
import { createTextFixtureSource, type FixtureManifest, type FixtureSource } from './source';
import type { FixtureApi, FixtureApiOptions } from './types';

export const FIXTURES_DIR = resolve(import.meta.dirname, '../../../../../tests/fixtures/events');
export const GENERATED_DIR = resolve(
  import.meta.dirname,
  '../../../../../tests/fixtures/generator/out',
);

export const FIXTURE_NAMES = ['landing-pequena', 'produto-medio', 'com-erro-e-correcao'] as const;
export type FixtureName = (typeof FIXTURE_NAMES)[number];

export interface ExpectedAgent {
  readonly agent_id: string | null;
  readonly agent_type: string | null;
  readonly name: string;
  readonly role: string;
  readonly duration_ms: number | null;
  readonly tool_calls: number;
  readonly tool_errors: number;
  readonly tokens: {
    readonly input: number;
    readonly output: number;
    readonly cache_creation: number;
    readonly cache_read: number;
  } | null;
}

export interface Expected {
  readonly fixture: string;
  readonly sessions: readonly string[];
  readonly events: number;
  readonly first_ts: string;
  readonly last_ts: string;
  readonly kinds: Readonly<Record<string, number>>;
  readonly agents: Readonly<Record<string, ExpectedAgent>>;
  readonly waves: readonly {
    readonly id: string;
    readonly start: string;
    readonly end: string | null;
  }[];
  readonly totals: {
    readonly agents: number;
    readonly team_agents: number;
    readonly visitors: number;
    readonly tool_calls: number;
    readonly tool_errors: number;
    readonly tokens: ExpectedAgent['tokens'];
  };
}

export function expectedOf(name: FixtureName): Expected {
  return JSON.parse(readFileSync(`${FIXTURES_DIR}/${name}.expected.json`, 'utf8')) as Expected;
}

let manifest: FixtureManifest | null = null;
const texts = new Map<string, string>();

/** The three fixtures read from disk (cached), in chunks that split lines on purpose. */
export function createDiskFixtureSource(chunkChars = 40_000): FixtureSource {
  manifest ??= buildManifest(FIXTURES_DIR) as FixtureManifest;
  for (const fixture of manifest.fixtures) {
    if (!texts.has(fixture.file))
      texts.set(fixture.file, readFileSync(`${FIXTURES_DIR}/${fixture.file}`, 'utf8'));
  }
  return createTextFixtureSource(manifest, Object.fromEntries(texts), chunkChars);
}

export async function loadFixtureEvents(name: FixtureName): Promise<NormalizedEvent[]> {
  const source = createDiskFixtureSource();
  return readAllEvents(source.open(`${name}.jsonl`));
}

/** `node tests/fixtures/generator/generate.ts --scenario produto-medio --scale 5` (not versioned); `null` when absent. */
export function largeFixturePath(): string | null {
  const path = `${GENERATED_DIR}/produto-medio-x5.jsonl`;
  return existsSync(path) ? path : null;
}

export function readLargeFixture(): string {
  const path = largeFixturePath();
  if (path === null)
    throw new Error('generate the 20 thousand event fixture first (see apps/web/docs/dados.md)');
  return readFileSync(path, 'utf8');
}

/** The value, or a test failure: for `array[i]` and `find()` results that the test knows are there. */
export function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined)
    throw new Error('expected a value, got ' + String(value));
  return value;
}

export interface TestApi {
  readonly api: FixtureApi;
  readonly clock: ManualClock;
}

/**
 * The fixture API over the real files with a manual clock. `speed: 'instant'` shows every event at once; pass a number
 * and `clock.advance()` to play the live session.
 */
export function createTestApi(options: FixtureApiOptions = {}): TestApi {
  const clock = createManualClock();
  const api = createFixtureApi({
    source: createDiskFixtureSource(),
    clock,
    speed: 'instant',
    ...options,
  });
  return { api, clock };
}

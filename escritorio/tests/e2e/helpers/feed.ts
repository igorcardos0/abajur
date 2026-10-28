// Feeding the running app with recorded events (tests/fixtures/events/*.jsonl).
//
// STUB. The fixture adapter of O1-FE-01b (the entry point that replays a JSONL fixture into the renderer's
// event pipeline) does not exist yet, so `feedFixture` skips the test with an explicit reason. When the
// adapter lands, replace the body below: the signature is what the specs (F1-F7) already use.
import { existsSync } from 'node:fs';
import path from 'node:path';

import { test } from '@playwright/test';

import type { AppHandle } from './launch.ts';
import { EVENT_FIXTURES_DIR } from './paths.ts';

/** Names of the fixtures shipped in tests/fixtures/events (file `<name>.jsonl`, expectations `<name>.expected.json`). */
export type EventFixtureName = 'com-erro-e-correcao' | 'landing-pequena' | 'produto-medio';

/** Flip to true, and implement the body, when the adapter of O1-FE-01b exists. */
const FIXTURE_ADAPTER_AVAILABLE = false;

export const FEED_SKIP_REASON =
  'aguarda o adaptador de fixtures da O1-FE-01b (alimentar o app com tests/fixtures/events/*.jsonl)';

export interface FeedOptions {
  /** Replay speed multiplier (the engine's deterministic mode, O1-FE-01a). */
  readonly speed?: number;
}

/**
 * Feeds `fixture` into the app. Today: validates that the fixture file exists (a typo fails loudly) and
 * skips the running test with FEED_SKIP_REASON.
 */
export async function feedFixture(
  _desktop: AppHandle,
  fixture: EventFixtureName,
  _options: FeedOptions = {},
): Promise<void> {
  const file = path.join(EVENT_FIXTURES_DIR, `${fixture}.jsonl`);
  if (!existsSync(file)) {
    throw new Error(`Event fixture not found: ${file}`);
  }
  test.skip(!FIXTURE_ADAPTER_AVAILABLE, FEED_SKIP_REASON);
  // TODO(O1-FE-01b): send `file` to the app through the adapter and resolve when the events were ingested.
  await Promise.resolve();
}

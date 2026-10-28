// Fixture adapter of the `EscritorioApi` (O1). In O2 the preload replaces it in the app; it stays for tests, Storybook-like
// demos and `NEXT_PUBLIC_ESCRITORIO_ADAPTER=fixtures`. Imported only through `import()` (see src/lib/ipc/index.ts), so it is
// not part of the initial bundle. How it works and how to add a scenario: apps/web/docs/dados.md.
export { createFixtureApi, DEFAULT_SPEED, resolveSpeed } from './create-api';
export { createManualClock, systemClock, type FixtureClock, type ManualClock } from './clock';
export {
  createFetchFixtureSource,
  createTextFixtureSource,
  type FixtureEntry,
  type FixtureManifest,
  type FixtureSource,
} from './source';
export { parseJsonl, readAllEvents, FixtureParseError } from './jsonl';
export type {
  FailSpec,
  FixtureApi,
  FixtureApiOptions,
  FixtureHandle,
  FixtureScenario,
  FixtureSpeed,
  FolderPick,
  HooksScenario,
} from './types';

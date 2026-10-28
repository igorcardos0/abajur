// The trust boundary of masked events (SEC-009, SEC-044), as flat-config blocks. Kept apart from eslint.config.mjs so a test
// (src/test/trust-boundary-lint.test.ts) can run exactly these blocks without the type-aware setup, which takes a minute.
//
// Two ways to obtain a `RedactedEvent` without running the redact: `trustRedacted` (subpath `@escritorio/core/trusted`) and
// `assumeRedacted` (a cast in disguise, kept in the main entry of the core only for the tests of the core). Neither belongs
// in a component.
const ASSUME_REDACTED = {
  name: '@escritorio/core',
  importNames: ['assumeRedacted'],
  message:
    '`assumeRedacted` fabricates um evento mascarado sem passar pelo redact (SEC-044). Use o evento que o main já mascarou; só a store da cena e as fixtures usam `trustRedacted`.',
};
const TRUSTED = {
  name: '@escritorio/core/trusted',
  message: 'Só src/lib/scene/store.ts e src/lib/fixtures/** marcam eventos como mascarados (SEC-009).',
};

export const trustBoundary = [
  {
    // Everywhere, tests included: nothing in the web app has a reason to import `assumeRedacted`.
    files: ['src/**/*.{ts,tsx}'],
    rules: { 'no-restricted-imports': ['error', { paths: [ASSUME_REDACTED] }] },
  },
  {
    // Only the scene store (events from the IPC, already masked by the main) and the fixture adapter may mark an event as
    // redacted. Anywhere else, an unmasked event must not reach the reducer or the metrics. The rule is restated here
    // because a later block replaces the options of an earlier one.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/lib/scene/store.ts', 'src/lib/fixtures/**', 'src/**/*.test.{ts,tsx}'],
    rules: { 'no-restricted-imports': ['error', { paths: [ASSUME_REDACTED, TRUSTED] }] },
  },
];

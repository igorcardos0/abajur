// The trust boundary of masked events (SEC-009, SEC-044, SEC-056), as flat-config blocks. Kept apart from eslint.config.mjs so
// a test (src/test/trust-boundary-lint.test.ts) can run exactly these blocks without the type-aware setup, which takes a minute.
//
// Two ways to obtain a `RedactedEvent` without running the redact: `trustRedacted` (subpath `@escritorio/core/trusted`) and
// `assumeRedacted` (a cast in disguise, kept in the main entry of the core only for the tests of the core). Neither belongs
// in a component. SEC-056: the rule must also see the doors around the named imports: a dynamic `import()` or a `require` of
// the subpath, and any path into the SOURCE of the core (`@escritorio/core/src/...` or a relative `.../packages/core/src/...`),
// which would reach `trusted.ts` or `markRedacted` of `redacted.ts` without the package entry points.
const ASSUME_REDACTED = {
  name: '@escritorio/core',
  importNames: ['assumeRedacted'],
  message:
    '`assumeRedacted` fabricates um evento mascarado sem passar pelo redact (SEC-044). Use o evento que o main já mascarou; só a store da cena e as fixtures usam `trustRedacted`.',
};
const TRUSTED = {
  name: '@escritorio/core/trusted',
  message:
    'Só src/lib/scene/store.ts e src/lib/fixtures/** marcam eventos como mascarados (SEC-009).',
};
// Any specifier into the sources of the core: the package subpath `src` or a relative path through `packages/core/src`.
const CORE_SOURCE_PATTERN = {
  regex: '(^@escritorio/core/src(/|$))|((^|/)packages/core/src(/|$))',
  message:
    'Importe o core pelas entradas do pacote (`@escritorio/core`, `@escritorio/core/redact`), nunca pelo fonte: o caminho do fonte contorna a fronteira de eventos mascarados (SEC-056).',
};
// esquery regular expressions: the slashes are escaped.
const TRUSTED_SPECIFIER = String.raw`^@escritorio\/core\/trusted$`;
const CORE_SOURCE_SPECIFIER = String.raw`(^@escritorio\/core\/src(\/|$))|((^|\/)packages\/core\/src(\/|$))`;
const DYNAMIC_MESSAGE =
  '`import()`/`require` da fronteira de eventos mascarados (SEC-056): só src/lib/scene/store.ts e src/lib/fixtures/** usam `@escritorio/core/trusted`, e nada usa o fonte do core.';

/** `import('<spec>')` and `require('<spec>')` with a literal specifier matching `pattern`. */
function dynamicDoors(pattern) {
  return [
    { selector: `ImportExpression[source.value=/${pattern}/]`, message: DYNAMIC_MESSAGE },
    {
      selector: `CallExpression[callee.name='require'][arguments.0.value=/${pattern}/]`,
      message: DYNAMIC_MESSAGE,
    },
  ];
}

export const trustBoundary = [
  {
    // Everywhere, tests included: nothing in the web app has a reason to import `assumeRedacted` or the source of the core.
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: [ASSUME_REDACTED], patterns: [CORE_SOURCE_PATTERN] },
      ],
      'no-restricted-syntax': ['error', ...dynamicDoors(CORE_SOURCE_SPECIFIER)],
    },
  },
  {
    // Only the scene store (events from the IPC, already masked by the main) and the fixture adapter may mark an event as
    // redacted. Anywhere else, an unmasked event must not reach the reducer or the metrics. The rules are restated here
    // because a later block replaces the options of an earlier one.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/lib/scene/store.ts', 'src/lib/fixtures/**', 'src/**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: [ASSUME_REDACTED, TRUSTED], patterns: [CORE_SOURCE_PATTERN] },
      ],
      'no-restricted-syntax': [
        'error',
        ...dynamicDoors(CORE_SOURCE_SPECIFIER),
        ...dynamicDoors(TRUSTED_SPECIFIER),
      ],
    },
  },
];

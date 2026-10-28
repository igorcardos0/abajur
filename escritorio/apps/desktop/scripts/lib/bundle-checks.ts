// Static checks of the bundles that tsdown writes to `dist/` (O2-IN-05.1). Pure functions over the text of the
// bundles plus a small reader of `dist/`; `scripts/check-bundles.ts` chains them into `build` and the Vitest test
// `src/main/bundle-checks.test.ts` covers them.
//
// Why: a bundle that keeps an import it cannot resolve at run time fails only when the app runs, and some of those
// failures are silent (the sandboxed preload exposes nothing; a missing worker makes the runtime fall back to the
// inline ingestor). So the build itself proves, per bundle, which modules it still loads:
//   - preload (CommonJS, sandbox): `require("electron")` and nothing else;
//   - ingest worker: `node:*`, `better-sqlite3` and the local chunks (`./chunks/*`);
//   - main, control server, session host: their own short allowlists below.
// Anything else (a bare package that should have been bundled, a path outside `dist/`) is a build failure, which is
// also the supply-chain guard: a new package never reaches a bundle without someone adding it to a list.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export type ReferenceKind = 'static' | 'dynamic' | 'require';

export interface ModuleReference {
  /** The module specifier, or `null` when it is not a string literal (`import(x)`, `require(x)`). */
  readonly specifier: string | null;
  readonly kind: ReferenceKind;
  /** 1-based line of the reference. */
  readonly line: number;
}

/** True for a line that is only a comment (documentation embedded in the bundle may quote `import` examples). */
function isCommentLine(line: string): boolean {
  const trimmed = line.trimStart();
  return trimmed.startsWith('*') || trimmed.startsWith('//') || trimmed.startsWith('/*');
}

function lineOf(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) if (source.charCodeAt(i) === 10) line++;
  return line;
}

// Static `import`/`export ... from` are emitted by rolldown at column 0 (so doc comments never match them).
const STATIC_FROM = /^(?:import|export)\b[^;"'`]*?\bfrom\s*(["'])([^"'\n]+)\1/gm;
const STATIC_SIDE_EFFECT = /^import\s*(["'])([^"'\n]+)\1/gm;
const DYNAMIC_LITERAL = /(?<![\w$.])import\s*\(\s*(["'])([^"'\n]+)\1\s*\)/g;
const DYNAMIC_ANY = /(?<![\w$.])import\s*\(/g;
const REQUIRE_LITERAL = /(?<![\w$.])(?:__require|require)\s*\(\s*(["'])([^"'\n]+)\1\s*\)/g;
const REQUIRE_ANY = /(?<![\w$.])(?:__require|require)\s*\(/g;

/**
 * Every module a bundle loads: static imports/re-exports, `import(...)` and `require(...)`. A call whose argument
 * is not a string literal is reported with `specifier: null` so that a policy can refuse it. Lines that are only
 * comments are ignored.
 */
export function findModuleReferences(source: string): ModuleReference[] {
  const refs: ModuleReference[] = [];
  const lines = source.split('\n');
  const skip = (index: number): boolean => isCommentLine(lines[lineOf(source, index) - 1] ?? '');

  const collect = (pattern: RegExp, kind: ReferenceKind): void => {
    for (const match of source.matchAll(pattern)) {
      const specifier = match[2];
      if (specifier === undefined || skip(match.index)) continue;
      refs.push({ specifier, kind, line: lineOf(source, match.index) });
    }
  };
  collect(STATIC_FROM, 'static');
  collect(STATIC_SIDE_EFFECT, 'static');
  collect(DYNAMIC_LITERAL, 'dynamic');
  collect(REQUIRE_LITERAL, 'require');

  // Calls whose argument is not a string literal: every call that no literal pattern matched.
  const nonLiteral = (any: RegExp, literal: RegExp, kind: ReferenceKind): void => {
    const literalIndexes = new Set([...source.matchAll(literal)].map((m) => m.index));
    for (const match of source.matchAll(any)) {
      if (!literalIndexes.has(match.index) && !skip(match.index)) {
        refs.push({ specifier: null, kind, line: lineOf(source, match.index) });
      }
    }
  };
  nonLiteral(DYNAMIC_ANY, DYNAMIC_LITERAL, 'dynamic');
  nonLiteral(REQUIRE_ANY, REQUIRE_LITERAL, 'require');
  return refs.sort((a, b) => a.line - b.line);
}

export interface BundlePolicy {
  /** Label used in the report. */
  readonly name: string;
  /** Entry file, relative to `dist/` (POSIX separators). */
  readonly entry: string;
  /** Kinds of reference the bundle may contain at all. */
  readonly kinds: readonly ReferenceKind[];
  /** Bare specifiers allowed (`node:*` is matched by {@link allowNodeBuiltins}). */
  readonly packages: readonly string[];
  /** Allow `node:*` built-ins. */
  readonly allowNodeBuiltins: boolean;
  /**
   * Directory (relative to `dist/`) that holds the local chunks the entry may import with a relative specifier.
   * `undefined` = no relative import at all. Relative imports are followed and checked with the same policy.
   */
  readonly chunksDir?: string;
}

export interface BundleReport {
  readonly name: string;
  readonly ok: boolean;
  /** Every distinct specifier seen across the entry and its chunks, sorted. */
  readonly specifiers: readonly string[];
  readonly problems: readonly string[];
}

function normalizePosix(value: string): string {
  return value.split(path.sep).join('/');
}

function isInside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

/** Applies a policy to one bundle: the entry file and (transitively) the local chunks it imports. */
export function checkBundle(distDir: string, policy: BundlePolicy): BundleReport {
  const problems: string[] = [];
  const specifiers = new Set<string>();
  const entryFile = path.join(distDir, ...policy.entry.split('/'));
  const chunksRoot =
    policy.chunksDir === undefined ? undefined : path.join(distDir, ...policy.chunksDir.split('/'));
  if (!existsSync(entryFile)) {
    return {
      name: policy.name,
      ok: false,
      specifiers: [],
      problems: [`missing bundle dist/${policy.entry}`],
    };
  }

  const visited = new Set<string>();
  const pending = [entryFile];
  while (pending.length > 0) {
    const file = pending.pop();
    if (file === undefined || visited.has(file)) continue;
    visited.add(file);
    const label = normalizePosix(path.relative(distDir, file));
    const source = readFileSync(file, 'utf8');
    for (const ref of findModuleReferences(source)) {
      const where = `dist/${label}:${String(ref.line)}`;
      if (!policy.kinds.includes(ref.kind)) {
        problems.push(
          `${where}: ${ref.kind === 'require' ? 'require()' : ref.kind === 'dynamic' ? 'import()' : 'import'} is not allowed in this bundle (${ref.specifier ?? 'non-literal'})`,
        );
        continue;
      }
      if (ref.specifier === null) {
        problems.push(`${where}: ${ref.kind} with a non-literal argument`);
        continue;
      }
      const { specifier } = ref;
      specifiers.add(specifier);
      if (specifier.startsWith('.')) {
        const target = path.resolve(path.dirname(file), specifier);
        if (chunksRoot === undefined || !isInside(chunksRoot, target)) {
          problems.push(`${where}: relative import "${specifier}" leaves the chunks folder`);
        } else if (!existsSync(target)) {
          problems.push(`${where}: local chunk "${specifier}" does not exist`);
        } else {
          pending.push(target);
        }
        continue;
      }
      const allowedBuiltin = policy.allowNodeBuiltins && specifier.startsWith('node:');
      if (!allowedBuiltin && !policy.packages.includes(specifier)) {
        problems.push(`${where}: "${specifier}" is not allowed in this bundle`);
      }
    }
  }
  return {
    name: policy.name,
    ok: problems.length === 0,
    specifiers: [...specifiers].sort(),
    problems,
  };
}

/**
 * The bundles of `apps/desktop/dist` and what each may load. Keep in sync with `tsdown.config.ts` (`neverBundle`
 * and `onlyBundle`) and with docs/infra/runbook.md §12.1.
 */
export const BUNDLE_POLICIES: readonly BundlePolicy[] = [
  {
    name: 'preload (sandboxed CommonJS): only require("electron")',
    entry: 'preload/index.cjs',
    kinds: ['require'],
    packages: ['electron'],
    allowNodeBuiltins: false,
  },
  {
    name: 'ingest worker: node:*, better-sqlite3 and ./chunks/*',
    entry: 'main/ingest-worker.mjs',
    kinds: ['static', 'dynamic'],
    packages: ['better-sqlite3'],
    allowNodeBuiltins: true,
    chunksDir: 'main/chunks',
  },
  {
    name: 'main: node:*, electron, better-sqlite3 and ./chunks/*',
    entry: 'main/index.mjs',
    kinds: ['static', 'dynamic'],
    packages: ['electron', 'better-sqlite3'],
    allowNodeBuiltins: true,
    chunksDir: 'main/chunks',
  },
  {
    name: 'control server: node:* and ./chunks/*',
    entry: 'main/control-server.mjs',
    kinds: ['static', 'dynamic'],
    packages: [],
    allowNodeBuiltins: true,
    chunksDir: 'main/chunks',
  },
  {
    name: 'session host: node:* and @anthropic-ai/claude-agent-sdk',
    entry: 'session-host/index.mjs',
    kinds: ['static', 'dynamic'],
    packages: ['@anthropic-ai/claude-agent-sdk'],
    allowNodeBuiltins: true,
  },
];

/** Runs every policy against `distDir`. */
export function checkBundles(
  distDir: string,
  policies: readonly BundlePolicy[] = BUNDLE_POLICIES,
): BundleReport[] {
  return policies.map((policy) => checkBundle(distDir, policy));
}

// ------------------------------------------------------------------------------------------------------------------
// Release hygiene (SEC-030 / SR-136): a release `dist/` carries no development support.
// ------------------------------------------------------------------------------------------------------------------

/** Text that exists in a bundle only when dev support or debug aids were compiled in. */
export const RELEASE_FORBIDDEN_TEXT: readonly { readonly text: string; readonly why: string }[] = [
  { text: "'unsafe-eval'", why: 'the development CSP (next dev needs eval)' },
  { text: '127.0.0.1:3417', why: 'the origin of the development renderer' },
  { text: 'sourceMappingURL=', why: 'a source map reference' },
];

export interface ReleaseHygieneReport {
  readonly ok: boolean;
  readonly problems: readonly string[];
}

function walkFiles(dir: string, relative = ''): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(path.join(dir, relative), { withFileTypes: true })) {
    const child = relative === '' ? entry.name : `${relative}/${entry.name}`;
    if (entry.isDirectory()) files.push(...walkFiles(dir, child));
    else files.push(child);
  }
  return files;
}

/**
 * Fails when `distDir` has a source map, a `sourceMappingURL` reference, the development CSP or the dev renderer origin.
 * Run on release builds only (`pnpm build`); a development build (`pnpm dev`, `build:dev`) is expected to fail it.
 * Source text in comments is not a problem for the strings above: tsdown does not keep non-legal comments, and the
 * check reads the bundles as they are written.
 */
export function checkReleaseHygiene(distDir: string): ReleaseHygieneReport {
  if (!existsSync(distDir)) return { ok: false, problems: [`${distDir} does not exist`] };
  const problems: string[] = [];
  for (const file of walkFiles(distDir)) {
    if (file.endsWith('.map')) {
      problems.push(`${file}: source map in a release build`);
      continue;
    }
    if (!/\.(mjs|cjs|js)$/.test(file)) continue;
    const text = readFileSync(path.join(distDir, file), 'utf8');
    for (const { text: forbidden, why } of RELEASE_FORBIDDEN_TEXT) {
      if (text.includes(forbidden)) problems.push(`${file}: contains ${forbidden} (${why})`);
    }
  }
  return { ok: problems.length === 0, problems };
}

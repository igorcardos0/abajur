// Proves that apps/web/out and apps/desktop/dist were built from the sources in front of you (QA-302).
//
//   node scripts/build-stamp.mjs begin     # called by `pnpm build` before turbo: remembers the hash of the sources
//   node scripts/build-stamp.mjs end       # called by `pnpm build` after turbo: writes .build-stamp.json
//   node scripts/build-stamp.mjs check     # compares sources and outputs with the stamp; builds nothing
//   node scripts/build-stamp.mjs check --json            # same, as JSON (for the measurement report: hash + mtime)
//   node scripts/build-stamp.mjs check --allow-unstamped # no stamp yet: fall back to "no source is newer than the output"
//
// Exit code of `check`: 0 matches, 1 stale or different build, 2 no stamp (and --allow-unstamped not given).
//
// The check does not trust the commit: it hashes the CONTENT of the build inputs (git-tracked and untracked-but-not-
// ignored files, so uncommitted edits count) and the SHA-256 of the key outputs, so a build swapped by another
// agent (QA-302: "build trocado 5x") is detected too. The stamp stores the HEAD only for the report.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const STAMP_FILE = '.build-stamp.json';
const PENDING_FILE = path.join('node_modules', '.cache', 'build-stamp-pending.json');

/** Artifacts whose bytes identify a build. The first one of each app is the entry point. */
export const KEY_OUTPUTS = [
  'apps/desktop/dist/main/index.mjs',
  'apps/desktop/dist/preload/index.cjs',
  'apps/desktop/dist/renderer-csp.json',
  'apps/web/out/index.html',
];

const ROOT_INPUTS = new Set([
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'turbo.json',
  '.node-version',
]);
const INPUT_PREFIXES = ['apps/web/', 'apps/desktop/', 'packages/'];
const EXCLUDED_SEGMENTS = new Set([
  'node_modules',
  'out',
  'dist',
  '.next',
  'release',
  'coverage',
  '__tests__',
  '.turbo',
]);
const EXCLUDED_FILE = /(\.test\.[cm]?[jt]sx?|\.spec\.[cm]?[jt]sx?|\.md|\.tsbuildinfo)$/;

/**
 * Whether a repo-relative path (forward slashes) can change what the build produces.
 * @param {string} rel
 */
export function isBuildInput(rel) {
  if (ROOT_INPUTS.has(rel)) return true;
  if (!INPUT_PREFIXES.some((prefix) => rel.startsWith(prefix))) return false;
  const segments = rel.split('/');
  if (segments.some((segment) => EXCLUDED_SEGMENTS.has(segment))) return false;
  if (EXCLUDED_FILE.test(rel)) return false;
  // eslint configs and the perf/e2e packages do not change the artifacts.
  const base = segments[segments.length - 1] ?? '';
  return !/^eslint\.config\./.test(base) && !rel.startsWith('packages/config/eslint');
}

/**
 * @param {string} root
 * @param {string[]} args
 */
function gitLines(root, args) {
  const out = execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  return out.split('\0').filter((line) => line.length > 0);
}

/**
 * Hash of the build inputs and the newest input mtime.
 * @param {string} [root]
 * @returns {{ hash: string, files: number, newestInputMs: number, newestInput: string }}
 */
export function hashSources(root = REPO_ROOT) {
  // `-z` keeps odd names intact; paths are relative to `root` (the project sits inside a bigger repository).
  const listed = gitLines(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  const hash = createHash('sha256');
  let files = 0;
  let newestInputMs = 0;
  let newestInput = '';
  for (const rel of [...new Set(listed)].sort()) {
    if (!isBuildInput(rel)) continue;
    const abs = path.join(root, rel);
    let content;
    let mtimeMs;
    try {
      content = readFileSync(abs);
      mtimeMs = statSync(abs).mtimeMs;
    } catch {
      continue; // tracked but deleted in the working tree
    }
    hash.update(`${rel}\0${createHash('sha256').update(content).digest('hex')}\n`);
    files += 1;
    if (mtimeMs > newestInputMs) {
      newestInputMs = mtimeMs;
      newestInput = rel;
    }
  }
  return { hash: hash.digest('hex'), files, newestInputMs, newestInput };
}

/** @param {string} root */
export function hashOutputs(root = REPO_ROOT) {
  /** @type {Record<string, { sha256: string, mtimeMs: number } | null>} */
  const result = {};
  for (const rel of KEY_OUTPUTS) {
    const abs = path.join(root, rel);
    if (!existsSync(abs)) {
      result[rel] = null;
      continue;
    }
    result[rel] = {
      sha256: createHash('sha256').update(readFileSync(abs)).digest('hex'),
      mtimeMs: statSync(abs).mtimeMs,
    };
  }
  return result;
}

/** @param {string} root */
function headCommit(root) {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
    }).trim();
  } catch {
    return 'unknown';
  }
}

/**
 * Pure comparison; `check` and the tests use it.
 * @param {{ sources: { hash: string, newestInputMs: number, newestInput: string },
 *           outputs: Record<string, { sha256: string, mtimeMs: number } | null>,
 *           stamp: any | null, allowUnstamped: boolean }} input
 * @returns {{ status: 'OK' | 'STALE' | 'DIFFERENT_BUILD' | 'MISSING_OUTPUT' | 'NO_STAMP' | 'UNSTAMPED_MTIME_OK',
 *             problems: string[] }}
 */
export function evaluate({ sources, outputs, stamp, allowUnstamped }) {
  const missing = KEY_OUTPUTS.filter((rel) => outputs[rel] === null);
  if (missing.length > 0) {
    return { status: 'MISSING_OUTPUT', problems: missing.map((rel) => `missing output ${rel}`) };
  }
  if (stamp === null) {
    const oldest = Math.min(...KEY_OUTPUTS.map((rel) => outputs[rel]?.mtimeMs ?? 0));
    if (sources.newestInputMs > oldest) {
      return {
        status: 'STALE',
        problems: [
          `no stamp, and ${sources.newestInput} (${new Date(sources.newestInputMs).toISOString()}) is newer than the oldest output (${new Date(oldest).toISOString()})`,
        ],
      };
    }
    return allowUnstamped
      ? { status: 'UNSTAMPED_MTIME_OK', problems: [] }
      : { status: 'NO_STAMP', problems: ['no .build-stamp.json: run `pnpm build` once'] };
  }
  /** @type {string[]} */
  const problems = [];
  if (stamp.sourcesHash !== sources.hash) {
    problems.push('the sources changed after the build (sources hash differs from the stamp)');
  }
  const different = KEY_OUTPUTS.filter(
    (rel) => stamp.outputs?.[rel]?.sha256 !== outputs[rel]?.sha256,
  );
  if (different.length > 0) {
    return {
      status: 'DIFFERENT_BUILD',
      problems: [...problems, ...different.map((rel) => `${rel} is not the file that was stamped`)],
    };
  }
  return problems.length > 0 ? { status: 'STALE', problems } : { status: 'OK', problems };
}

/** @param {string} root */
function readStamp(root) {
  const file = path.join(root, STAMP_FILE);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * @param {string} [root]
 * @param {{ allowUnstamped?: boolean }} [options]
 */
export function check(root = REPO_ROOT, options = {}) {
  const sources = hashSources(root);
  const outputs = hashOutputs(root);
  const stamp = readStamp(root);
  const verdict = evaluate({
    sources,
    outputs,
    stamp,
    allowUnstamped: options.allowUnstamped === true,
  });
  return {
    ...verdict,
    head: headCommit(root),
    sourcesHash: sources.hash,
    sourceFiles: sources.files,
    stampedAt: stamp?.builtAt ?? null,
    stampedHead: stamp?.head ?? null,
    outputs,
  };
}

/** @param {string} root */
export function begin(root = REPO_ROOT) {
  const sources = hashSources(root);
  const file = path.join(root, PENDING_FILE);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ hash: sources.hash }), { flag: 'w' });
  return sources.hash;
}

/** @param {string} root */
export function end(root = REPO_ROOT) {
  const sources = hashSources(root);
  let before = null;
  try {
    before = JSON.parse(readFileSync(path.join(root, PENDING_FILE), 'utf8')).hash;
  } catch {
    // no `begin`: the stamp is still valid for the sources as they are now
  }
  const stamp = {
    builtAt: new Date().toISOString(),
    head: headCommit(root),
    sourcesHash: sources.hash,
    sourceFiles: sources.files,
    // false: a source changed while the build ran, so the stamp may describe a mix. `check` will say STALE.
    stableDuringBuild: before === null || before === sources.hash,
    outputs: hashOutputs(root),
  };
  writeFileSync(path.join(root, STAMP_FILE), `${JSON.stringify(stamp, null, 2)}\n`);
  return stamp;
}

function main() {
  const [command, ...flags] = process.argv.slice(2);
  try {
    if (command === 'begin') {
      begin();
      return 0;
    }
    if (command === 'end') {
      const stamp = end();
      console.log(
        `build-stamp: ${stamp.head.slice(0, 10)} sources ${stamp.sourcesHash.slice(0, 12)} (${String(stamp.sourceFiles)} files)` +
          (stamp.stableDuringBuild ? '' : ' - WARNING: sources changed during the build'),
      );
      return 0;
    }
    if (command === 'check') {
      const result = check(REPO_ROOT, { allowUnstamped: flags.includes('--allow-unstamped') });
      if (flags.includes('--json')) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(
          `build-stamp: ${result.status} (HEAD ${result.head.slice(0, 10)}, sources ${result.sourcesHash.slice(0, 12)})`,
        );
        for (const problem of result.problems) console.log(`  - ${problem}`);
      }
      if (result.status === 'OK' || result.status === 'UNSTAMPED_MTIME_OK') return 0;
      return result.status === 'NO_STAMP' ? 2 : 1;
    }
  } catch (error) {
    console.error(`build-stamp: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  console.error(
    'usage: node scripts/build-stamp.mjs begin | end | check [--json] [--allow-unstamped]',
  );
  return 2;
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.exit(main());
}

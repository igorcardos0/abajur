// SEAM: owner sub B (frontend-performance-seo). Copies tests/fixtures/events/*.jsonl into public/fixtures/ before dev and
// build, so the fixture adapter (src/lib/fixtures) can `fetch('/fixtures/<name>.jsonl')` from the static export, and writes
// public/fixtures/manifest.json: one small summary per fixture, so the project/session lists never parse 10 MB of JSONL.
//
// - Idempotent: a file whose size and mtime already match is not copied again; the manifest is rewritten only when it changed.
// - Only `.jsonl` is published. The `*.expected.json` files are read here (counts, first/last ts) and never copied.
// - Fails with a clear message when tests/fixtures/events is missing or a fixture has no expected file / events.
// - public/fixtures/ is ignored by git (apps/web/.gitignore).
// - Only a fixtures build publishes them (O2-FE-02): `--mode=build` copies only when the adapter of the build is `fixtures`
//   and otherwise DELETES public/fixtures/, so `next build` (which copies public/ into out/) never ships them in the
//   `preload` build of the installer. `--mode=dev` (default) copies unless the adapter is `preload`. The adapter is read like
//   Next reads it: the environment wins, then `.env.<NODE_ENV>.local`, `.env.local`, `.env.<NODE_ENV>`, `.env` of apps/web
//   (NODE_ENV = production for a build, development for dev). See apps/web/docs/dados.md.
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = resolve(HERE, '..');
const REPO_ROOT = resolve(WEB_ROOT, '..', '..');

export const SOURCE_DIR = join(REPO_ROOT, 'tests', 'fixtures', 'events');
export const TARGET_DIR = join(WEB_ROOT, 'public', 'fixtures');
export const MANIFEST_VERSION = 1;
export const ADAPTER_VARIABLE = 'NEXT_PUBLIC_ESCRITORIO_ADAPTER';

/** Value of `key` in a dotenv file (KEY=value, optional quotes, `#` comments); `undefined` when absent. */
export function readEnvValue(path, key) {
  if (!existsSync(path)) return undefined;
  for (const raw of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (match === null || match[1] !== key) continue;
    let value = match[2] ?? '';
    const quoted = /^(['"])(.*)\1$/.exec(value);
    if (quoted !== null) value = quoted[2] ?? '';
    else value = value.replace(/\s+#.*$/, '').trim();
    return value;
  }
  return undefined;
}

/**
 * The adapter the coming `next dev` / `next build` will inline, in the order of the Next docs ("Environment Variable Load
 * Order"): `process.env`, then `.env.<NODE_ENV>.local`, `.env.local`, `.env.<NODE_ENV>`, `.env`. `''` when none sets it.
 * @param {{ mode: 'dev' | 'build', env?: Record<string, string | undefined>, webRoot?: string }} options
 */
export function resolveAdapter({ mode, env = process.env, webRoot = WEB_ROOT }) {
  const fromEnv = env[ADAPTER_VARIABLE];
  if (fromEnv !== undefined) return fromEnv;
  const nodeEnv = mode === 'build' ? 'production' : 'development';
  for (const file of [`.env.${nodeEnv}.local`, '.env.local', `.env.${nodeEnv}`, '.env']) {
    const value = readEnvValue(join(webRoot, file), ADAPTER_VARIABLE);
    if (value !== undefined) return value;
  }
  return '';
}

/** A build publishes the fixtures only when it is a fixtures build; dev publishes them unless it is a preload dev. */
export function wantsFixtures(mode, adapter) {
  return mode === 'build' ? adapter === 'fixtures' : adapter !== 'preload';
}

/** First line of a JSONL file, without reading the whole file (a line is at most a few KB). */
function readFirstLine(path) {
  const fd = openSync(path, 'r');
  try {
    const buffer = Buffer.alloc(65_536);
    const read = readSync(fd, buffer, 0, buffer.length, 0);
    const text = buffer.toString('utf8', 0, read);
    const end = text.indexOf('\n');
    return end < 0 ? text : text.slice(0, end);
  } finally {
    closeSync(fd);
  }
}

/**
 * Number of agents working over time, from the lifecycle events only (a substring test per line, no JSON.parse): the main
 * thread counts between session_start and session_end, each subagent between agent_start and agent_end.
 * Returns [offsetMs from the first event, active agents] at every change.
 */
function scanActivity(path, firstTs) {
  const origin = Date.parse(firstTs);
  const profile = [];
  let active = 0;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    let delta = 0;
    if (line.includes('"kind":"agent_start"') || line.includes('"kind":"session_start"')) delta = 1;
    else if (line.includes('"kind":"agent_end"') || line.includes('"kind":"session_end"'))
      delta = -1;
    if (delta === 0) continue;
    const ts = /"ts":"([^"]+)"/.exec(line)?.[1];
    if (ts === undefined) continue;
    active = Math.max(0, active + delta);
    profile.push([Date.parse(ts) - origin, active]);
  }
  return profile;
}

/**
 * Builds the manifest from a directory with `<name>.jsonl` + `<name>.expected.json` pairs.
 * @param {string} [dir] directory of the fixtures (default: tests/fixtures/events)
 * @returns {{ version: number, fixtures: Array<{ name: string, file: string, bytes: number, sessionId: string,
 *   projectDir: string | null, firstTs: string, lastTs: string, events: number, agents: number,
 *   activity: Array<[number, number]> }> }}
 */
export function buildManifest(dir = SOURCE_DIR) {
  if (!existsSync(dir)) {
    throw new Error(
      `sync-fixtures: ${dir} does not exist. The fixtures are generated by tests/fixtures/generator (see tests/fixtures/README.md).`,
    );
  }
  const names = readdirSync(dir)
    .filter((f) => f.endsWith('.jsonl'))
    .map((f) => f.slice(0, -'.jsonl'.length))
    .sort();
  if (names.length === 0) throw new Error(`sync-fixtures: no .jsonl file in ${dir}.`);
  const fixtures = names.map((name) => {
    const expectedPath = join(dir, `${name}.expected.json`);
    if (!existsSync(expectedPath))
      throw new Error(`sync-fixtures: ${name}.expected.json is missing in ${dir}.`);
    const expected = JSON.parse(readFileSync(expectedPath, 'utf8'));
    const first = JSON.parse(readFirstLine(join(dir, `${name}.jsonl`)));
    const sessionId = expected.sessions?.[0];
    if (typeof sessionId !== 'string' || expected.sessions.length !== 1) {
      throw new Error(
        `sync-fixtures: ${name} must have exactly one session (found ${String(expected.sessions?.length)}).`,
      );
    }
    return {
      name,
      file: `${name}.jsonl`,
      bytes: statSync(join(dir, `${name}.jsonl`)).size,
      sessionId,
      projectDir: typeof first.project_dir === 'string' ? first.project_dir : null,
      firstTs: expected.first_ts,
      lastTs: expected.last_ts,
      events: expected.events,
      agents: Object.keys(expected.agents).length,
      activity: scanActivity(join(dir, `${name}.jsonl`), expected.first_ts),
    };
  });
  return { version: MANIFEST_VERSION, fixtures };
}

function copyIfChanged(from, to) {
  const source = statSync(from);
  if (existsSync(to)) {
    const target = statSync(to);
    if (target.size === source.size && Math.abs(target.mtimeMs - source.mtimeMs) < 2) return false;
  }
  copyFileSync(from, to);
  utimesSync(to, source.atime, source.mtime);
  return true;
}

export function syncFixtures({ sourceDir = SOURCE_DIR, targetDir = TARGET_DIR } = {}) {
  const manifest = buildManifest(sourceDir);
  mkdirSync(targetDir, { recursive: true });
  let copied = 0;
  for (const fixture of manifest.fixtures) {
    if (copyIfChanged(join(sourceDir, fixture.file), join(targetDir, fixture.file))) copied += 1;
  }
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  const manifestPath = join(targetDir, 'manifest.json');
  const manifestChanged =
    !existsSync(manifestPath) || readFileSync(manifestPath, 'utf8') !== manifestText;
  if (manifestChanged) writeFileSync(manifestPath, manifestText);
  const megabytes = manifest.fixtures.reduce((sum, f) => sum + f.bytes, 0) / 1_048_576;
  console.warn(
    `sync-fixtures: ${String(manifest.fixtures.length)} fixtures (${megabytes.toFixed(1)} MB), ${String(copied)} copied, manifest ${manifestChanged ? 'written' : 'unchanged'}.`,
  );
  return manifest;
}

/** Removes the published fixtures (a build that is not of fixtures). Returns whether there was something to remove. */
export function removeFixtures({ targetDir = TARGET_DIR } = {}) {
  if (!existsSync(targetDir)) return false;
  rmSync(targetDir, { recursive: true, force: true });
  return true;
}

/**
 * What `predev` (`--mode=dev`) and `prebuild` (`--mode=build`) run: copy the fixtures, or delete them.
 * @returns {'copied' | 'removed'}
 */
export function runSync({
  mode = 'dev',
  env = process.env,
  webRoot = WEB_ROOT,
  sourceDir = SOURCE_DIR,
  targetDir = TARGET_DIR,
} = {}) {
  const adapter = resolveAdapter({ mode, env, webRoot });
  if (wantsFixtures(mode, adapter)) {
    syncFixtures({ sourceDir, targetDir });
    return 'copied';
  }
  const removed = removeFixtures({ targetDir });
  console.warn(
    `sync-fixtures: ${mode} with ${ADAPTER_VARIABLE}=${adapter === '' ? '(unset)' : adapter}: fixtures not published${removed ? ' (public/fixtures removed)' : ''}.`,
  );
  return 'removed';
}

// Run only as a script (the tests import buildManifest without side effects).
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const arg = process.argv.slice(2).find((a) => a.startsWith('--mode='));
    const mode = arg === undefined ? 'dev' : arg.slice('--mode='.length);
    if (mode !== 'dev' && mode !== 'build')
      throw new Error(`sync-fixtures: unknown --mode=${mode}`);
    runSync({ mode });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

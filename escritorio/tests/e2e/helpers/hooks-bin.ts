// The hook executables for the tests that install hooks or run the control client (F2, F7).
//
// The installer writes `escritorio-hook.json` next to the executables and updates their manifest, so a test NEVER points
// the app at a shared folder: it gets a COPY inside its own sandbox (`Sandbox.hooksBinDir`, handed to the app as
// ESCRITORIO_HOOKS_BIN_DIR). The source is the staged production build (`pnpm --filter @escritorio/desktop stage:hooks`,
// apps/desktop/release/resources/hooks) or, failing that, the monorepo release folder; either way the executables must be
// the production build (no `test-args` parser) and match their manifest. Nothing is compiled here and nothing is
// installed into any Claude Code settings: the copy only sits in the temporary folder.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import path from 'node:path';

import { REPO_ROOT } from './paths.ts';
import type { Sandbox } from './sandbox.ts';

export const OBSERVE_EXE = 'escritorio-hook.exe';
export const CTL_EXE = 'escritorio-hook-ctl.exe';
const MANIFEST = 'manifest.json';

const CANDIDATE_DIRS = [
  path.join(REPO_ROOT, 'apps', 'desktop', 'release', 'resources', 'hooks'),
  path.join(REPO_ROOT, 'packages', 'hooks', 'native', 'target', 'release'),
];

/** Same markers as apps/desktop/scripts/lib/stage-hooks.ts: only the `test-args` build has the test parser. */
const TEST_MARKERS = ['--spool-dir', '--key-file', '--pipe', '--allow'];
const PRODUCTION_MARKERS = ['config-absent', 'config-ignored'];

export type HookBuildKind = 'production' | 'test-args' | 'unknown';

export function classifyHookBuild(file: string): HookBuildKind {
  const bytes = readFileSync(file);
  if (TEST_MARKERS.some((marker) => bytes.includes(marker))) return 'test-args';
  if (PRODUCTION_MARKERS.every((marker) => bytes.includes(marker))) return 'production';
  return 'unknown';
}

function sha256(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

/** True when `dir` holds both executables of the production build and a manifest that matches them. */
function usableSource(dir: string): { ok: true } | { ok: false; reason: string } {
  for (const name of [OBSERVE_EXE, CTL_EXE, MANIFEST]) {
    if (!existsSync(path.join(dir, name))) return { ok: false, reason: `${name} is missing` };
  }
  for (const name of [OBSERVE_EXE, CTL_EXE]) {
    const kind = classifyHookBuild(path.join(dir, name));
    if (kind !== 'production') return { ok: false, reason: `${name} is a "${kind}" build` };
  }
  const manifest = JSON.parse(readFileSync(path.join(dir, MANIFEST), 'utf8')) as {
    files?: Record<string, { sha256?: string }>;
  };
  for (const name of [OBSERVE_EXE, CTL_EXE]) {
    if (manifest.files?.[name]?.sha256 !== sha256(path.join(dir, name))) {
      return { ok: false, reason: `${MANIFEST} does not match ${name}` };
    }
  }
  return { ok: true };
}

export interface HooksBinSource {
  readonly dir: string;
}

/** The first folder that holds a usable production build, or throws with the commands that produce one. */
export function findHooksBinSource(): HooksBinSource {
  const reasons: string[] = [];
  for (const dir of CANDIDATE_DIRS) {
    const verdict = usableSource(dir);
    if (verdict.ok) return { dir };
    reasons.push(`${path.relative(REPO_ROOT, dir)}: ${verdict.reason}`);
  }
  throw new Error(
    'No production build of the hook executables was found:\n  ' +
      reasons.join('\n  ') +
      '\nBuild and stage them (pnpm --filter @escritorio/hooks build:native; node packages/hooks/scripts/make-manifest.mjs ' +
      '<binDir> <version>; pnpm --filter @escritorio/desktop stage:hooks).',
  );
}

/** Copies the executables and the manifest into the sandbox. Returns the sandbox folder. */
export async function installHooksBinCopy(sandbox: Sandbox): Promise<string> {
  const source = findHooksBinSource();
  for (const name of [OBSERVE_EXE, CTL_EXE, MANIFEST]) {
    await copyFile(path.join(source.dir, name), path.join(sandbox.hooksBinDir, name));
  }
  return sandbox.hooksBinDir;
}

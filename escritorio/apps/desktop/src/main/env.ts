// Environment of the main process, validated once at boot (docs/infra/env.md). Pure module: callers pass
// `process.env` and `app.isPackaged`, so it is testable without Electron.
import os from 'node:os';
import path from 'node:path';

import { z } from 'zod';

import { APP_ENTRY_URL, APP_ORIGIN } from './app-protocol.ts';
import { DEV_BUILD, TEST_BUILD } from './build-mode.ts';

/**
 * The only origin accepted for the dev renderer (SEC-010 / SR-080): `next dev` of apps/web, which binds
 * 127.0.0.1:3417 (apps/web/package.json). `127.0.0.1` rather than `localhost`, which may resolve to ::1 on
 * Windows; one fixed port so another local process on a different port is never loaded into the window.
 */
export const DEV_RENDERER_ORIGIN = 'http://127.0.0.1:3417';

export interface RendererTarget {
  /**
   * `production`: static export served by the `app://` protocol.
   * `development`: `next dev` at ESCRITORIO_RENDERER_URL (never used when the app is packaged).
   */
  readonly mode: 'production' | 'development';
  /** Only origin the renderer may navigate to. */
  readonly origin: string;
  /** First URL loaded in the window. */
  readonly entryUrl: string;
}

/**
 * Validates a dev renderer URL and returns its origin. Only `http://127.0.0.1:3417` (optional trailing `/`, no
 * path, query, fragment or credentials). Only reached when the app is not packaged.
 */
export function parseDevRendererUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`ESCRITORIO_RENDERER_URL is not a valid URL: "${raw}"`);
  }
  const problems: string[] = [];
  if (url.protocol !== 'http:') problems.push('protocol must be http:');
  if (url.username !== '' || url.password !== '') problems.push('credentials are not allowed');
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '') {
    problems.push('path, query and fragment are not allowed');
  }
  if (url.origin !== DEV_RENDERER_ORIGIN) problems.push(`origin must be ${DEV_RENDERER_ORIGIN}`);
  if (problems.length > 0) {
    throw new Error(`ESCRITORIO_RENDERER_URL "${raw}" is not allowed: ${problems.join('; ')}`);
  }
  return DEV_RENDERER_ORIGIN;
}

const EnvSchema = z.object({
  // Empty string counts as unset (e.g. `set ESCRITORIO_RENDERER_URL=` in cmd).
  ESCRITORIO_RENDERER_URL: z
    .string()
    .optional()
    .transform((value) => (value === undefined || value.trim() === '' ? undefined : value.trim())),
});

export interface RendererTargetResult {
  readonly target: RendererTarget;
  /** Set when a variable was present but ignored (packaged app). */
  readonly warning?: string;
}

/** Decides where the renderer comes from. Throws on an invalid ESCRITORIO_RENDERER_URL. */
export function resolveRendererTarget(
  env: Readonly<Record<string, string | undefined>>,
  isPackaged: boolean,
): RendererTargetResult {
  const parsed = EnvSchema.parse(env);
  const production: RendererTarget = {
    mode: 'production',
    origin: APP_ORIGIN,
    entryUrl: APP_ENTRY_URL,
  };
  const devUrl = parsed.ESCRITORIO_RENDERER_URL;
  if (devUrl === undefined) return { target: production };
  // SEC-030: a release build has no dev renderer at all (the origin, the dev CSP and this branch are compiled out).
  if (!DEV_BUILD) {
    return {
      target: production,
      warning: 'ESCRITORIO_RENDERER_URL is ignored: this build has no development renderer.',
    };
  }
  if (isPackaged) {
    return {
      target: production,
      warning: 'ESCRITORIO_RENDERER_URL is ignored in the packaged app.',
    };
  }
  const origin = parseDevRendererUrl(devUrl);
  return { target: { mode: 'development', origin, entryUrl: `${origin}/` } };
}

/** Test-only switch: keep the main window hidden (docs/infra/env.md). Honoured only when the app is not packaged. */
export const HIDE_WINDOW_VARIABLE = 'ESCRITORIO_TEST_HIDE_WINDOW';

const HideWindowSchema = z.object({
  // Empty string counts as unset, like ESCRITORIO_RENDERER_URL.
  ESCRITORIO_TEST_HIDE_WINDOW: z
    .string()
    .optional()
    .transform((value) => (value === undefined || value.trim() === '' ? undefined : value.trim())),
});

export interface HideWindowResult {
  /** True: the window is created with `show: false` and `show()` is never called. */
  readonly hide: boolean;
  /** Set when the variable was present but ignored (packaged app). */
  readonly warning?: string;
}

/**
 * Decides whether the main window must stay hidden (smoke and other automated runs on a machine that is in use).
 * `1`/`true` hide it, `0`/`false` or unset keep the normal behaviour. The packaged app ignores the variable
 * (even an invalid value) and reports it in `warning`. Throws on any other value when not packaged, so a typo
 * never silently shows a window that a test wanted hidden.
 * GT-18 (O4-IN-02.1): the packaged TEST build (`testBuild`, default `TEST_BUILD` of build-mode.ts) honours it like an
 * unpackaged app (same values, same error), so the E2E suite drives the installed test app with the window hidden.
 */
export function resolveHideWindow(
  env: Readonly<Record<string, string | undefined>>,
  isPackaged: boolean,
  testBuild: boolean = TEST_BUILD,
): HideWindowResult {
  const raw = HideWindowSchema.parse(env).ESCRITORIO_TEST_HIDE_WINDOW;
  if (raw === undefined) return { hide: false };
  if (isPackaged && !testBuild) {
    return { hide: false, warning: `${HIDE_WINDOW_VARIABLE} is ignored in the packaged app.` };
  }
  const value = raw.toLowerCase();
  if (value === '1' || value === 'true') return { hide: true };
  if (value === '0' || value === 'false') return { hide: false };
  throw new Error(`${HIDE_WINDOW_VARIABLE} "${raw}" is not allowed: use 1 (hidden) or 0.`);
}

/**
 * Test-only switch: where the Electron/Chromium profile (`userData`) lives. Replaces `%APPDATA%\Escritorio`, so an
 * automated run (the smoke) never touches the real profile and its single-instance lock does not collide with an
 * installed app (the lock is keyed by this folder). Honoured only when the app is not packaged (docs/infra/env.md).
 * It replaces `ESCRITORIO_TEST_USER_DATA_DIR` of the request O2-IN-04 §4.
 */
export const USER_DATA_DIR_VARIABLE = 'ESCRITORIO_USER_DATA_DIR';

const UserDataDirSchema = z.object({
  // Empty string counts as unset, like the other variables.
  ESCRITORIO_USER_DATA_DIR: z
    .string()
    .optional()
    .transform((value) => (value === undefined || value.trim() === '' ? undefined : value.trim())),
});

export interface UserDataOverrideResult {
  /** Absolute, normalized, local path; `undefined` = no override (use `resolveUserDataDir`). */
  readonly path?: string;
  /** Set when the variable was present but ignored (packaged app). */
  readonly warning?: string;
}

/** Why a value is refused, or `null` when it is an absolute local folder path. */
function userDataRejection(value: string): string | null {
  if (value.includes('\0')) return 'it contains a NUL character';
  // eslint-disable-next-line no-control-regex -- control characters are never part of a folder name
  if (/[\u0000-\u001f]/.test(value)) return 'it contains a control character';
  if (/^[\\/]{2}/.test(value)) return 'network (UNC) and device paths are not allowed';
  if (!/^[A-Za-z]:[\\/]/.test(value))
    return 'it must be an absolute path on a local drive (C:\\...)';
  const rest = value.slice(2);
  if (/[<>:"|?*]/.test(rest)) return 'it contains a character that is not valid in a Windows path';
  if (rest.split(/[\\/]+/).some((segment) => segment === '..')) {
    return 'it contains ".." segments';
  }
  const normalized = path.win32.normalize(value);
  if (path.win32.parse(normalized).root === normalized) return 'a drive root is not allowed';
  return null;
}

/**
 * Decides the `userData` override. The packaged app ignores the variable (even an invalid value) and reports it in
 * `warning`. Not packaged, an invalid value THROWS: the app must exit with an error instead of silently falling back
 * to the real `%APPDATA%\Escritorio` profile that the test wanted to avoid.
 * GT-01 / GT-18 (O4-IN-02.1, docs/qa/estrategia.md §5 rule 1): the packaged TEST build (`testBuild`, default
 * `TEST_BUILD` of build-mode.ts) honours it too, but only for a folder strictly INSIDE the system temporary directory
 * (`tmpDir`, default `os.tmpdir()`; compared without case after `path.win32.normalize`). Outside it, the same error
 * as an invalid value: the app exits instead of using the real profile.
 */
export function resolveUserDataOverride(
  env: Readonly<Record<string, string | undefined>>,
  isPackaged: boolean,
  testBuild: boolean = TEST_BUILD,
  tmpDir: string = os.tmpdir(),
): UserDataOverrideResult {
  const raw = UserDataDirSchema.parse(env).ESCRITORIO_USER_DATA_DIR;
  if (raw === undefined) return {};
  if (isPackaged && !testBuild) {
    return { warning: `${USER_DATA_DIR_VARIABLE} is ignored in the packaged app.` };
  }
  const problem = userDataRejection(raw);
  if (problem !== null) {
    // The value is not echoed: it may hold control characters (log injection) and says nothing the reason does not.
    throw new Error(`${USER_DATA_DIR_VARIABLE} is not allowed: ${problem}.`);
  }
  const normalized = path.win32.normalize(raw);
  if (isPackaged) {
    // Test build, packaged: only under the temporary directory (a non-local or relative tmpDir never matches).
    const root = path.win32
      .normalize(tmpDir)
      .replace(/[\\/]+$/, '')
      .toLowerCase();
    const candidate = normalized.replace(/[\\/]+$/, '').toLowerCase();
    const inside = /^[a-z]:\\./.test(root) && candidate.startsWith(`${root}\\`);
    if (!inside) {
      throw new Error(
        `${USER_DATA_DIR_VARIABLE} is not allowed: the packaged test build only accepts a folder inside the system temporary directory.`,
      );
    }
  }
  return { path: normalized };
}

/**
 * Test-only switches of the session host (QA-211, P-311; docs in src/session-host/README.md):
 * - `ESCRITORIO_TEST_SDK_SCRIPT`: absolute path of a `.json` script; hosted sessions run a scripted SDK
 *   (`session-host/worker/scripted-sdk.ts`) instead of the real Agent SDK.
 * - `ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS`: expiry of permission/question cards (default 30 min), 1 s to 30 min.
 * Both are honoured ONLY when the app is not packaged AND `ESCRITORIO_TEST_HIDE_WINDOW` hides the window, the same
 * rule as the hidden test window. Otherwise they are ignored and reported in `ignored` (never their values).
 */
export const TEST_SDK_SCRIPT_VARIABLE = 'ESCRITORIO_TEST_SDK_SCRIPT';
export const TEST_INTERACTION_TIMEOUT_VARIABLE = 'ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS';
export const TEST_INTERACTION_TIMEOUT_MIN_MS = 1_000;
export const TEST_INTERACTION_TIMEOUT_MAX_MS = 30 * 60 * 1000;
/** Longest script path accepted (the host's protocol accepts the same). */
export const TEST_SDK_SCRIPT_MAX_PATH = 1_024;

const TestSessionHostSchema = z.object({
  ESCRITORIO_TEST_SDK_SCRIPT: z
    .string()
    .optional()
    .transform((value) => (value === undefined || value.trim() === '' ? undefined : value.trim())),
  ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS: z
    .string()
    .optional()
    .transform((value) => (value === undefined || value.trim() === '' ? undefined : value.trim())),
});

export type TestSwitchIgnoredReason = 'packaged' | 'window_not_hidden';

export interface TestSessionHostResult {
  /** Absolute, normalized path of the script; `undefined` = the real SDK. */
  readonly sdkScriptPath?: string;
  /** Card expiry for the hosted sessions; `undefined` = the host default (30 min). */
  readonly interactionTimeoutMs?: number;
  /** Variables that were present but are not honoured, with the reason (never the value). */
  readonly ignored: readonly {
    readonly variable: string;
    readonly reason: TestSwitchIgnoredReason;
  }[];
}

/** Why a script path is refused, or `null` when it is an absolute local `.json` file path. */
function sdkScriptRejection(value: string): string | null {
  if (value.length > TEST_SDK_SCRIPT_MAX_PATH) return 'the path is too long';
  const problem = userDataRejection(value);
  if (problem !== null) return problem;
  if (!/\.json$/i.test(value)) return 'it must be a .json file';
  return null;
}

/**
 * Decides the test switches of the session host. Not packaged with the hidden window, an invalid value THROWS (the
 * caller must fail closed: a test that asked for the scripted SDK must never fall back to the real one, which would
 * talk to the real service). Packaged, or with a visible window, the variables are ignored even when invalid.
 * An invalid `ESCRITORIO_TEST_HIDE_WINDOW` throws like `resolveHideWindow`.
 */
export function resolveTestSessionHost(
  env: Readonly<Record<string, string | undefined>>,
  isPackaged: boolean,
): TestSessionHostResult {
  const parsed = TestSessionHostSchema.parse(env);
  const present: string[] = [];
  if (parsed.ESCRITORIO_TEST_SDK_SCRIPT !== undefined) present.push(TEST_SDK_SCRIPT_VARIABLE);
  if (parsed.ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS !== undefined) {
    present.push(TEST_INTERACTION_TIMEOUT_VARIABLE);
  }
  if (present.length === 0) return { ignored: [] };
  if (isPackaged) {
    return { ignored: present.map((variable) => ({ variable, reason: 'packaged' as const })) };
  }
  if (!resolveHideWindow(env, false).hide) {
    return {
      ignored: present.map((variable) => ({ variable, reason: 'window_not_hidden' as const })),
    };
  }
  const out: { sdkScriptPath?: string; interactionTimeoutMs?: number } = {};
  const script = parsed.ESCRITORIO_TEST_SDK_SCRIPT;
  if (script !== undefined) {
    const problem = sdkScriptRejection(script);
    // The value is not echoed (control characters, log injection); the reason says what is wrong.
    if (problem !== null)
      throw new Error(`${TEST_SDK_SCRIPT_VARIABLE} is not allowed: ${problem}.`);
    out.sdkScriptPath = path.win32.normalize(script);
  }
  const timeout = parsed.ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS;
  if (timeout !== undefined) {
    const ms = /^\d{1,10}$/.test(timeout) ? Number(timeout) : Number.NaN;
    if (
      !Number.isSafeInteger(ms) ||
      ms < TEST_INTERACTION_TIMEOUT_MIN_MS ||
      ms > TEST_INTERACTION_TIMEOUT_MAX_MS
    ) {
      throw new Error(
        `${TEST_INTERACTION_TIMEOUT_VARIABLE} is not allowed: use an integer from ` +
          `${String(TEST_INTERACTION_TIMEOUT_MIN_MS)} to ${String(TEST_INTERACTION_TIMEOUT_MAX_MS)} ms.`,
      );
    }
    out.interactionTimeoutMs = ms;
  }
  return { ...out, ignored: [] };
}

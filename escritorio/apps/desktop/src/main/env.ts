// Environment of the main process, validated once at boot (docs/infra/env.md). Pure module: callers pass
// `process.env` and `app.isPackaged`, so it is testable without Electron.
import { z } from 'zod';

import { APP_ENTRY_URL, APP_ORIGIN } from './app-protocol.ts';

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
 */
export function resolveHideWindow(
  env: Readonly<Record<string, string | undefined>>,
  isPackaged: boolean,
): HideWindowResult {
  const raw = HideWindowSchema.parse(env).ESCRITORIO_TEST_HIDE_WINDOW;
  if (raw === undefined) return { hide: false };
  if (isPackaged) {
    return { hide: false, warning: `${HIDE_WINDOW_VARIABLE} is ignored in the packaged app.` };
  }
  const value = raw.toLowerCase();
  if (value === '1' || value === 'true') return { hide: true };
  if (value === '0' || value === 'false') return { hide: false };
  throw new Error(`${HIDE_WINDOW_VARIABLE} "${raw}" is not allowed: use 1 (hidden) or 0.`);
}

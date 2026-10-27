// Environment of the main process, validated once at boot (docs/infra/env.md). Pure module: callers pass
// `process.env` and `app.isPackaged`, so it is testable without Electron.
import { z } from 'zod';

import { APP_ENTRY_URL, APP_ORIGIN } from './app-protocol.ts';

/** Hosts accepted for the dev renderer. `127.0.0.1` is preferred: `localhost` may resolve to ::1 on Windows. */
const DEV_HOSTS = new Set(['127.0.0.1', 'localhost']);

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
 * Validates a dev renderer URL and returns its origin. Only `http://127.0.0.1:<port>` or
 * `http://localhost:<port>` (explicit port, optional trailing `/`, no path, query, fragment or credentials).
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
  if (!DEV_HOSTS.has(url.hostname)) problems.push('host must be 127.0.0.1 or localhost');
  if (url.port === '') problems.push('port is required');
  if (url.username !== '' || url.password !== '') problems.push('credentials are not allowed');
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '') {
    problems.push('path, query and fragment are not allowed');
  }
  if (problems.length > 0) {
    throw new Error(`ESCRITORIO_RENDERER_URL "${raw}" is not allowed: ${problems.join('; ')}`);
  }
  return `${url.protocol}//${url.host}`;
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

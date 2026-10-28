// Environment of the host utilityProcess and of the Claude Code process the SDK starts (SR-099, KS-01, KS-05).
// Both are built from an explicit allowlist: nothing else of the user's environment is inherited, so a global
// `ANTHROPIC_API_KEY`, cloud tokens and shell secrets never reach the agent or its tools.
//
// Pure: the source environment is a parameter, `process.env` is never read here.
import type { AccessMode } from './protocol.ts';

/** Variables copied from the source environment when present (names are matched without regard to case). */
export const ENV_ALLOWLIST = [
  'PATH',
  'PATHEXT',
  'SystemRoot',
  'COMSPEC',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'TEMP',
  'TMP',
  'CLAUDE_CONFIG_DIR',
] as const;

/** Makes the Claude Code CLI strip credentials from the environment of the tools and hooks it starts. */
export const SUBPROCESS_SCRUB_VARIABLE = 'CLAUDE_CODE_SUBPROCESS_ENV_SCRUB';
export const API_KEY_VARIABLE = 'ANTHROPIC_API_KEY';

export type SourceEnv = Readonly<Record<string, string | undefined>>;
export type BuiltEnv = Record<string, string>;

function lookup(source: SourceEnv, name: string): string | undefined {
  const exact = source[name];
  if (typeof exact === 'string') return exact;
  const wanted = name.toUpperCase();
  for (const [key, value] of Object.entries(source)) {
    if (key.toUpperCase() === wanted && typeof value === 'string') return value;
  }
  return undefined;
}

function allowlisted(source: SourceEnv): BuiltEnv {
  const out: BuiltEnv = {};
  for (const name of ENV_ALLOWLIST) {
    const value = lookup(source, name);
    // An empty value or one with a NUL cannot be passed to CreateProcess: treat it as absent.
    if (value === undefined || value.length === 0 || value.includes('\u0000')) continue;
    out[name] = value;
  }
  return out;
}

/** `env` of the host utilityProcess: the allowlist plus the scrub flag, never a key. */
export function buildUtilityEnv(source: SourceEnv): BuiltEnv {
  return { ...allowlisted(source), [SUBPROCESS_SCRUB_VARIABLE]: '1' };
}

export interface SdkEnvInput {
  readonly access: AccessMode;
  /** Required for `api-key`, forbidden for `claude-login`. */
  readonly apiKey?: string | undefined;
  readonly source: SourceEnv;
}

/**
 * `env` handed to the SDK (it REPLACES the child's environment, it is not merged). `claude-login` never has
 * `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN`, even when the user's own environment has them; `api-key` adds
 * only the key. The scrub flag is always on.
 */
export function buildSdkEnv(input: SdkEnvInput): BuiltEnv {
  const env = buildUtilityEnv(input.source);
  if (input.access === 'api-key') {
    if (input.apiKey === undefined || input.apiKey.length === 0) {
      throw new TypeError('api-key access requires a key');
    }
    env[API_KEY_VARIABLE] = input.apiKey;
  } else if (input.apiKey !== undefined) {
    throw new TypeError('claude-login access does not take a key');
  }
  return env;
}

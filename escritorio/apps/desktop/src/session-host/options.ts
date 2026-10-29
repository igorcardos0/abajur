// Options of the Agent SDK `query()` for a hosted session, and the Claude Code executable it runs (SR-090,
// SR-092, SR-094, SR-097, SR-099). Pure factory: it does not import `query`, does not read `process.env` and
// does not touch the session; `canUseTool` and the `AbortController` come from the caller (the host process,
// O2-BE-03a.2). The SDK is imported for types only.
import { statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import type { CanUseTool, HookCallback, Options } from '@anthropic-ai/claude-agent-sdk';
import { problem, type Problem, type Result } from '@escritorio/contracts';

import { buildSdkEnv, type SourceEnv } from './env.ts';
import { folderNotAllowed, hostUnavailable, internalError } from './errors.ts';
import { assessSessionFolder } from './folder-policy.ts';
import { validatePermissionMode } from './permission-mode.ts';
import type { StartCommand } from './protocol.ts';
import { buildTeamReadRules } from './read-rules.ts';

export { validatePermissionMode } from './permission-mode.ts';

const w = path.win32;
const SDK_PACKAGE = '@anthropic-ai/claude-agent-sdk';
const NATIVE_PACKAGE = '@anthropic-ai/claude-agent-sdk-win32-x64';

// ------------------------------------------------------------------------------------- executable

export type ExecutableSource = 'bundled' | 'custom';

export interface ResolvedExecutable {
  readonly path: string;
  readonly source: ExecutableSource;
}

export interface ResolveExecutableInput {
  /** Folder of the session: the executable must not live inside it. */
  readonly cwd: string;
  /** Absolute `.exe` chosen by the main; omitted => the executable bundled with the SDK. */
  readonly claudeExecutablePath?: string | undefined;
  /** Injected resolver of the bundled executable (the real one is {@link resolveBundledClaudeExecutable}). */
  readonly resolveBundled: () => string;
  /** Injected existence check (default: a regular file on disk). */
  readonly exists?: (file: string) => boolean;
}

function isRegularFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function isInside(child: string, parent: string): boolean {
  const rel = w.relative(parent, child);
  if (rel === '') return true;
  return !(rel === '..' || rel.startsWith('..\\') || w.isAbsolute(rel));
}

function executableRejection(code: string, message: string): Problem {
  return problem('VALIDATION_FAILED', {
    detail: message,
    errors: [{ path: 'claudeExecutablePath', code, message }],
  });
}

/**
 * Real resolver of the bundled executable. The platform package is an optional dependency of the SDK, not of the
 * app, so it is looked up from the SDK's own location (exactly as the SDK does): with pnpm's strict layout a
 * direct `require.resolve('@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe')` from here fails.
 */
export function resolveBundledClaudeExecutable(): string {
  if (process.platform !== 'win32') throw new Error('The session host supports Windows only');
  const sdkEntry = createRequire(import.meta.url).resolve(SDK_PACKAGE);
  return toUnpackedPath(createRequire(sdkEntry).resolve(`${NATIVE_PACKAGE}/claude.exe`));
}

/**
 * A binary cannot run from inside an `app.asar`: when the packager unpacked it (O4: `asarUnpack`), point at the
 * `app.asar.unpacked` copy. Outside an asar, or when there is no unpacked copy, the path is returned unchanged.
 */
export function toUnpackedPath(
  file: string,
  exists: (file: string) => boolean = isRegularFile,
): string {
  const unpacked = file.replace(/\.asar([\\/])/i, '.asar.unpacked$1');
  return unpacked !== file && exists(unpacked) ? unpacked : file;
}

/**
 * Picks and checks the Claude Code executable (SR-097): absolute (drive path, not UNC), `.exe` (never a script,
 * which the SDK would run through `node` from the PATH), existing, and outside the session folder (a planted
 * `claude.exe` in a repository must never run).
 */
export function resolveClaudeExecutable(input: ResolveExecutableInput): Result<ResolvedExecutable> {
  const exists = input.exists ?? isRegularFile;
  const custom = input.claudeExecutablePath;
  const source: ExecutableSource = custom === undefined ? 'bundled' : 'custom';

  let candidate: string;
  if (custom === undefined) {
    try {
      candidate = input.resolveBundled();
    } catch {
      return { ok: false, error: hostUnavailable('O Claude Code embutido não foi encontrado.') };
    }
  } else {
    candidate = custom;
  }

  const fail = (code: string, message: string): Result<ResolvedExecutable> => ({
    ok: false,
    error: source === 'custom' ? executableRejection(code, message) : hostUnavailable(message),
  });

  if (
    candidate.startsWith('\\\\') ||
    candidate.startsWith('//') ||
    !/^[A-Za-z]:[\\/]/.test(candidate)
  ) {
    return fail(
      'EXECUTABLE_NOT_ABSOLUTE',
      'O executável do Claude Code precisa de um caminho absoluto.',
    );
  }
  const resolved = w.normalize(candidate);
  if (!resolved.toLowerCase().endsWith('.exe')) {
    return fail('EXECUTABLE_NOT_EXE', 'O executável do Claude Code precisa ser um arquivo .exe.');
  }
  if (!exists(resolved)) {
    return fail('EXECUTABLE_NOT_FOUND', 'O executável do Claude Code não existe.');
  }
  if (isInside(resolved, w.normalize(input.cwd))) {
    return fail(
      'EXECUTABLE_INSIDE_CWD',
      'O executável do Claude Code não pode ficar dentro da pasta da sessão.',
    );
  }
  return { ok: true, data: { path: resolved, source } };
}

// ---------------------------------------------------------------------------------------- options

/** What {@link buildQueryOptions} needs from a (validated) `start` command. */
export type QueryOptionsConfig = Pick<
  StartCommand,
  | 'cwd'
  | 'access'
  | 'apiKey'
  | 'permissionMode'
  | 'permissiveConfirmedByMain'
  | 'projectSettings'
  | 'model'
  | 'maxTurns'
  | 'tools'
  | 'persistSession'
>;

export interface QueryOptionsDeps {
  /** From the host's interaction broker (SR-077, SR-093). */
  readonly canUseTool: CanUseTool;
  readonly abortController: AbortController;
  /** Result of {@link resolveClaudeExecutable}. */
  readonly executable: ResolvedExecutable;
  /** Environment to take the allowlisted variables from (the host's own `process.env`). */
  readonly sourceEnv: SourceEnv;
  /** Receives stderr of the Claude Code process; the caller must mask it before logging (SR-052). */
  readonly stderr?: (data: string) => void;
  /**
   * USO-09: the host's `PreToolUse` callback (the tool gate: pause / stop of an agent). Registered for every tool, with
   * a timeout above the longest pause so a held call is never cut by the CLI first.
   */
  readonly preToolUse?: HookCallback;
}

/** Timeout (seconds) of the host's `PreToolUse` callback: above the longest pause (565 s), like the control hook. */
export const PRE_TOOL_USE_TIMEOUT_S = 600;

/**
 * Builds the `Options` of the SDK `query()`:
 * - `settingSources` `["user"]` + `strictMcpConfig: true`, or `["user","project"]` + `false` only when
 *   `projectSettings.load` is true (which the schema only allows with the main's confirmation);
 * - `permissionMode` always explicit (omitted, the SDK may start in `auto`), never `bypassPermissions`, and
 *   `allowDangerouslySkipPermissions` is never set;
 * - `toolConfig.askUserQuestion.previewFormat: "markdown"` (never `"html"`, SR-094);
 * - `pathToClaudeCodeExecutable` absolute, `cwd` checked by the folder policy, `env` from the allowlist;
 * - `allowedTools` = only the READ rules of the team folders of the Claude Code configuration (`time-dev`, `skills`;
 *   read-rules.ts): never a bare tool name (it would skip `canUseTool` for the whole tool), never a write, never the
 *   configuration root (`settings.json`, credentials). Not `additionalDirectories`: a working directory is also
 *   writable without a card in `acceptEdits`/`auto`.
 * The result holds the API key (inside `env`) in api-key mode: never serialise or log it; use
 * {@link describeQueryOptions} for diagnostics.
 */
export function buildQueryOptions(
  config: QueryOptionsConfig,
  deps: QueryOptionsDeps,
): Result<Options> {
  const folder = assessSessionFolder(config.cwd, deps.sourceEnv);
  if (!folder.ok) return { ok: false, error: folderNotAllowed(folder.reason) };

  const mode = validatePermissionMode(config.permissionMode, {
    confirmed: config.permissiveConfirmedByMain === true,
  });
  if (!mode.ok) return mode;

  const executable = deps.executable.path;
  if (!/^[A-Za-z]:[\\/]/.test(executable) || !executable.toLowerCase().endsWith('.exe')) {
    return { ok: false, error: hostUnavailable('O executável do Claude Code é inválido.') };
  }

  let env: Record<string, string>;
  try {
    env = buildSdkEnv({ access: config.access, apiKey: config.apiKey, source: deps.sourceEnv });
  } catch (err) {
    return { ok: false, error: internalError(err) };
  }

  const loadProject = config.projectSettings.load;
  const options: Options = {
    abortController: deps.abortController,
    canUseTool: deps.canUseTool,
    cwd: folder.cwd,
    env,
    pathToClaudeCodeExecutable: executable,
    permissionMode: mode.data,
    settingSources: loadProject ? ['user', 'project'] : ['user'],
    strictMcpConfig: !loadProject,
    toolConfig: { askUserQuestion: { previewFormat: 'markdown' } },
    persistSession: config.persistSession ?? true,
  };
  const teamReads = buildTeamReadRules(deps.sourceEnv);
  if (teamReads.length > 0) options.allowedTools = teamReads;
  if (config.model !== undefined) options.model = config.model;
  if (config.maxTurns !== undefined) options.maxTurns = config.maxTurns;
  if (config.tools !== undefined) options.tools = [...config.tools];
  if (deps.stderr !== undefined) options.stderr = deps.stderr;
  if (deps.preToolUse !== undefined) {
    options.hooks = {
      PreToolUse: [{ hooks: [deps.preToolUse], timeout: PRE_TOOL_USE_TIMEOUT_S }],
    };
  }
  return { ok: true, data: options };
}

/**
 * Loggable summary of the options (SR-052: the serialised options never include `env`). Only names, flags,
 * counts and the executable path registered for the session (SR-097); the read rules are counted, not listed (their
 * paths carry the user name).
 */
export function describeQueryOptions(options: Options): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {
    permissionMode: options.permissionMode ?? 'unset',
    settingSources: (options.settingSources ?? []).join(','),
    strictMcpConfig: options.strictMcpConfig === true,
    persistSession: options.persistSession !== false,
    hasEnv: options.env !== undefined,
    allowedTools: (options.allowedTools ?? []).length,
    hooks: Object.keys(options.hooks ?? {}).join(','),
  };
  if (options.pathToClaudeCodeExecutable !== undefined) {
    out.pathToClaudeCodeExecutable = options.pathToClaudeCodeExecutable;
  }
  if (options.model !== undefined) out.model = options.model;
  if (options.maxTurns !== undefined) out.maxTurns = options.maxTurns;
  return out;
}

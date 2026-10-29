// "Aprovar para esta sessão" of a file edit (USO-05, 2026-10-28). `Write`, `Edit`, `MultiEdit` and `NotebookEdit` used
// to offer no session rule at all. Now a call that writes INSIDE the session folder offers ONE rule for the whole
// folder: `Edit(//c/Users/<user>/<projeto>/**)` (the CLI applies `Edit` rules to every file tool). It is what "Aceitar
// edições" does, limited to this folder and to this session; outside the folder nothing is offered, ever.
//
// This folder rule stays as it is after the security review (USO-05-CORR). The review's hole was the COMBINATION of this
// rule with an exact-command session rule for a program that runs code of the project: the agent could edit the file the
// runner reads (`package.json`, `Makefile`, a `*.config.*`) and then run the approved command. The fix is in
// `command-rules.ts`, not here: a command gets a session rule ONLY when its program is a pure reader on a closed
// allowlist (runners and everything else get none), so no command that executes code is ever covered, and
// `Edit(<folder>/**)` is safe to keep. USO-05-CORR-2 closed the same combination for programs that read configuration
// from the folder: `git` left the allowlist, and every reader keeps only options that read (command-rules.ts).
//
// What the CLI keeps asking even with the rule (read in the bundled CLI 2.1.310, `r_` / `cK`: the safety check runs
// BEFORE the allow rules): its sensitive files and folders (`.git`, `.claude`, `.vscode`, `.idea`, `.husky`, `.cargo`,
// `.devcontainer`, `.yarn`, `.mvn`, `.config/git`, and names like `.gitconfig`, `.bashrc`, `.mcp.json`, `.npmrc`...),
// and every path with an alternate spelling (a link or junction on the way, 8.3 names, UNC). For those calls the card
// offers no rule (the rule would not cover them): only "aprovar só desta vez" and "negar".
//
// Never offered either: a folder the rule cannot name literally (glob or rule characters, `,`, parentheses: see
// read-rules.ts), a drive root, a folder that contains the user profile, the Claude Code configuration (`~/.claude`,
// `CLAUDE_CONFIG_DIR`, `~/.claude.json`) or AppData (the app data, the control key), or a folder inside them.
import path from 'node:path';

import type { PermissionRuleValue } from '@anthropic-ai/claude-agent-sdk';

import type { SourceEnv } from './env.ts';
import { normalizeRulePath, toRulePath } from './read-rules.ts';

const w = path.win32;

/** Tool name of the folder rule: the CLI's `Edit` rules cover Write, Edit, MultiEdit and NotebookEdit. */
export const EDIT_RULE_TOOL = 'Edit';

/** File tools and the input field that holds the path they write. */
const EDIT_TOOL_PATH_FIELD: ReadonlyMap<string, string> = new Map([
  ['Write', 'file_path'],
  ['Edit', 'file_path'],
  ['MultiEdit', 'file_path'],
  ['NotebookEdit', 'notebook_path'],
]);

/** Folders the CLI protects with its safety check wherever they are (`DANGEROUS_DIRECTORIES` of the CLI). */
export const SENSITIVE_DIRECTORIES: readonly string[] = [
  '.git',
  '.vscode',
  '.idea',
  '.claude',
  '.husky',
  '.cargo',
  '.devcontainer',
  '.yarn',
  '.mvn',
];
/** Multi-segment paths the CLI protects (`.config/git`). */
const SENSITIVE_PATHS: readonly (readonly string[])[] = [['.config', 'git']];
/** File names the CLI protects with its safety check. */
export const SENSITIVE_FILES: readonly string[] = [
  '.gitconfig',
  '.gitmodules',
  '.bashrc',
  '.bash_profile',
  '.zshrc',
  '.zprofile',
  '.profile',
  '.zshenv',
  '.zlogin',
  '.zlogout',
  '.bash_login',
  '.bash_aliases',
  '.bash_logout',
  '.envrc',
  '.ripgreprc',
  '.mcp.json',
  '.claude.json',
  '.npmrc',
  '.yarnrc',
  '.yarnrc.yml',
  '.pnp.cjs',
  '.pnp.loader.mjs',
  '.pnpmfile.cjs',
  'bunfig.toml',
  '.bunfig.toml',
  '.bazelrc',
  '.bazelversion',
  '.bazeliskrc',
  '.pre-commit-config.yaml',
  'lefthook.yml',
  '.lefthook.yml',
  'lefthook.yaml',
  '.lefthook.yaml',
  'gradle-wrapper.properties',
  'maven-wrapper.properties',
  '.devcontainer.json',
  'pyrightconfig.json',
];
const SENSITIVE_DIR_SET = new Set(SENSITIVE_DIRECTORIES);
const SENSITIVE_FILE_SET = new Set(SENSITIVE_FILES);

/**
 * File names for which the HOST never offers the folder rule, although the CLI's safety check does not protect them
 * (SEC-071, USO-05-CORR-2, defense in depth): `.gitattributes` names git drivers (textconv, filter, diff). The git
 * files the CLI protects already are in the lists above (`.git/**`, `.gitconfig`, `.gitmodules`, `.config/git`).
 * Kept apart from `SENSITIVE_FILES`, which mirrors the CLI: after the rule is granted from another file, the CLI itself
 * does not ask for these names, and `editRuleCovers` (the CLI model of the tests) must say so.
 */
export const HOST_GUARDED_FILES: readonly string[] = ['.gitattributes'];
const HOST_GUARDED_FILE_SET = new Set(HOST_GUARDED_FILES);

export interface EditSessionRule {
  readonly rule: PermissionRuleValue;
  readonly scope: 'edit_folder';
  /** The session folder (Windows path) the rule covers. */
  readonly target: string;
}

export interface EditRuleContext {
  /** Environment of the host: `USERPROFILE`, `CLAUDE_CONFIG_DIR`, `APPDATA`, `LOCALAPPDATA`. */
  readonly env: SourceEnv;
  /** The session folder (`cwd`, already checked by the folder policy). */
  readonly projectDir: string;
}

/** Case-insensitive lookup (Windows variable names ignore case). Empty = absent. */
function envValue(env: SourceEnv, name: string): string | undefined {
  const exact = env[name];
  if (typeof exact === 'string' && exact.length > 0) return exact;
  const wanted = name.toUpperCase();
  for (const [key, value] of Object.entries(env)) {
    if (key.toUpperCase() === wanted && typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

/** Lower-case segments (drive first) of a drive path; `undefined` if it is not one. */
function segments(raw: string | undefined): string[] | undefined {
  if (raw === undefined || raw.startsWith('\\\\') || !/^[A-Za-z]:[\\/]/.test(raw)) return undefined;
  let normalized = w.normalize(raw);
  while (normalized.length > 3 && normalized.endsWith('\\')) normalized = normalized.slice(0, -1);
  const rest = normalized.slice(3);
  return [
    normalized.slice(0, 2).toLowerCase(),
    ...(rest.length === 0 ? [] : rest.toLowerCase().split('\\')),
  ];
}

function isSameOrInside(candidate: readonly string[], base: readonly string[]): boolean {
  return candidate.length >= base.length && base.every((segment, i) => candidate[i] === segment);
}

/** The session folder may get a write rule (see the header). Without the user profile: never. */
function folderAllowed(folder: readonly string[], env: SourceEnv): boolean {
  const profile = segments(envValue(env, 'USERPROFILE'));
  if (profile === undefined || profile.length < 2 || folder.length < 2) return false;
  if (isSameOrInside(profile, folder)) return false;
  const protectedDirs = [
    [...profile, '.claude'],
    [...profile, '.claude.json'],
    [...profile, 'appdata'],
  ];
  for (const name of ['CLAUDE_CONFIG_DIR', 'APPDATA', 'LOCALAPPDATA']) {
    const dir = segments(envValue(env, name));
    if (dir !== undefined) protectedDirs.push(dir);
  }
  if (protectedDirs.some((dir) => isSameOrInside(folder, dir) || isSameOrInside(dir, folder))) {
    return false;
  }
  // A session folder that is itself inside a sensitive folder (`C:\x\.git\y`): the CLI would ask for every write.
  return !folder.some((segment) => SENSITIVE_DIR_SET.has(segment));
}

/** The relative segments (lower case) hit one of the CLI's sensitive folders, paths or file names. */
export function isSensitiveRelative(relative: readonly string[]): boolean {
  if (relative.some((segment) => SENSITIVE_DIR_SET.has(segment))) return true;
  for (const sequence of SENSITIVE_PATHS) {
    for (let i = 0; i + sequence.length <= relative.length; i += 1) {
      if (sequence.every((part, k) => relative[i + k] === part)) return true;
    }
  }
  const name = relative.at(-1);
  return name !== undefined && SENSITIVE_FILE_SET.has(name);
}

/** The path a file tool call writes (`file_path`, or `notebook_path` of NotebookEdit), or `undefined`. */
export function editPathOf(toolName: string, input: Readonly<Record<string, unknown>>): unknown {
  const field = EDIT_TOOL_PATH_FIELD.get(toolName);
  return field === undefined ? undefined : input[field];
}

/**
 * The rule of "aprovar para esta sessão" for a file tool call, or `undefined` when none is offered: the call writes a
 * file strictly inside the session folder, not in a sensitive place, and the folder may get the rule.
 */
export function buildEditSessionRule(
  toolName: string,
  input: Readonly<Record<string, unknown>>,
  context: EditRuleContext,
): EditSessionRule | undefined {
  if (!EDIT_TOOL_PATH_FIELD.has(toolName)) return undefined;
  const target = normalizeRulePath(editPathOf(toolName, input));
  const folder = normalizeRulePath(context.projectDir);
  if (target === undefined || folder === undefined || folder.length <= 3) return undefined;
  const t = segments(target);
  const f = segments(folder);
  if (t === undefined || f === undefined || t.length <= f.length || !isSameOrInside(t, f)) {
    return undefined;
  }
  if (!folderAllowed(f, context.env)) return undefined;
  const relative = t.slice(f.length);
  if (isSensitiveRelative(relative)) return undefined;
  if (HOST_GUARDED_FILE_SET.has(relative.at(-1) ?? '')) return undefined;
  return {
    rule: { toolName: EDIT_RULE_TOOL, ruleContent: `${toRulePath(folder)}/**` },
    scope: 'edit_folder',
    target: folder,
  };
}

/**
 * Whether an `Edit` folder rule (`//c/a/b/**`) covers the path a file tool writes the way the CLI does (the same case,
 * the folder or below it) AND the CLI would not ask anyway (sensitive place). Used by the scripted SDK of the tests.
 */
export function editRuleCovers(ruleContent: string, raw: unknown): boolean {
  if (!ruleContent.endsWith('/**')) return false;
  const target = normalizeRulePath(raw);
  if (target === undefined) return false;
  const base = ruleContent.slice(0, -3);
  const candidate = toRulePath(target);
  if (!candidate.startsWith(`${base}/`)) return false;
  const relative = candidate
    .slice(base.length + 1)
    .toLowerCase()
    .split('/');
  return !isSensitiveRelative(relative);
}

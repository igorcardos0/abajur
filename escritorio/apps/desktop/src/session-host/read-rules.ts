// Read-only permission rules of the hosted sessions (hosted-perms, 2026-10-28).
//
// 1. Team folders. The team the user runs in a hosted session (/techlead, leads, subagents) reads its own files from
//    the Claude Code configuration folder: `time-dev` (protocol, standards, contracts) and `skills` (the skill and its
//    references). Those reads are outside the project folder, so the CLI asked for each one. The session now starts
//    with READ rules for exactly these two folders, as `allowedTools` (the CLI's `--allowedTools`):
//    `Read(//c/Users/<user>/.claude/time-dev/**)` and `Read(//c/Users/<user>/.claude/skills/**)`. Never a write (Edit
//    and Write keep asking), never the root of the configuration (`settings.json`, `.credentials.json`, `projects/`
//    transcripts), never `agents` (the team does not read it: the CLI loads the agent definitions itself). The folder
//    is `CLAUDE_CONFIG_DIR` when set, else `%USERPROFILE%\.claude`: the one the CLI of the session uses.
// 2. "Aprovar para esta sessão" of a read. The host builds the rule from the request itself (never from `suggestions`,
//    SR-093): `Read` = the exact file; `Glob`/`Grep` with a `path` = that folder (a `Grep` on a file = that file).
//    Reading only. The AppData folders, the Claude configuration outside the team folders, `%USERPROFILE%\.claude.json`,
//    drive roots and folders that contain the user profile never get a rule.
//
// Rule syntax, read in the bundled CLI (claude.exe 2.1.310 of `@anthropic-ai/claude-agent-sdk-win32-x64` 0.3.310): on
// Windows the rule `//c/a/b` has the root `C:\` and the gitignore pattern `/a/b`; the path of the call becomes
// `/c/...` (only the drive letter is lower-cased) and is matched with the `ignore` package. An ALLOW rule keeps the
// case of the path, `<p>` and `<p>/**` both cover `<p>` and everything below it, and the call is only allowed when every
// spelling of its path (symlinks and junctions resolved) is covered. `--allowedTools` entries are split on `,` and on
// spaces outside parentheses. Whatever this module cannot write as a literal rule (glob or rule characters, `,`, UNC,
// alternate streams, 8.3 names, a leading or trailing space, a trailing dot) gets no rule: the user is asked, as before.
import { lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';

import type { PermissionRuleValue } from '@anthropic-ai/claude-agent-sdk';

import type { SourceEnv } from './env.ts';

const w = path.win32;

/** Folders of the Claude Code configuration folder that a hosted session reads without a card. */
export const TEAM_READ_FOLDERS = ['time-dev', 'skills'] as const;

/** Tool name of every read rule (the CLI applies `Read` rules to `Glob` and `Grep` too). */
export const READ_RULE_TOOL = 'Read';

/** Tools whose call reads one path, and the input field that holds it. */
const READ_TOOL_PATH_FIELD: ReadonlyMap<string, string> = new Map([
  ['Read', 'file_path'],
  ['Glob', 'path'],
  ['Grep', 'path'],
]);

export type PathKind = 'file' | 'directory' | 'missing' | 'other';
export type ReadRuleScope = 'read_file' | 'read_folder';

export interface ReadSessionRule {
  readonly rule: PermissionRuleValue;
  readonly scope: ReadRuleScope;
  /** Normalised Windows path the rule covers (what the card shows). */
  readonly target: string;
}

export interface ReadRuleContext {
  /** Environment of the host: `USERPROFILE`, `CLAUDE_CONFIG_DIR`, `APPDATA`, `LOCALAPPDATA`. */
  readonly env: SourceEnv;
  /** What is at a path (default {@link probePathKind}). */
  readonly pathKind?: (file: string) => PathKind;
}

const DRIVE_PATH = /^[A-Za-z]:[\\/]/;
/**
 * Characters a rule cannot carry as a literal: gitignore globs and escapes, `!`/`#` (negation, comment), braces, the
 * parentheses of the rule syntax, the `,` that separates `--allowedTools` entries, and what Windows forbids in a name.
 */
const RULE_UNSAFE = /[*?[\]{}()!#,<>"|]/;
/** 8.3 aliases (PROGRA~1): the CLI also checks the long spelling, which the rule would not name. */
const SHORT_NAME = /^[^\s~.]{1,6}~[1-9][0-9]*(?:\.[^.]{0,3})?$/;
const MAX_PATH_LENGTH = 4_096;
const MAX_SEGMENT_LENGTH = 255;

function hasControl(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** Case-insensitive lookup (Windows variable names ignore case; plain objects do not). Empty = absent. */
function envValue(env: SourceEnv, name: string): string | undefined {
  const exact = env[name];
  if (typeof exact === 'string' && exact.length > 0) return exact;
  const wanted = name.toUpperCase();
  for (const [key, value] of Object.entries(env)) {
    if (key.toUpperCase() === wanted && typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

function isDriveRoot(normalized: string): boolean {
  return normalized.length <= 3;
}

/**
 * The normalised absolute drive path of `raw` (`C:\a\b`, no trailing separator, NFC), or `undefined` when a rule
 * cannot name it literally: relative, UNC or device (`\\server`, `\\?\`), an alternate data stream, a control
 * character, an 8.3 short name, a segment with a rule/glob character, a leading or trailing space, a trailing dot, or
 * too long. A drive root comes back as `C:\`; the callers refuse it.
 */
export function normalizeRulePath(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_PATH_LENGTH) return undefined;
  if (raw.startsWith('\\\\') || raw.startsWith('//') || !DRIVE_PATH.test(raw)) return undefined;
  if (raw.slice(2).includes(':') || hasControl(raw)) return undefined;
  let normalized = w.normalize(raw).normalize('NFC');
  while (normalized.length > 3 && normalized.endsWith('\\')) normalized = normalized.slice(0, -1);
  if (!DRIVE_PATH.test(normalized)) return undefined;
  const rest = normalized.slice(3);
  if (rest.length === 0) return normalized;
  for (const segment of rest.split('\\')) {
    if (
      segment.length === 0 ||
      segment.length > MAX_SEGMENT_LENGTH ||
      RULE_UNSAFE.test(segment) ||
      SHORT_NAME.test(segment) ||
      segment.trim() !== segment ||
      segment.endsWith('.')
    ) {
      return undefined;
    }
  }
  return normalized;
}

/** `//c/a/b`: the POSIX form in which the CLI matches Windows paths (lower-case drive letter). */
export function toRulePath(normalized: string): string {
  return `//${normalized.charAt(0).toLowerCase()}/${normalized.slice(3).split('\\').join('/')}`;
}

/**
 * The Claude Code configuration folder of the session's CLI: `CLAUDE_CONFIG_DIR` when set, else
 * `%USERPROFILE%\.claude`. `undefined` when it cannot be named literally (then no team rule is added).
 */
export function resolveClaudeConfigDir(env: SourceEnv): string | undefined {
  const configured = envValue(env, 'CLAUDE_CONFIG_DIR');
  if (configured !== undefined) {
    const dir = normalizeRulePath(configured);
    return dir === undefined || isDriveRoot(dir) ? undefined : dir;
  }
  const profile = normalizeRulePath(envValue(env, 'USERPROFILE'));
  if (profile === undefined || isDriveRoot(profile)) return undefined;
  return w.join(profile, '.claude');
}

/**
 * `allowedTools` entries that let the session READ the team folders, and nothing else, without a card:
 * `Read(//c/Users/<user>/.claude/time-dev/**)` and `Read(//c/Users/<user>/.claude/skills/**)`. Empty when the
 * configuration folder cannot be named literally.
 */
export function buildTeamReadRules(env: SourceEnv): string[] {
  const configDir = resolveClaudeConfigDir(env);
  if (configDir === undefined) return [];
  const rules: string[] = [];
  for (const folder of TEAM_READ_FOLDERS) {
    const dir = normalizeRulePath(w.join(configDir, folder));
    if (dir !== undefined) rules.push(`${READ_RULE_TOOL}(${toRulePath(dir)}/**)`);
  }
  return rules;
}

/**
 * What is at `file` without following links. A symbolic link or junction anywhere in the path is `other`: the CLI
 * also checks the resolved spelling, which the rule would not name. Devices and unreadable paths are `other` too.
 */
export function probePathKind(file: string): PathKind {
  try {
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (stat === undefined) return 'missing';
    if (stat.isSymbolicLink()) return 'other';
    if (realpathSync.native(file).toLowerCase() !== file.toLowerCase()) return 'other';
    if (stat.isFile()) return 'file';
    if (stat.isDirectory()) return 'directory';
    return 'other';
  } catch {
    return 'other';
  }
}

/** Lower-case segments (drive first) of a drive path, for comparisons; `undefined` if it is not one. */
function canonicalSegments(raw: string | undefined): string[] | undefined {
  if (raw === undefined || raw.startsWith('\\\\') || !DRIVE_PATH.test(raw)) return undefined;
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

/** Where "aprovar para a sessão" of a read is never offered (see the header). Without the profile: nowhere. */
function readTargetAllowed(target: string, scope: ReadRuleScope, env: SourceEnv): boolean {
  const profile = canonicalSegments(envValue(env, 'USERPROFILE'));
  const t = canonicalSegments(target);
  if (profile === undefined || profile.length < 2 || t === undefined) return false;

  const configDirs = [[...profile, '.claude']];
  const configured = canonicalSegments(envValue(env, 'CLAUDE_CONFIG_DIR'));
  if (configured !== undefined) configDirs.push(configured);
  for (const dir of configDirs) {
    const inTeamFolder = TEAM_READ_FOLDERS.some((folder) => isSameOrInside(t, [...dir, folder]));
    if (!inTeamFolder && (isSameOrInside(t, dir) || isSameOrInside(dir, t))) return false;
  }
  if (isSameOrInside(t, [...profile, '.claude.json'])) return false;

  const appData = [[...profile, 'appdata']];
  for (const name of ['APPDATA', 'LOCALAPPDATA']) {
    const dir = canonicalSegments(envValue(env, name));
    if (dir !== undefined) appData.push(dir);
  }
  if (appData.some((dir) => isSameOrInside(t, dir) || isSameOrInside(dir, t))) return false;

  return !(scope === 'read_folder' && (t.length < 2 || isSameOrInside(profile, t)));
}

/** The raw path a read tool call names (`file_path` of Read, `path` of Glob/Grep), or `undefined`. */
export function readPathOf(toolName: string, input: Readonly<Record<string, unknown>>): unknown {
  const field = READ_TOOL_PATH_FIELD.get(toolName);
  return field === undefined ? undefined : input[field];
}

/**
 * The rule of "aprovar para a sessão" for a read call, or `undefined` when none is offered:
 * - `Read` of a regular file: `Read(//c/.../file)` (`read_file`);
 * - `Glob` or `Grep` with `path` = a folder: `Read(//c/.../folder/**)` (`read_folder`); `Grep` on a file: the file;
 * - anything else (no path, relative, missing, a link, a device, a sensitive place, a path a rule cannot name): none.
 */
export function buildReadSessionRule(
  toolName: string,
  input: Readonly<Record<string, unknown>>,
  context: ReadRuleContext,
): ReadSessionRule | undefined {
  if (!READ_TOOL_PATH_FIELD.has(toolName)) return undefined;
  const target = normalizeRulePath(readPathOf(toolName, input));
  if (target === undefined || isDriveRoot(target)) return undefined;
  let kind: PathKind;
  try {
    kind = (context.pathKind ?? probePathKind)(target);
  } catch {
    return undefined;
  }
  let scope: ReadRuleScope;
  if (kind === 'file' && toolName !== 'Glob') scope = 'read_file';
  else if (kind === 'directory' && toolName !== 'Read') scope = 'read_folder';
  else return undefined;
  if (!readTargetAllowed(target, scope, context.env)) return undefined;
  const rulePath = toRulePath(target);
  return {
    rule: {
      toolName: READ_RULE_TOOL,
      ruleContent: scope === 'read_folder' ? `${rulePath}/**` : rulePath,
    },
    scope,
    target,
  };
}

/**
 * Whether a read rule (`//c/a/b` or `//c/a/b/**`) covers `raw` the way the CLI matches an allow rule: the same path or
 * anything below it, with the case kept (only the drive letter is folded). Used by the scripted SDK of the tests.
 */
export function readRuleCovers(ruleContent: string, raw: unknown): boolean {
  const target = normalizeRulePath(raw);
  if (target === undefined) return false;
  const base = ruleContent.endsWith('/**') ? ruleContent.slice(0, -3) : ruleContent;
  const candidate = toRulePath(target);
  return candidate === base || candidate.startsWith(`${base}/`);
}

/** The content of an `allowedTools` read entry (`Read(<content>)`), or `undefined` for anything else. */
export function readRuleContentOf(entry: string): string | undefined {
  return /^Read\((.+)\)$/.exec(entry)?.[1];
}

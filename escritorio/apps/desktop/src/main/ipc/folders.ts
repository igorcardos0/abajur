// Folders of hosted sessions (IP-04, SD-09, SR-090, SR-091). The renderer never sends a path: `pickProjectFolder` opens
// the native picker, resolves junctions/links (realpath), applies `assessSessionFolder` and hands out a single-use
// UUIDv7 token valid for 10 minutes. `inspectProjectFolder` reads, with size limits, the files that change what a
// session runs and returns only names and masked commands (never `env` values or file contents).
import { createHash } from 'node:crypto';
import path from 'node:path';

import {
  MAX_INSPECTED_FILE_BYTES,
  MAX_INSPECTION_ITEMS,
  PROJECT_SETTINGS_FILES,
  isJsonObject,
  toSafeJson,
  type IpcOutput,
  type JsonObject,
  type JsonValue,
} from '@escritorio/contracts';
import { redactText } from '@escritorio/core/redact';

import type { IpcFs } from './types.ts';

export const FOLDER_TOKEN_TTL_MS = 10 * 60_000;
const MAX_TOKENS = 16;

export interface FolderTokenEntry {
  /** Absolute folder as normalised by `assessSessionFolder` (after realpath). */
  readonly cwd: string;
  readonly displayPath: string;
  readonly createdAt: number;
}

export interface FolderTokens {
  issue(entry: FolderTokenEntry): string;
  /** The entry while the token is valid (not used, not expired). */
  peek(token: string): FolderTokenEntry | undefined;
  /** Single use: after `consume` the token is gone. */
  consume(token: string): void;
}

export function createFolderTokens(now: () => number, newId: () => string): FolderTokens {
  const tokens = new Map<string, FolderTokenEntry>();
  const sweep = (): void => {
    const t = now();
    for (const [k, v] of tokens) if (t - v.createdAt >= FOLDER_TOKEN_TTL_MS) tokens.delete(k);
  };
  return {
    issue(entry) {
      sweep();
      while (tokens.size >= MAX_TOKENS) {
        const oldest = tokens.keys().next();
        if (oldest.done === true) break;
        tokens.delete(oldest.value);
      }
      const token = newId();
      tokens.set(token, entry);
      return token;
    },
    peek(token) {
      sweep();
      return tokens.get(token);
    },
    consume(token) {
      tokens.delete(token);
    },
  };
}

// ------------------------------------------------------------------------------------------ warnings

function sameFolder(a: string, b: string): boolean {
  const norm = (p: string) =>
    path.win32
      .normalize(p)
      .replace(/[\\/]+$/, '')
      .toLowerCase();
  return norm(a) === norm(b);
}

/** The folder is Desktop/Documents itself or a direct child of it (C2 "primeiro nível"). */
export function isRootLevelFolder(cwd: string, knownFolders: readonly string[]): boolean {
  const parent = path.win32.dirname(cwd);
  return knownFolders.some(
    (known) => known.length > 0 && (sameFolder(cwd, known) || sameFolder(parent, known)),
  );
}

// ------------------------------------------------------------------------------------------ inspection

export type FolderInspection = IpcOutput<'inspectProjectFolder'>;
type SettingsFile = (typeof PROJECT_SETTINGS_FILES)[number];
type FileStatus = FolderInspection['files'][number]['status'];

const MAX_NAME = 128;
const MAX_COMMAND = 512;
const MAX_DIR_ENTRIES = 1_000;

function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function cut(value: string, max: number): string {
  const chars = Array.from(value);
  return chars.length <= max ? value : `${chars.slice(0, max - 1).join('')}…`;
}

/** Masked, bounded display text (the redact catalog of @escritorio/core). */
function masked(value: string, max: number): string {
  return cut(redactText(cut(value, max * 4)), max);
}

function str(value: JsonValue | undefined): string | null {
  return typeof value === 'string' ? value : null;
}

function obj(value: JsonValue | undefined): JsonObject | null {
  return value !== undefined && isJsonObject(value) ? value : null;
}

function arr(value: JsonValue | undefined): readonly JsonValue[] {
  return Array.isArray(value) ? value : [];
}

interface Collected {
  hooks: FolderInspection['hooks'];
  mcpServers: FolderInspection['mcpServers'];
  allowRules: FolderInspection['allowRules'];
  envNames: FolderInspection['envNames'];
  defaultModes: FolderInspection['defaultModes'];
  truncated: boolean;
}

function push<T>(list: T[], item: T, c: Collected): void {
  if (list.length >= MAX_INSPECTION_ITEMS) {
    c.truncated = true;
    return;
  }
  list.push(item);
}

function collectSettings(file: SettingsFile, json: JsonObject, c: Collected): void {
  const hooks = obj(json.hooks);
  if (hooks !== null) {
    for (const event of Object.keys(hooks)) {
      for (const group of arr(hooks[event])) {
        const g = obj(group);
        if (g === null) continue;
        const matcher = str(g.matcher);
        for (const hook of arr(g.hooks)) {
          const h = obj(hook);
          if (h === null) continue;
          const command = str(h.command) ?? str(h.url) ?? `(${str(h.type) ?? 'hook'})`;
          const args = arr(h.args).filter((a): a is string => typeof a === 'string');
          push(
            c.hooks,
            {
              file,
              event: cut(event, 64),
              matcher: matcher === null ? null : masked(matcher, 256),
              command: masked([command, ...args].join(' '), MAX_COMMAND),
            },
            c,
          );
        }
      }
    }
  }
  const permissions = obj(json.permissions);
  if (permissions !== null) {
    for (const rule of arr(permissions.allow)) {
      if (typeof rule === 'string') push(c.allowRules, { file, rule: masked(rule, 512) }, c);
    }
    const mode = str(permissions.defaultMode);
    if (mode !== null) c.defaultModes.push({ file, mode: masked(mode, 64) });
  }
  const env = obj(json.env);
  if (env !== null) {
    for (const key of Object.keys(env)) push(c.envNames, { file, name: masked(key, MAX_NAME) }, c);
  }
  collectMcp(file, json, c);
}

function collectMcp(file: SettingsFile, json: JsonObject, c: Collected): void {
  const servers = obj(json.mcpServers);
  if (servers === null) return;
  for (const serverName of Object.keys(servers)) {
    const s = obj(servers[serverName]);
    const declared = s === null ? null : str(s.type);
    const type =
      declared === 'stdio' || declared === 'http' || declared === 'sse'
        ? declared
        : s !== null && str(s.command) !== null
          ? 'stdio'
          : s !== null && str(s.url) !== null
            ? 'http'
            : 'unknown';
    push(c.mcpServers, { file, name: masked(serverName, MAX_NAME), type }, c);
  }
}

async function readSettingsFile(
  fs: IpcFs,
  root: string,
  rel: SettingsFile,
): Promise<{
  status: FileStatus;
  bytes: number;
  sha256: string | null;
  json: JsonObject | null;
} | null> {
  const abs = path.join(root, ...rel.split('/'));
  let info: Awaited<ReturnType<IpcFs['lstat']>>;
  try {
    info = await fs.lstat(abs);
  } catch {
    return null; // absent
  }
  if (info.isSymbolicLink() || !info.isFile())
    return { status: 'not_allowed', bytes: 0, sha256: null, json: null };
  if (info.size > MAX_INSPECTED_FILE_BYTES) {
    return { status: 'too_large', bytes: info.size, sha256: null, json: null };
  }
  let data: Uint8Array;
  try {
    data = await fs.readFile(abs);
  } catch {
    return { status: 'unreadable', bytes: info.size, sha256: null, json: null };
  }
  if (data.byteLength > MAX_INSPECTED_FILE_BYTES) {
    return { status: 'too_large', bytes: data.byteLength, sha256: null, json: null };
  }
  const sha256 = sha256Hex(data);
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
  } catch {
    return { status: 'invalid_json', bytes: data.byteLength, sha256, json: null };
  }
  const safe = toSafeJson(parsed);
  if (!safe.ok || !isJsonObject(safe.value)) {
    return { status: 'invalid_json', bytes: data.byteLength, sha256, json: null };
  }
  return { status: 'read', bytes: data.byteLength, sha256, json: safe.value };
}

async function listNames(
  fs: IpcFs,
  dir: string,
  kind: 'file' | 'dir',
  c: { truncated: boolean },
): Promise<string[]> {
  try {
    const info = await fs.lstat(dir);
    if (info.isSymbolicLink() || !info.isDirectory()) return [];
  } catch {
    return [];
  }
  let entries: string[];
  try {
    entries = (await fs.readdir(dir)).slice(0, MAX_DIR_ENTRIES);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const entry of entries.sort()) {
    try {
      const info = await fs.lstat(path.join(dir, entry));
      if (info.isSymbolicLink()) continue;
      if (kind === 'file' && (!info.isFile() || !entry.toLowerCase().endsWith('.md'))) continue;
      if (kind === 'dir' && !info.isDirectory()) continue;
    } catch {
      continue;
    }
    if (out.length >= MAX_INSPECTION_ITEMS) {
      c.truncated = true;
      break;
    }
    const base = kind === 'file' ? entry.slice(0, -3) : entry;
    out.push(masked(base, MAX_NAME));
  }
  return out;
}

/** SR-090 pre-flight of a folder already validated by `assessSessionFolder`. Never throws. */
export async function inspectFolder(
  fs: IpcFs,
  cwd: string,
  displayPath: string,
): Promise<FolderInspection> {
  const c: Collected = {
    hooks: [],
    mcpServers: [],
    allowRules: [],
    envNames: [],
    defaultModes: [],
    truncated: false,
  };
  const files: FolderInspection['files'] = [];
  for (const rel of PROJECT_SETTINGS_FILES) {
    const read = await readSettingsFile(fs, cwd, rel);
    if (read === null) continue;
    files.push({ relativePath: rel, status: read.status, bytes: read.bytes, sha256: read.sha256 });
    if (read.json === null) continue;
    if (rel === '.mcp.json') collectMcp(rel, read.json, c);
    else collectSettings(rel, read.json, c);
  }
  const hashed = files.filter((f) => f.sha256 !== null);
  const settingsSha256 =
    files.length === 0
      ? null
      : sha256Hex(hashed.map((f) => `${f.relativePath}\n${f.sha256 ?? ''}\n`).join(''));
  const claude = path.join(cwd, '.claude');
  const agents = await listNames(fs, path.join(claude, 'agents'), 'file', c);
  const commands = await listNames(fs, path.join(claude, 'commands'), 'file', c);
  const skills = await listNames(fs, path.join(claude, 'skills'), 'dir', c);
  return {
    displayPath: cut(displayPath, 4096),
    files,
    settingsSha256,
    hooks: c.hooks,
    mcpServers: c.mcpServers,
    allowRules: c.allowRules,
    envNames: c.envNames,
    defaultModes: c.defaultModes,
    agents,
    commands,
    skills,
    truncated: c.truncated,
  };
}

/** True when every settings file present could be read and parsed (the user can only confirm what was shown). */
export function inspectionIsComplete(i: FolderInspection): boolean {
  return i.files.every((f) => f.status === 'read');
}

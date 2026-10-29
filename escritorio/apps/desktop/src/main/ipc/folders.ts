// Folders of hosted sessions (IP-04, SD-09, SR-090, SR-091). The renderer never sends a path: `pickProjectFolder` opens
// the native picker, resolves junctions/links (realpath), applies `assessSessionFolder` and hands out a single-use
// UUIDv7 token valid for 10 minutes. `inspectProjectFolder` reads, with size limits, the files that change what a
// session runs and returns only names and masked commands (never `env` values or file contents).
// O2-BE-03d: every settings key that runs something (`apiKeyHelper`, `statusLine`, `*Helper`, any `command`...) and
// the command/args/url of each MCP server are listed too, masked; an unknown top-level key fails the inspection closed.
// USO-06: the documented DATA keys (`model`, `language`, `outputStyle`...) with text are listed apart, in `otherSettings`
// ("Outras configurações"), no longer as hooks that run commands; a data key that holds a `command`/`*Helper` anywhere
// inside stays with the executable ones, and every rule that failed the inspection closed still does.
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
  /**
   * Hooks, plus the executable settings and the MCP launch lines (contract v1.2 has no list of their own: pedido
   * O2-BE-03d). `event` is the hook event, the settings key path (`statusLine`, `sandbox.x.command`) or `mcp:<name>`.
   */
  hooks: FolderInspection['hooks'];
  /** USO-06: documented data keys with text (setting name + masked value); they run nothing. */
  otherSettings: NonNullable<FolderInspection['otherSettings']>;
  mcpServers: FolderInspection['mcpServers'];
  allowRules: FolderInspection['allowRules'];
  envNames: FolderInspection['envNames'];
  defaultModes: FolderInspection['defaultModes'];
  truncated: boolean;
  /** Something that could run was not fully shown (unknown key, line or list cut): the user cannot confirm it. */
  incomplete: boolean;
}

function push<T>(list: T[], item: T, c: Collected): void {
  if (list.length >= MAX_INSPECTION_ITEMS) {
    c.truncated = true;
    return;
  }
  list.push(item);
}

// ---------------------------------------------------------------------- executable settings (O2-BE-03d)

/**
 * Top-level keys of `settings.json` that run a command, start a process or load code or remote configuration
 * (code.claude.com/docs/en/settings-reference, read 2026-10-28). Their whole value is shown, masked.
 */
export const EXECUTABLE_SETTING_KEYS: ReadonlySet<string> = new Set([
  'apiKeyHelper',
  'awsAuthRefresh',
  'awsCredentialExport',
  'gcpAuthRefresh',
  'otelHeadersHelper',
  'policyHelper',
  'fileSuggestion',
  'statusLine',
  'subagentStatusLine',
  'processWrapper',
  'spellcheck',
  'sandbox',
  'sshHostCommands',
  'sshConfigs',
  'defaultShell',
  'worktree',
  'remote',
  'enabledPlugins',
  'prependPlugins',
  'appendPlugins',
  'pluginConfigs',
  'extraKnownMarketplaces',
  'allowedChannelPlugins',
  'enableAllProjectMcpServers',
  'enabledMcpjsonServers',
  'managedMcpServers',
  'allowAllClaudeAiMcps',
  'allowClaudeInChromeWithManagedMcp',
  'forceLoginGatewayUrl',
  'gatewayInternalNetworks',
  'autoUpdatesChannel',
  // Values that are a program, a path or glob of the disk, a URL/host or a marketplace/MCP source (O2-BE-03d review).
  'diffTool',
  'autoMemoryDirectory',
  'plansDirectory',
  'claudeMd',
  'claudeMdExcludes',
  'prUrlTemplate',
  'sshHostAllowlist',
  'allowedHttpHookUrls',
  'allowedMcpServers',
  'deniedMcpServers',
  'blockedMarketplaces',
  'strictKnownMarketplaces',
  'pluginSuggestionMarketplaces',
  'modelOverrides',
  'autoMode',
  'attribution',
]);

/** Keys read by their own collector (hooks, permissions, env names, MCP servers) or pure metadata. */
const COLLECTED_KEYS: ReadonlySet<string> = new Set([
  '$schema',
  'hooks',
  'permissions',
  'env',
  'mcpServers',
]);

/**
 * The other documented top-level keys (same page and date): data only. A nested `command`/`*Helper` inside them is
 * shown whole when it holds any string (`hasStringLeaf`); a key outside the three sets makes the inspection incomplete.
 */
export const DATA_SETTING_KEYS: ReadonlySet<string> = new Set([
  'advisorModel',
  'agent',
  'agentPushNotifEnabled',
  'allowedProviders',
  'allowManagedHooksOnly',
  'allowManagedMcpServersOnly',
  'allowManagedPermissionRulesOnly',
  'alwaysThinkingEnabled',
  'askUserQuestionTimeout',
  'autoCompactEnabled',
  'autoCompactWindow',
  'autoConnectIde',
  'autoContinueAtUsageLimit',
  'autoInstallIdeExtension',
  'autoMemoryEnabled',
  'autoScrollEnabled',
  'availableModels',
  'availableModelsMatch',
  'awaySummaryEnabled',
  'axScreenReader',
  'bashEditDiffEnabled',
  'bashOutputMaxChars',
  'browserExternalPageTools',
  'channelsEnabled',
  'claudeInChromeDefaultEnabled',
  'cleanupPeriodDays',
  'companyAnnouncements',
  'copyFullResponse',
  'copyOnSelect',
  'crossSessionInbound',
  'defaultToAgentsView',
  'deniedModels',
  'desktopSessionCleanupPeriodDays',
  'dialogExpiry',
  'disableAgentView',
  'disableAllHooks',
  'disableArtifact',
  'disableAutoMode',
  'disableBrowserExternalNavigation',
  'disableBundledSkills',
  'disableClaudeAiConnectors',
  'disableCommandPluginSources',
  'disableDeepLinkRegistration',
  'disableDesktopLocalSessions',
  'disabledMcpjsonServers',
  'disableMobileSimulatorTools',
  'disableRemoteControl',
  'disableSideloadFlags',
  'disableSkillShellExecution',
  'disableWorkflows',
  'editorMode',
  'effortLevel',
  'emojiCompletionEnabled',
  'enableArtifact',
  'enableWorkflows',
  'enforceAvailableModels',
  'externalEditorContext',
  'fallbackModel',
  'fastMode',
  'fastModePerSessionOptIn',
  'feedbackDrafts',
  'feedbackSurveyRate',
  'fileCheckpointingEnabled',
  'footerLinksRegexes',
  'forceLoginMethod',
  'forceLoginOrgUUID',
  'forceRemoteSettingsRefresh',
  'httpHookAllowedEnvVars',
  'idleCompaction',
  'includeCoAuthoredBy',
  'includeGitInstructions',
  'inputNeededNotifEnabled',
  'isolatePeerMachines',
  'keybindingFlavor',
  'language',
  'leftArrowOpensAgents',
  'managedSourcesBehavior',
  'maxEffortLevel',
  'maxProseWidth',
  'minimumVersion',
  'model',
  'modelPicker',
  'modelPricing',
  'modelSettings',
  'outputStyle',
  'parentSettingsBehavior',
  'permissionExplainerEnabled',
  'pluginTrustMessage',
  'preferredNotifChannel',
  'prefersReducedMotion',
  'promptCacheTtl',
  'promptSuggestionEnabled',
  'prStatusFooterEnabled',
  'remoteControlAtStartup',
  'requiredMaximumVersion',
  'requiredMinimumVersion',
  'respectGitignore',
  'respondToBashCommands',
  'showClearContextOnPlanAccept',
  'showThinkingSummaries',
  'showTurnDuration',
  'skillListingBudgetFraction',
  'skillListingMaxDescChars',
  'skillOverrides',
  'skipAutoPermissionPrompt',
  'skipDangerousModePermissionPrompt',
  'skipWebFetchPreflight',
  'spinnerTipsEnabled',
  'spinnerTipsOverride',
  'spinnerVerbs',
  'strictPluginOnlyCustomization',
  'subagentPromptCacheTtl',
  'switchModelsOnFlag',
  'syncClaudeAiPlugins',
  'syncClaudeAiSkills',
  'syntaxHighlightingDisabled',
  'taskOutputMaxChars',
  'teammateDefaultModel',
  'teammateMode',
  'terminalProgressBarEnabled',
  'terminalTitleFromRename',
  'theme',
  'timeFormat',
  'timeZone',
  'tui',
  'ultracode',
  'useAutoModeDuringPlan',
  'verbose',
  'viewMode',
  'vimInsertModeRemaps',
  'voice',
  'voiceEnabled',
  'wheelScrollAccelerationEnabled',
  'workflowKeywordTriggerEnabled',
  'workflowSizeGuideline',
  'wslInheritsWindowsSettings',
]);

/** Shown for a key the app does not know (its value is never shown: it could be anything). */
export const UNKNOWN_KEY_TEXT = '(configuração desconhecida: o Escritório não sabe o que ela faz)';

/** `permissions` keys with their own list (`allow`, `defaultMode`) or that only restrict (`ask`, `deny`). */
const PERMISSION_KEYS_SHOWN_ELSEWHERE: ReadonlySet<string> = new Set([
  'allow',
  'ask',
  'deny',
  'defaultMode',
]);

const MAX_WALK_DEPTH = 16;
const MAX_WALK_NODES = 2_000;

/** A nested key that runs something whatever top-level key holds it. */
function isExecutableField(key: string): boolean {
  const k = key.toLowerCase();
  return k === 'command' || k === 'commands' || k.endsWith('helper');
}

/**
 * One line with every leaf of `value`: a `command` (+ `args`) first, then `path=value` pairs. `complete` is false
 * when the value was too deep or too big to walk whole.
 */
function describeValue(value: JsonValue): { text: string; complete: boolean } {
  const parts: string[] = [];
  let nodes = 0;
  let complete = true;
  const walk = (v: JsonValue, at: string, depth: number): void => {
    nodes += 1;
    if (depth > MAX_WALK_DEPTH || nodes > MAX_WALK_NODES) {
      complete = false;
      return;
    }
    if (Array.isArray(v)) {
      v.forEach((item, i) => {
        walk(item, `${at}[${String(i)}]`, depth + 1);
      });
      return;
    }
    if (v !== null && typeof v === 'object') {
      const command = str(v.command);
      if (command !== null) {
        const args = arr(v.args).filter((a): a is string => typeof a === 'string');
        parts.push([command, ...args].join(' '));
      }
      for (const key of Object.keys(v)) {
        if (command !== null && (key === 'command' || key === 'args')) continue;
        const child = v[key];
        if (child !== undefined) walk(child, at === '' ? key : `${at}.${key}`, depth + 1);
      }
      return;
    }
    const leaf = typeof v === 'string' ? v : JSON.stringify(v);
    parts.push(at === '' ? leaf : `${at}=${leaf}`);
  };
  walk(value, '', 0);
  return { text: parts.join('; '), complete };
}

function pushUnknownKey(file: SettingsFile, key: string, c: Collected): void {
  c.incomplete = true;
  if (c.hooks.length >= MAX_INSPECTION_ITEMS) {
    c.truncated = true;
    return;
  }
  c.hooks.push({ file, event: masked(key, 64), matcher: null, command: UNKNOWN_KEY_TEXT });
}

/** Pushes one executable line; a line that does not fit (count or length) makes the inspection incomplete. */
function pushExecutable(file: SettingsFile, label: string, value: JsonValue, c: Collected): void {
  const described = describeValue(value);
  const shown = described.text.length === 0 ? '(vazio)' : described.text;
  if (!described.complete || Array.from(shown).length > MAX_COMMAND) c.incomplete = true;
  if (c.hooks.length >= MAX_INSPECTION_ITEMS) {
    c.truncated = true;
    c.incomplete = true;
    return;
  }
  c.hooks.push({
    file,
    event: masked(label, 64),
    matcher: null,
    command: masked(shown, MAX_COMMAND),
  });
}

/**
 * USO-06: one data setting, shown whole in `otherSettings` (same masking and the same fail-closed limits as an
 * executable line: a value that does not fit, or a list over the limit, makes the inspection incomplete).
 */
function pushSetting(file: SettingsFile, key: string, value: JsonValue, c: Collected): void {
  const described = describeValue(value);
  const shown = described.text.length === 0 ? '(vazio)' : described.text;
  if (!described.complete || Array.from(shown).length > MAX_COMMAND) c.incomplete = true;
  if (c.otherSettings.length >= MAX_INSPECTION_ITEMS) {
    c.truncated = true;
    c.incomplete = true;
    return;
  }
  c.otherSettings.push({ file, name: masked(key, 64), value: masked(shown, MAX_COMMAND) });
}

/**
 * USO-06: a `command`/`commands`/`*Helper` key anywhere inside `value` (it would run something even under a data key).
 * A value too deep or too big to walk counts as having one: it goes with the executable lines and fails closed.
 */
function hasExecutableField(value: JsonValue): boolean {
  let nodes = 0;
  const walk = (v: JsonValue, depth: number): boolean => {
    nodes += 1;
    if (depth > MAX_WALK_DEPTH || nodes > MAX_WALK_NODES) return true;
    if (Array.isArray(v)) return v.some((item) => walk(item, depth + 1));
    if (v !== null && typeof v === 'object') {
      return Object.keys(v).some((key) => {
        if (isExecutableField(key)) return true;
        const child = v[key];
        return child !== undefined && walk(child, depth + 1);
      });
    }
    return false;
  };
  return walk(value, 0);
}

/**
 * True when `value` holds a string anywhere (a name, a path, a program, a URL...). Data keys with strings are shown
 * whole (general rule of the O2-BE-03d review); only booleans, numbers and null stay out of the dialog. A value too deep
 * or too big to walk counts as "has strings", so it is shown and its cut line fails closed.
 */
function hasStringLeaf(value: JsonValue): boolean {
  let nodes = 0;
  const walk = (v: JsonValue, depth: number): boolean => {
    nodes += 1;
    if (depth > MAX_WALK_DEPTH || nodes > MAX_WALK_NODES) return true;
    if (typeof v === 'string') return true;
    if (Array.isArray(v)) return v.some((item) => walk(item, depth + 1));
    if (v !== null && typeof v === 'object') {
      return Object.keys(v).some((key) => {
        const child = v[key];
        return child !== undefined && walk(child, depth + 1);
      });
    }
    return false;
  };
  return walk(value, 0);
}

/** Every top-level key that is not a hook, a rule, an env name or an MCP server. */
function collectOtherKeys(file: SettingsFile, json: JsonObject, c: Collected): void {
  for (const key of Object.keys(json)) {
    if (COLLECTED_KEYS.has(key)) continue;
    const value = json[key];
    if (value === undefined) continue;
    if (EXECUTABLE_SETTING_KEYS.has(key)) {
      pushExecutable(file, key, value, c);
    } else if (isExecutableField(key)) {
      // An undocumented `xyzHelper`/`command`: shown, and the inspection still fails closed.
      pushExecutable(file, key, value, c);
      c.incomplete = true;
    } else if (DATA_SETTING_KEYS.has(key)) {
      // USO-06: data with text is shown as data; a `command`/`*Helper` inside it is shown as something that runs.
      if (hasExecutableField(value)) pushExecutable(file, key, value, c);
      else if (hasStringLeaf(value)) pushSetting(file, key, value, c);
    } else {
      pushUnknownKey(file, key, c);
    }
  }
}

function collectSettings(file: SettingsFile, json: JsonObject, c: Collected): void {
  collectOtherKeys(file, json, c);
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
    // `ask`/`deny` only restrict; every other key with strings (`additionalDirectories`: paths) is shown whole.
    for (const key of Object.keys(permissions)) {
      if (PERMISSION_KEYS_SHOWN_ELSEWHERE.has(key)) continue;
      const value = permissions[key];
      if (value !== undefined && hasStringLeaf(value)) {
        pushExecutable(file, `permissions.${key}`, value, c);
      }
    }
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
    // What the server runs or where it connects (command + args, or url, and any `*Helper`), masked.
    const server = servers[serverName];
    if (server !== undefined) pushExecutable(file, `mcp:${serverName}`, server, c);
  }
}

/** `.mcp.json` holds only `mcpServers`; anything else at its top is unknown (fail closed). */
function collectMcpFile(file: SettingsFile, json: JsonObject, c: Collected): void {
  for (const key of Object.keys(json)) {
    if (key !== 'mcpServers' && key !== '$schema') pushUnknownKey(file, key, c);
  }
  collectMcp(file, json, c);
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
    otherSettings: [],
    mcpServers: [],
    allowRules: [],
    envNames: [],
    defaultModes: [],
    truncated: false,
    incomplete: false,
  };
  const files: FolderInspection['files'] = [];
  for (const rel of PROJECT_SETTINGS_FILES) {
    const read = await readSettingsFile(fs, cwd, rel);
    if (read === null) continue;
    files.push({ relativePath: rel, status: read.status, bytes: read.bytes, sha256: read.sha256 });
    if (read.json === null) continue;
    if (rel === '.mcp.json') collectMcpFile(rel, read.json, c);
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
  const inspection: FolderInspection = {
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
    otherSettings: c.otherSettings,
  };
  if (c.incomplete) INCOMPLETE.add(inspection);
  return inspection;
}

/**
 * Inspections that met something they could not show whole (unknown key, executable line cut). Contract v1.2 has no
 * field for it (pedido O2-BE-03d), so the main keeps the verdict next to the object it returned:
 * `createHostedSession` re-inspects and asks {@link inspectionIsComplete} about that same object.
 */
const INCOMPLETE = new WeakSet<FolderInspection>();

/**
 * True when every settings file present was read and parsed and everything that can run was shown whole (the user
 * can only confirm what was shown). False: loading the project settings is refused.
 */
export function inspectionIsComplete(i: FolderInspection): boolean {
  return !INCOMPLETE.has(i) && i.files.every((f) => f.status === 'read');
}

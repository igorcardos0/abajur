import { assertAbsolutePath, joinPath } from './paths.ts';
import { cloneJson, createObject, type JsonObject, type JsonValue } from './json.ts';

/**
 * The hooks block the installer writes into `settings.json` (SR-007, SR-009, SR-010, HK-12).
 *
 * Everything is exec form (`command` = absolute path of our executable, `args` as an array), with no `shell`
 * and no `if`. Fields that Claude Code would otherwise default implicitly (`timeout`, `onFailure`, `async`) are
 * always written.
 */

export const HOOK_PROTOCOL_VERSION = 1;
/** Marker argument that identifies our entries (SR-017). */
export const HOOK_MARKER_ARG = `--escritorio-hook=v${String(HOOK_PROTOCOL_VERSION)}`;

export const OBSERVE_EXE = 'escritorio-hook.exe';
export const CTL_EXE = 'escritorio-hook-ctl.exe';

/** Timeout (seconds) written to the observation hook. Claude Code does not enforce it on async hooks. */
export const OBSERVE_TIMEOUT_SECONDS = 10;
/** Timeout (seconds) of the synchronous control hook (REC-04: pause limit + 30 s). */
export const CTL_TIMEOUT_SECONDS = 600;
/** Margin between the longest pause and the hook timeout (SR-037). */
export const CTL_TIMEOUT_MARGIN_MS = 30_000;
/** Longest pause the native hook may wait, derived from the timeout (SR-037). */
export const CTL_MAX_WAIT_MS = CTL_TIMEOUT_SECONDS * 1000 - CTL_TIMEOUT_MARGIN_MS;

/**
 * Events observed. These are the 13 events proven by the spike (O0-BE-01 (b)) and mapped by
 * `@escritorio/contracts` (`HOOK_EVENT_KIND`). Order is the order they are written.
 *
 * Decision on the other events of the official list (https://code.claude.com/docs/en/hooks): `PermissionDenied`
 * (captured by the spike) and `ConfigChange` have no mapping in the contract today (they would be quarantined);
 * `StopFailure` is mapped but was not exercised by the spike. They are left out until a contract owner asks for
 * them, because an unknown event name only produces a "Settings Warning" on older Claude Code versions.
 */
export const OBSERVED_EVENTS = [
  'SessionStart',
  'SessionEnd',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'SubagentStart',
  'SubagentStop',
  'Notification',
  'Stop',
  'PermissionRequest',
  'PreCompact',
  'PostCompact',
] as const;

/** Events whose matcher is the tool name: the spike wrote `"*"` here and omitted it everywhere else. */
export const TOOL_EVENTS: ReadonlySet<string> = new Set([
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PermissionRequest',
]);

/** The only event that receives the synchronous control hook (SR-010, REC-03). */
export const CONTROL_EVENT = 'PreToolUse';

export interface HookPlanEntry {
  readonly event: string;
  /** `undefined` = the `matcher` key is omitted (matches everything). */
  readonly matcher: string | undefined;
  readonly handler: JsonObject;
}

export interface BuildPlanOptions {
  /** Folder that holds `escritorio-hook.exe` and `escritorio-hook-ctl.exe` (absolute). */
  readonly binDir: string;
  /** Registers the synchronous control hook in `PreToolUse`. */
  readonly controlEnabled: boolean;
}

function handler(fields: readonly (readonly [string, JsonValue])[]): JsonObject {
  const out = createObject();
  for (const [key, value] of fields) out[key] = value;
  return out;
}

export function observeHandler(binDir: string): JsonObject {
  return handler([
    ['type', 'command'],
    ['command', joinPath(binDir, OBSERVE_EXE)],
    ['args', ['observe', HOOK_MARKER_ARG]],
    ['async', true],
    ['timeout', OBSERVE_TIMEOUT_SECONDS],
    ['onFailure', 'continue'],
  ]);
}

export function controlHandler(binDir: string): JsonObject {
  return handler([
    ['type', 'command'],
    ['command', joinPath(binDir, CTL_EXE)],
    ['args', ['ctl', HOOK_MARKER_ARG]],
    ['timeout', CTL_TIMEOUT_SECONDS],
    ['onFailure', 'continue'],
  ]);
}

/**
 * The entries to register, in write order: one matcher group per event. `PreToolUse` carries the control hook
 * (when enabled) before the observation hook, as in the spike template that was proven in a real session.
 */
export function buildHooksPlan(options: BuildPlanOptions): HookPlanEntry[] {
  assertAbsolutePath('binDir', options.binDir);
  const plan: HookPlanEntry[] = [];
  for (const event of OBSERVED_EVENTS) {
    const matcher = TOOL_EVENTS.has(event) ? '*' : undefined;
    if (options.controlEnabled && event === CONTROL_EVENT) {
      plan.push({ event, matcher, handler: controlHandler(options.binDir) });
    }
    plan.push({ event, matcher, handler: observeHandler(options.binDir) });
  }
  return plan;
}

/** One matcher group (`{ matcher?, hooks: [...] }`) holding the handlers of `entries` (same event). */
function groupOf(entries: readonly HookPlanEntry[]): JsonObject {
  const group = createObject();
  const matcher = entries[0]?.matcher;
  if (matcher !== undefined) group.matcher = matcher;
  group.hooks = entries.map((entry) => cloneJson(entry.handler));
  return group;
}

/** Matcher groups per event, as they are appended to `hooks.<Event>`. */
export function planToGroups(plan: readonly HookPlanEntry[]): Map<string, JsonObject[]> {
  const byEvent = new Map<string, HookPlanEntry[]>();
  for (const entry of plan) {
    const list = byEvent.get(entry.event);
    if (list === undefined) byEvent.set(entry.event, [entry]);
    else list.push(entry);
  }
  const groups = new Map<string, JsonObject[]>();
  for (const [event, entries] of byEvent) {
    // Entries with the same matcher share a group, in plan order.
    const byMatcher = new Map<string, HookPlanEntry[]>();
    for (const entry of entries) {
      const key = entry.matcher ?? '\u0000none';
      const list = byMatcher.get(key);
      if (list === undefined) byMatcher.set(key, [entry]);
      else list.push(entry);
    }
    groups.set(
      event,
      [...byMatcher.values()].map((list) => groupOf(list)),
    );
  }
  return groups;
}

/** The complete `{ "hooks": { ... } }` block for `options` (for snapshots and documentation). */
export function renderHooksBlock(options: BuildPlanOptions): JsonObject {
  const hooks = createObject();
  for (const [event, groups] of planToGroups(buildHooksPlan(options))) hooks[event] = groups;
  const block = createObject();
  block.hooks = hooks;
  return block;
}

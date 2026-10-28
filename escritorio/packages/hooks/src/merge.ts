import { HooksInstallError } from './errors.ts';
import { planToGroups, type HookPlanEntry } from './hooks-block.ts';
import {
  cloneJson,
  createObject,
  isPlainObject,
  jsonEqual,
  type JsonObject,
  type JsonValue,
} from './json.ts';
import { isOurHandler } from './ours.ts';

/**
 * Pure merge of our hook entries into a settings object (SR-016, SR-017, SR-020).
 *
 * Nothing here reads or writes files. Inputs are never mutated: untouched branches are shared with the input,
 * touched ones are copied. Keys keep their order; the user's hooks keep their order; unknown keys are carried over.
 */

/** Keys the installer must never change (SR-020, HI-06). */
export const PROTECTED_KEYS = [
  'disableAllHooks',
  'allowManagedHooksOnly',
  'httpHookAllowedEnvVars',
  'allowedHttpHookUrls',
  'permissions',
  'env',
] as const;

function own(object: JsonObject, key: string): JsonValue | undefined {
  return Object.prototype.hasOwnProperty.call(object, key) ? object[key] : undefined;
}

/** Copy of `object` with `key` set to `value` (same position when the key exists, appended otherwise). */
function withKey(object: JsonObject, key: string, value: JsonValue): JsonObject {
  const out = createObject();
  let placed = false;
  for (const existing of Object.keys(object)) {
    if (existing === key) {
      out[key] = value;
      placed = true;
    } else {
      out[existing] = object[existing] as JsonValue;
    }
  }
  if (!placed) out[key] = value;
  return out;
}

function shallowCopy(object: JsonObject): JsonObject {
  const out = createObject();
  for (const key of Object.keys(object)) out[key] = object[key] as JsonValue;
  return out;
}

function withoutKey(object: JsonObject, key: string): JsonObject {
  const out = createObject();
  for (const existing of Object.keys(object)) {
    if (existing !== key) out[existing] = object[existing] as JsonValue;
  }
  return out;
}

export interface RemoveResult {
  readonly settings: JsonObject;
  /** Number of our handlers removed. */
  readonly removed: number;
}

/**
 * Removes every handler of ours (any version, any event). Containers (matcher group, event, `hooks`) that become
 * empty because of the removal are removed too; containers that were already empty are left alone.
 */
export function removeOurEntries(settings: JsonObject): RemoveResult {
  const hooks = own(settings, 'hooks');
  if (!isPlainObject(hooks)) return { settings, removed: 0 };

  let removed = 0;
  const nextHooks = createObject();
  for (const event of Object.keys(hooks)) {
    const groups = hooks[event] as JsonValue;
    if (!Array.isArray(groups)) {
      nextHooks[event] = groups;
      continue;
    }
    const nextGroups: JsonValue[] = [];
    let groupsChanged = false;
    for (const group of groups) {
      const handlers = isPlainObject(group) ? own(group, 'hooks') : undefined;
      if (!isPlainObject(group) || !Array.isArray(handlers)) {
        nextGroups.push(group);
        continue;
      }
      const kept = handlers.filter((handler) => !isOurHandler(handler));
      const count = handlers.length - kept.length;
      if (count === 0) {
        nextGroups.push(group);
        continue;
      }
      removed += count;
      groupsChanged = true;
      const onlyMatcherAndHooks = Object.keys(group).every((k) => k === 'matcher' || k === 'hooks');
      // A group that held only our entries (and nothing else of the user's) is ours: drop it entirely.
      if (kept.length > 0 || !onlyMatcherAndHooks) nextGroups.push(withKey(group, 'hooks', kept));
    }
    if (!groupsChanged) nextHooks[event] = groups;
    else if (nextGroups.length > 0) nextHooks[event] = nextGroups;
  }
  if (removed === 0) return { settings, removed: 0 };
  if (Object.keys(nextHooks).length === 0)
    return { settings: withoutKey(settings, 'hooks'), removed };
  return { settings: withKey(settings, 'hooks', nextHooks), removed };
}

function shapeError(what: string): HooksInstallError {
  return new HooksInstallError(
    'SETTINGS_HOOKS_SHAPE_INVALID',
    `cannot merge hooks: ${what} has an unexpected type`,
  );
}

/** Appends the plan's matcher groups after whatever the user already has. */
function addPlan(settings: JsonObject, plan: readonly HookPlanEntry[]): JsonObject {
  const groupsByEvent = planToGroups(plan);
  if (groupsByEvent.size === 0) return settings;

  const current = own(settings, 'hooks');
  let hooks: JsonObject;
  if (current === undefined) hooks = createObject();
  else if (isPlainObject(current)) hooks = shallowCopy(current);
  else throw shapeError('"hooks"');

  for (const [event, groups] of groupsByEvent) {
    const existing = own(hooks, event);
    const fresh = groups.map((group) => cloneJson(group));
    if (existing === undefined) hooks[event] = fresh;
    else if (Array.isArray(existing)) hooks[event] = [...existing, ...fresh];
    else throw shapeError(`"hooks.${event}"`);
  }
  return withKey(settings, 'hooks', hooks);
}

/**
 * Installs `plan`: removes our previous entries (any version) and appends the current ones. Returns the very same
 * object when nothing would change, which makes the operation idempotent.
 */
export function mergeInstall(settings: JsonObject, plan: readonly HookPlanEntry[]): JsonObject {
  const stripped = removeOurEntries(settings).settings;
  const next = addPlan(stripped, plan);
  return jsonEqual(next, settings) ? settings : next;
}

/** Uninstalls: removes our entries (any version) and the containers that removal left empty. */
export function mergeUninstall(settings: JsonObject): RemoveResult {
  return removeOurEntries(settings);
}

/**
 * Drops empty matcher groups, events and the empty `hooks` object so two settings objects can be compared
 * ignoring containers that only exist because they are empty (used by the post-write verification).
 */
export function pruneEmptyHooks(settings: JsonObject): JsonObject {
  const hooks = own(settings, 'hooks');
  if (!isPlainObject(hooks)) return settings;
  const nextHooks = createObject();
  for (const event of Object.keys(hooks)) {
    const groups = hooks[event] as JsonValue;
    if (!Array.isArray(groups)) {
      nextHooks[event] = groups;
      continue;
    }
    const nextGroups = groups.filter((group) => {
      if (!isPlainObject(group)) return true;
      const handlers = own(group, 'hooks');
      return !(Array.isArray(handlers) && handlers.length === 0);
    });
    if (nextGroups.length > 0) nextHooks[event] = nextGroups;
  }
  if (Object.keys(nextHooks).length === 0) return withoutKey(settings, 'hooks');
  return withKey(settings, 'hooks', nextHooks);
}

/** Values of the protected keys, for before/after comparison. */
export function protectedValues(settings: JsonObject): JsonObject {
  const out = createObject();
  for (const key of PROTECTED_KEYS) {
    const value = own(settings, key);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

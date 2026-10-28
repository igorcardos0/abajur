import { describe, expect, it } from 'vitest';

import { HooksInstallError } from './errors.ts';
import { buildHooksPlan } from './hooks-block.ts';
import { jsonEqual, nodeToValue, parseJson, type JsonObject, type JsonValue } from './json.ts';
import { mergeInstall, mergeUninstall, protectedValues, pruneEmptyHooks } from './merge.ts';
import { collectOurEntries } from './ours.ts';

const BIN = 'C:\\Escritorio\\resources\\hooks';
const plan = buildHooksPlan({ binDir: BIN, controlEnabled: false });
const planWithControl = buildHooksPlan({ binDir: BIN, controlEnabled: true });

function cmd(handler: JsonObject): string {
  return handler.command as string;
}

function value(text: string): JsonObject {
  return nodeToValue(parseJson(text)) as JsonObject;
}

function deepFreeze<T>(input: T): T {
  if (typeof input === 'object' && input !== null) {
    for (const key of Object.keys(input)) deepFreeze((input as Record<string, unknown>)[key]);
    Object.freeze(input);
  }
  return input;
}

const USER_HOOKS = `{
  "model": "m",
  "hooks": {
    "PreToolUse": [
      { "matcher": "Bash", "hooks": [{ "type": "command", "command": "a" }, { "type": "command", "command": "b" }] },
      { "matcher": "*", "hooks": [{ "type": "command", "command": "c" }] }
    ],
    "Stop": [{ "hooks": [{ "type": "command", "command": "z" }] }]
  }
}`;

describe('mergeInstall', () => {
  it('adds our groups after the user ones and never touches them', () => {
    const before = deepFreeze(value(USER_HOOKS));
    const after = mergeInstall(before, plan);
    const hooks = after.hooks as JsonObject;
    const pre = hooks.PreToolUse as JsonObject[];
    expect(pre).toHaveLength(3);
    const beforePre = (before.hooks as JsonObject).PreToolUse as JsonObject[];
    // Untouched user groups are shared with the input (same objects), in the same order.
    expect(pre[0]).toBe(beforePre[0]);
    expect(pre[1]).toBe(beforePre[1]);
    expect(collectOurEntries(after)).toHaveLength(plan.length);
    expect(Object.keys(hooks).slice(0, 2)).toEqual(['PreToolUse', 'Stop']);
  });

  it('keeps the position of "hooks" and of every other key', () => {
    const after = mergeInstall(value(USER_HOOKS), plan);
    expect(Object.keys(after)).toEqual(['model', 'hooks']);
    const noHooks = mergeInstall(value('{"b":1,"a":2}'), plan);
    expect(Object.keys(noHooks)).toEqual(['b', 'a', 'hooks']);
  });

  it('is idempotent: installing twice returns the same object', () => {
    const once = mergeInstall(value(USER_HOOKS), plan);
    const twice = mergeInstall(once, plan);
    expect(twice).toBe(once);
  });

  it('replaces entries of another version / folder / control setting instead of duplicating', () => {
    const other = buildHooksPlan({ binDir: 'D:\\Outra Pasta', controlEnabled: true });
    const first = mergeInstall(value(USER_HOOKS), other);
    const second = mergeInstall(first, plan);
    expect(collectOurEntries(second)).toHaveLength(plan.length);
    expect(collectOurEntries(second).every((e) => cmd(e.handler).startsWith(BIN))).toBe(true);
    expect(jsonEqual(second, mergeInstall(value(USER_HOOKS), plan))).toBe(true);
  });

  it('control on then off leaves observation only', () => {
    const on = mergeInstall(value('{}'), planWithControl);
    const off = mergeInstall(on, plan);
    expect(collectOurEntries(on)).toHaveLength(planWithControl.length);
    expect(collectOurEntries(off)).toHaveLength(plan.length);
    expect(collectOurEntries(off).some((e) => e.match.kind === 'ctl')).toBe(false);
  });

  it('replaces the old product (http + v0) without touching the user hook next to it', () => {
    const old = value(`{
      "hooks": {
        "PreToolUse": [{ "matcher": "*", "hooks": [
          { "type": "command", "command": "mine" },
          { "type": "http", "url": "http://127.0.0.1:4000/hooks/control", "headers": { "X-Escritorio-Hook": "v1" } }
        ] }]
      }
    }`);
    const after = mergeInstall(old, plan);
    const groups = (after.hooks as JsonObject).PreToolUse as JsonObject[];
    expect(groups[0]).toEqual({ matcher: '*', hooks: [{ type: 'command', command: 'mine' }] });
    expect(collectOurEntries(after).some((e) => e.match.kind === 'legacy-http')).toBe(false);
  });

  it('does not change any protected key (SR-020)', () => {
    const settings = value(
      '{"disableAllHooks":true,"allowManagedHooksOnly":false,"httpHookAllowedEnvVars":["A"],"allowedHttpHookUrls":["u"],"permissions":{"deny":["x"]},"env":{"K":"v"}}',
    );
    const after = mergeInstall(settings, plan);
    expect(jsonEqual(protectedValues(after), protectedValues(settings))).toBe(true);
    expect(after.disableAllHooks).toBe(true);
  });

  it('refuses shapes it cannot merge into, without a partial result', () => {
    for (const text of [
      '{"hooks":[]}',
      '{"hooks":null}',
      '{"hooks":"x"}',
      '{"hooks":{"Stop":{"a":1}}}',
      '{"hooks":{"Stop":"x"}}',
    ]) {
      try {
        mergeInstall(value(text), plan);
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(HooksInstallError);
        expect((error as HooksInstallError).code).toBe('SETTINGS_HOOKS_SHAPE_INVALID');
      }
    }
  });

  it('copies; it never mutates its input', () => {
    const frozen = deepFreeze(value(USER_HOOKS));
    expect(() => mergeInstall(frozen, plan)).not.toThrow();
    expect(() => mergeUninstall(mergeInstall(frozen, plan))).not.toThrow();
  });
});

describe('mergeUninstall', () => {
  it('removes only our entries and the containers that removal emptied', () => {
    const installed = mergeInstall(value('{"model":"m"}'), planWithControl);
    const { settings, removed } = mergeUninstall(installed);
    expect(removed).toBe(planWithControl.length);
    expect(settings).toEqual({ model: 'm' });
    expect('hooks' in settings).toBe(false);
  });

  it('keeps user hooks that share a group or an event with ours', () => {
    const mixed = value(`{
      "hooks": {
        "Stop": [{ "hooks": [
          { "type": "command", "command": "user" },
          { "type": "command", "command": "C:\\\\x\\\\escritorio-hook.exe", "args": ["observe", "--escritorio-hook=v1"] }
        ] }],
        "SessionEnd": [{ "hooks": [{ "type": "command", "command": "C:\\\\x\\\\escritorio-hook.exe", "args": ["--escritorio-hook=v1"] }] }]
      }
    }`);
    const { settings, removed } = mergeUninstall(mixed);
    expect(removed).toBe(2);
    expect(settings).toEqual({
      hooks: { Stop: [{ hooks: [{ type: 'command', command: 'user' }] }] },
    });
  });

  it('keeps unknown fields of a group even when its only handler was ours', () => {
    const odd = value(
      '{"hooks":{"Stop":[{"description":"mine","hooks":[{"type":"command","command":"C:\\\\x\\\\escritorio-hook.exe","args":["--escritorio-hook=v1"]}]}]}}',
    );
    const { settings } = mergeUninstall(odd);
    expect(settings).toEqual({ hooks: { Stop: [{ description: 'mine', hooks: [] }] } });
  });

  it('returns the same object when there is nothing of ours', () => {
    const settings = value(USER_HOOKS);
    const result = mergeUninstall(settings);
    expect(result.removed).toBe(0);
    expect(result.settings).toBe(settings);
  });

  it('leaves containers that were already empty alone when it removes nothing there', () => {
    const settings = value('{"hooks":{"Stop":[],"PreToolUse":[{"hooks":[]}]}}');
    expect(mergeUninstall(settings).settings).toBe(settings);
  });

  it('documents the one lossy corner: an empty container that install filled is removed again', () => {
    // Install cannot leave a marker in the user's file, so a pre-existing EMPTY event array that we populated
    // disappears on uninstall. The configuration is equivalent (an empty list registers nothing).
    const original = value('{"hooks":{"Stop":[]}}');
    const roundTrip = mergeUninstall(mergeInstall(original, plan)).settings;
    expect(roundTrip).toEqual({});
    expect(jsonEqual(pruneEmptyHooks(original), roundTrip)).toBe(true);
  });
});

describe('pruneEmptyHooks', () => {
  it('drops empty groups, events and the hooks object', () => {
    const settings = value(
      '{"a":1,"hooks":{"Stop":[],"X":[{"hooks":[]}],"Y":[{"hooks":[{"type":"command","command":"c"}]}]}}',
    );
    expect(pruneEmptyHooks(settings)).toEqual({
      a: 1,
      hooks: { Y: [{ hooks: [{ type: 'command', command: 'c' }] }] },
    });
    expect(pruneEmptyHooks(value('{"hooks":{"Stop":[]}}'))).toEqual({});
  });
});

describe('values stay JSON', () => {
  it('survives a JSON round trip', () => {
    const after: JsonValue = mergeInstall(value(USER_HOOKS), planWithControl);
    expect(jsonEqual(after, nodeToValue(parseJson(JSON.stringify(after))))).toBe(true);
  });
});

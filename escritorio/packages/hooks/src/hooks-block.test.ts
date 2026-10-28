import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { HooksInstallError } from './errors.ts';
import {
  buildHooksPlan,
  CTL_MAX_WAIT_MS,
  CTL_TIMEOUT_SECONDS,
  OBSERVED_EVENTS,
  OBSERVE_TIMEOUT_SECONDS,
  renderHooksBlock,
  type HookPlanEntry,
} from './hooks-block.ts';
import type { JsonObject } from './json.ts';
import { matchOurs } from './ours.ts';

const SPECIAL_BIN_DIR =
  'C:\\Users\\Jo\u00e3o & Maria\\AppData\\Local\\Programs\\Escrit\u00f3rio\\resources\\hooks';

function cmd(handler: JsonObject): string {
  return handler.command as string;
}

function snapshot(name: string): unknown {
  return JSON.parse(
    readFileSync(join(import.meta.dirname, '..', 'fixtures', 'snapshots', name), 'utf8'),
  );
}

function handlersOf(plan: readonly HookPlanEntry[]): JsonObject[] {
  return plan.map((entry) => entry.handler);
}

describe('hooks block snapshot (SR-007, HK-12, HI-08)', () => {
  it('observation only, for a folder with spaces, accents and &', () => {
    const block = renderHooksBlock({ binDir: SPECIAL_BIN_DIR, controlEnabled: false });
    expect(JSON.parse(JSON.stringify(block))).toEqual(snapshot('hooks-block.observe-only.json'));
  });

  it('observation + control, for a folder with spaces, accents and &', () => {
    const block = renderHooksBlock({ binDir: SPECIAL_BIN_DIR, controlEnabled: true });
    expect(JSON.parse(JSON.stringify(block))).toEqual(snapshot('hooks-block.with-control.json'));
  });
});

describe('hooks block invariants', () => {
  const observeOnly = buildHooksPlan({ binDir: SPECIAL_BIN_DIR, controlEnabled: false });
  const withControl = buildHooksPlan({ binDir: SPECIAL_BIN_DIR, controlEnabled: true });

  it('observes the 13 expected events, in order', () => {
    expect(OBSERVED_EVENTS).toEqual([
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
    ]);
    expect(observeOnly.map((e) => e.event)).toEqual([...OBSERVED_EVENTS]);
  });

  it('is exec form with an absolute command, no shell and no if (SR-007, SR-009)', () => {
    for (const handler of handlersOf(withControl)) {
      expect(handler.type).toBe('command');
      expect(Array.isArray(handler.args)).toBe(true);
      expect(handler.command).toMatch(/^C:\\.*\\escritorio-hook(-ctl)?\.exe$/);
      expect('shell' in handler).toBe(false);
      expect('if' in handler).toBe(false);
      expect(handler.onFailure).toBe('continue');
      expect(typeof handler.timeout).toBe('number');
      expect(matchOurs(handler)).not.toBeNull();
    }
  });

  it('observation is async with timeout 10; control is sync with timeout 600 (REC-04)', () => {
    for (const entry of withControl) {
      const handler = entry.handler;
      if (cmd(handler).endsWith('escritorio-hook-ctl.exe')) {
        expect(handler.args).toEqual(['ctl', '--escritorio-hook=v1']);
        expect(handler.timeout).toBe(CTL_TIMEOUT_SECONDS);
        expect(CTL_TIMEOUT_SECONDS).toBe(600);
        expect('async' in handler).toBe(false);
      } else {
        expect(handler.args).toEqual(['observe', '--escritorio-hook=v1']);
        expect(handler.timeout).toBe(OBSERVE_TIMEOUT_SECONDS);
        expect(handler.async).toBe(true);
      }
    }
    expect(CTL_MAX_WAIT_MS).toBe(570_000);
  });

  it('puts the control hook only in PreToolUse, matcher "*" (SR-010)', () => {
    const controls = withControl.filter((e) => cmd(e.handler).endsWith('-ctl.exe'));
    expect(controls).toHaveLength(1);
    expect(controls[0]?.event).toBe('PreToolUse');
    expect(controls[0]?.matcher).toBe('*');
    const forbidden = withControl.filter(
      (e) => e.event === 'PermissionRequest' || e.event === 'PostToolUse',
    );
    expect(forbidden.some((e) => cmd(e.handler).endsWith('-ctl.exe'))).toBe(false);
  });

  it('without control there is no ctl entry at all and observation is intact', () => {
    expect(observeOnly.some((e) => cmd(e.handler).endsWith('-ctl.exe'))).toBe(false);
    expect(observeOnly).toHaveLength(OBSERVED_EVENTS.length);
    const observeOfControl = withControl.filter((e) => !cmd(e.handler).endsWith('-ctl.exe'));
    expect(JSON.parse(JSON.stringify(observeOfControl))).toEqual(
      JSON.parse(JSON.stringify(observeOnly)),
    );
  });

  it('matcher "*" on tool events only; omitted elsewhere (as the spike templates)', () => {
    for (const entry of observeOnly) {
      const isTool = [
        'PreToolUse',
        'PostToolUse',
        'PostToolUseFailure',
        'PermissionRequest',
      ].includes(entry.event);
      expect(entry.matcher).toBe(isTool ? '*' : undefined);
    }
  });

  it('writes the control hook before the observation hook inside PreToolUse (spike order)', () => {
    const block = renderHooksBlock({ binDir: SPECIAL_BIN_DIR, controlEnabled: true }) as {
      hooks: Record<string, { hooks: JsonObject[] }[]>;
    };
    const pre = block.hooks.PreToolUse;
    expect(pre).toHaveLength(1);
    expect(pre?.[0]?.hooks.map((h) => (h.args as string[])[0])).toEqual(['ctl', 'observe']);
  });

  it('rejects a relative or malformed binDir', () => {
    for (const binDir of ['hooks', '.\\hooks', 'C:hooks', 'C:\\bad"quote\\hooks', '']) {
      expect(() => buildHooksPlan({ binDir, controlEnabled: false })).toThrow(HooksInstallError);
    }
  });
});

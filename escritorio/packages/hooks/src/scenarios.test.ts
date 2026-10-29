import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { HooksInstallError } from './errors.ts';
import { buildHooksPlan } from './hooks-block.ts';
import { install, uninstall } from './installer.ts';
import { jsonEqual, nodeToValue, parseJson, type JsonObject } from './json.ts';
import { removeOurEntries } from './merge.ts';
import { collectOurEntries, matchOurs } from './ours.ts';
import {
  acceptedScenarios,
  FIXTURE_BIN_DIR,
  refusedScenarios,
  type AcceptedScenario,
} from './test-utils/scenarios.ts';
import { decode } from './test-utils/format.ts';
import { listNames, tickingClock, useTestEnv } from './test-utils/env.ts';

const env = useTestEnv();

function valueOf(bytes: Uint8Array): JsonObject {
  return nodeToValue(parseJson(decode(bytes))) as JsonObject;
}

/** Handlers of the user (not ours) of an event, flattened in order, with the matcher of their group. */
function userHandlers(groups: unknown): unknown[] {
  const out: unknown[] = [];
  for (const group of groups as { matcher?: string; hooks: unknown[] }[]) {
    for (const handler of group.hooks) {
      if (matchOurs(handler) === null) out.push({ matcher: group.matcher, handler });
    }
  }
  return out;
}

/** `FIXTURE_BIN_DIR` as it appears inside a JSON string. */
const FIXTURE_BIN_JSON = JSON.stringify(FIXTURE_BIN_DIR).slice(1, -1);

/**
 * Writes the scenario file. The "already installed" fixture was generated for a fixed folder: its paths are pointed
 * at this test's binDir, so the install runs the whole flow (manifest and hook configuration included) inside the
 * temporary folder and never writes to the fixed one.
 */
async function setup(scenario: { bytes: Uint8Array | null }): Promise<void> {
  if (scenario.bytes === null) return;
  const text = Buffer.from(scenario.bytes).toString('utf8');
  const bytes = text.includes(FIXTURE_BIN_JSON)
    ? Buffer.from(text.split(FIXTURE_BIN_JSON).join(JSON.stringify(env().binDir).slice(1, -1)))
    : scenario.bytes;
  await writeFile(env().settingsPath, bytes);
}

function opts(controlEnabled: boolean) {
  const e = env();
  return {
    settingsPath: e.settingsPath,
    backupDir: e.backupDir,
    binDir: e.binDir,
    dataDir: e.dataDir,
    hooksDir: e.hooksDir,
    appExePath: join(e.root, 'Escritorio.exe'),
    controlEnabled,
    now: tickingClock(),
  };
}

describe.each(acceptedScenarios())('accepted scenario $id: $name', (scenario: AcceptedScenario) => {
  it.each([false, true])(
    'installs (control %s), keeps the rest and the format, uninstalls',
    async (control) => {
      await setup(scenario);
      const e = env();
      const original = scenario.bytes === null ? null : await readFile(e.settingsPath);
      const isBlank = original === null || decode(original).trim() === '';

      const result = await install(opts(control));
      const afterBytes = await readFile(e.settingsPath);
      const after = valueOf(afterBytes);

      // Our entries are exactly the plan.
      const plan = buildHooksPlan({ binDir: e.binDir, controlEnabled: control });
      expect(collectOurEntries(after)).toHaveLength(plan.length);
      expect(result.status.dataDirsOk).toBe(true);

      // Everything else is what it was.
      const rest = removeOurEntries(after).settings;
      if (!isBlank) {
        expect(jsonEqual(rest, removeOurEntries(valueOf(original)).settings)).toBe(true);
      } else {
        expect(rest).toEqual({});
      }

      // Format is preserved.
      const text = decode(afterBytes);
      if (scenario.layout !== undefined) {
        const { eol, indent, bom, finalNewline } = scenario.layout;
        expect(afterBytes[0] === 0xef).toBe(bom);
        expect(text.endsWith('\n')).toBe(finalNewline);
        if (eol === '\r\n') expect(text.replace(/\r\n/g, '')).not.toContain('\n');
        else expect(text).not.toContain('\r');
        const firstIndented = /\n([ \t]+)"/.exec(text)?.[1];
        expect(firstIndented).toBe(indent);
      }

      // The user's hooks keep their order, before ours.
      if (!isBlank) {
        const beforeHooks = (valueOf(original).hooks ?? {}) as JsonObject;
        const afterHooks = after.hooks as JsonObject;
        for (const event of Object.keys(beforeHooks)) {
          expect(userHandlers(afterHooks[event])).toEqual(userHandlers(beforeHooks[event]));
        }
      }

      // Uninstall.
      const gone = await uninstall({
        settingsPath: e.settingsPath,
        backupDir: e.backupDir,
        now: tickingClock(),
      });
      expect(gone.removed).toBe(plan.length);
      const finalBytes = await readFile(e.settingsPath);
      expect(collectOurEntries(valueOf(finalBytes))).toHaveLength(0);
      if (scenario.afterUninstall === 'exact') {
        expect(Buffer.compare(finalBytes, original ?? Buffer.alloc(0))).toBe(0);
      } else if (scenario.afterUninstall === 'without-ours') {
        expect(
          jsonEqual(
            valueOf(finalBytes),
            removeOurEntries(valueOf(original ?? Buffer.alloc(0))).settings,
          ),
        ).toBe(true);
      } else {
        expect(valueOf(finalBytes)).toEqual({});
      }
    },
  );

  it('is idempotent: a second install changes nothing and makes no backup', async () => {
    await setup(scenario);
    const e = env();
    await install(opts(false));
    const first = await readFile(e.settingsPath);
    const backups = await listNames(e.backupDir);
    const again = await install(opts(false));
    expect(again.changed).toBe(false);
    expect(again.backupPath).toBeNull();
    expect(Buffer.compare(await readFile(e.settingsPath), first)).toBe(0);
    expect(await listNames(e.backupDir)).toEqual(backups);
  });
});

describe('scenario details', () => {
  it('backs up every pre-existing file, including an empty one, and none for a new file', async () => {
    const e = env();
    const created = await install(opts(false));
    expect(created.backupPath).toBeNull();
    await writeFile(e.settingsPath, '');
    const blank = await install(opts(true));
    expect(blank.backupPath).not.toBeNull();
    expect((await readFile(blank.backupPath ?? '')).length).toBe(0);
  });

  it('only registers the control hook in PreToolUse in every accepted scenario (SR-010)', async () => {
    for (const scenario of acceptedScenarios().filter((s) => s.name !== 'ja instalado')) {
      await setup(scenario);
      await install(opts(true));
      const hooks = valueOf(await readFile(env().settingsPath)).hooks as JsonObject;
      const http: string[] = [];
      const ctl: string[] = [];
      for (const [event, groups] of Object.entries(hooks)) {
        for (const entry of collectOurEntries({
          hooks: { [event]: groups },
        })) {
          if (entry.match.kind === 'ctl') ctl.push(event);
          if (entry.handler.type === 'http') http.push(event);
        }
      }
      expect(ctl).toEqual(['PreToolUse']);
      expect(http).toEqual([]);
      await uninstall({ settingsPath: env().settingsPath, backupDir: env().backupDir });
    }
  });

  it('reproduces the old-product removal: no http entry and no v0 marker remain', async () => {
    const scenario = acceptedScenarios().find((s) => s.id === 7);
    if (scenario === undefined) throw new Error('scenario 7 missing');
    await setup(scenario);
    await install(opts(false));
    const text = decode(await readFile(env().settingsPath));
    expect(text).not.toContain('X-Escritorio-Hook');
    expect(text).not.toContain('escritorio-hook=v0');
    // The user's allowlist entry is not ours to remove (SR-020).
    expect(text).toContain('allowedHttpHookUrls');
  });
});

describe.each(refusedScenarios())('refused scenario $id: $name', (scenario) => {
  it('refuses install and uninstall with the path in the message and writes nothing', async () => {
    const e = env();
    await writeFile(e.settingsPath, scenario.bytes);
    for (const run of [
      () => install(opts(false)),
      () => uninstall({ settingsPath: e.settingsPath, backupDir: e.backupDir }),
    ]) {
      await expect(run()).rejects.toMatchObject({ code: scenario.code, path: e.settingsPath });
      await run().catch((error: unknown) => {
        expect(error).toBeInstanceOf(HooksInstallError);
        expect((error as Error).message).toContain(e.settingsPath);
      });
    }
    expect(Buffer.compare(await readFile(e.settingsPath), scenario.bytes)).toBe(0);
    expect(await listNames(e.backupDir)).toEqual([]);
    expect(await listNames(e.settingsDir)).toEqual(['settings.json']);
  });
});

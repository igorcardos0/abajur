// USO-12 (asked by the techlead for USO-01): "start after an update". An update of the app removes the
// `escritorio-hook.json` next to the hook executables; the next start must write it again (reconcile, before the IPC
// answers) so the hooks of the Claude Code sessions keep reporting, without touching the user's `settings.json`.
// The REAL composition (`startRuntime`, real `createHooksConfig`, ingestor in worker mode), the REAL pinned hook
// executables in a temporary `binDir` with a generated manifest, the real `escritorio-hook.exe observe` with a
// temporary USERPROFILE and LOCALAPPDATA (windowsHide). Nothing outside the temporary root is read or written.
//
// The reconcile of the front USO-01.1 is required (the lead removed the skip guard once both fronts were in: a missing
// reconcile must fail this test, never skip it).
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { IPC_CONTRACT, resultSchema } from '@escritorio/contracts';
import { createManifest } from '@escritorio/hooks';

import {
  pinnedHookBinDir,
  removeDir,
  sessionId,
  tempDir,
  toolPayload,
  until,
} from '../../ingest/test-support.ts';
import { startHarness, type Harness } from './harness.ts';

const EXES = ['escritorio-hook.exe', 'escritorio-hook-ctl.exe'] as const;
const HOOK_CONFIG_FILE = 'escritorio-hook.json';

const dirs: string[] = [];
const harnesses: Harness[] = [];
afterEach(async () => {
  for (const h of harnesses.splice(0)) await h.stop();
  for (const d of dirs.splice(0)) removeDir(d);
});

function sha256(file: string): string {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function sameFolder(a: string, b: string): boolean {
  return path.win32.normalize(a).toLowerCase() === path.win32.normalize(b).toLowerCase();
}

/** `escritorio-hook.exe observe --escritorio-hook=v1` from `binDir`, payload on stdin, temporary profile folders. */
function runObserve(
  exe: string,
  env: { userProfile: string; localAppData: string; projectDir: string },
  payload: unknown,
): Promise<{ code: number | null; stdout: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, ['observe', '--escritorio-hook=v1'], {
      env: {
        SystemRoot: process.env.SystemRoot ?? 'C:\\Windows',
        USERPROFILE: env.userProfile,
        LOCALAPPDATA: env.localAppData,
        CLAUDE_PROJECT_DIR: env.projectDir,
      },
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    let stdout = 0;
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.length;
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      resolve({ code, stdout });
    });
    child.stdin.end(Buffer.from(JSON.stringify(payload)));
  });
}

describe('USO-12: the start after an update writes escritorio-hook.json again (reconcile)', () => {
  it('install -> config points at <hooksDir>; config removed; new start -> rewritten, hook event arrives, settings.json intact', async () => {
    const root = tempDir('uso12');
    dirs.push(root);
    // binDir with the pinned executables and a manifest generated for them (what the installer ships).
    const binDir = path.join(root, 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    for (const exe of EXES)
      fs.copyFileSync(path.join(pinnedHookBinDir(), exe), path.join(binDir, exe));
    await createManifest({ binDir, version: '0.0.0-uso12' });
    const appExe = path.join(root, 'app', 'Escritorio.exe');
    fs.mkdirSync(path.dirname(appExe), { recursive: true });
    fs.writeFileSync(appExe, 'app');
    const projectDir = path.join(root, 'proj');
    fs.mkdirSync(projectDir);
    const hooks = {
      settingsPath: path.join(root, 'claude', 'settings.json'),
      binDir,
      appExePath: appExe,
    };

    // 1. First start: install the hooks through the IPC, the harness dialog answers "Instalar" (button 0).
    const first = await startHarness({ root, overrides: { hooks } });
    harnesses.push(first);
    const installed = await first.invoke('installHooks');
    expect(installed).toMatchObject({ ok: true, data: { outcome: 'installed' } });
    const configFile = path.join(binDir, HOOK_CONFIG_FILE);
    const config = JSON.parse(fs.readFileSync(configFile, 'utf8')) as {
      spool_dir?: string;
      key_file?: string;
    };
    expect(sameFolder(config.spool_dir ?? '', path.join(first.hooksDir, 'spool'))).toBe(true);
    expect(sameFolder(config.key_file ?? '', path.join(first.hooksDir, 'control', 'ctl.key'))).toBe(
      true,
    );
    const settingsHash = sha256(hooks.settingsPath);

    // 2. The app is updated: the runtime stops and the update removes escritorio-hook.json.
    await first.stop();
    harnesses.splice(harnesses.indexOf(first), 1);
    fs.rmSync(configFile);

    // 3. New start over the same folders: reconcile writes the config again before the IPC answers.
    const second = await startHarness({ root, overrides: { hooks } });
    harnesses.push(second);
    expect(second.logs).toContain('hooks:reconcile:rewritten');
    expect(fs.existsSync(configFile)).toBe(true);
    expect(sha256(hooks.settingsPath)).toBe(settingsHash);
    const status = await second.invoke('getHooksStatus');
    expect(resultSchema(IPC_CONTRACT.getHooksStatus.output).safeParse(status).success).toBe(true);

    // 4. A hook run (as Claude Code would start it) writes to <hooksDir>\spool and the event reaches the IPC.
    const session = sessionId(12);
    const run = await runObserve(
      path.join(binDir, 'escritorio-hook.exe'),
      { userProfile: path.join(root, 'profile'), localAppData: second.localAppData, projectDir },
      toolPayload(session, 1),
    );
    expect(run).toEqual({ code: 0, stdout: 0 });
    const day = new Date().toISOString().slice(0, 10);
    expect(fs.existsSync(path.join(second.hooksDir, 'spool', day, `${session}.jsonl`))).toBe(true);
    await until(async () => {
      const page = (await second.invoke('getSessionTimeline', { sessionId: session })) as {
        ok: boolean;
        data?: { items: unknown[] };
      };
      return page.ok && (page.data?.items.length ?? 0) === 1;
    }, 20_000);
    // Nothing was written to the old spool, and settings.json is still the one of step 1.
    expect(fs.existsSync(path.join(second.dataDir, 'spool', day, `${session}.jsonl`))).toBe(false);
    expect(sha256(hooks.settingsPath)).toBe(settingsHash);
  }, 120_000);
});

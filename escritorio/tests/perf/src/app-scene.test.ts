import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  churnIntervalMs,
  sceneLineCount,
  SEATED_LEAD_MS,
  sessionUrl,
  startChurn,
  writeScene,
} from './app-scene.ts';
import {
  assertSandboxEnv,
  createSandbox,
  removeSandbox,
  SandboxViolation,
  type Sandbox,
} from './sandbox.ts';
import { buildAppEnv } from './launch.ts';

const created: Sandbox[] = [];
afterEach(async () => {
  for (const sandbox of created.splice(0)) await removeSandbox(sandbox);
});
function fresh(): Sandbox {
  const sandbox = createSandbox();
  created.push(sandbox);
  return sandbox;
}

function readSpool(file: string): Record<string, unknown>[] {
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe('churnIntervalMs', () => {
  it('is 500 ms between swaps at 4 events/s (a swap is two events)', () => {
    expect(churnIntervalMs(4)).toBe(500);
    expect(churnIntervalMs(2)).toBe(1000);
    expect(churnIntervalMs(20)).toBe(100);
  });

  it('is undefined (no churn) for zero, negative or not-a-number rates', () => {
    expect(churnIntervalMs(0)).toBeUndefined();
    expect(churnIntervalMs(-1)).toBeUndefined();
    expect(churnIntervalMs(Number.NaN)).toBeUndefined();
  });
});

describe('sceneLineCount', () => {
  it('matches the lines the generator really writes', async () => {
    const sandbox = fresh();
    for (const agents of [1, 9, 33]) {
      const written = await writeScene(sandbox, { agents, arrival: 'seated' });
      expect(written.lines).toBe(sceneLineCount(agents));
    }
  });
});

describe('sessionUrl', () => {
  it('is the session route of the app origin with the id in the query string', () => {
    expect(sessionUrl('abc-12345678')).toBe('app://escritorio/sessao/?id=abc-12345678');
  });

  it('escapes what is not a plain id', () => {
    expect(sessionUrl('a b&c')).toBe('app://escritorio/sessao/?id=a+b%26c');
  });
});

describe('writeScene', () => {
  it('writes the whole scene into <spool>/<day>/<session>.jsonl of the sandbox, and only there', async () => {
    const sandbox = fresh();
    const now = Date.parse('2026-10-28T15:00:00.000Z');
    const written = await writeScene(sandbox, {
      agents: 33,
      arrival: 'seated',
      nowMs: now,
      seed: 3,
    });
    expect(written.spoolFile.startsWith(sandbox.spoolDir)).toBe(true);
    expect(path.basename(written.spoolFile)).toBe(`${written.scene.sessionId}.jsonl`);
    expect(readdirSync(sandbox.spoolDir)).toHaveLength(1);
    expect(readSpool(written.spoolFile)).toHaveLength(written.lines);
  });

  it('seated: every line is older than the arrival lead, so nobody is still walking in when the app boots', async () => {
    const sandbox = fresh();
    const now = Date.parse('2026-10-28T15:00:00.000Z');
    const written = await writeScene(sandbox, { agents: 33, arrival: 'seated', nowMs: now });
    const last = written.scene.initialLines.at(-1);
    expect(now - Date.parse(last?.spool_ts ?? '')).toBeGreaterThanOrEqual(SEATED_LEAD_MS);
  });

  it('live: the lines start at "now" and run forward', async () => {
    const sandbox = fresh();
    const now = Date.parse('2026-10-28T15:00:00.000Z');
    const written = await writeScene(sandbox, { agents: 9, arrival: 'live', nowMs: now });
    expect(written.scene.initialLines[0]?.spool_ts).toBe(new Date(now).toISOString());
  });

  it('keeps the transcript paths inside the claude config folder of the sandbox', async () => {
    const sandbox = fresh();
    const written = await writeScene(sandbox, { agents: 3, arrival: 'seated' });
    for (const line of readSpool(written.spoolFile)) {
      const payload = line.payload as { transcript_path: string };
      expect(payload.transcript_path.startsWith(sandbox.claudeConfigDir)).toBe(true);
    }
  });
});

describe('startChurn', () => {
  it('appends swap pairs to the same spool file until stopped, and reports the swaps', async () => {
    const sandbox = fresh();
    const written = await writeScene(sandbox, { agents: 5, arrival: 'seated' });
    const before = readSpool(written.spoolFile).length;
    const runner = startChurn(written, 200); // a swap every 10 ms
    await new Promise<void>((resolve) => setTimeout(resolve, 150));
    const swaps = await runner.stop();
    const after = readSpool(written.spoolFile).length;
    expect(swaps).toBeGreaterThan(2);
    expect(after - before).toBe(swaps * 2);
  });

  it('writes nothing at rate 0, and stop() is safe to call twice', async () => {
    const sandbox = fresh();
    const written = await writeScene(sandbox, { agents: 3, arrival: 'seated' });
    const before = readSpool(written.spoolFile).length;
    const runner = startChurn(written, 0);
    expect(await runner.stop()).toBe(0);
    expect(await runner.stop()).toBe(0);
    expect(readSpool(written.spoolFile)).toHaveLength(before);
  });

  it('stamps the lines with the clock it was given', async () => {
    const sandbox = fresh();
    const written = await writeScene(sandbox, { agents: 3, arrival: 'seated' });
    const before = readSpool(written.spoolFile).length;
    const runner = startChurn(written, 200, () => Date.parse('2030-01-01T00:00:00.000Z'));
    await new Promise<void>((resolve) => setTimeout(resolve, 60));
    await runner.stop();
    const added = readSpool(written.spoolFile).slice(before);
    expect(added.length).toBeGreaterThan(0);
    expect(added[0]?.spool_ts).toBe('2030-01-01T00:00:00.000Z');
  });
});

describe('buildAppEnv', () => {
  const base = {
    PATH: 'C:\\Windows',
    ELECTRON_RUN_AS_NODE: '1',
    ESCRITORIO_RENDERER_URL: 'http://127.0.0.1:3417',
    ESCRITORIO_TEST_HIDE_WINDOW: '1',
    ESCRITORIO_PERF: '1',
    LOCALAPPDATA: 'C:\\Users\\someone\\AppData\\Local',
  };

  it('drops the variables that change what the app is and points everything at the sandbox', () => {
    const sandbox = fresh();
    const env = buildAppEnv(base, sandbox, { hidden: false, perfHook: false });
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(env.ESCRITORIO_RENDERER_URL).toBeUndefined();
    expect(env.PATH).toBe('C:\\Windows');
    expect(env.LOCALAPPDATA).toBe(sandbox.localAppData);
    expect(() => {
      assertSandboxEnv(env, sandbox.root);
    }).not.toThrow();
  });

  it('hidden: sets the hide switch; visible: removes it even when the caller had it set', () => {
    const sandbox = fresh();
    expect(
      buildAppEnv(base, sandbox, { hidden: true, perfHook: false }).ESCRITORIO_TEST_HIDE_WINDOW,
    ).toBe('1');
    expect(
      buildAppEnv(base, sandbox, { hidden: false, perfHook: false }).ESCRITORIO_TEST_HIDE_WINDOW,
    ).toBeUndefined();
  });

  it('perf hook: ESCRITORIO_PERF=1 exactly when asked', () => {
    const sandbox = fresh();
    expect(buildAppEnv(base, sandbox, { hidden: true, perfHook: true }).ESCRITORIO_PERF).toBe('1');
    expect(
      buildAppEnv(base, sandbox, { hidden: true, perfHook: false }).ESCRITORIO_PERF,
    ).toBeUndefined();
  });

  it('an extra variable cannot take the app out of the sandbox: the guard rejects the final environment', () => {
    const sandbox = fresh();
    const env = buildAppEnv(base, sandbox, {
      hidden: true,
      perfHook: false,
      env: { CLAUDE_CONFIG_DIR: 'C:\\Users\\someone\\.claude' },
    });
    expect(() => {
      assertSandboxEnv(env, sandbox.root);
    }).toThrow(SandboxViolation);
  });
});

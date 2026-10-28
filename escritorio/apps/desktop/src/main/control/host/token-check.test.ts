// Own-token check of the control utilityProcess (O2-BE-03d.2, SEC-008). Real reads: this Node process (Medium or High,
// no AppContainer) passes, also with the utility's minimal environment, and a REAL Low-integrity Node process of the
// same user is refused. Injected checkers cover Low / AppContainer / query error: the gate posts
// `status failed token_refused` (valid on the port schema), exits with EXIT_TOKEN_REFUSED and never starts the host,
// so the pipe never listens.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { CONTROL_ENV_ALLOWLIST, minimalEnv } from '../api/electron-transport.ts';
import { runAtLowIntegrity } from '../key/low-integrity-runner.ts';
import { startPipeServer, type PipeServer } from '../server/pipe-server.ts';
import { uniqueTestPipeName } from '../testing/hook-ctl.ts';
import { EXIT_TOKEN_REFUSED, HostStatusSchema, NO_RESTART_EXIT_CODES } from './port-protocol.ts';
import {
  MEDIUM_INTEGRITY_RID,
  checkOwnToken,
  evaluateToken,
  parseTokenOutput,
  readOwnToken,
  runTokenGate,
  type TokenCheckResult,
} from './token-check.ts';

const ICACLS = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'icacls.exe');

const dirs: string[] = [];
const servers: PipeServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function listPipes(): string[] {
  return fs.readdirSync('\\\\.\\pipe\\');
}

describe('evaluateToken / parseTokenOutput', () => {
  it.each([
    [{ integrityRid: 0x2000, appContainer: false }, true],
    [{ integrityRid: 0x2100, appContainer: false }, true],
    [{ integrityRid: 0x3000, appContainer: false }, true],
    [{ integrityRid: 0x4000, appContainer: false }, true],
    [{ integrityRid: 0x1000, appContainer: false }, 'integrity_low'],
    [{ integrityRid: 0, appContainer: false }, 'integrity_low'],
    [{ integrityRid: 0x2000, appContainer: true }, 'app_container'],
    [{ integrityRid: 0x1000, appContainer: true }, 'app_container'],
    [{ integrityRid: -1, appContainer: false }, 'query_failed'],
  ])('%j → %s', (facts, expected) => {
    const r = evaluateToken(facts);
    if (expected === true) expect(r).toEqual({ ok: true, facts });
    else expect(r).toEqual({ ok: false, code: expected });
  });

  it('parses only the exact script output', () => {
    expect(parseTokenOutput('ok:2000:0\r\n')).toEqual({
      integrityRid: MEDIUM_INTEGRITY_RID,
      appContainer: false,
    });
    expect(parseTokenOutput('ok:1000:1')).toEqual({ integrityRid: 0x1000, appContainer: true });
    for (const bad of [
      '',
      'err:open_process',
      'ok:2000',
      'ok:zz:0',
      'ok:2000:2',
      'ok:123456789:0',
      'x ok:2000:0',
    ]) {
      expect(parseTokenOutput(bad)).toBeNull();
    }
  });
});

describe('readOwnToken against the real token', { timeout: 60_000 }, () => {
  it('this test process: Medium or above, no AppContainer → ok', async () => {
    const r = await checkOwnToken();
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.facts.integrityRid).toBeGreaterThanOrEqual(MEDIUM_INTEGRITY_RID);
      expect(r.facts.appContainer).toBe(false);
    }
  });

  it('works with the minimal environment the main gives the utility process', async () => {
    const env = minimalEnv(process.env);
    expect(
      Object.keys(env).every((k) => (CONTROL_ENV_ALLOWLIST as readonly string[]).includes(k)),
    ).toBe(true);
    const t0 = performance.now();
    const facts = await readOwnToken({ env });
    const ms = performance.now() - t0;
    expect(facts?.appContainer).toBe(false);
    expect(facts?.integrityRid).toBeGreaterThanOrEqual(MEDIUM_INTEGRITY_RID);
    // Startup budget (RNF, O2-BE-03d): reported, with slack for a loaded machine.
    expect(ms).toBeLessThan(15_000);
  });

  it('a pid that is not ours / no SystemRoot → null (the gate refuses: query_failed)', async () => {
    expect(await readOwnToken({ pid: 0 })).toBeNull();
    expect(await readOwnToken({ systemRoot: 'relative' })).toBeNull();
    expect(await checkOwnToken({ systemRoot: path.join(os.tmpdir(), 'nowhere') })).toEqual({
      ok: false,
      code: 'query_failed',
    });
  });

  it('a REAL Low-integrity Node process of the same user is refused (integrity_low)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-lowtok-'));
    dirs.push(dir);
    // A TEMP the Low process can write (Add-Type compiles there); our %TEMP% is Medium (NO_WRITE_UP).
    const lowTemp = path.join(dir, 'lowtemp');
    fs.mkdirSync(lowTemp);
    await new Promise<void>((resolve, reject) => {
      execFile(
        ICACLS,
        [lowTemp, '/setintegritylevel', '(OI)(CI)L'],
        { windowsHide: true, timeout: 20_000 },
        (e) => {
          if (e) reject(new Error('icacls failed'));
          else resolve();
        },
      );
    });
    const probe = path.join(dir, 'probe.mjs');
    const moduleUrl = pathToFileURL(path.join(import.meta.dirname, 'token-check.ts')).href;
    fs.writeFileSync(
      probe,
      `const m = await import(${JSON.stringify(moduleUrl)});\n` +
        `const r = await m.checkOwnToken();\n` +
        `process.exit(r.ok ? 10 : { integrity_low: 11, app_container: 12, query_failed: 13 }[r.code]);\n`,
    );
    const node = process.execPath;
    const r = await runAtLowIntegrity(node, `"${node}" "${probe}"`, {
      env: { TEMP: lowTemp, TMP: lowTemp },
    });
    expect(r).toEqual({ exitCode: 11 });
    // Without a writable TEMP the query itself fails at Low: still refused (fail closed).
    const r2 = await runAtLowIntegrity(node, `"${node}" "${probe}"`);
    expect(r2).toEqual({ exitCode: 13 });
  });
});

describe('runTokenGate', () => {
  function gate(check: () => Promise<TokenCheckResult>) {
    const posted: unknown[] = [];
    const exits: number[] = [];
    let started = 0;
    const timer: { fn: (() => void) | null } = { fn: null };
    const done = runTokenGate({
      check,
      post: (m) => posted.push(m),
      exit: (c) => exits.push(c),
      start: () => {
        started += 1;
      },
      setTimer: (fn) => {
        timer.fn = fn;
      },
    });
    return {
      done,
      posted,
      exits,
      started: () => started,
      fireTimer: () => {
        timer.fn?.();
      },
    };
  }

  it.each([
    ['Low integrity', { ok: false, code: 'integrity_low' } as const],
    ['AppContainer', { ok: false, code: 'app_container' } as const],
    ['query error', { ok: false, code: 'query_failed' } as const],
  ])(
    '%s → status failed token_refused, then exit EXIT_TOKEN_REFUSED, host never started',
    async (_n, result) => {
      const g = gate(() => Promise.resolve(result));
      expect(await g.done).toEqual(result);
      expect(g.posted).toEqual([{ type: 'status', server: 'failed', code: 'token_refused' }]);
      expect(HostStatusSchema.safeParse(g.posted[0]).success).toBe(true);
      // The status goes first; the exit comes after the delay (so the port can deliver it).
      expect(g.exits).toEqual([]);
      g.fireTimer();
      expect(g.exits).toEqual([EXIT_TOKEN_REFUSED]);
      expect(NO_RESTART_EXIT_CODES.has(EXIT_TOKEN_REFUSED)).toBe(true);
      expect(g.started()).toBe(0);
    },
  );

  it('a checker that throws is a failed query (refused)', async () => {
    const g = gate(() => Promise.reject(new Error('PowerShell exploded')));
    expect(await g.done).toEqual({ ok: false, code: 'query_failed' });
    g.fireTimer();
    expect(g.exits).toEqual([EXIT_TOKEN_REFUSED]);
    expect(g.started()).toBe(0);
  });

  it('Medium token → the host starts; nothing posted, no exit', async () => {
    const g = gate(() =>
      Promise.resolve({ ok: true, facts: { integrityRid: 0x2000, appContainer: false } }),
    );
    await g.done;
    expect(g.started()).toBe(1);
    expect(g.posted).toEqual([]);
    g.fireTimer();
    expect(g.exits).toEqual([]);
  });

  it('refused → the pipe never listens; accepted → it does (real pipe server as the "host")', async () => {
    const refusedName = uniqueTestPipeName();
    const acceptedName = uniqueTestPipeName();
    const start = (pipeName: string) => () => {
      void startPipeServer({ pipeName, key: new Uint8Array(32), onCall: () => undefined }).then(
        (s) => {
          servers.push(s);
        },
      );
    };
    const exits: number[] = [];
    await runTokenGate({
      check: () => Promise.resolve({ ok: false, code: 'integrity_low' }),
      post: () => undefined,
      exit: (c) => exits.push(c),
      start: start(refusedName),
      exitDelayMs: 0,
    });
    await runTokenGate({
      check: checkOwnToken,
      post: () => undefined,
      exit: (c) => exits.push(c),
      start: start(acceptedName),
    });
    for (let i = 0; i < 100 && servers.length < 1; i++) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 50));
    const pipes = listPipes();
    expect(pipes).toContain(acceptedName.slice('\\\\.\\pipe\\'.length));
    expect(pipes).not.toContain(refusedName.slice('\\\\.\\pipe\\'.length));
    expect(exits).toEqual([EXIT_TOKEN_REFUSED]);
  }, 60_000);
});

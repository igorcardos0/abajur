import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import {
  ancestorPids,
  assembleEnvelope,
  fileFact,
  findBlockers,
  parseProcessList,
  resultPath,
  stampName,
  writeResult,
  type ProcessInfo,
} from './results.ts';
import { stampRealSettings } from './sandbox.ts';

const workDir = mkdtempSync(path.join(tmpdir(), 'perf-results-'));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const proc = (name: string, pid: number, parentPid = 0, commandLine = ''): ProcessInfo => ({
  name,
  pid,
  parentPid,
  commandLine,
});

describe('findBlockers', () => {
  it('flags another Electron, a compiler and a test runner', () => {
    const list = [
      proc('electron.exe', 10),
      proc('cargo.exe', 11),
      proc('node.exe', 12, 0, 'node C:\\x\\node_modules\\vitest\\vitest.mjs run'),
      proc('node.exe', 13, 0, 'node C:\\x\\playwright\\cli.js test'),
      proc('node.exe', 14, 0, 'node C:\\x\\next\\dist\\bin\\next dev'),
    ];
    expect(findBlockers(list, new Set()).map((b) => b.pid)).toEqual([10, 11, 12, 13, 14]);
  });

  it('ignores harmless processes and plain node servers', () => {
    const list = [
      proc('chrome.exe', 20),
      proc('node.exe', 21, 0, 'node server.js'),
      proc('Code.exe', 22),
    ];
    expect(findBlockers(list, new Set())).toEqual([]);
  });

  it('ignores the process itself and its ancestors', () => {
    const list = [
      proc('node.exe', 100, 0, 'node pnpm.cjs --filter @escritorio/perf bench:replay'),
      proc('node.exe', 101, 100, 'node measure.ts'),
    ];
    expect(findBlockers(list, new Set([100, 101]))).toEqual([]);
    expect(findBlockers(list, new Set([101])).map((b) => b.pid)).toEqual([100]);
  });
});

describe('ancestorPids', () => {
  it('walks up to the root and stops on a cycle', () => {
    const list = [proc('a', 1, 0), proc('b', 2, 1), proc('c', 3, 2), proc('loop', 9, 9)];
    expect([...ancestorPids(list, 3)].sort()).toEqual([0, 1, 2, 3]);
    expect([...ancestorPids(list, 9)]).toEqual([9]);
  });
});

describe('parseProcessList', () => {
  it('reads an array and a single object, tolerating a null command line', () => {
    const many = JSON.stringify([
      { Name: 'electron.exe', ProcessId: 5, ParentProcessId: 1, CommandLine: null },
      { Name: 'node.exe', ProcessId: 6, ParentProcessId: 5, CommandLine: 'node a.js' },
    ]);
    expect(parseProcessList(many)).toEqual([
      { name: 'electron.exe', pid: 5, parentPid: 1, commandLine: '' },
      { name: 'node.exe', pid: 6, parentPid: 5, commandLine: 'node a.js' },
    ]);
    expect(parseProcessList(JSON.stringify({ Name: 'x.exe', ProcessId: 1 }))).toHaveLength(1);
    expect(parseProcessList('')).toEqual([]);
  });
});

describe('fileFact', () => {
  it('records size, mtime and SHA-256 of a file, and "absent" for a missing one', () => {
    const file = path.join(workDir, 'build.mjs');
    writeFileSync(file, 'abc');
    const fact = fileFact(file, workDir);
    expect(fact).toMatchObject({ path: 'build.mjs', exists: true, bytes: 3 });
    expect(fact.sha256).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(fact.mtime).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(fileFact(path.join(workDir, 'nope'), workDir)).toMatchObject({
      exists: false,
      sha256: null,
    });
  });
});

describe('resultPath', () => {
  it('puts a smoke run in results/smoke and a real run in results', () => {
    const stamp = '2026-10-28T12-00-00-000Z';
    expect(resultPath('R', 'RNF-02', 'latency', false, stamp).replaceAll('\\', '/')).toBe(
      'R/rnf-02-latency-2026-10-28T12-00-00-000Z.json',
    );
    expect(resultPath('R', 'RNF-02', 'latency', true, stamp).replaceAll('\\', '/')).toBe(
      'R/smoke/rnf-02-latency-2026-10-28T12-00-00-000Z.json',
    );
  });

  it('stampName has no character a file name cannot hold', () => {
    expect(stampName(new Date('2026-10-28T12:34:56.789Z'))).toBe('2026-10-28T12-34-56-789Z');
  });
});

describe('assembleEnvelope / writeResult', () => {
  const base = {
    rnf: 'RNF-03',
    scenario: 'integrity',
    command: 'pnpm test',
    startedAt: '2026-10-28T12:00:00.000Z',
    realSettingsBefore: stampRealSettings(),
    preflight: null,
    data: { x: 1 },
  } as const;

  it('turns every smoke run into NAO_VERIFICADO with the reason, whatever the scenario said', () => {
    const envelope = assembleEnvelope({ ...base, smoke: true, verdict: 'ATENDIDO', reasons: [] });
    expect(envelope.verdict).toBe('NAO_VERIFICADO');
    expect(envelope.smoke).toBe(true);
    expect(envelope.reasons[0]).toMatch(/smoke run/);
  });

  it('keeps the verdict of a real run when the real settings.json is untouched', () => {
    const envelope = assembleEnvelope({ ...base, smoke: false, verdict: 'ATENDIDO', reasons: [] });
    expect(envelope.verdict).toBe('ATENDIDO');
    expect(envelope.realSettings.unchanged).toBe(true);
  });

  it('refuses to vouch for a run during which the real settings.json changed', () => {
    const tampered = { ...stampRealSettings(), size: stampRealSettings().size + 1 };
    const envelope = assembleEnvelope({
      ...base,
      smoke: false,
      realSettingsBefore: tampered,
      verdict: 'ATENDIDO',
      reasons: [],
    });
    expect(envelope.realSettings.unchanged).toBe(false);
    expect(envelope.verdict).toBe('NAO_VERIFICADO');
    expect(envelope.reasons.join(' ')).toMatch(/CHANGED/);
  });

  it('writes a smoke result under smoke/ and a real one beside it', async () => {
    const smoke = await writeResult(
      assembleEnvelope({ ...base, smoke: true, verdict: 'ATENDIDO', reasons: [] }),
      workDir,
    );
    const real = await writeResult(
      assembleEnvelope({ ...base, smoke: false, verdict: 'ATENDIDO', reasons: [] }),
      workDir,
    );
    expect(path.dirname(smoke)).toBe(path.join(workDir, 'smoke'));
    expect(path.dirname(real)).toBe(workDir);
    const parsed = JSON.parse(readFileSync(smoke, 'utf8')) as { smoke: boolean; verdict: string };
    expect(parsed.smoke).toBe(true);
    expect(parsed.verdict).toBe('NAO_VERIFICADO');
  });
});

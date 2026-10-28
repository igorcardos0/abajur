import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { loadResults, screenshotOf } from './report.ts';
import { buildRows, isFromWindow, newest, type Json, type LoadedFile } from './report-data.ts';
import { renderReport } from './report-render.ts';
import { selectItems } from './run-window.ts';
import { parseBenchFile } from './measure-hooks.ts';
import { collectBuildFacts, machineFacts, scrubPaths } from './results.ts';
import { pendingItems, WINDOW_PLAN, windowMinutes } from './window-plan.ts';

const workDir = mkdtempSync(path.join(tmpdir(), 'perf-report-'));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const file = (name: string, json: Json): LoadedFile => ({ name, json });

/** An RNF-04 run of the app as measure-fps writes it. */
function fpsRun(agents: number, overrides: Json = {}): Json {
  return {
    target: 'app',
    scene: { agentCount: agents, viewport: { width: 1920, height: 1080 } },
    exitCode: 0,
    provesM6: true,
    measurement: {
      trace: { summary: { fps: { p50: 144, p5: 138 }, frameMs: { p95: 7.3, p99: 8.1 } } },
    },
    rnf04: { strictPass: true, frameBudgetMs: 16 },
    conditions: { onBatteryPower: false },
    environment: {
      display: { width: 1920, height: 1080, refreshHz: 144 },
      gpu: { activeDevice: 'Intel UHD', hardwareAccelerated: true },
    },
    sceneSetup: { screenshot: 'results/fps-app-33agents-x.png' },
    ...overrides,
  };
}

const STAMP = '2026-10-28T15-00-00-000Z';

describe('window plan', () => {
  it('has unique ids and every pending item names a script, a command and a limit', () => {
    const ids = WINDOW_PLAN.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const item of WINDOW_PLAN) {
      expect(item.command.startsWith('pnpm --filter @escritorio/perf ')).toBe(true);
      expect(item.limit.length).toBeGreaterThan(5);
      expect(item.resultPrefixes.length).toBeGreaterThan(0);
    }
  });

  it('keeps every frame-rate, latency, CPU and throughput measurement for the window and only the integrity count runnable now', () => {
    expect(WINDOW_PLAN.filter((item) => item.runnableNow).map((item) => item.id)).toEqual([
      'rnf03',
    ]);
    expect(pendingItems().map((item) => item.id)).toEqual([
      'self-test',
      'rnf04-33',
      'rnf04-9',
      'rnf01',
      'rnf02',
      'rnf06',
      'rnf0507',
      'self-test-after',
    ]);
  });

  it('asks for a visible window and a GPU for every frame-rate item', () => {
    for (const item of WINDOW_PLAN.filter((entry) => entry.script === 'measure-fps.ts')) {
      expect(item.needs).toContain('visible-window');
      expect(item.needs).toContain('gpu');
    }
  });

  it('runs three RNF-04 launches of 33 agents, as the gate asks', () => {
    const item = WINDOW_PLAN.find((entry) => entry.id === 'rnf04-33');
    expect(item?.args).toEqual(['--app', '--agents', '33', '--repeat', '3']);
  });

  it('adds up the window time', () => {
    expect(windowMinutes()).toBe(pendingItems().reduce((sum, item) => sum + item.minutes, 0));
  });
});

describe('selectItems', () => {
  it('defaults to the pending items in plan order', () => {
    expect(selectItems(WINDOW_PLAN, [], []).map((item) => item.id)).toEqual(
      pendingItems().map((item) => item.id),
    );
  });

  it('honours --only and --skip, and rejects an unknown id', () => {
    expect(selectItems(WINDOW_PLAN, ['rnf06', 'rnf02'], []).map((item) => item.id)).toEqual([
      'rnf02',
      'rnf06',
    ]);
    expect(
      selectItems(WINDOW_PLAN, [], ['rnf0507', 'self-test-after']).map((item) => item.id),
    ).not.toContain('rnf0507');
    expect(() => selectItems(WINDOW_PLAN, ['nope'], [])).toThrow(/unknown item/);
  });
});

describe('file selection', () => {
  it('isFromWindow compares the stamp in the name with `since`', () => {
    expect(isFromWindow('fps-app-33agents-2026-10-28T13-00-00-000Z.json', '2026-10-28T12-50')).toBe(
      true,
    );
    expect(isFromWindow('fps-app-33agents-2026-10-28T03-36-45-155Z.json', '2026-10-28T12-50')).toBe(
      false,
    );
    expect(isFromWindow('no-stamp.json', '2026-10-28T12-50')).toBe(false);
  });

  it('newest returns the latest files by name, filtered by prefix', () => {
    const files = [
      file('a-2026-10-28T10-00-00-000Z.json', {}),
      file('a-2026-10-28T12-00-00-000Z.json', {}),
      file('b-2026-10-28T13-00-00-000Z.json', {}),
    ];
    expect(newest(files, ['a-'], 1).map((f) => f.name)).toEqual([
      'a-2026-10-28T12-00-00-000Z.json',
    ]);
  });
});

describe('buildRows', () => {
  it('marks everything that was not measured NAO_VERIFICADO_AGUARDA_JANELA (the 9-agent point is informative)', () => {
    const rows = buildRows(WINDOW_PLAN, []);
    const byId = new Map(rows.map((row) => [row.item.id, row]));
    for (const id of ['rnf04-33', 'rnf01', 'rnf02', 'rnf06', 'rnf0507', 'self-test']) {
      expect(byId.get(id)?.verdict).toBe('NAO_VERIFICADO_AGUARDA_JANELA');
    }
    expect(byId.get('rnf04-9')?.verdict).toBeNull();
    expect(byId.get('rnf03')?.verdict).toBe('NAO_VERIFICADO');
  });

  it('ignores a result of an earlier round even when it looks right', () => {
    const old = file('fps-app-33agents-2026-10-27T10-00-00-000Z.json', fpsRun(33));
    const rows = buildRows(WINDOW_PLAN, [old, old, old], '2026-10-28T12-50');
    expect(rows.find((row) => row.item.id === 'rnf04-33')?.verdict).toBe(
      'NAO_VERIFICADO_AGUARDA_JANELA',
    );
  });

  it('three valid 33-agent runs are ATENDIDO and quote the variation between them', () => {
    const runs = [1, 2, 3].map((index) =>
      file(`fps-app-33agents-2026-10-28T15-0${String(index)}-00-000Z.json`, fpsRun(33)),
    );
    const row = buildRows(WINDOW_PLAN, runs).find((entry) => entry.item.id === 'rnf04-33');
    expect(row?.verdict).toBe('ATENDIDO');
    expect(row?.result).toContain('3 runs');
    expect(row?.details.join(' ')).toContain('range / median');
    expect(row?.sources).toHaveLength(3);
  });

  it('a violation in any run is NAO_ATENDIDO; an invalid run or fewer than three runs is NAO_VERIFICADO', () => {
    const name = (i: number): string => `fps-app-33agents-2026-10-28T15-0${String(i)}-00-000Z.json`;
    const failing = [
      file(name(1), fpsRun(33)),
      file(name(2), fpsRun(33, { exitCode: 1, provesM6: false })),
      file(name(3), fpsRun(33)),
    ];
    expect(buildRows(WINDOW_PLAN, failing).find((r) => r.item.id === 'rnf04-33')?.verdict).toBe(
      'NAO_ATENDIDO',
    );
    const invalid = [
      file(name(1), fpsRun(33)),
      file(name(2), fpsRun(33, { exitCode: 2, provesM6: false })),
      file(name(3), fpsRun(33)),
    ];
    expect(buildRows(WINDOW_PLAN, invalid).find((r) => r.item.id === 'rnf04-33')?.verdict).toBe(
      'NAO_VERIFICADO',
    );
    const two = [file(name(1), fpsRun(33)), file(name(2), fpsRun(33))];
    expect(buildRows(WINDOW_PLAN, two).find((r) => r.item.id === 'rnf04-33')?.verdict).toBe(
      'NAO_VERIFICADO',
    );
  });

  it('a run that passes without proving M6 (no hardware GPU) is not ATENDIDO', () => {
    const runs = [1, 2, 3].map((i) =>
      file(
        `fps-app-33agents-2026-10-28T15-0${String(i)}-00-000Z.json`,
        fpsRun(33, { provesM6: false }),
      ),
    );
    expect(buildRows(WINDOW_PLAN, runs).find((r) => r.item.id === 'rnf04-33')?.verdict).toBe(
      'NAO_VERIFICADO',
    );
  });

  it('keeps the 33-agent and the 9-agent runs apart', () => {
    const runs = [1, 2, 3].map((i) =>
      file(
        `fps-app-9agents-2026-10-28T15-0${String(i)}-00-000Z.json`,
        fpsRun(9, { provesM6: false }),
      ),
    );
    const rows = buildRows(WINDOW_PLAN, runs);
    expect(rows.find((r) => r.item.id === 'rnf04-33')?.verdict).toBe(
      'NAO_VERIFICADO_AGUARDA_JANELA',
    );
    expect(rows.find((r) => r.item.id === 'rnf04-9')?.sources).toHaveLength(3);
  });

  it('reads an integrity result, and never a smoke one', () => {
    const integrity = (smoke: boolean, verdict: string): Json => ({
      rnf: 'RNF-03',
      smoke,
      verdict,
      reasons: [],
      data: {
        conditions: [
          {
            condition: 'app-open',
            verdict: { expected: 2956, missing: 0, duplicated: 0, unexpected: 0 },
            db: { rows: 2956 },
            kindDifferences: [],
          },
        ],
      },
    });
    const rows = buildRows(WINDOW_PLAN, [
      file(`rnf-03-integrity-${STAMP}.json`, integrity(false, 'ATENDIDO')),
    ]);
    const row = rows.find((r) => r.item.id === 'rnf03');
    expect(row?.verdict).toBe('ATENDIDO');
    expect(row?.result).toContain('2956 in the database');
    const smokeOnly = buildRows(WINDOW_PLAN, [
      file(`rnf-03-integrity-${STAMP}.json`, integrity(true, 'NAO_VERIFICADO')),
    ]);
    expect(smokeOnly.find((r) => r.item.id === 'rnf03')?.sources).toEqual([]);
  });
});

describe('renderReport', () => {
  const ctx = {
    date: '2026-10-28',
    generatedAt: '2026-10-28T15:00:00.000Z',
    build: collectBuildFacts(),
    machine: machineFacts(),
    since: '2026-10-28T12-50',
  };

  it('with nothing measured: every RNF in the table, the pending verdict, the exact commands and the window section', () => {
    const markdown = renderReport(buildRows(WINDOW_PLAN, []), ctx);
    for (const rnf of ['RNF-01', 'RNF-02', 'RNF-03', 'RNF-04', 'RNF-05 / RNF-07', 'RNF-06']) {
      expect(markdown).toContain(`| ${rnf} |`);
    }
    expect(markdown).toContain('NAO_VERIFICADO_AGUARDA_JANELA');
    expect(markdown).toContain(
      '`pnpm --filter @escritorio/perf measure:fps --app --agents 33 --repeat 3`',
    );
    expect(markdown).toContain('## 8. Pendente para a janela de testes');
    expect(markdown).toContain('Parcial:');
    expect(markdown).not.toMatch(/\bATENDIDO\*\*/);
  });

  it('with the three runs: the table carries the numbers and the verdict, and the report is no longer "parcial" for that row', () => {
    const runs = [1, 2, 3].map((i) =>
      file(`fps-app-33agents-2026-10-28T15-0${String(i)}-00-000Z.json`, fpsRun(33)),
    );
    const markdown = renderReport(buildRows(WINDOW_PLAN, runs), ctx);
    expect(markdown).toContain('fps p50 144.0');
    expect(markdown).toContain('**ATENDIDO**');
  });

  it('escapes the pipes of a cell so the table does not break', () => {
    const markdown = renderReport(buildRows(WINDOW_PLAN, []), ctx);
    const header = markdown.split('\n').find((line) => line.startsWith('| RNF | Método'));
    const row = markdown.split('\n').find((line) => line.startsWith('| RNF-04 |'));
    expect((header ?? '').split(/(?<!\\)\|/).length).toBe((row ?? '').split(/(?<!\\)\|/).length);
  });
});

describe('scrubPaths', () => {
  it('replaces the home and repository folders in every spelling', () => {
    const home = 'C:\\Users\\someone';
    const root = 'C:\\Users\\someone\\Desktop\\repo';
    const text = JSON.stringify({
      a: `${root}\\tests\\perf`,
      b: `${home}\\.claude\\settings.json`,
      c: 'C:/Users/someone/Desktop/repo/x',
    });
    const out = scrubPaths(text, home, root);
    expect(out).not.toContain('someone');
    expect(out).toContain('<repo>');
    expect(out).toContain('~');
  });
});

describe('loadResults / screenshotOf', () => {
  it('loads the JSON files of a folder and skips what is not JSON', () => {
    writeFileSync(path.join(workDir, 'ok.json'), JSON.stringify({ a: 1 }));
    writeFileSync(path.join(workDir, 'broken.json'), '{ not json');
    writeFileSync(path.join(workDir, 'note.txt'), 'x');
    expect(loadResults(workDir).map((entry) => entry.name)).toEqual(['ok.json']);
    expect(loadResults(path.join(workDir, 'missing'))).toEqual([]);
  });

  it('finds the screenshot of an fps run and of a scene check', () => {
    expect(screenshotOf({ sceneSetup: { screenshot: 'results/a.png' } })).toBe('results/a.png');
    expect(screenshotOf({ data: { screenshot: 'results/smoke/b.png' } })).toBe(
      'results/smoke/b.png',
    );
    expect(screenshotOf({})).toBeUndefined();
    expect(screenshotOf(undefined)).toBeUndefined();
  });
});

describe('parseBenchFile (the output of packages/hooks/bench)', () => {
  it('skips the machine line and returns the conditions', () => {
    const text = [
      JSON.stringify({ machine: { cpu: 'x' } }),
      JSON.stringify({
        ts: 't',
        label: 'floor',
        n: 300,
        p50: 24,
        p95: 33,
        p99: 47,
        max: 129,
        nonzero_exit: 0,
        stdout_bytes_total: 0,
      }),
      '',
      JSON.stringify({
        ts: 't',
        label: 'ctl-up',
        n: 300,
        p50: 29,
        p95: 40,
        p99: 51,
        max: 168,
        nonzero_exit: 0,
        stdout_bytes_total: 0,
      }),
    ].join('\n');
    expect(parseBenchFile(text).map((entry) => entry.label)).toEqual(['floor', 'ctl-up']);
  });
});

// Logic tests of the scanner step (run with `pnpm --filter @escritorio/e2e test:real`). No tool is executed, nothing is downloaded.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildPlans,
  classify,
  countFindings,
  exitCodeOf,
  resolveOnPath,
  runScanners,
  SCANNER_IDS,
  summaryMarkdown,
  type PlanContext,
  type RunnerDeps,
  type ScannerResult,
} from './scanners.ts';

const ctx: PlanContext = {
  repoRoot: 'C:\\repo',
  evidenceDir: 'C:\\repo\\ev',
  allowNetwork: false,
  osvMajor: 2,
};

function fakeDeps(
  onPath: Record<string, string>,
  runs: { calls: string[][] },
  exit = 0,
  output = '',
): RunnerDeps {
  return {
    resolve: (name) => onPath[name] ?? null,
    run: (file, args) => {
      runs.calls.push([file, ...args]);
      return { exitCode: exit, output, stdout: output };
    },
    readReport: () => null,
    write: () => undefined,
  };
}

const withStatus = (status: ScannerResult['status']): ScannerResult => ({
  id: 'gitleaks',
  label: 'x',
  status,
  note: '',
  executable: null,
  version: null,
  command: null,
  report: null,
  count: null,
  seconds: 0,
});

void test('the five tools of the gate, with the repository configs', () => {
  const plans = buildPlans(ctx);
  assert.deepEqual(
    plans.map((p) => p.id),
    [...SCANNER_IDS],
  );
  const gitleaks = plans.find((p) => p.id === 'gitleaks')?.command.args ?? [];
  assert.ok(gitleaks.includes('--redact'), 'gitleaks reports must never carry the secret');
  assert.ok(gitleaks.some((a) => a.endsWith('gitleaks.toml')));
  assert.ok(
    (plans.find((p) => p.id === 'osv-scanner')?.command.args ?? []).some((a) =>
      a.endsWith('osv-scanner.toml'),
    ),
  );
});

void test('offline by default: no database download, no update check, no API query', () => {
  const off = buildPlans(ctx);
  assert.ok(off.find((p) => p.id === 'osv-scanner')?.command.args.includes('--offline'));
  assert.ok(off.find((p) => p.id === 'trivy')?.command.args.includes('--skip-db-update'));
  assert.ok(off.find((p) => p.id === 'cargo-audit')?.command.args.includes('--no-fetch'));
  assert.equal(off.find((p) => p.id === 'syft')?.command.env?.SYFT_CHECK_FOR_APP_UPDATE, 'false');
  const on = buildPlans({ ...ctx, allowNetwork: true });
  assert.ok(!on.find((p) => p.id === 'osv-scanner')?.command.args.includes('--offline'));
  assert.ok(!on.find((p) => p.id === 'trivy')?.command.args.includes('--skip-db-update'));
  assert.ok(!on.find((p) => p.id === 'cargo-audit')?.command.args.includes('--no-fetch'));
  const v1 = buildPlans({ ...ctx, osvMajor: 1 }).find((p) => p.id === 'osv-scanner');
  assert.ok(v1 !== undefined);
  assert.ok(v1.command.args.includes('--experimental-offline'));
  assert.ok(!v1.command.args.includes('scan'));
});

void test('a tool that is not on the PATH is NAO_DISPONIVEL and nothing is run (nothing is downloaded)', () => {
  const runs = { calls: [] as string[][] };
  const results = runScanners(buildPlans(ctx), fakeDeps({}, runs), { dryRun: false });
  assert.equal(runs.calls.length, 0);
  assert.deepEqual(
    results.map((r) => r.status),
    Array<string>(5).fill('NAO_DISPONIVEL'),
  );
  assert.match(results[0]?.note ?? '', /não está no PATH/u);
  assert.equal(exitCodeOf(results), 0, 'NAO_DISPONIVEL must not fail the window');
});

void test('only the tools on the PATH run; the dry-run probes the version and runs nothing else', () => {
  const runs = { calls: [] as string[][] };
  const deps = fakeDeps(
    { gitleaks: 'C:\\bin\\gitleaks.exe', syft: 'C:\\bin\\syft.exe' },
    runs,
    0,
    'v1.2.3',
  );
  const dry = runScanners(buildPlans(ctx), deps, { dryRun: true });
  assert.deepEqual(
    dry.filter((r) => r.status === 'OK').map((r) => r.id),
    ['gitleaks', 'syft'],
  );
  assert.equal(runs.calls.length, 2, 'only the two version probes');
  assert.ok(dry.every((r) => r.status !== 'OK' || r.note.startsWith('dry-run')));
  const real = runScanners(buildPlans(ctx), deps, { dryRun: false });
  assert.equal(real.filter((r) => r.status === 'OK').length, 2);
  assert.ok(runs.calls.some((c) => c.includes('detect')));
});

void test('cargo without the audit subcommand is NAO_DISPONIVEL', () => {
  const runs = { calls: [] as string[][] };
  const results = runScanners(
    buildPlans(ctx),
    fakeDeps({ cargo: 'C:\\bin\\cargo.exe' }, runs, 101),
    { dryRun: false },
  );
  const cargo = results.find((r) => r.id === 'cargo-audit');
  assert.equal(cargo?.status, 'NAO_DISPONIVEL');
  assert.match(cargo.note, /cargo-audit/u);
});

void test('classification: findings, tool failure and "no local database" (offline) are three different things', () => {
  const gitleaks = { findingsExit: [1] };
  assert.equal(classify(gitleaks, { exitCode: 0, output: '' }).status, 'OK');
  assert.equal(classify(gitleaks, { exitCode: 1, output: 'leaks found: 2' }).status, 'ACHADOS');
  assert.equal(classify(gitleaks, { exitCode: 2, output: 'boom' }).status, 'FALHOU');
  assert.equal(
    classify(
      { findingsExit: [] },
      {
        exitCode: 2,
        output: 'FATAL --skip-db-update was specified but the vulnerability database is not found',
      },
    ).status,
    'NAO_DISPONIVEL',
  );
  assert.equal(
    classify(
      { findingsExit: [1] },
      { exitCode: 1, output: "error: couldn't open advisory database" },
    ).status,
    'NAO_DISPONIVEL',
  );
  assert.equal(
    classify(gitleaks, { exitCode: null, output: '', error: 'ENOENT' }).status,
    'FALHOU',
  );
  assert.equal(exitCodeOf([withStatus('ACHADOS')]), 1);
  assert.equal(exitCodeOf([withStatus('FALHOU')]), 1);
  assert.equal(exitCodeOf([withStatus('OK'), withStatus('NAO_DISPONIVEL')]), 0);
});

void test('findings are counted without reading any value', () => {
  assert.equal(countFindings('gitleaks', '[{"RuleID":"x"},{"RuleID":"y"}]'), 2);
  assert.equal(countFindings('gitleaks', '[]'), 0);
  assert.equal(
    countFindings(
      'trivy',
      JSON.stringify({ Results: [{ Vulnerabilities: [1, 2], Secrets: [3] }, {}] }),
    ),
    3,
  );
  assert.equal(
    countFindings(
      'osv-scanner',
      JSON.stringify({
        results: [{ packages: [{ vulnerabilities: [1] }, { vulnerabilities: [1, 2] }] }],
      }),
    ),
    3,
  );
  assert.equal(countFindings('cargo-audit', '{"vulnerabilities":{"count":4}}'), 4);
  assert.equal(countFindings('syft', '{"components":[1,2,3]}'), 3);
  assert.equal(countFindings('trivy', 'not json'), null);
});

void test('the PATH lookup honours PATHEXT on Windows and returns null for an absent tool', () => {
  const present = new Set(['C:\\tools\\gitleaks.exe']);
  const env = { PATH: 'C:\\x;"C:\\tools"', PATHEXT: '.EXE;.CMD' };
  assert.equal(
    resolveOnPath('gitleaks', env, (f) => present.has(f), 'win32'),
    'C:\\tools\\gitleaks.exe',
  );
  assert.equal(
    resolveOnPath('trivy', env, (f) => present.has(f), 'win32'),
    null,
  );
});

void test('the summary lists what was not available and says whether the run was offline', () => {
  const runs = { calls: [] as string[][] };
  const results = runScanners(buildPlans(ctx), fakeDeps({}, runs), { dryRun: false });
  const md = summaryMarkdown(results, '2026-10-28', false);
  assert.match(md, /OFFLINE/u);
  assert.match(md, /NAO_DISPONIVEL .*gitleaks, osv-scanner, syft, trivy, cargo-audit/u);
});

/* eslint-disable no-console -- command line tool: the console is its output */
// Optional scanner step of the test window (`window:all -- --with-scanners`, task O4-QA-02, gate de segurança §10.3):
// gitleaks, OSV-Scanner, Syft, Trivy and `cargo audit`, each ONLY if it is on the PATH. A missing tool is recorded as
// NAO_DISPONIVEL and nothing is downloaded or installed. By default the tools run OFFLINE (no database download, no update
// check, no API query): when a tool needs a local database it does not have, that is also NAO_DISPONIVEL ("sem banco local"),
// not a failure. `--allow-network` lifts the offline flags for the tools that have them (the user decides; it is never default).
//
//   node tests/e2e/real/scanners.ts --dry-run          # which tools are on the PATH and the exact commands; runs nothing
//   node tests/e2e/real/scanners.ts                    # runs the available ones; evidence in docs/seguranca/evidencias/<day>/janela-scanners
//   node tests/e2e/real/scanners.ts --only gitleaks,trivy --allow-network
//
// Evidence: <dir>/<tool>.json (or .txt), resumo.md and resumo.json. gitleaks runs with --redact; no report carries a secret.
// Exit code: 0 when every tool that ran is clean (NAO_DISPONIVEL is not a failure); 1 when a tool found something or failed.
// Configs: docs/seguranca/scanners/gitleaks.toml and osv-scanner.toml (already in the repository).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { cliArgs, REPO_ROOT, today } from './lib.ts';

export type ScannerId = 'gitleaks' | 'osv-scanner' | 'syft' | 'trivy' | 'cargo-audit';
export type ScannerStatus = 'OK' | 'ACHADOS' | 'FALHOU' | 'NAO_DISPONIVEL';

export const SCANNER_IDS: readonly ScannerId[] = [
  'gitleaks',
  'osv-scanner',
  'syft',
  'trivy',
  'cargo-audit',
];

export interface PlanContext {
  readonly repoRoot: string;
  readonly evidenceDir: string;
  readonly allowNetwork: boolean;
  /** Major version of osv-scanner (1 or 2): the command line changed between them. */
  readonly osvMajor: number;
}

export interface Command {
  readonly args: readonly string[];
  /** The tool writes its report to stdout: the runner saves it to this file. */
  readonly stdoutTo?: string;
  readonly env?: Readonly<Record<string, string>>;
}

export interface ScannerPlan {
  readonly id: ScannerId;
  readonly label: string;
  /** The executable looked for on the PATH. */
  readonly executable: string;
  /** Extra check that the tool really exists (cargo needs `cargo audit --version`). */
  readonly probe: readonly string[];
  /** Exit codes that mean "found something" (not a failure of the tool). */
  readonly findingsExit: readonly number[];
  /** Report file the tool writes (or stdout is saved to). */
  readonly report: string;
  readonly command: Command;
}

const LOCK = path.join('packages', 'hooks', 'native', 'Cargo.lock');

/** The five command lines. Paths are absolute; every flag was chosen so that nothing is downloaded unless `allowNetwork`. */
export function buildPlans(ctx: PlanContext): ScannerPlan[] {
  const ev = (name: string): string => path.join(ctx.evidenceDir, name);
  const scannerCfg = (name: string): string =>
    path.join(ctx.repoRoot, 'docs', 'seguranca', 'scanners', name);
  const osvArgs =
    ctx.osvMajor >= 2
      ? [
          'scan',
          'source',
          '--recursive',
          '--config',
          scannerCfg('osv-scanner.toml'),
          '--format',
          'json',
          ...(ctx.allowNetwork ? [] : ['--offline']),
          ctx.repoRoot,
        ]
      : [
          '--recursive',
          '--config',
          scannerCfg('osv-scanner.toml'),
          '--format',
          'json',
          ...(ctx.allowNetwork ? [] : ['--experimental-offline']),
          ctx.repoRoot,
        ];
  return [
    {
      id: 'gitleaks',
      label: 'gitleaks (árvore e histórico, com máscara no relatório)',
      executable: 'gitleaks',
      probe: ['version'],
      findingsExit: [1],
      report: ev('gitleaks.json'),
      command: {
        args: [
          'detect',
          '--source',
          ctx.repoRoot,
          '--config',
          scannerCfg('gitleaks.toml'),
          '--redact',
          '--no-banner',
          '--report-format',
          'json',
          '--report-path',
          ev('gitleaks.json'),
        ],
      },
    },
    {
      id: 'osv-scanner',
      label: ctx.allowNetwork
        ? 'OSV-Scanner (consulta online)'
        : 'OSV-Scanner (offline: precisa de banco local)',
      executable: 'osv-scanner',
      probe: ['--version'],
      findingsExit: [1],
      report: ev('osv-scanner.json'),
      command: { args: osvArgs, stdoutTo: ev('osv-scanner.json') },
    },
    {
      id: 'syft',
      label: 'Syft (SBOM CycloneDX)',
      executable: 'syft',
      probe: ['version'],
      findingsExit: [],
      report: ev('sbom.cdx.json'),
      command: {
        args: [`dir:${ctx.repoRoot}`, '-o', `cyclonedx-json=${ev('sbom.cdx.json')}`, '-q'],
        env: { SYFT_CHECK_FOR_APP_UPDATE: 'false' },
      },
    },
    {
      id: 'trivy',
      label: ctx.allowNetwork
        ? 'Trivy fs (pode atualizar o banco)'
        : 'Trivy fs (offline: precisa de banco local)',
      executable: 'trivy',
      probe: ['--version'],
      findingsExit: [],
      report: ev('trivy.json'),
      command: {
        args: [
          'fs',
          '--scanners',
          'vuln,secret',
          '--format',
          'json',
          '--output',
          ev('trivy.json'),
          ...(ctx.allowNetwork ? [] : ['--skip-db-update', '--skip-java-db-update']),
          ctx.repoRoot,
        ],
        env: { TRIVY_DISABLE_TELEMETRY: 'true' },
      },
    },
    {
      id: 'cargo-audit',
      label: ctx.allowNetwork
        ? 'cargo audit (pode buscar o advisory-db)'
        : 'cargo audit (offline: usa o advisory-db em cache)',
      executable: 'cargo',
      probe: ['audit', '--version'],
      findingsExit: [1],
      report: ev('cargo-audit.json'),
      command: {
        args: [
          'audit',
          '--file',
          path.join(ctx.repoRoot, LOCK),
          '--json',
          ...(ctx.allowNetwork ? [] : ['--no-fetch']),
        ],
        stdoutTo: ev('cargo-audit.json'),
      },
    },
  ];
}

// ------------------------------------------------------------------------------------------ PATH

/** Absolute path of `name` on the PATH (with PATHEXT on Windows), or null. Never installs, never downloads. */
export function resolveOnPath(
  name: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
  exists: (file: string) => boolean = existsSync,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const separator = platform === 'win32' ? ';' : ':';
  const dirs = (env.PATH ?? env.Path ?? '').split(separator).filter((dir) => dir.trim() !== '');
  const exts =
    platform === 'win32'
      ? ['', ...(env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').toLowerCase().split(';')]
      : [''];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir.replace(/^"|"$/gu, ''), `${name}${ext}`);
      if (exists(candidate)) return candidate;
    }
  }
  return null;
}

// ------------------------------------------------------------------------------------------ classification

/** Output that says the tool needs a database / feed it does not have locally (offline run): not a failure of the code under test. */
const NO_LOCAL_DB =
  /advisory.?db|advisory database|vulnerability database|offline.*(?:database|db)|(?:database|db).*offline|failed to (?:download|fetch|update)|no such host|could not resolve|dial tcp|(?:db|database) (?:is )?not found|unable to (?:download|fetch)|--skip-db-update/iu;

export interface RunFacts {
  readonly exitCode: number | null;
  readonly output: string;
  /** The process could not be started or was killed by the timeout. */
  readonly error?: string;
}

export function classify(
  plan: Pick<ScannerPlan, 'findingsExit'>,
  facts: RunFacts,
): { status: ScannerStatus; note: string } {
  if (facts.error !== undefined) return { status: 'FALHOU', note: facts.error };
  if (facts.exitCode === 0) return { status: 'OK', note: '' };
  if (facts.exitCode !== null && plan.findingsExit.includes(facts.exitCode)) {
    if (NO_LOCAL_DB.test(facts.output))
      return {
        status: 'NAO_DISPONIVEL',
        note: 'sem banco local (rodada offline); use --allow-network se o usuário autorizar',
      };
    return { status: 'ACHADOS', note: `saída ${String(facts.exitCode)}` };
  }
  if (NO_LOCAL_DB.test(facts.output)) {
    return {
      status: 'NAO_DISPONIVEL',
      note: 'sem banco local (rodada offline); use --allow-network se o usuário autorizar',
    };
  }
  return { status: 'FALHOU', note: `saída ${String(facts.exitCode)}` };
}

/** Number of findings in the JSON report of a tool, or null when it cannot be read. No value of any finding is returned. */
export function countFindings(id: ScannerId, reportText: string): number | null {
  try {
    const json: unknown = JSON.parse(reportText);
    const obj = json as Record<string, unknown>;
    switch (id) {
      case 'gitleaks':
        return Array.isArray(json) ? json.length : null;
      case 'trivy': {
        const results = Array.isArray(obj.Results)
          ? (obj.Results as Record<string, unknown>[])
          : [];
        return results.reduce((sum, r) => {
          const v = Array.isArray(r.Vulnerabilities) ? r.Vulnerabilities.length : 0;
          const s = Array.isArray(r.Secrets) ? r.Secrets.length : 0;
          return sum + v + s;
        }, 0);
      }
      case 'osv-scanner': {
        const results = Array.isArray(obj.results)
          ? (obj.results as Record<string, unknown>[])
          : [];
        let total = 0;
        for (const result of results) {
          const packages = Array.isArray(result.packages)
            ? (result.packages as Record<string, unknown>[])
            : [];
          for (const pkg of packages)
            total += Array.isArray(pkg.vulnerabilities) ? pkg.vulnerabilities.length : 0;
        }
        return total;
      }
      case 'cargo-audit': {
        const vulnerabilities = obj.vulnerabilities as { count?: unknown } | undefined;
        return typeof vulnerabilities?.count === 'number' ? vulnerabilities.count : null;
      }
      case 'syft': {
        return Array.isArray(obj.components) ? obj.components.length : null;
      }
    }
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------------------------------ runner

export interface ScannerResult {
  readonly id: ScannerId;
  readonly label: string;
  readonly status: ScannerStatus;
  readonly note: string;
  readonly executable: string | null;
  readonly version: string | null;
  readonly command: string | null;
  readonly report: string | null;
  /** Findings (gitleaks, trivy, osv, cargo-audit) or components (syft); null if not applicable or unreadable. */
  readonly count: number | null;
  readonly seconds: number;
}

export interface RunnerDeps {
  readonly resolve: (name: string) => string | null;
  /** Runs a program and returns its facts. Must not throw. */
  readonly run: (
    file: string,
    args: readonly string[],
    env: Readonly<Record<string, string>>,
    timeoutMs: number,
  ) => RunFacts & { stdout: string };
  readonly readReport: (file: string) => string | null;
  readonly write: (file: string, text: string) => void;
}

const TIMEOUT_MS = 20 * 60_000;

function firstLine(text: string): string {
  return (
    text
      .split(/\r?\n/u)
      .find((line) => line.trim() !== '')
      ?.trim()
      .slice(0, 120) ?? ''
  );
}

export function runScanners(
  plans: readonly ScannerPlan[],
  deps: RunnerDeps,
  options: { readonly dryRun: boolean },
): ScannerResult[] {
  const results: ScannerResult[] = [];
  for (const plan of plans) {
    const exe = deps.resolve(plan.executable);
    if (exe === null) {
      results.push({
        id: plan.id,
        label: plan.label,
        status: 'NAO_DISPONIVEL',
        note: `${plan.executable} não está no PATH (nada foi baixado)`,
        executable: null,
        version: null,
        command: null,
        report: null,
        count: null,
        seconds: 0,
      });
      continue;
    }
    const probe = deps.run(exe, plan.probe, {}, 60_000);
    if (probe.error !== undefined || probe.exitCode !== 0) {
      const what =
        plan.id === 'cargo-audit'
          ? 'cargo-audit não está instalado (cargo audit --version falhou)'
          : `${plan.executable} não respondeu à sonda de versão`;
      results.push({
        id: plan.id,
        label: plan.label,
        status: 'NAO_DISPONIVEL',
        note: what,
        executable: exe,
        version: null,
        command: null,
        report: null,
        count: null,
        seconds: 0,
      });
      continue;
    }
    const version = firstLine(probe.stdout || probe.output);
    const commandText = `${path.basename(exe)} ${plan.command.args.join(' ')}`;
    if (options.dryRun) {
      results.push({
        id: plan.id,
        label: plan.label,
        status: 'OK',
        note: 'dry-run: não executado',
        executable: exe,
        version,
        command: commandText,
        report: plan.report,
        count: null,
        seconds: 0,
      });
      continue;
    }
    const started = Date.now();
    const facts = deps.run(exe, plan.command.args, plan.command.env ?? {}, TIMEOUT_MS);
    if (plan.command.stdoutTo !== undefined) deps.write(plan.command.stdoutTo, facts.stdout);
    const verdict = classify(plan, facts);
    const reportText = deps.readReport(plan.report);
    results.push({
      id: plan.id,
      label: plan.label,
      status: verdict.status,
      note: verdict.note,
      executable: exe,
      version,
      command: commandText,
      report: reportText === null ? null : plan.report,
      count: reportText === null ? null : countFindings(plan.id, reportText),
      seconds: Math.round((Date.now() - started) / 100) / 10,
    });
  }
  return results;
}

/** Exit code of the step: NAO_DISPONIVEL never fails it. */
export function exitCodeOf(results: readonly ScannerResult[]): number {
  return results.some((r) => r.status === 'ACHADOS' || r.status === 'FALHOU') ? 1 : 0;
}

export function summaryMarkdown(
  results: readonly ScannerResult[],
  day: string,
  network: boolean,
): string {
  const rows = results.map(
    (r) =>
      `| ${r.id} | ${r.status} | ${r.version ?? '-'} | ${r.count === null ? '-' : String(r.count)} | ${String(r.seconds)} s | ${r.note === '' ? '-' : r.note} |`,
  );
  const missing = results.filter((r) => r.status === 'NAO_DISPONIVEL').map((r) => r.id);
  return [
    `# Scanners da janela de testes - ${day}`,
    '',
    network
      ? 'Rodada com `--allow-network` (autorizada pelo usuário): as ferramentas puderam consultar ou baixar bancos.'
      : 'Rodada OFFLINE (padrão): nada foi baixado e nenhuma API foi consultada.',
    '',
    '| Ferramenta | Resultado | Versão | Achados | Duração | Nota |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
    missing.length === 0
      ? 'Todas as ferramentas estavam disponíveis.'
      : `NAO_DISPONIVEL (continuam como risco temporário no gate de segurança): ${missing.join(', ')}.`,
    '',
  ].join('\n');
}

// ------------------------------------------------------------------------------------------ real dependencies

function realDeps(): RunnerDeps {
  return {
    resolve: (name) => resolveOnPath(name),
    run: (file, args, env, timeoutMs) => {
      const needsShell = /\.(?:cmd|bat)$/iu.test(file);
      const result = spawnSync(file, [...args], {
        encoding: 'utf8',
        windowsHide: true,
        shell: needsShell,
        timeout: timeoutMs,
        maxBuffer: 256 * 1024 * 1024,
        env: { ...process.env, ...env },
      });
      const stdout = result.stdout;
      const output = `${stdout}\n${result.stderr}`;
      if (result.error !== undefined)
        return { exitCode: null, output, stdout, error: result.error.message };
      return { exitCode: result.status, output, stdout };
    },
    readReport: (file) => (existsSync(file) ? readFileOrNull(file) : null),
    write: (file, text) => {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, text, 'utf8');
    },
  };
}

function readFileOrNull(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function osvMajorOf(deps: RunnerDeps): number {
  const exe = deps.resolve('osv-scanner');
  if (exe === null) return 2;
  const facts = deps.run(exe, ['--version'], {}, 30_000);
  const match = /(\d+)\.\d+\.\d+/u.exec(facts.stdout || facts.output);
  return match?.[1] === undefined ? 2 : Number(match[1]);
}

function main(): number {
  const { values } = parseArgs({
    args: cliArgs(),
    options: {
      'dry-run': { type: 'boolean' },
      'allow-network': { type: 'boolean' },
      only: { type: 'string' },
      'evidence-dir': { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  if (values.help === true) {
    console.log(
      'Usage: scanners [--dry-run] [--allow-network] [--only gitleaks,osv-scanner,syft,trivy,cargo-audit] [--evidence-dir <dir>]',
    );
    return 0;
  }
  const dryRun = values['dry-run'] === true;
  const allowNetwork = values['allow-network'] === true;
  const only = (values.only ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '');
  for (const id of only) {
    if (!SCANNER_IDS.includes(id as ScannerId))
      throw new Error(`unknown scanner "${id}"; known: ${SCANNER_IDS.join(', ')}`);
  }
  const day = today();
  const evidenceDir =
    values['evidence-dir'] ??
    path.join(REPO_ROOT, 'docs', 'seguranca', 'evidencias', day, 'janela-scanners');
  const deps = realDeps();
  const plans = buildPlans({
    repoRoot: REPO_ROOT,
    evidenceDir,
    allowNetwork,
    osvMajor: osvMajorOf(deps),
  }).filter((plan) => only.length === 0 || only.includes(plan.id));
  if (!dryRun) mkdirSync(evidenceDir, { recursive: true });
  const results = runScanners(plans, deps, { dryRun });
  for (const r of results) {
    console.log(
      `[${r.status}] ${r.id}${r.version === null ? '' : ` (${r.version})`}${r.note === '' ? '' : ` - ${r.note}`}`,
    );
    if (dryRun && r.command !== null) console.log(`      ${r.command}`);
  }
  if (dryRun) {
    console.log('(dry-run) nothing was run or written.');
    return 0;
  }
  const summary = summaryMarkdown(results, day, allowNetwork);
  writeFileSync(path.join(evidenceDir, 'resumo.md'), summary, 'utf8');
  writeFileSync(
    path.join(evidenceDir, 'resumo.json'),
    `${JSON.stringify(results, null, 2)}\n`,
    'utf8',
  );
  console.log(`\n${summary}`);
  console.log(`Evidence: ${evidenceDir}`);
  return exitCodeOf(results);
}

if (import.meta.main) process.exitCode = main();

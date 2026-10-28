/* eslint-disable no-console -- command line tool: the console is its output */
// The "visual test window" of O3-QA-01 (steps 0 to 5 of its report), in ONE unattended run. It runs when the user
// releases the PC (nothing else open, laptop plugged in, nobody touching the mouse: Electron windows open on the screen).
//
//   pnpm --filter @escritorio/e2e window:all -- --dry-run     # prints the plan and checks the machine; runs nothing
//   pnpm --filter @escritorio/e2e window:all                  # the whole window (about 1 h 45 min with the perf bench)
//   pnpm --filter @escritorio/e2e window:all -- --skip-bench  # leaves the 35-minute database bench (rnf0507) for later
//   pnpm --filter @escritorio/e2e window:all -- --only e2e-1,e2e-2
//   pnpm --filter @escritorio/e2e window:all -- --with-verify --stop-on-fail --allow-busy
//
// Steps (ids): build-before, [verify], build, build-check, e2e-1, e2e-2, flows-x3, baselines, suite-1, suite-2,
// perf-dry, perf-window, recheck, security, sec-packaged, [scanners with --with-scanners]. The build (steps 0) is a gate: if the tripwire build does not match its stamp, nothing
// else runs, because no number is valid on a stale or swapped build (QA-302). Every other step runs even if an earlier one
// fails, so one window yields all the evidence (use --stop-on-fail to change that).
// Every command that opens Electron goes through `pnpm electron:lock run`, one app at a time (QA-306).
// Output of each step: <evidence>/janela/<step>.log; summary: window-log-<stamp>.json and resumo-<stamp>.md.
//
// BASELINES: step `baselines` rewrites the PNGs. The suite that follows only proves they are deterministic. They are NOT
// approved until someone opens each PNG (the summary lists them with SHA-256); do not commit them before that.
import { spawn, spawnSync } from 'node:child_process';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { findPackagedExe } from '../helpers/packaged.ts';

import {
  appProcesses,
  cliArgs,
  listProcesses,
  locationsFromValues,
  REPO_ROOT,
  sha256,
  today,
  COMMON_OPTIONS,
} from './lib.ts';

export interface Step {
  readonly id: string;
  readonly title: string;
  readonly command: string;
  /** Opens Electron: wrapped in the one-app-at-a-time lock. */
  readonly electron: boolean;
  /** Extra environment for this command. */
  readonly env?: Readonly<Record<string, string>>;
  /** Only informs: its exit code never fails the window. */
  readonly informative?: boolean;
  /** A failure stops the whole window (the build gate). */
  readonly gate?: boolean;
  /** Returns the reason the step cannot run (the step is then recorded as skipped, NAO_DISPONIVEL), or null. */
  readonly requires?: () => string | null;
  readonly timeoutMinutes: number;
}

const E2E = 'pnpm --filter @escritorio/e2e';
const FLOWS_RECHECK = ['f6-metricas-fixture', 'f7-hooks-settings', 'f3-pausar-retomar-parar']
  .map((name) => `specs/flows/${name}.spec.ts`)
  .join(' ');

export function buildSteps(options: {
  withVerify: boolean;
  skipBench: boolean;
  withScanners?: boolean;
  scannersNetwork?: boolean;
}): Step[] {
  const steps: Step[] = [
    {
      id: 'build-before',
      title: '0a. Does the current build match the sources? (informative)',
      command: 'node scripts/build-stamp.mjs check --json --allow-unstamped',
      electron: false,
      informative: true,
      timeoutMinutes: 3,
    },
  ];
  if (options.withVerify) {
    steps.push({
      id: 'verify',
      title: '1. pnpm verify (lint, typecheck, test, build)',
      command: 'pnpm verify',
      electron: false,
      timeoutMinutes: 45,
    });
  }
  steps.push(
    {
      id: 'build',
      title: '0b. Build with the tripwire flag (P-3), once, at the end of the correction cycle',
      command: 'pnpm build',
      electron: false,
      env: { NEXT_PUBLIC_ESCRITORIO_TRIPWIRE: '1' },
      gate: true,
      timeoutMinutes: 30,
    },
    {
      id: 'build-check',
      title: '0c. The new build matches its stamp (verify:build)',
      command: 'pnpm verify:build',
      electron: false,
      gate: true,
      timeoutMinutes: 3,
    },
    {
      id: 'e2e-1',
      title: '2a. E2E suite, run 1',
      command: `${E2E} test`,
      electron: true,
      timeoutMinutes: 40,
    },
    {
      id: 'e2e-2',
      title: '2b. E2E suite, run 2 (flaky detection)',
      command: `${E2E} test`,
      electron: true,
      timeoutMinutes: 40,
    },
    {
      id: 'flows-x3',
      title: '2c. Flows F1 to F7 with --repeat-each=3',
      command: `${E2E} exec playwright test specs/flows --repeat-each=3`,
      electron: true,
      timeoutMinutes: 60,
    },
    {
      id: 'baselines',
      title: '3a. Rewrite the visual baselines',
      command: `${E2E} test:update-snapshots`,
      electron: true,
      timeoutMinutes: 30,
    },
    {
      id: 'suite-1',
      title: '3b. Whole suite against the new baselines, run 1',
      command: `${E2E} test`,
      electron: true,
      timeoutMinutes: 40,
    },
    {
      id: 'suite-2',
      title: '3c. Whole suite against the new baselines, run 2',
      command: `${E2E} test`,
      electron: true,
      timeoutMinutes: 40,
    },
    {
      id: 'perf-dry',
      title: '4a. Performance window: plan and machine check',
      command: 'pnpm --filter @escritorio/perf window --dry-run',
      electron: false,
      informative: true,
      timeoutMinutes: 3,
    },
    {
      id: 'perf-window',
      title: `4b. Performance window (RNF-04 33 and 9 agents x3, 01, 02, 05, 06, 07 and the self-test${options.skipBench ? ', WITHOUT rnf0507' : ''})`,
      command: `pnpm --filter @escritorio/perf window${options.skipBench ? ' --skip rnf0507' : ''}`,
      electron: true,
      timeoutMinutes: 100,
    },
    {
      id: 'recheck',
      title: '5. Recheck F6 (P-8), F7 (P-6) and F3 (P-7) on the new build',
      command: `${E2E} exec playwright test ${FLOWS_RECHECK}`,
      electron: true,
      timeoutMinutes: 20,
    },
    {
      id: 'security',
      title:
        '6. Security specs (SR-079, 086, 105, 107, 108, 119, 154, 162, 163): specs/security, one run',
      command: `${E2E} exec playwright test specs/security`,
      electron: true,
      timeoutMinutes: 45,
    },
    {
      id: 'sec-packaged',
      title:
        '7. Packaged app: --inspect-brk* and the other refused switches, the 9 fuses (SR-086, SR-134), ELECTRON_RUN_AS_NODE',
      command: `${E2E} exec playwright test -c playwright.packaged.config.ts`,
      electron: true,
      requires: () => findPackagedExe(REPO_ROOT).reason,
      timeoutMinutes: 15,
    },
  );
  if (options.withScanners === true) {
    steps.push({
      id: 'scanners',
      title:
        '8. Scanners (gitleaks, OSV-Scanner, Syft, Trivy, cargo audit): only those on the PATH; NAO_DISPONIVEL otherwise, nothing is downloaded',
      command: `node tests/e2e/real/scanners.ts${options.scannersNetwork === true ? ' --allow-network' : ''}`,
      electron: false,
      timeoutMinutes: 90,
    });
  }
  return steps;
}

/** The command line actually executed: Electron steps wait for the lock instead of fighting for the control pipe. */
export function wrap(step: Step): string {
  return step.electron
    ? `node scripts/electron-lock.mjs run --wait 900 --owner qa-window-${step.id} -- ${step.command}`
    : step.command;
}

export interface Counts {
  passed: number;
  failed: number;
  flaky: number;
  skipped: number;
}

/** Reads the Playwright summary lines ("12 passed", "1 failed"...) out of a step's output. */
export function parsePlaywrightCounts(output: string): Counts | null {
  const counts: Counts = { passed: 0, failed: 0, flaky: 0, skipped: 0 };
  let seen = false;
  for (const match of output.matchAll(/^\s*(\d+) (passed|failed|flaky|skipped)\b/gmu)) {
    counts[match[2] as keyof Counts] = Number(match[1]);
    seen = true;
  }
  return seen ? counts : null;
}

interface Outcome {
  id: string;
  title: string;
  command: string;
  exitCode: number | null;
  status: 'ok' | 'failed' | 'timeout' | 'skipped' | 'not-run';
  seconds: number;
  startedAt: string;
  counts: Counts | null;
  log: string;
  tail: string[];
}

function killTree(pid: number | undefined): void {
  if (pid === undefined) return;
  spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
}

function runStep(step: Step, logFile: string): Promise<Outcome> {
  return new Promise((resolve) => {
    const startedAt = new Date();
    const out = createWriteStream(logFile);
    const lines: string[] = [];
    let text = '';
    const child = spawn(wrap(step), {
      cwd: REPO_ROOT,
      shell: true,
      windowsHide: true,
      env: { ...process.env, ...step.env, FORCE_COLOR: '0', NO_COLOR: '1' },
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
    }, step.timeoutMinutes * 60_000);
    const take = (chunk: Buffer): void => {
      const piece = chunk.toString('utf8');
      out.write(piece);
      text = (text + piece).slice(-400_000);
      for (const line of piece.split(/\r?\n/u)) {
        if (line.trim() !== '') lines.push(line);
      }
      if (lines.length > 200) lines.splice(0, lines.length - 200);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    const finish = (exitCode: number | null): void => {
      clearTimeout(timer);
      out.end();
      resolve({
        id: step.id,
        title: step.title,
        command: wrap(step),
        exitCode,
        status: timedOut ? 'timeout' : exitCode === 0 ? 'ok' : 'failed',
        seconds: Math.round((Date.now() - startedAt.getTime()) / 100) / 10,
        startedAt: startedAt.toISOString(),
        counts: parsePlaywrightCounts(text),
        log: logFile,
        tail: lines.slice(-25),
      });
    };
    child.on('error', () => {
      finish(null);
    });
    child.on('close', finish);
  });
}

/** The baseline PNGs with size and SHA-256: the list somebody must open and approve. */
function listBaselines(): { file: string; bytes: number; sha256: string }[] {
  const root = path.join(REPO_ROOT, 'tests', 'e2e', 'specs', 'visual');
  const out: { file: string; bytes: number; sha256: string }[] = [];
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name.endsWith('.png') && dir.endsWith('-snapshots')) {
        const data = readFileSync(full);
        out.push({
          file: path.relative(REPO_ROOT, full).replaceAll('\\', '/'),
          bytes: data.length,
          sha256: sha256(data),
        });
      }
    }
  };
  walk(root);
  return out.sort((a, b) => a.file.localeCompare(b.file));
}

function split(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '');
}

const INFORMATIVE = new Set(['build-before', 'perf-dry']);

function hardFailure(o: Outcome): boolean {
  return (o.status === 'failed' || o.status === 'timeout') && !INFORMATIVE.has(o.id);
}

/** SR -> where the window proves it (the security gate, section 10.3 of docs/seguranca/relatorio-2026-10-28.md). */
export const SECURITY_COVERAGE: readonly {
  readonly sr: string;
  readonly proof: string;
  readonly step: string;
}[] = [
  {
    sr: 'SR-079',
    proof:
      'specs/security/electron-hardening.spec.ts (typeof process/require, janela fora da fábrica destruída, <webview>)',
    step: 'security',
  },
  {
    sr: 'SR-086, SR-134',
    proof:
      'packaged/inspect.spec.ts (--inspect-brk, --inspect-brk-node, switches recusados, 9 fuses, RUN_AS_NODE)',
    step: 'sec-packaged',
  },
  {
    sr: 'SR-105, SR-108, SR-154',
    proof:
      'specs/security/xss.spec.ts (36 vetores em 7 superfícies, relatório Markdown, .svg) e hosted-cards.spec.ts',
    step: 'security',
  },
  {
    sr: 'SR-107',
    proof: 'specs/security/hosted-cards.spec.ts (bidi, ANSI, largura zero, +N caracteres)',
    step: 'security',
  },
  {
    sr: 'SR-116, SR-162, SR-163',
    proof:
      'specs/security/canary.spec.ts (tripwire compilado, corpus em banco/logs/IPC/DOM, redact_failed)',
    step: 'security',
  },
  {
    sr: 'SR-119',
    proof: 'specs/security/csp-screens.spec.ts (3 fixtures x todas as telas, 0 violações)',
    step: 'security',
  },
  {
    sr: 'gitleaks, OSV, Syft, Trivy, cargo audit',
    proof: 'real/scanners.ts (só os que estão no PATH; NAO_DISPONIVEL registrado)',
    step: 'scanners',
  },
];

function summaryMarkdown(
  outcomes: readonly Outcome[],
  baselines: ReturnType<typeof listBaselines>,
  started: string,
): string {
  const rows = outcomes.map((o) => {
    const counts =
      o.counts === null
        ? ''
        : `${String(o.counts.passed)} ok, ${String(o.counts.failed)} falha, ${String(o.counts.flaky)} instável, ${String(o.counts.skipped)} pulado`;
    return `| ${o.id} | ${o.status} | ${o.exitCode === null ? '-' : String(o.exitCode)} | ${String(o.seconds)} s | ${counts} |`;
  });
  const e2e1 = outcomes.find((o) => o.id === 'e2e-1')?.counts;
  const e2e2 = outcomes.find((o) => o.id === 'e2e-2')?.counts;
  const unstable = e2e1 && e2e2 && JSON.stringify(e2e1) !== JSON.stringify(e2e2);
  const failed = outcomes.filter((o) => hardFailure(o));
  return [
    `# Janela de testes visuais - ${started}`,
    '',
    '| Passo | Resultado | Saída | Duração | Contagem |',
    '| --- | --- | --- | --- | --- |',
    ...rows,
    '',
    unstable
      ? '**ATENÇÃO:** as duas execuções da suíte E2E deram contagens diferentes (instabilidade). Investigar antes de qualquer veredito.'
      : 'As duas execuções da suíte E2E tiveram a mesma contagem (ou não rodaram).',
    '',
    ...(outcomes.some((o) => o.status === 'skipped')
      ? [
          '## NAO_DISPONIVEL (passos pulados, sem baixar nada)',
          '',
          ...outcomes
            .filter((o) => o.status === 'skipped')
            .map((o) => `- ${o.id}: ${o.tail[0] ?? ''}`),
          '',
        ]
      : []),
    '## Cobertura de segurança (gate de segurança, 10.3)',
    '',
    '| SR | Onde é provado | Passo | Resultado do passo |',
    '| --- | --- | --- | --- |',
    ...SECURITY_COVERAGE.map(
      (row) =>
        `| ${row.sr} | ${row.proof} | ${row.step} | ${outcomes.find((o) => o.id === row.step)?.status ?? 'não selecionado'} |`,
    ),
    '',
    failed.length === 0
      ? 'Nenhum passo falhou.'
      : `Passos com falha: ${failed.map((o) => o.id).join(', ')}. Os logs completos estão em \`${path.relative(REPO_ROOT, path.dirname(failed[0]?.log ?? '')).replaceAll('\\', '/')}\`.`,
    '',
    '## Baselines visuais (NÃO aprovadas até alguém abrir cada PNG)',
    '',
    baselines.length === 0
      ? 'Nenhum PNG encontrado.'
      : '| Arquivo | Bytes | SHA-256 |\n| --- | --- | --- |\n' +
        baselines
          .map((b) => `| ${b.file} | ${String(b.bytes)} | ${b.sha256.slice(0, 16)} |`)
          .join('\n'),
    '',
  ].join('\n');
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    args: cliArgs(),
    options: {
      ...COMMON_OPTIONS,
      only: { type: 'string' },
      skip: { type: 'string' },
      'skip-bench': { type: 'boolean' },
      'with-verify': { type: 'boolean' },
      'with-scanners': { type: 'boolean' },
      'scanners-network': { type: 'boolean' },
      'stop-on-fail': { type: 'boolean' },
      'allow-busy': { type: 'boolean' },
    },
  });
  if (values.help === true) {
    console.log(
      'Usage: window:all [--dry-run] [--only a,b] [--skip a,b] [--skip-bench] [--with-verify] [--with-scanners [--scanners-network]] [--stop-on-fail] [--allow-busy]',
    );
    return 0;
  }
  const dryRun = values['dry-run'] === true;
  const where = locationsFromValues(values);
  const dir = path.join(where.evidenceDir, '..', 'janela');
  const all = buildSteps({
    withVerify: values['with-verify'] === true,
    skipBench: values['skip-bench'] === true,
    withScanners: values['with-scanners'] === true,
    scannersNetwork: values['scanners-network'] === true,
  });
  const known = new Set(all.map((step) => step.id));
  const only = split(values.only);
  const skip = split(values.skip);
  for (const id of [...only, ...skip]) {
    if (!known.has(id)) throw new Error(`unknown step "${id}"; known: ${[...known].join(', ')}`);
  }
  const selected = all.filter(
    (step) => (only.length === 0 || only.includes(step.id)) && !skip.includes(step.id),
  );

  console.log(`Window plan (${String(selected.length)} steps), cwd ${REPO_ROOT}`);
  for (const [index, step] of selected.entries()) {
    console.log(
      `  ${String(index + 1).padStart(2)}. [${step.id}] ${step.title}\n      ${wrap(step)}${step.env ? `   env ${JSON.stringify(step.env)}` : ''}${step.gate === true ? '   (GATE)' : ''}`,
    );
  }
  console.log(`  logs and summary -> ${dir}\n`);

  // Machine check: no app of ours, no other Electron. (The perf window repeats a stricter check before each item.)
  const busy = appProcesses(listProcesses(), where.appDir);
  if (busy.length > 0) {
    console.log(
      `The machine is not quiet: ${[...new Set(busy.map((p) => `${p.name}(${String(p.pid)})`))].join(', ')}`,
    );
    if (!dryRun && values['allow-busy'] !== true) {
      console.log(
        'Close them and run again (or --allow-busy, knowing the numbers will not be valid).',
      );
      return 2;
    }
  } else {
    console.log('The machine is quiet: no Electron / Escritório process.');
  }
  if (dryRun) {
    console.log('(dry-run) nothing was run, built or written.');
    return busy.length > 0 ? 2 : 0;
  }

  mkdirSync(dir, { recursive: true });
  const started = new Date();
  const stamp = started.toISOString().replace(/[:.]/gu, '-');
  const outcomes: Outcome[] = [];
  let stopped = false;
  for (const step of selected) {
    if (stopped) {
      outcomes.push({
        id: step.id,
        title: step.title,
        command: wrap(step),
        exitCode: null,
        status: 'not-run',
        seconds: 0,
        startedAt: '',
        counts: null,
        log: '',
        tail: [],
      });
      continue;
    }
    console.log(`\n=== ${step.id}: ${step.title} ===`);
    const unmet = step.requires?.() ?? null;
    if (unmet !== null) {
      console.log(`=== ${step.id}: skipped, NAO_DISPONIVEL: ${unmet} ===`);
      outcomes.push({
        id: step.id,
        title: step.title,
        command: wrap(step),
        exitCode: null,
        status: 'skipped',
        seconds: 0,
        startedAt: '',
        counts: null,
        log: '',
        tail: [`NAO_DISPONIVEL: ${unmet}`],
      });
      continue;
    }
    const outcome = await runStep(step, path.join(dir, `${stamp}-${step.id}.log`));
    outcomes.push(outcome);
    console.log(
      `=== ${step.id}: ${outcome.status} (exit ${String(outcome.exitCode)}) in ${String(outcome.seconds)} s${outcome.counts ? `, ${JSON.stringify(outcome.counts)}` : ''} ===`,
    );
    if (step.id === 'build' && outcome.status === 'ok') {
      // The tripwire message is only compiled in when the flag was set; its absence means the flag did not reach the build.
      const outDir = path.join(REPO_ROOT, 'apps', 'web', 'out');
      const tripwire = { found: false };
      const scan = (folder: string): void => {
        for (const name of readdirSync(folder)) {
          const full = path.join(folder, name);
          if (statSync(full).isDirectory()) scan(full);
          else if (
            name.endsWith('.js') &&
            readFileSync(full, 'utf8').includes('Segredo sem máscara chegou ao renderer')
          )
            tripwire.found = true;
        }
      };
      if (existsSync(outDir)) scan(outDir);
      console.log(
        tripwire.found
          ? 'tripwire present in apps/web/out (flag reached the build)'
          : 'WARN: tripwire message NOT found in apps/web/out: the flag may not have reached the build; P-3 is not proven',
      );
      const main = path.join(REPO_ROOT, 'apps', 'desktop', 'dist', 'main', 'index.mjs');
      if (existsSync(main)) console.log(`dist/main/index.mjs sha256 ${sha256(readFileSync(main))}`);
    }
    if (
      outcome.status !== 'ok' &&
      step.informative !== true &&
      (step.gate === true || values['stop-on-fail'] === true)
    ) {
      console.log(
        `stopping: ${step.id} failed${step.gate === true ? ' and is a gate' : ' (--stop-on-fail)'}`,
      );
      stopped = true;
    }
    if (step.id === 'perf-dry' && outcome.exitCode === 2) {
      console.log(
        'the performance window reports a busy machine: the perf-window step will refuse to run',
      );
    }
  }

  const baselines = listBaselines();
  writeFileSync(
    path.join(dir, `window-log-${stamp}.json`),
    `${JSON.stringify({ startedAt: started.toISOString(), finishedAt: new Date().toISOString(), outcomes, baselines }, null, 2)}\n`,
    'utf8',
  );
  const summary = summaryMarkdown(outcomes, baselines, today());
  writeFileSync(path.join(dir, `resumo-${stamp}.md`), summary, 'utf8');
  console.log(`\n${summary}`);
  console.log(`Evidence: ${dir}`);
  return outcomes.some((o) => hardFailure(o)) ? 1 : 0;
}

if (import.meta.main) process.exitCode = await main();

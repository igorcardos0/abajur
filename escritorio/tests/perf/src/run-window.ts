// Runs the measurements that wait for the test window, in order, one at a time, checking the machine before each one.
//
//   pnpm --filter @escritorio/perf window --dry-run        # prints the plan and checks the machine, starts nothing
//   pnpm --filter @escritorio/perf window                  # runs everything that is pending, then regenerates the report
//   pnpm --filter @escritorio/perf window --only rnf02,rnf06
//   pnpm --filter @escritorio/perf window --skip rnf0507   # e.g. leave the 35-minute database bench for later
//
// Before you start: plug the laptop in, close browsers and editors, stop the other agents (no Electron, cargo, Vitest
// running), and do not touch the PC while it runs (a visible Electron window opens and the frame rate is measured on it).
// The window opens on the primary display and stays in front: do not cover it.
import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { cliArgs, log, reportFailure } from './cli-util.ts';
import { PERF_DIR } from './paths.ts';
import { RESULTS_DIR, runPreflight, stampName } from './results.ts';
import { WINDOW_PLAN, windowMinutes, type PlanItem } from './window-plan.ts';

/** The items to run: the pending ones (or `only`), minus `skip`, in plan order. Unknown ids are an error. */
export function selectItems(
  plan: readonly PlanItem[],
  only: readonly string[],
  skip: readonly string[],
): PlanItem[] {
  const known = new Set(plan.map((item) => item.id));
  for (const id of [...only, ...skip]) {
    if (!known.has(id)) throw new Error(`unknown item "${id}"; known: ${[...known].join(', ')}`);
  }
  const base =
    only.length > 0
      ? plan.filter((item) => only.includes(item.id))
      : plan.filter((item) => !item.runnableNow);
  return base.filter((item) => !skip.includes(item.id));
}

interface Outcome {
  readonly id: string;
  readonly command: string;
  readonly exitCode: number;
  readonly startedAt: string;
  readonly seconds: number;
}

function runItem(item: PlanItem): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(PERF_DIR, 'src', item.script), ...item.args], {
      cwd: PERF_DIR,
      stdio: 'inherit',
      windowsHide: false,
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve(code ?? 1);
    });
  });
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    args: cliArgs(),
    allowPositionals: false,
    options: {
      'dry-run': { type: 'boolean' },
      only: { type: 'string' },
      skip: { type: 'string' },
    },
  });
  const split = (raw: string | undefined): string[] =>
    (raw ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter((id) => id !== '');
  const items = selectItems(WINDOW_PLAN, split(values.only), split(values.skip));
  log(
    `Window plan: ${String(items.length)} items, about ${String(items.reduce((sum, item) => sum + item.minutes, 0))} min (all pending: ${String(windowMinutes())} min)`,
  );
  for (const [index, item] of items.entries())
    log(
      `  ${String(index + 1)}. ${item.command}  (${String(item.minutes)} min; ${item.needs.join(', ')})`,
    );
  const preflight = runPreflight();
  if (!preflight.clean) {
    log('The machine is not quiet:');
    for (const blocker of preflight.blockers)
      log(`  ${blocker.name} (${String(blocker.pid)}): ${blocker.why}`);
  } else {
    log('The machine is quiet: no other Electron, compiler, test runner or bench.');
  }
  if (values['dry-run'] === true) return preflight.clean ? 0 : 2;
  if (!preflight.clean) throw new Error('stop the processes above and run again');

  const outcomes: Outcome[] = [];
  for (const item of items) {
    const check = runPreflight();
    if (!check.clean) {
      throw new Error(
        `before ${item.id}: ${check.blockers.map((b) => `${b.name} (${String(b.pid)})`).join(', ')} appeared; stopping so no number is taken under load`,
      );
    }
    log();
    log(`=== ${item.id}: ${item.command} ===`);
    const started = performance.now();
    const startedAt = new Date().toISOString();
    const exitCode = await runItem(item);
    outcomes.push({
      id: item.id,
      command: item.command,
      exitCode,
      startedAt,
      seconds: Math.round((performance.now() - started) / 100) / 10,
    });
    log(`=== ${item.id}: exit ${String(exitCode)} ===`);
  }
  const logFile = path.join(RESULTS_DIR, `window-log-${stampName()}.json`);
  await writeFile(logFile, `${JSON.stringify({ outcomes }, null, 2)}\n`, 'utf8');
  log();
  log(`Window log: ${path.relative(PERF_DIR, logFile).replaceAll('\\', '/')}`);
  const reportExit = await new Promise<number>((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(PERF_DIR, 'src', 'report.ts')], {
      cwd: PERF_DIR,
      stdio: 'inherit',
      windowsHide: true,
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve(code ?? 1);
    });
  });
  // Exit code 1 of a measurement means "a limit was violated": a finding, not a failure of the window.
  const broken = outcomes.filter((outcome) => outcome.exitCode === 2);
  return reportExit !== 0 ? reportExit : broken.length > 0 ? 2 : 0;
}

if (import.meta.main) {
  try {
    process.exitCode = await main();
  } catch (error) {
    process.exitCode = reportFailure('window', error);
  }
}

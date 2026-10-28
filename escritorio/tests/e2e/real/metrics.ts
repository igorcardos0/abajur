/* eslint-disable no-console -- command line tool: the console is its output */
// Real-session measurements of the INSTALLED app (O4-QA-02). Three modes, run one at a time:
//
//   pnpm --filter @escritorio/e2e real:metrics -- --mode resources --seconds 120 [--label idle|session]
//   pnpm --filter @escritorio/e2e real:metrics -- --mode latency   --seconds 300
//   pnpm --filter @escritorio/e2e real:metrics -- --mode hooks     [--runs 40] [--synthetic]
//   (add --dry-run to any of them: prints the plan, measures nothing, writes nothing)
//
// resources  RNF-06 on the real app. The installed app does not expose `app.getAppMetrics()` to outsiders, so this
//            sums the same numbers from the OS for every process of the app (Win32_Process: working set, private bytes,
//            kernel+user CPU time). Targets of the real validation: RAM <= 600 MB and idle CPU <= 5 % of the machine.
//            Run it with the app open, the building or office on screen, and NO session working (--label idle); run it
//            again during the real session (--label session: only the RAM is judged, the CPU is reported).
// latency    RNF-02 on the real app: each new spool line (hook write time = `spool_ts`) until its `event_id` is readable
//            in the app's SQLite database (read-only, 50 ms polling). It is the hook -> database leg, a LOWER bound of
//            the hook -> screen latency; the screen leg is checked by eye/print in the script of the validation.
//            Limits: p95 <= 1000 ms, p99 <= 2000 ms. Fewer than 200 events = indicative only.
// hooks      RNF-01 on the real executables: the process floor (a trivial native exe) against `escritorio-hook.exe version`
//            (no spool write, no pipe). Limit: p95 over the floor <= 10 ms. `--synthetic` also runs the observe hook with
//            a harmless PreToolUse payload (it WRITES one spool line per run for the session "abajur-validacao-sintetica":
//            a ghost session to delete afterwards), which is the real observation path; off by default.
import { spawnSync } from 'node:child_process';
import { existsSync, openSync, readSync, closeSync, readdirSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';

import {
  cliArgs,
  appProcesses,
  collectOurs,
  COMMON_OPTIONS,
  isObject,
  listProcesses,
  locationsFromValues,
  percentile,
  readJson,
  Report,
  sleep,
  type Locations,
} from './lib.ts';

export const LIMITS = {
  ramMb: 600,
  idleCpuPercent: 5,
  latencyP95Ms: 1000,
  latencyP99Ms: 2000,
  latencyMinSamples: 200,
  hooksOverFloorP95Ms: 10,
  observeP95Ms: 50,
} as const;

const HELP = `Usage: real:metrics --mode resources|latency|hooks [--seconds <n>] [--label idle|session] [--runs <n>] [--synthetic] [--dry-run]
Exit: 0 within the targets | 1 a target was exceeded | 2 not measurable`;

function numberOf(raw: string | undefined, fallback: number): number {
  const value = raw === undefined ? fallback : Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`invalid number: ${String(raw)}`);
  return value;
}

function median(values: readonly number[]): number {
  return percentile(
    [...values].sort((a, b) => a - b),
    50,
  );
}

const round = (value: number, digits = 1): number =>
  Math.round(value * 10 ** digits) / 10 ** digits;

// ------------------------------------------------------------------ resources

async function resources(
  report: Report,
  where: Locations,
  seconds: number,
  label: string,
): Promise<number> {
  const cores = os.availableParallelism();
  const first = appProcesses(listProcesses(), where.appDir);
  if (first.length === 0) {
    report.add(
      'M0',
      'the app is running',
      'FAIL',
      'no process of the app found (open the installed app first; --app-dir if it is elsewhere)',
    );
    return 2;
  }
  const ramSamples: number[] = [];
  const privateSamples: number[] = [];
  const processCounts: number[] = [];
  let cpuSeconds = 0;
  let wallSeconds = 0;
  let previous = first;
  let previousAt = performance.now();
  const deadline = performance.now() + seconds * 1000;
  while (performance.now() < deadline) {
    await sleep(2000);
    const now = appProcesses(listProcesses(), where.appDir);
    const at = performance.now();
    ramSamples.push(now.reduce((sum, item) => sum + item.workingSetBytes, 0) / 1024 ** 2);
    privateSamples.push(now.reduce((sum, item) => sum + item.privateBytes, 0) / 1024 ** 2);
    processCounts.push(now.length);
    // CPU only from processes alive in both readings (a process that exited would otherwise count its whole life).
    const before = new Map(previous.map((item) => [item.pid, item.cpuSeconds]));
    for (const item of now) {
      const earlier = before.get(item.pid);
      if (earlier !== undefined && item.cpuSeconds >= earlier)
        cpuSeconds += item.cpuSeconds - earlier;
    }
    wallSeconds += (at - previousAt) / 1000;
    previous = now;
    previousAt = at;
  }
  const ramMedian = median(ramSamples);
  const ramMax = Math.max(...ramSamples);
  const machineCpu = wallSeconds > 0 ? (cpuSeconds / wallSeconds / cores) * 100 : Number.NaN;
  report.facts.resources = {
    label,
    seconds: round(wallSeconds),
    samples: ramSamples.length,
    cores,
    processesMedian: median(processCounts),
    ramMbMedian: round(ramMedian),
    ramMbMax: round(ramMax),
    privateMbMedian: round(median(privateSamples)),
    cpuOfMachinePercent: round(machineCpu, 2),
    cpuOfOneCorePercent: round(machineCpu * cores, 2),
  };
  report.add(
    'M1',
    `RAM of all app processes, median (limit ${String(LIMITS.ramMb)} MB)`,
    ramMedian <= LIMITS.ramMb ? 'PASS' : 'FAIL',
    `${String(round(ramMedian))} MB`,
  );
  report.add(
    'M2',
    'RAM, peak of the window',
    ramMax <= LIMITS.ramMb ? 'PASS' : 'FAIL',
    `${String(round(ramMax))} MB over ${String(ramSamples.length)} samples`,
  );
  if (label === 'idle') {
    report.add(
      'M3',
      `idle CPU, share of the machine (limit ${String(LIMITS.idleCpuPercent)} %)`,
      machineCpu <= LIMITS.idleCpuPercent ? 'PASS' : 'FAIL',
      `${String(round(machineCpu, 2))} % (${String(round(machineCpu * cores, 1))} % of one core, ${String(cores)} logical cores)`,
    );
  } else {
    report.add(
      'M3',
      'CPU during the session (reported, not judged)',
      'INFO',
      `${String(round(machineCpu, 2))} % of the machine`,
    );
  }
  return report.failed ? 1 : 0;
}

// ------------------------------------------------------------------ latency

interface Tail {
  offset: number;
  rest: string;
}

function listSpool(spoolDir: string): string[] {
  if (!existsSync(spoolDir)) return [];
  const out: string[] = [];
  for (const day of readdirSync(spoolDir)) {
    const dayDir = path.join(spoolDir, day);
    if (!statSync(dayDir).isDirectory()) continue;
    for (const name of readdirSync(dayDir))
      if (name.endsWith('.jsonl')) out.push(path.join(dayDir, name));
  }
  return out;
}

function readNew(file: string, tail: Tail): { id: string; ts: number }[] {
  const size = statSync(file).size;
  if (size <= tail.offset) return [];
  const handle = openSync(file, 'r');
  const buffer = Buffer.alloc(size - tail.offset);
  readSync(handle, buffer, 0, buffer.length, tail.offset);
  closeSync(handle);
  tail.offset = size;
  const text = tail.rest + buffer.toString('utf8');
  const cut = text.lastIndexOf('\n');
  tail.rest = cut === -1 ? text : text.slice(cut + 1);
  const complete = cut === -1 ? '' : text.slice(0, cut);
  const out: { id: string; ts: number }[] = [];
  for (const line of complete.split(/\r?\n/u)) {
    if (line.trim() === '') continue;
    try {
      const parsed = JSON.parse(line) as unknown;
      if (
        isObject(parsed) &&
        typeof parsed.event_id === 'string' &&
        typeof parsed.spool_ts === 'string'
      ) {
        const ts = Date.parse(parsed.spool_ts);
        if (Number.isFinite(ts)) out.push({ id: parsed.event_id, ts });
      }
    } catch {
      /* a half-written line is picked up on the next read through `rest` */
    }
  }
  return out;
}

async function latency(report: Report, where: Locations, seconds: number): Promise<number> {
  let DatabaseSync: typeof DatabaseSyncType;
  try {
    ({ DatabaseSync } = await import('node:sqlite'));
  } catch {
    report.add('L0', 'node:sqlite available', 'FAIL', 'this Node has no node:sqlite');
    return 2;
  }
  if (!existsSync(where.dbPath)) {
    report.add(
      'L0',
      'app database exists',
      'FAIL',
      `${where.dbPath} not found (open the app once)`,
    );
    return 2;
  }
  const db = new DatabaseSync(where.dbPath, { readOnly: true });
  const lookup = db.prepare('SELECT 1 AS found FROM events WHERE event_id = ?');
  const tails = new Map<string, Tail>();
  for (const file of listSpool(where.spoolDir))
    tails.set(file, { offset: statSync(file).size, rest: '' });
  console.log(
    `watching ${String(tails.size)} existing spool files for new lines for ${String(seconds)} s; work in Claude Code now...`,
  );

  const pending = new Map<string, number>();
  const latencies: number[] = [];
  let lost = 0;
  const LOST_AFTER_MS = 10_000;
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline || pending.size > 0) {
    for (const file of listSpool(where.spoolDir)) {
      let tail = tails.get(file);
      if (tail === undefined) {
        tail = { offset: 0, rest: '' };
        tails.set(file, tail);
      }
      for (const line of readNew(file, tail)) pending.set(line.id, line.ts);
    }
    const now = Date.now();
    for (const [id, ts] of pending) {
      if (lookup.get(id) !== undefined) {
        latencies.push(now - ts);
        pending.delete(id);
      } else if (now - ts > LOST_AFTER_MS) {
        lost += 1;
        pending.delete(id);
      }
    }
    if (Date.now() >= deadline && pending.size === 0) break;
    await sleep(50);
  }
  db.close();
  const sorted = [...latencies].sort((a, b) => a - b);
  const p95 = percentile(sorted, 95);
  const p99 = percentile(sorted, 99);
  report.facts.latency = {
    samples: sorted.length,
    lost,
    p50Ms: percentile(sorted, 50),
    p95Ms: p95,
    p99Ms: p99,
    maxMs: sorted.at(-1) ?? null,
    pollingErrorMs: 50,
  };
  if (sorted.length === 0) {
    report.add(
      'L1',
      'events measured',
      'FAIL',
      'no new spool line appeared (was a session running with the hooks installed?)',
    );
    return 2;
  }
  report.add(
    'L1',
    `events measured (indicative below ${String(LIMITS.latencyMinSamples)})`,
    sorted.length >= LIMITS.latencyMinSamples ? 'PASS' : 'WARN',
    String(sorted.length),
  );
  report.add(
    'L2',
    'events lost (in the spool, not in the database after 10 s)',
    lost === 0 ? 'PASS' : 'FAIL',
    String(lost),
  );
  report.add(
    'L3',
    `hook -> database p95 (limit ${String(LIMITS.latencyP95Ms)} ms, +-50 ms polling)`,
    p95 <= LIMITS.latencyP95Ms ? 'PASS' : 'FAIL',
    `${String(round(p95, 0))} ms`,
  );
  report.add(
    'L4',
    `hook -> database p99 (limit ${String(LIMITS.latencyP99Ms)} ms)`,
    p99 <= LIMITS.latencyP99Ms ? 'PASS' : 'FAIL',
    `${String(round(p99, 0))} ms`,
  );
  return report.failed ? 1 : 0;
}

// ------------------------------------------------------------------ hooks

function timeRuns(exe: string, args: string[], runs: number, input?: string): number[] {
  const times: number[] = [];
  for (let index = 0; index < runs + 3; index++) {
    const started = performance.now();
    spawnSync(exe, args, {
      windowsHide: true,
      ...(input === undefined ? {} : { input }),
      timeout: 15_000,
    });
    if (index >= 3) times.push(performance.now() - started); // 3 warm-up runs dropped
  }
  return times.sort((a, b) => a - b);
}

function hooks(report: Report, where: Locations, runs: number, synthetic: boolean): number {
  // The folder the installed hooks really run from (settings.json), else the packaged default.
  let binDir = where.appDir === null ? null : path.join(where.appDir, 'resources', 'hooks');
  if (existsSync(where.settingsPath)) {
    const ours = collectOurs(readJson(where.settingsPath));
    if (ours[0] !== undefined) binDir = path.dirname(ours[0].command);
  }
  if (binDir === null || !existsSync(path.join(binDir, 'escritorio-hook.exe'))) {
    report.add(
      'H0',
      'installed hook executable found',
      'FAIL',
      `${binDir ?? '(app not installed)'}\\escritorio-hook.exe (--app-dir)`,
    );
    return 2;
  }
  const floorExe = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'hostname.exe');
  const floor = timeRuns(floorExe, [], runs);
  const version = timeRuns(path.join(binDir, 'escritorio-hook.exe'), ['version'], runs);
  const floorP95 = percentile(floor, 95);
  const versionP95 = percentile(version, 95);
  report.facts.hooks = {
    runs,
    floorP50Ms: round(percentile(floor, 50)),
    floorP95Ms: round(floorP95),
    versionP50Ms: round(percentile(version, 50)),
    versionP95Ms: round(versionP95),
  };
  report.add(
    'H1',
    `process floor (hostname.exe), p95 of ${String(runs)}`,
    'INFO',
    `${String(round(floorP95))} ms`,
  );
  report.add(
    'H2',
    `escritorio-hook.exe start-up, p95 over the floor (limit ${String(LIMITS.hooksOverFloorP95Ms)} ms)`,
    versionP95 - floorP95 <= LIMITS.hooksOverFloorP95Ms ? 'PASS' : 'FAIL',
    `${String(round(versionP95 - floorP95))} ms (p95 ${String(round(versionP95))} ms)`,
  );
  if (synthetic) {
    const payload = JSON.stringify({
      hook_event_name: 'PreToolUse',
      session_id: 'abajur-validacao-sintetica',
      tool_name: 'Read',
      tool_input: { file_path: 'C:\\validacao\\exemplo.txt' },
      cwd: 'C:\\validacao',
    });
    const observe = timeRuns(
      path.join(binDir, 'escritorio-hook.exe'),
      ['observe', '--escritorio-hook=v1'],
      runs,
      payload,
    );
    const p95 = percentile(observe, 95);
    report.add(
      'H3',
      `observe hook with a PreToolUse payload, p95 (limit ${String(LIMITS.observeP95Ms)} ms)`,
      p95 <= LIMITS.observeP95Ms ? 'PASS' : 'FAIL',
      `${String(round(p95))} ms; wrote ${String(runs + 3)} spool lines for the ghost session "abajur-validacao-sintetica": delete that project in the app afterwards`,
    );
  } else {
    report.add(
      'H3',
      'observe hook with a real payload',
      'INFO',
      'skipped (no --synthetic): the real session in the validation exercises it; real:post-install checks the spool',
    );
  }
  return report.failed ? 1 : 0;
}

// ------------------------------------------------------------------ main

async function main(): Promise<number> {
  const { values } = parseArgs({
    args: cliArgs(),
    options: {
      ...COMMON_OPTIONS,
      mode: { type: 'string' },
      seconds: { type: 'string' },
      label: { type: 'string' },
      runs: { type: 'string' },
      synthetic: { type: 'boolean' },
    },
  });
  if (values.help === true || values.mode === undefined) {
    console.log(HELP);
    return values.help === true ? 0 : 2;
  }
  const dryRun = values['dry-run'] === true;
  const where = locationsFromValues(values);
  const report = new Report(`Real metrics (${values.mode})`, dryRun);
  const label = values.label ?? 'idle';
  console.log(`app folder: ${where.appDir ?? '(not found)'}  data: ${where.dataDir}\n`);
  if (dryRun) {
    console.log(
      `(dry-run) mode ${values.mode}: would sample for ${values.seconds ?? 'the default time'} s; nothing is measured or written.`,
    );
    console.log(
      `(dry-run) targets: RAM <= ${String(LIMITS.ramMb)} MB, idle CPU <= ${String(LIMITS.idleCpuPercent)} %, hook->db p95 <= ${String(LIMITS.latencyP95Ms)} ms / p99 <= ${String(LIMITS.latencyP99Ms)} ms, hook over floor p95 <= ${String(LIMITS.hooksOverFloorP95Ms)} ms`,
    );
    report.save(where.evidenceDir, `metrics-${values.mode}`);
    return 0;
  }
  let code: number;
  switch (values.mode) {
    case 'resources':
      code = await resources(report, where, numberOf(values.seconds, 120), label);
      break;
    case 'latency':
      code = await latency(report, where, numberOf(values.seconds, 300));
      break;
    case 'hooks':
      code = hooks(report, where, numberOf(values.runs, 40), values.synthetic === true);
      break;
    default:
      console.log(HELP);
      return 2;
  }
  report.facts.mode = values.mode;
  report.save(where.evidenceDir, `metrics-${values.mode}-${label}`);
  report.finish();
  return code;
}

process.exitCode = await main();

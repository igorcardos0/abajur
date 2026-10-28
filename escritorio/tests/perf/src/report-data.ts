// Turns the JSON files of tests/perf/results into one row per item of the window plan (result text, verdict, details).
// Pure functions over parsed JSON, so the report can be regenerated at any time and every rule is unit tested: a row with
// no result file is NAO_VERIFICADO_AGUARDA_JANELA, a number is never invented.
import { spread, type Verdict } from './rnf.ts';
import type { PlanItem } from './window-plan.ts';

export type Json = Record<string, unknown>;

export interface LoadedFile {
  /** File name inside results/. */
  readonly name: string;
  readonly json: Json;
}

export interface ReportRow {
  readonly item: PlanItem;
  readonly result: string;
  /** null: the row is informative (it is not a requirement), e.g. the 9-agent point of the curve. */
  readonly verdict: Verdict | null;
  readonly details: readonly string[];
  readonly sources: readonly string[];
}

const record = (value: unknown): Json | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Json)
    : undefined;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const num = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : Number.NaN;
const text = (value: unknown, fallback = '?'): string =>
  typeof value === 'string' ? value : fallback;
const f = (value: number, digits = 1): string =>
  Number.isFinite(value) ? value.toFixed(digits) : 'n/a';

/** The newest `count` files whose name starts with one of the prefixes (names carry an ISO stamp, so they sort by time). */
export function newest(
  files: readonly LoadedFile[],
  prefixes: readonly string[],
  count: number,
): LoadedFile[] {
  return files
    .filter((file) => prefixes.some((prefix) => file.name.startsWith(prefix)))
    .sort((a, b) => b.name.localeCompare(a.name))
    .slice(0, count);
}

const PENDING: Verdict = 'NAO_VERIFICADO_AGUARDA_JANELA';

function pending(item: PlanItem): ReportRow {
  return {
    item,
    result: 'not measured yet',
    verdict: item.id === 'rnf04-9' ? null : PENDING,
    details: [item.note],
    sources: [],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// RNF-04

function fpsRow(
  item: PlanItem,
  files: readonly LoadedFile[],
  agents: number,
  informative: boolean,
): ReportRow {
  const runs = newest(files, item.resultPrefixes, 3).filter(
    (file) => record(file.json.scene)?.agentCount === agents,
  );
  if (runs.length === 0) return pending(item);
  const col = (pick: (run: Json) => number) => spread(runs.map((file) => pick(file.json)));
  const trace = (run: Json, group: 'fps' | 'frameMs', key: string): number =>
    num(record(record(record(record(run.measurement)?.trace)?.summary)?.[group])?.[key]);
  const p50 = col((run) => trace(run, 'fps', 'p50'));
  const p5 = col((run) => trace(run, 'fps', 'p5'));
  const ms95 = col((run) => trace(run, 'frameMs', 'p95'));
  const ms99 = col((run) => trace(run, 'frameMs', 'p99'));
  const exits = runs.map((file) => num(file.json.exitCode));
  const proves = runs.filter((file) => file.json.provesM6 === true).length;
  const strict = runs.filter((file) => record(file.json.rnf04)?.strictPass === true).length;
  const first = runs[0]?.json ?? {};
  const env = record(first.environment);
  const display = record(env?.display);
  const gpu = record(env?.gpu);
  const budget = num(record(first.rnf04)?.frameBudgetMs);
  const verdict: Verdict | null = informative
    ? null
    : runs.length < 3
      ? 'NAO_VERIFICADO'
      : exits.includes(2)
        ? 'NAO_VERIFICADO'
        : exits.includes(1)
          ? 'NAO_ATENDIDO'
          : proves === runs.length
            ? 'ATENDIDO'
            : 'NAO_VERIFICADO';
  return {
    item,
    result: `${String(runs.length)} runs: fps p50 ${f(p50.median)} (${f(p50.min)}-${f(p50.max)}), p5 ${f(p5.median)} (${f(p5.min)}-${f(p5.max)}), frame p95 ${f(ms95.median, 2)} ms (${f(ms95.min, 2)}-${f(ms95.max, 2)}), p99 ${f(ms99.median, 2)} ms`,
    verdict,
    details: [
      `variation between runs (range / median): fps p50 ${f(p50.rangePercent)} %, fps p5 ${f(p5.rangePercent)} %, frame p95 ${f(ms95.rangePercent)} %`,
      `budget applied ${f(budget, 2)} ms (display ${String(display?.refreshHz)} Hz); literal 16 ms met in ${String(strict)} of ${String(runs.length)} runs`,
      `agentCount ${String(agents)} proved in the JSON of every run; counts as M6 proof in ${String(proves)} of ${String(runs.length)} runs`,
      `GPU ${text(gpu?.activeDevice)}; hardware accelerated ${String(gpu?.hardwareAccelerated)}; display ${String(display?.width)}x${String(display?.height)} @ ${String(display?.refreshHz)} Hz; battery ${String(first.conditions && record(first.conditions)?.onBatteryPower)}`,
      ...(runs.length < 3 ? [`only ${String(runs.length)} of the 3 runs the gate asks for`] : []),
    ],
    sources: runs.map((file) => file.name),
  };
}

function selfTestRow(item: PlanItem, files: readonly LoadedFile[]): ReportRow {
  const pages = newest(files, ['fps-page-'], 4);
  if (pages.length === 0) return pending(item);
  return {
    item,
    result: `${String(pages.length)} result files of the test pages`,
    verdict: null,
    details: [
      'the meter validation is read from the files; the pass/fail of the self-test is the exit code of the command',
    ],
    sources: pages.map((file) => file.name),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Envelope based rows

function envelopeVerdict(json: Json): Verdict {
  const v = text(json.verdict, 'NAO_VERIFICADO');
  return v as Verdict;
}

function reasons(json: Json): string[] {
  return list(json.reasons).map((r) => text(r, ''));
}

function latencyRow(item: PlanItem, files: readonly LoadedFile[]): ReportRow {
  const file = newest(files, item.resultPrefixes, 1)[0];
  if (file === undefined) return pending(item);
  const data = record(file.json.data);
  const conditions = list(data?.conditions).map(record);
  const lines = conditions.map((c) => {
    const v = record(c?.verdict);
    return `${text(c?.condition)}: ${String(v?.samples)} seen, ${String(v?.lost)} lost, p50 ${f(num(v?.p50Ms))} ms, p95 ${f(num(v?.p95Ms))} ms, p99 ${f(num(v?.p99Ms))} ms, max ${f(num(v?.maxMs))} ms (clock error <= ${f(num(record(c?.clock)?.errorMs), 2)} ms, ${c?.usedPaintTime === true ? 'paint' : 'DOM'} time)`;
  });
  return {
    item,
    result: lines.join(' | '),
    verdict: envelopeVerdict(file.json),
    details: reasons(file.json),
    sources: [file.name],
  };
}

function resourcesRow(item: PlanItem, files: readonly LoadedFile[]): ReportRow {
  const file = newest(files, item.resultPrefixes, 1)[0];
  if (file === undefined) return pending(item);
  const data = record(file.json.data);
  const states = list(data?.states).map(record);
  const lines = states.map((s) => {
    const v = record(s?.verdict);
    return `${text(s?.state)}: RAM median ${f(num(v?.ramMbMedian))} MB (peak ${f(num(v?.ramMbMax))}, private ${f(num(s?.privateMbMedian))}), CPU ${f(num(v?.cpuOfMachinePercent), 2)} % of the machine (${f(num(v?.cpuOfOneCorePercent))} % of one core)`;
  });
  const cold = record(data?.coldStart);
  lines.push(
    `cold start median ${f(num(cold?.medianMs), 0)} ms (runs ${list(cold?.runsMs).map(String).join(', ')})`,
  );
  return {
    item,
    result: lines.join(' | '),
    verdict: envelopeVerdict(file.json),
    details: reasons(file.json),
    sources: [file.name],
  };
}

function hooksRow(item: PlanItem, files: readonly LoadedFile[]): ReportRow {
  const file = newest(files, item.resultPrefixes, 1)[0];
  if (file === undefined) return pending(item);
  const median = record(record(file.json.data)?.median);
  const rows = list(median?.rows).map(record);
  const lines = rows.map(
    (r) =>
      `${text(r?.label)}: p95 ${f(num(r?.p95Ms))} ms (floor ${f(num(median?.floorP95Ms))}, over floor ${f(num(r?.p95OverFloorMs))})`,
  );
  return {
    item,
    result: lines.join(' | '),
    verdict: envelopeVerdict(file.json),
    details: [
      `literal criterion met: ${String(median?.literalPass)}; over-floor criterion (L-QA-02) met: ${String(median?.overFloorPass)}`,
      ...reasons(file.json),
    ],
    sources: [file.name],
  };
}

function dbRow(item: PlanItem, files: readonly LoadedFile[]): ReportRow {
  const replay = newest(files, ['rnf-05-replay-'], 1)[0];
  const database = newest(files, ['rnf-07-database-'], 1)[0];
  if (replay === undefined || database === undefined) return pending(item);
  const checks = record(record(replay.json.data)?.checks);
  const summarize = (name: string): string =>
    list(checks?.[name])
      .map(record)
      .map(
        (c) =>
          `${text(c?.label)} ${f(num(c?.actual), 1)} (${c?.kind === 'min' ? '>=' : '<='} ${f(num(c?.limit), 0)})`,
      )
      .join('; ');
  const v5 = envelopeVerdict(replay.json);
  const v7 = envelopeVerdict(database.json);
  const verdict: Verdict =
    v5 === 'NAO_ATENDIDO' || v7 === 'NAO_ATENDIDO'
      ? 'NAO_ATENDIDO'
      : v5 === 'ATENDIDO' && v7 === 'ATENDIDO'
        ? 'ATENDIDO'
        : 'NAO_VERIFICADO';
  return {
    item,
    result: `RNF-05: ${summarize('rnf05')} | RNF-07: ${summarize('rnf07')}`,
    verdict,
    details: [...reasons(replay.json), ...reasons(database.json)],
    sources: [replay.name, database.name],
  };
}

function integrityRow(item: PlanItem, files: readonly LoadedFile[]): ReportRow {
  // A run of one condition (`--only`) is a partial run: it never stands for the whole requirement.
  const complete = files.filter((entry) => record(record(entry.json.data)?.config)?.only == null);
  const file = newest(complete, item.resultPrefixes, 1)[0];
  if (file === undefined) return { ...pending(item), verdict: 'NAO_VERIFICADO', result: 'not run' };
  const conditions = list(record(file.json.data)?.conditions).map(record);
  const lines = conditions.map((c) => {
    const v = record(c?.verdict);
    return `${text(c?.condition)}: ${String(v?.expected)} expected, ${String(record(c?.db)?.rows)} in the database, ${String(v?.missing)} missing, ${String(v?.duplicated)} duplicated, ${String(v?.unexpected)} invented, ${String(list(c?.kindDifferences).length)} kind differences`;
  });
  return {
    item,
    result: lines.join(' | '),
    verdict: envelopeVerdict(file.json),
    details: reasons(file.json),
    sources: [file.name],
  };
}

const STAMP = /(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)/;

/** True when the stamp in the file name is at or after `since` (`2026-10-28T12-50`, a prefix of a stamp). */
export function isFromWindow(name: string, since: string): boolean {
  const stamp = STAMP.exec(name)?.[1];
  return stamp !== undefined && stamp >= since;
}

/**
 * One row per item of the plan, in plan order. Only files stamped at or after `since` count: a result of an earlier
 * round (another build, another machine state) is never mistaken for a result of this window.
 */
export function buildRows(
  plan: readonly PlanItem[],
  allFiles: readonly LoadedFile[],
  since = '0000',
): ReportRow[] {
  const files = allFiles.filter((file) => isFromWindow(file.name, since));
  const apps = files.filter((file) => file.json.target === 'app' && file.name.startsWith('fps-'));
  const pages = files.filter((file) => file.json.target === 'page');
  const envelopes = files.filter(
    (file) => typeof file.json.rnf === 'string' && file.json.smoke === false,
  );
  return plan.map((item) => {
    switch (item.id) {
      case 'self-test':
      case 'self-test-after':
        return selfTestRow(item, pages);
      case 'rnf04-33':
        return fpsRow(item, apps, 33, false);
      case 'rnf04-9':
        return fpsRow(item, apps, 9, true);
      case 'rnf01':
        return hooksRow(item, envelopes);
      case 'rnf02':
        return latencyRow(item, envelopes);
      case 'rnf06':
        return resourcesRow(item, envelopes);
      case 'rnf0507':
        return dbRow(item, envelopes);
      case 'rnf03':
        return integrityRow(item, envelopes);
      default:
        return pending(item);
    }
  });
}

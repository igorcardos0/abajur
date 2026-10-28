// RNF-06 (resources at rest): turns what `app.getAppMetrics()` reports into the samples `evaluateResources` judges.
// The metrics are read in the main process of the app under test and cover EVERY process of the app (browser, GPU,
// renderer, utility): the RAM of the gate is their sum.
import type { ResourceSample } from './rnf.ts';

/** The fields of `Electron.ProcessMetric` this module reads (memory in KB, CPU in seconds). */
export interface ProcessMetric {
  readonly pid: number;
  readonly type: string;
  readonly name?: string;
  readonly cpu: { readonly cumulativeCPUUsage?: number; readonly percentCPUUsage?: number };
  readonly memory: { readonly workingSetSize: number; readonly privateBytes?: number };
}

const KB_PER_MB = 1024;

export interface MetricsSample extends ResourceSample {
  /** Private bytes summed over the processes (Windows): memory only the app uses, without shared DLL pages. */
  readonly privateMb: number;
  readonly processes: number;
}

/** One reading of `getAppMetrics()` at `tMs` after the first one. */
export function toSample(metrics: readonly ProcessMetric[], tMs: number): MetricsSample {
  let workingKb = 0;
  let privateKb = 0;
  let cpuSeconds = 0;
  for (const metric of metrics) {
    workingKb += metric.memory.workingSetSize;
    privateKb += metric.memory.privateBytes ?? 0;
    cpuSeconds += metric.cpu.cumulativeCPUUsage ?? 0;
  }
  return {
    tMs,
    ramMb: workingKb / KB_PER_MB,
    privateMb: privateKb / KB_PER_MB,
    cpuSeconds,
    processes: metrics.length,
  };
}

export interface TypeBreakdown {
  readonly type: string;
  readonly processes: number;
  readonly workingSetMb: number;
  readonly privateMb: number;
}

/** RAM per process type (Browser, Tab, GPU, Utility...), largest first: where the megabytes are. */
export function breakdownByType(metrics: readonly ProcessMetric[]): TypeBreakdown[] {
  const byType = new Map<string, { processes: number; workingKb: number; privateKb: number }>();
  for (const metric of metrics) {
    const entry = byType.get(metric.type) ?? { processes: 0, workingKb: 0, privateKb: 0 };
    entry.processes += 1;
    entry.workingKb += metric.memory.workingSetSize;
    entry.privateKb += metric.memory.privateBytes ?? 0;
    byType.set(metric.type, entry);
  }
  return [...byType.entries()]
    .map(([type, entry]) => ({
      type,
      processes: entry.processes,
      workingSetMb: Math.round((entry.workingKb / KB_PER_MB) * 10) / 10,
      privateMb: Math.round((entry.privateKb / KB_PER_MB) * 10) / 10,
    }))
    .sort((a, b) => b.workingSetMb - a.workingSetMb);
}

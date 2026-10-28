// Reading of the main process log in the smoke (O2-IN-05.1). The main writes stable codes only:
//   `[runtime] <code>`   -> src/main/ipc/runtime.ts / runtime-electron.ts (`warn(code)`, no data)
//   `[control] <...>`    -> src/main/control/index.ts (`server down (<code>)`) and src/main/control-up-log.ts (`server up`)
// A clean, isolated run (no API key, no hooks, an empty Claude config folder) logs NO `[runtime]` line at all and
// exactly one `[control] server up`. Anything else is reported, and the codes below are failures in themselves.
// Pure; tested by src/main/smoke-log.test.ts.

/** Failures of the runtime composition that the smoke names explicitly (O2-IN-05.1 checks b and d). */
export const INGEST_FAILURE_CODES: readonly string[] = [
  'ingest_worker_missing',
  'ingest_start_failed',
  'start_failed',
];
export const HOST_FAILURE_PREFIXES: readonly string[] = ['session_host_start_failed', 'host_'];

/** `[runtime]` codes accepted in a clean run. None today; add one here WITH the reason when a code becomes expected. */
export const EXPECTED_RUNTIME_CODES: readonly string[] = [];

export interface MainLogSummary {
  /** Codes of the `[runtime] <code>` lines, in order. */
  readonly runtime: readonly string[];
  /** The `[control] ...` lines, in order, without the prefix. */
  readonly control: readonly string[];
  readonly controlUpCount: number;
  readonly controlDown: readonly string[];
  /** `[runtime]` codes that are not in {@link EXPECTED_RUNTIME_CODES}. */
  readonly unexpectedRuntime: readonly string[];
  readonly ingestFailures: readonly string[];
  readonly hostFailures: readonly string[];
}

/** Strips a leading process/stream marker some terminals add; keeps the rest of the line untouched. */
function lineBody(line: string): string {
  const index = line.indexOf('[');
  return index === -1 ? line : line.slice(index);
}

export function summarizeMainLog(lines: readonly string[]): MainLogSummary {
  const runtime: string[] = [];
  const control: string[] = [];
  for (const raw of lines) {
    const line = lineBody(raw.trim());
    if (line.startsWith('[runtime] ')) runtime.push(line.slice('[runtime] '.length).trim());
    else if (line.startsWith('[control] ')) control.push(line.slice('[control] '.length).trim());
  }
  const isIngestFailure = (code: string): boolean =>
    INGEST_FAILURE_CODES.includes(code) || code.startsWith('ingest:');
  return {
    runtime,
    control,
    controlUpCount: control.filter((line) => line === 'server up').length,
    controlDown: control.filter((line) => line.startsWith('server down')),
    unexpectedRuntime: runtime.filter((code) => !EXPECTED_RUNTIME_CODES.includes(code)),
    ingestFailures: runtime.filter(isIngestFailure),
    hostFailures: runtime.filter((code) =>
      HOST_FAILURE_PREFIXES.some((prefix) => code.startsWith(prefix)),
    ),
  };
}

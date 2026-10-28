// Who owns the dev renderer port (SEC-037 / SR-080 / SC-13). `pnpm dev` loads whatever answers on
// http://127.0.0.1:3417 into an Electron window that has the preload (and, in dev, the control channel and the SDK).
// Another account, WSL or a container that listens there first would be loaded as if it were `next dev`. Before the
// window opens, dev.ts asks Windows which process listens on the port and accepts it only when it is the Next.js server
// started by the same `pnpm dev` (turbo) tree as this script. Anything else aborts with "servidor de dev não reconhecido".
//
// The decision (`judgePortOwner`) is a pure function over a snapshot (listeners + process table), so it is tested with
// tables built by hand; `readSnapshot` is the only part that talks to the system (PowerShell, hidden window, read-only).
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface ProcessInfo {
  readonly pid: number;
  readonly ppid: number;
  readonly name: string;
  readonly commandLine: string;
  /**
   * Creation time (ms since the epoch, `Win32_Process.CreationDate`). SEC-058: a parent link is trusted only when the
   * parent is not younger than the child, so a recycled PID (a new process that got the PID of a dead parent) never
   * links a process to the trusted `pnpm dev` tree. Missing = the link is not trusted.
   */
  readonly created?: number;
}

export interface PortSnapshot {
  /** PIDs that listen (any address) on the port. */
  readonly listenerPids: readonly number[];
  readonly processes: readonly ProcessInfo[];
}

export interface OwnerVerdict {
  readonly ok: boolean;
  /** One line, no command line and no environment (the other process is not trusted). */
  readonly reason: string;
}

/** Processes that may be the common ancestor of this script and the Next.js server: the `pnpm dev` tree itself. */
const TRUSTED_COMMON_ANCESTORS = /^(turbo|pnpm|npm|node)(\.exe)?$/i;
/** The Next.js server runs as `node` from `node_modules/next/dist/...` (bin/next, then server/lib/start-server). */
const NEXT_SERVER_COMMAND = /[\\/]next[\\/]dist[\\/]/i;
const MAX_DEPTH = 64;

/**
 * Whether `parent` really is the parent of `child` and not a later process that reused the dead parent's PID
 * (SEC-058): both creation times are known and the parent was created no later than the child.
 */
export function isGenuineParent(child: ProcessInfo, parent: ProcessInfo | undefined): boolean {
  if (parent === undefined || child.created === undefined || parent.created === undefined) {
    return false;
  }
  return parent.created <= child.created;
}

/**
 * The process itself and its ancestors, nearest first. Stops at a missing parent, a parent younger than its child (PID
 * recycled, SEC-058), a parent without a creation time, a repeated PID or MAX_DEPTH.
 */
export function ancestorChain(pid: number, byPid: ReadonlyMap<number, ProcessInfo>): number[] {
  const chain: number[] = [];
  const seen = new Set<number>();
  let current: number | undefined = pid;
  while (current !== undefined && !seen.has(current) && chain.length < MAX_DEPTH) {
    chain.push(current);
    seen.add(current);
    const info = byPid.get(current);
    if (info === undefined || info.ppid === 0) break;
    current = isGenuineParent(info, byPid.get(info.ppid)) ? info.ppid : undefined;
  }
  return chain;
}

/**
 * Accepts the listeners of the port only when EVERY one of them is a Node process running the Next.js server and shares
 * with `selfPid` (the dev.ts process) a common ancestor that belongs to the `pnpm dev` tree (turbo, pnpm, npm or node),
 * not a shell or a terminal: a process started by hand from the same terminal does not qualify.
 */
export interface JudgeOptions {
  /**
   * The checking process itself may be the common ancestor (the smoke in `--dev` starts `next dev` as its own child).
   * Off for dev.ts, where `next dev` is a sibling under turbo.
   */
  readonly selfMayBeAncestor?: boolean;
}

export function judgePortOwner(
  snapshot: PortSnapshot,
  selfPid: number,
  options: JudgeOptions = {},
): OwnerVerdict {
  const byPid = new Map(snapshot.processes.map((info) => [info.pid, info]));
  if (snapshot.listenerPids.length === 0) {
    return { ok: false, reason: 'nobody listens on the port' };
  }
  const selfChain = new Set(ancestorChain(selfPid, byPid));
  if (options.selfMayBeAncestor !== true) selfChain.delete(selfPid);
  for (const pid of new Set(snapshot.listenerPids)) {
    const owner = byPid.get(pid);
    if (owner === undefined)
      return { ok: false, reason: `the owner (pid ${String(pid)}) is not visible` };
    const label = `pid ${String(pid)} (${owner.name})`;
    if (!/^node(\.exe)?$/i.test(owner.name)) {
      return { ok: false, reason: `${label} is not a Node process` };
    }
    if (!NEXT_SERVER_COMMAND.test(owner.commandLine)) {
      return { ok: false, reason: `${label} is not running the Next.js server` };
    }
    const common = ancestorChain(pid, byPid).find((ancestor) => selfChain.has(ancestor));
    if (common === undefined) {
      return { ok: false, reason: `${label} does not descend from this \`pnpm dev\` tree` };
    }
    const ancestor = byPid.get(common);
    const trusted =
      ancestor !== undefined &&
      (TRUSTED_COMMON_ANCESTORS.test(ancestor.name) ||
        (options.selfMayBeAncestor === true && common === selfPid));
    if (!trusted) {
      return {
        ok: false,
        reason: `${label} shares only ${ancestor?.name ?? `pid ${String(common)}`} with this script, which is not the \`pnpm dev\` tree`,
      };
    }
  }
  return { ok: true, reason: 'the Next.js server of this `pnpm dev` tree owns the port' };
}

function toInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;
}

function asArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  return value === undefined || value === null ? [] : [value];
}

/** Parses the JSON printed by the PowerShell script below. Throws when it is not the expected shape. */
export function parseSnapshot(json: string): PortSnapshot {
  const raw: unknown = JSON.parse(json);
  if (typeof raw !== 'object' || raw === null) throw new Error('snapshot is not an object');
  const record = raw as Record<string, unknown>;
  const listenerPids = asArray(record.listeners).flatMap((entry) => {
    const pid = toInt((entry as { pid?: unknown } | null)?.pid);
    return pid === undefined ? [] : [pid];
  });
  const processes = asArray(record.processes).flatMap((entry): ProcessInfo[] => {
    const item = entry as Record<string, unknown> | null;
    const pid = toInt(item?.pid);
    const ppid = toInt(item?.ppid);
    if (item === null || pid === undefined || ppid === undefined) return [];
    const created =
      typeof item.created === 'number' && Number.isFinite(item.created) ? item.created : undefined;
    return [
      {
        pid,
        ppid,
        name: typeof item.name === 'string' ? item.name : '',
        commandLine: typeof item.commandLine === 'string' ? item.commandLine : '',
        ...(created === undefined ? {} : { created }),
      },
    ];
  });
  if (processes.length === 0) throw new Error('snapshot has no process');
  return { listenerPids, processes };
}

function powershellScript(port: number): string {
  return [
    "$ErrorActionPreference = 'Stop'",
    `$listeners = @(Get-NetTCPConnection -LocalPort ${String(port)} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { [pscustomobject]@{ pid = [int]$_.OwningProcess } })`,
    '$processes = @(Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ pid = [int]$_.ProcessId; ppid = [int]$_.ParentProcessId; name = [string]$_.Name; commandLine = [string]$_.CommandLine; created = $(if ($_.CreationDate) { ([datetimeoffset]$_.CreationDate).ToUnixTimeMilliseconds() } else { $null }) } })',
    '[pscustomobject]@{ listeners = $listeners; processes = $processes } | ConvertTo-Json -Depth 4 -Compress',
  ].join('; ');
}

/** Reads the listeners of `port` and the process table (read-only, hidden window). Windows only. */
export async function readSnapshot(port: number): Promise<PortSnapshot> {
  if (process.platform !== 'win32') {
    throw new Error('the port owner check needs Windows (Get-NetTCPConnection)');
  }
  const encoded = Buffer.from(powershellScript(port), 'utf16le').toString('base64');
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    { windowsHide: true, timeout: 30_000, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' },
  );
  return parseSnapshot(stdout);
}

export class PortOwnerError extends Error {
  constructor(port: number, reason: string) {
    super(
      `servidor de dev não reconhecido na porta ${String(port)}: ${reason}. ` +
        'Use `pnpm dev` na raiz (um só comando sobe o Next e o Electron); se a porta está presa, veja docs/infra/runbook.md §10.',
    );
    this.name = 'PortOwnerError';
  }
}

export interface AssertOptions extends JudgeOptions {
  /** PID of this script. */
  readonly selfPid?: number;
  /** Replaces the system read (tests). */
  readonly snapshot?: (port: number) => Promise<PortSnapshot>;
}

/**
 * Throws {@link PortOwnerError} unless the owner of `port` is the Next.js server of this `pnpm dev` tree. Returns the
 * verified listener PIDs, sorted (the baseline of {@link watchPortOwner}).
 */
export async function assertPortOwner(
  port: number,
  options: AssertOptions = {},
): Promise<readonly number[]> {
  const read = options.snapshot ?? readSnapshot;
  let verdict: OwnerVerdict;
  let snapshot: PortSnapshot;
  try {
    snapshot = await read(port);
    verdict = judgePortOwner(snapshot, options.selfPid ?? process.pid, options);
  } catch (error) {
    // Failing to find out is a failure: the window never opens on a guess.
    throw new PortOwnerError(
      port,
      `could not read the port owner (${error instanceof Error ? error.message : String(error)})`,
    );
  }
  if (!verdict.ok) throw new PortOwnerError(port, verdict.reason);
  return [...new Set(snapshot.listenerPids)].sort((a, b) => a - b);
}

/**
 * PIDs listening on `port` from `netstat -ano -p TCP` (a native exe, cheap enough to poll every second; read-only,
 * hidden window). A listening socket is recognised by its foreign address `0.0.0.0:0` / `[::]:0`, not by the state
 * word, which is translated on non-English Windows ("ESCUTANDO").
 */
export function parseNetstatListeners(output: string, port: number): number[] {
  const pids = new Set<number>();
  const suffix = `:${String(port)}`;
  for (const line of output.split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 5 || cols[0]?.toUpperCase() !== 'TCP') continue;
    const local = cols[1];
    const foreign = cols[2];
    if (!local?.endsWith(suffix)) continue;
    if (foreign !== '0.0.0.0:0' && foreign !== '[::]:0') continue;
    const pid = Number(cols[cols.length - 1]);
    if (Number.isInteger(pid) && pid > 0) pids.add(pid);
  }
  return [...pids].sort((a, b) => a - b);
}

/** {@link parseNetstatListeners} over the real `netstat`. Windows only. */
export async function readListenerPids(port: number): Promise<number[]> {
  const { stdout } = await execFileAsync('netstat.exe', ['-ano', '-p', 'TCP'], {
    windowsHide: true,
    timeout: 10_000,
    maxBuffer: 16 * 1024 * 1024,
    encoding: 'utf8',
  });
  return parseNetstatListeners(stdout, port);
}

export interface WatchOptions {
  /** Poll of the listener PIDs (default 1 s). */
  readonly intervalMs?: number;
  /** Full re-judge (process table and creation times) even without a change (default 30 s). */
  readonly fullCheckEveryMs?: number;
  readonly readPids?: (port: number) => Promise<readonly number[]>;
  readonly assertOwner?: (port: number) => Promise<readonly number[]>;
  readonly now?: () => number;
  /** Starts the interval (default true; tests drive `tick()` by hand). */
  readonly autoStart?: boolean;
}

export interface PortOwnerWatch {
  /** One poll. Resolves to whether the owner is still the verified one. */
  tick(): Promise<boolean>;
  stop(): void;
}

function sortedUnique(pids: readonly number[]): number[] {
  return [...new Set(pids)].sort((a, b) => a - b);
}

function samePids(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((pid, i) => pid === b[i]);
}

/**
 * SEC-058: the owner is checked again while the window is open, not only when it opens. If `next dev` dies and another
 * process takes the port, a reload of the window would load that process' page. Every `intervalMs` the listener PIDs
 * are compared with the verified ones; any change (including nobody listening), a read error or a failed periodic full
 * check calls `onLost` once with the reason, and the caller closes the window before a reload can reach the new owner.
 */
export function watchPortOwner(
  port: number,
  verifiedPids: readonly number[],
  onLost: (reason: string) => void,
  options: WatchOptions = {},
): PortOwnerWatch {
  const readPids = options.readPids ?? readListenerPids;
  const assertOwner = options.assertOwner ?? ((p: number) => assertPortOwner(p));
  const now = options.now ?? Date.now;
  const fullEvery = options.fullCheckEveryMs ?? 30_000;
  const baseline = sortedUnique(verifiedPids);
  let lastFull = now();
  let done = false;
  let busy = false;
  let timer: NodeJS.Timeout | undefined;

  const stop = (): void => {
    done = true;
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  };
  const lose = (reason: string): false => {
    if (!done) {
      stop();
      onLost(reason);
    }
    return false;
  };

  const tick = async (): Promise<boolean> => {
    if (done) return false;
    if (busy) return true;
    busy = true;
    try {
      let pids: number[];
      try {
        pids = sortedUnique(await readPids(port));
      } catch (error) {
        return lose(
          `could not read the listeners (${error instanceof Error ? error.message : String(error)})`,
        );
      }
      if (pids.length === 0) return lose('nobody listens on the port any more');
      if (!samePids(pids, baseline)) {
        return lose(`the listener changed (pid ${baseline.join(',')} -> ${pids.join(',')})`);
      }
      if (now() - lastFull >= fullEvery) {
        lastFull = now();
        let again: number[];
        try {
          again = sortedUnique(await assertOwner(port));
        } catch (error) {
          return lose(error instanceof Error ? error.message : String(error));
        }
        if (!samePids(again, baseline)) {
          return lose('the verified listener changed during the full check');
        }
      }
      return !done;
    } finally {
      busy = false;
    }
  };

  if (options.autoStart !== false) {
    timer = setInterval(() => {
      void tick();
    }, options.intervalMs ?? 1_000);
    timer.unref();
  }
  return { tick, stop };
}

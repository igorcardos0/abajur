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

/** The process itself and its ancestors, nearest first. Stops at a missing parent, a repeated PID or MAX_DEPTH. */
export function ancestorChain(pid: number, byPid: ReadonlyMap<number, ProcessInfo>): number[] {
  const chain: number[] = [];
  const seen = new Set<number>();
  let current: number | undefined = pid;
  while (current !== undefined && !seen.has(current) && chain.length < MAX_DEPTH) {
    chain.push(current);
    seen.add(current);
    const info = byPid.get(current);
    current = info === undefined || info.ppid === 0 ? undefined : info.ppid;
  }
  return chain;
}

/**
 * Accepts the listeners of the port only when EVERY one of them is a Node process running the Next.js server and shares
 * with `selfPid` (the dev.ts process) a common ancestor that belongs to the `pnpm dev` tree (turbo, pnpm, npm or node),
 * not a shell or a terminal: a process started by hand from the same terminal does not qualify.
 */
export function judgePortOwner(snapshot: PortSnapshot, selfPid: number): OwnerVerdict {
  const byPid = new Map(snapshot.processes.map((info) => [info.pid, info]));
  if (snapshot.listenerPids.length === 0) {
    return { ok: false, reason: 'nobody listens on the port' };
  }
  const selfChain = new Set(ancestorChain(selfPid, byPid));
  selfChain.delete(selfPid);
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
    if (ancestor === undefined || !TRUSTED_COMMON_ANCESTORS.test(ancestor.name)) {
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
    return [
      {
        pid,
        ppid,
        name: typeof item.name === 'string' ? item.name : '',
        commandLine: typeof item.commandLine === 'string' ? item.commandLine : '',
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
    '$processes = @(Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ pid = [int]$_.ProcessId; ppid = [int]$_.ParentProcessId; name = [string]$_.Name; commandLine = [string]$_.CommandLine } })',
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

export interface AssertOptions {
  /** PID of this script. */
  readonly selfPid?: number;
  /** Replaces the system read (tests). */
  readonly snapshot?: (port: number) => Promise<PortSnapshot>;
}

/** Throws {@link PortOwnerError} unless the owner of `port` is the Next.js server of this `pnpm dev` tree. */
export async function assertPortOwner(port: number, options: AssertOptions = {}): Promise<void> {
  const read = options.snapshot ?? readSnapshot;
  let verdict: OwnerVerdict;
  try {
    verdict = judgePortOwner(await read(port), options.selfPid ?? process.pid);
  } catch (error) {
    // Failing to find out is a failure: the window never opens on a guess.
    throw new PortOwnerError(
      port,
      `could not read the port owner (${error instanceof Error ? error.message : String(error)})`,
    );
  }
  if (!verdict.ok) throw new PortOwnerError(port, verdict.reason);
}

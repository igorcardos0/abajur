// Pinning of the native hook for the integration tests of the desktop (O3-CORR-2.3, QA-122, P-323).
//
// The tests that run the REAL `escritorio-hook.exe` used to point at `packages/hooks/native/target/release`, a folder
// that another lead recompiles in the middle of a run (7 tests went red when the exe was replaced under them). The
// Vitest globalSetup (pinned-hook-global-setup.ts) calls {@link pinHookFiles} once per run: it copies the executables
// to a temporary folder, checks the SHA-256 of every copy against its source, and checks that the source did not
// change while it was being copied. The tests then use the copy.
//
// `escritorio-hook.json` (SEC-020): the production build of the hook writes nothing without a valid one next to the
// exe, and the test-args build ignores it. The origin's copy is NEVER used: an installed one carries the real
// `spool_dir` of the user, and a test would write into the real spool. {@link writeTestHookConfig} writes a minimal
// one instead (no `spool_dir`: each test's own LOCALAPPDATA decides), so both flavours of the exe work.
//
// Pure of Vitest and Electron: testable with temporary folders.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** `escritorio-hook.exe`, `escritorio-hook-ctl.exe`, ... */
export const HOOK_EXE_PATTERN = /^escritorio-hook.*\.exe$/i;
/** Read by the hooks from their own folder (SEC-020). Never copied from the origin, see the header. */
export const HOOK_CONFIG_NAME = 'escritorio-hook.json';
/** Valid for the production gate, and silent about paths: the spool is `%LOCALAPPDATA%\Escritorio\spool` of the test. */
export const TEST_HOOK_CONFIG = '{"schema_version":1}\n';

/** Writes the minimal `escritorio-hook.json` next to the pinned executables. */
export function writeTestHookConfig(targetDir: string): void {
  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(path.join(targetDir, HOOK_CONFIG_NAME), TEST_HOOK_CONFIG);
}

export interface PinnedFile {
  readonly name: string;
  readonly sha256: string;
  readonly bytes: number;
}

export interface PinResult {
  readonly files: readonly PinnedFile[];
  /** How many full rounds were needed (1 = the source stayed still). */
  readonly rounds: number;
}

/** Test seams (file system and time); defaults are the real ones. */
export interface PinOptions {
  readonly sourceDir: string;
  readonly targetDir: string;
  /** Rounds before giving up when the source keeps changing or cannot be read (default 20). */
  readonly maxRounds?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly readFile?: (file: string) => Buffer;
  readonly writeFile?: (file: string, data: Buffer) => void;
  /** Called after a round has copied everything and before the sources are looked at again. */
  readonly afterCopy?: (round: number) => void;
}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** Names to pin: the hook executables. */
export function listPinnable(sourceDir: string): string[] {
  let names: string[];
  try {
    names = fs.readdirSync(sourceDir);
  } catch {
    return [];
  }
  return names.filter((name) => HOOK_EXE_PATTERN.test(name)).sort();
}

class PinCopyMismatch extends Error {
  readonly file: string;
  constructor(file: string) {
    super(`copy of ${file} differs`);
    this.file = file;
  }
}

/**
 * Copies the pinnable files of `sourceDir` into `targetDir` (created if needed). A round reads every source, writes
 * every copy, reads every copy back and compares the hashes, then reads every source again: when any source differs
 * from the first read (a recompile or a link in progress) or could not be read (the linker holds it), the round is
 * repeated, so the folder is one consistent set of files. Throws when no round succeeds.
 */
export async function pinHookFiles(options: PinOptions): Promise<PinResult> {
  const read = options.readFile ?? ((file: string) => fs.readFileSync(file));
  const write =
    options.writeFile ??
    ((file: string, data: Buffer) => {
      fs.writeFileSync(file, data);
    });
  const sleep = options.sleep ?? defaultSleep;
  const maxRounds = options.maxRounds ?? 20;
  fs.mkdirSync(options.targetDir, { recursive: true });

  let lastProblem = 'nothing was tried';
  for (let round = 1; round <= maxRounds; round += 1) {
    const names = listPinnable(options.sourceDir);
    try {
      const first = names.map((name) => ({
        name,
        bytes: read(path.join(options.sourceDir, name)),
      }));
      for (const { name, bytes } of first) {
        const target = path.join(options.targetDir, name);
        write(target, bytes);
        if (sha256(read(target)) !== sha256(bytes)) {
          // A copy that differs from what was read is a disk problem, not a race: no point in retrying.
          throw new PinCopyMismatch(name);
        }
      }
      options.afterCopy?.(round);
      const stable =
        listPinnable(options.sourceDir).join('\n') === names.join('\n') &&
        first.every(({ name, bytes }) => {
          const again = read(path.join(options.sourceDir, name));
          return sha256(again) === sha256(bytes);
        });
      if (stable) {
        return {
          rounds: round,
          files: first.map(({ name, bytes }) => ({
            name,
            sha256: sha256(bytes),
            bytes: bytes.length,
          })),
        };
      }
      lastProblem = 'the files changed while they were being copied';
    } catch (error) {
      if (error instanceof PinCopyMismatch) {
        throw new Error(`the copy of ${error.file} does not match its source (SHA-256)`);
      }
      lastProblem = `a file could not be read (${(error as NodeJS.ErrnoException).code ?? 'error'})`;
    }
    if (round < maxRounds) await sleep(250);
  }
  throw new Error(
    `could not pin the hook files after ${String(maxRounds)} attempts: ${lastProblem}`,
  );
}

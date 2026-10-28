// Fuses of the packaged executable against what the flavour must have (task O4-IN-02.2, SR-134, SEC-053).
// The expected values come from `fusesFor` of electron-builder.config.ts (the same table electron-builder writes); this
// module never repeats them. Reading the fuses only reads the executable (`@electron/fuses` `getCurrentFuseWire`): it
// starts nothing. Pure part (`expectedFuses`, `decodeFuseWire`, `compareFuses`) tested by src/main/fuse-check.test.ts.
import { FuseState, FuseV1Options, getCurrentFuseWire } from '@electron/fuses';

import { fusesFor, type InstallerFlavor } from '../../electron-builder.config.ts';

/** State of one fuse as read from the binary. `absent` = the wire is shorter than the fuse index. */
export type FuseReading = 'ON' | 'OFF' | 'absent' | `other(${string})`;

export interface FuseComparison {
  /** `FuseV1Options` name, e.g. `RunAsNode`. */
  readonly name: string;
  readonly expected: 'ON' | 'OFF';
  readonly actual: FuseReading;
  readonly ok: boolean;
}

export interface FuseCheckResult {
  readonly ok: boolean;
  readonly flavor: InstallerFlavor;
  /** One entry per fuse that `fusesFor` sets, in wire order. */
  readonly fuses: readonly FuseComparison[];
  /** Fuses of the wire that `fusesFor` does not set (informative: electron-builder leaves them at the default). */
  readonly unchecked: Readonly<Record<string, FuseReading>>;
}

/** `runAsNode` (electron-builder key) -> `RunAsNode` (`FuseV1Options` name). */
export function fuseOptionName(builderKey: string): string {
  return builderKey.charAt(0).toUpperCase() + builderKey.slice(1);
}

/** Index of every named fuse of the V1 wire (`FuseV1Options` is a numeric enum: skip the reverse mapping). */
function fuseIndexes(): [string, number][] {
  return Object.entries(FuseV1Options).filter(
    (entry): entry is [string, number] => typeof entry[1] === 'number',
  );
}

/**
 * The expected state of each fuse of the flavour, keyed by `FuseV1Options` name. Throws when `fusesFor` names a fuse
 * that this version of `@electron/fuses` does not know (the check would otherwise silently skip it).
 */
export function expectedFuses(flavor: InstallerFlavor): Record<string, 'ON' | 'OFF'> {
  const known = new Set(fuseIndexes().map(([name]) => name));
  const expected: Record<string, 'ON' | 'OFF'> = {};
  for (const [key, value] of Object.entries(fusesFor(flavor))) {
    if (typeof value !== 'boolean') continue;
    const name = fuseOptionName(key);
    if (!known.has(name)) throw new Error(`fusesFor sets an unknown fuse "${key}"`);
    expected[name] = value ? 'ON' : 'OFF';
  }
  return expected;
}

/** The wire read by `getCurrentFuseWire` as `name -> ON/OFF/absent/other(<char code>)`. */
export function decodeFuseWire(
  wire: Readonly<Record<number, unknown>>,
): Record<string, FuseReading> {
  const out: Record<string, FuseReading> = {};
  for (const [name, index] of fuseIndexes()) {
    const state = wire[index];
    out[name] =
      state === FuseState.ENABLE
        ? 'ON'
        : state === FuseState.DISABLE
          ? 'OFF'
          : state === undefined
            ? 'absent'
            : `other(${JSON.stringify(state)})`;
  }
  return out;
}

/** Compares the decoded wire with the flavour. A fuse that is absent or in another state fails. */
export function compareFuses(
  flavor: InstallerFlavor,
  actual: Readonly<Record<string, FuseReading>>,
): FuseCheckResult {
  const expected = expectedFuses(flavor);
  const fuses: FuseComparison[] = [];
  const unchecked: Record<string, FuseReading> = {};
  for (const [name] of fuseIndexes()) {
    const want = expected[name];
    const got = actual[name] ?? 'absent';
    if (want === undefined) unchecked[name] = got;
    else fuses.push({ name, expected: want, actual: got, ok: got === want });
  }
  return { ok: fuses.every((fuse) => fuse.ok), flavor, fuses, unchecked };
}

/** Reads the fuses of `exe` (read only) and compares them with the flavour. */
export async function checkExecutableFuses(
  exe: string,
  flavor: InstallerFlavor,
): Promise<FuseCheckResult> {
  const wire = (await getCurrentFuseWire(exe)) as unknown as Record<number, unknown>;
  return compareFuses(flavor, decodeFuseWire(wire));
}

/** One line per fuse, for logs (`PASS RunAsNode OFF (expected OFF)`). */
export function formatFuseCheck(result: FuseCheckResult): string[] {
  return result.fuses.map(
    (fuse) =>
      `${fuse.ok ? 'PASS' : 'FAIL'} ${fuse.name} ${fuse.actual} (expected ${fuse.expected})`,
  );
}

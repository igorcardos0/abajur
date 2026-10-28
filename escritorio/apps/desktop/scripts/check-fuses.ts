// Gate of the Electron fuses of a packaged executable (task O4-IN-02.2, SR-134, SEC-053). Reads the fuse wire with
// @electron/fuses (read only, nothing is started) and compares it with `fusesFor(<flavour>)` of
// electron-builder.config.ts. Prints one JSON document; exit code 0 = every fuse as expected, 1 = any difference (or
// a failed counter-proof), 2 = usage.
//
//   node scripts/check-fuses.ts --flavor release|test --exe <path to the exe> [--counter-proof]
//
// --counter-proof  copies the executable to a temporary folder and, for each fuse the flavour sets, flips it to the
//                  wrong state with `flipFuses`, checks that the gate FAILS on that fuse only, and flips it back. The
//                  copy is removed at the end; the original is never written. Never started either.
// scripts/package.ts runs the same check (without the counter-proof) after electron-builder and fails the packaging.
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { flipFuses, FuseV1Options, FuseVersion } from '@electron/fuses';

import type { InstallerFlavor } from '../electron-builder.config.ts';
import { checkExecutableFuses, expectedFuses, formatFuseCheck } from './lib/fuse-check.ts';

const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    flavor: { type: 'string' },
    exe: { type: 'string' },
    'counter-proof': { type: 'boolean', default: false },
  },
  strict: true,
});
const flavor = values.flavor;
if ((flavor !== 'release' && flavor !== 'test') || values.exe === undefined) {
  console.error(
    'usage: node scripts/check-fuses.ts --flavor release|test --exe <exe> [--counter-proof]',
  );
  process.exit(2);
}
const exe = path.resolve(values.exe);
if (!existsSync(exe)) {
  console.error(`check-fuses: not found: ${exe}`);
  process.exit(2);
}

interface CounterProofEntry {
  readonly fuse: string;
  readonly flippedTo: 'ON' | 'OFF' | '-';
  /** The gate failed on the copy, and only on this fuse. */
  readonly detected: boolean;
  readonly failing: readonly string[];
}

async function counterProof(source: string, kind: InstallerFlavor): Promise<CounterProofEntry[]> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'esc-fuses-'));
  const copy = path.join(dir, path.basename(source));
  const out: CounterProofEntry[] = [];
  try {
    await copyFile(source, copy);
    for (const [name, state] of Object.entries(expectedFuses(kind))) {
      const index = FuseV1Options[name as keyof typeof FuseV1Options];
      const wrong = state === 'OFF';
      await flipFuses(copy, { version: FuseVersion.V1, [index]: wrong });
      const result = await checkExecutableFuses(copy, kind);
      const failing = result.fuses.filter((fuse) => !fuse.ok).map((fuse) => fuse.name);
      out.push({
        fuse: name,
        flippedTo: wrong ? 'ON' : 'OFF',
        detected: !result.ok && failing.length === 1 && failing[0] === name,
        failing,
      });
      await flipFuses(copy, { version: FuseVersion.V1, [index]: !wrong });
    }
    // The copy is back to the original wire: the gate passes again (the flips really were undone).
    const restored = await checkExecutableFuses(copy, kind);
    out.push({
      fuse: '(all restored)',
      flippedTo: '-',
      detected: restored.ok,
      failing: restored.fuses.filter((fuse) => !fuse.ok).map((fuse) => fuse.name),
    });
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  return out;
}

const result = await checkExecutableFuses(exe, flavor);
const proof = values['counter-proof'] ? await counterProof(exe, flavor) : undefined;
const proofOk = proof === undefined || proof.every((entry) => entry.detected);
const report = {
  exe: path.basename(exe),
  flavor,
  ok: result.ok && proofOk,
  fuses: Object.fromEntries(
    result.fuses.map((fuse) => [
      fuse.name,
      { expected: fuse.expected, actual: fuse.actual, ok: fuse.ok },
    ]),
  ),
  unchecked: result.unchecked,
  ...(proof === undefined ? {} : { counterProof: { ok: proofOk, flips: proof } }),
};
for (const line of formatFuseCheck(result)) console.error(`check-fuses: ${line}`);
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
process.exit(report.ok ? 0 : 1);

// Fuse gate of the packaged executable (scripts/lib/fuse-check.ts, task O4-IN-02.2).
import { existsSync } from 'node:fs';
import path from 'node:path';

import { FuseState, FuseV1Options } from '@electron/fuses';
import { describe, expect, it } from 'vitest';

import { fusesFor } from '../../electron-builder.config.ts';
import {
  checkExecutableFuses,
  compareFuses,
  decodeFuseWire,
  expectedFuses,
  fuseOptionName,
  formatFuseCheck,
  type FuseReading,
} from '../../scripts/lib/fuse-check.ts';

const RELEASE_ON = [
  'EnableCookieEncryption',
  'EnableEmbeddedAsarIntegrityValidation',
  'OnlyLoadAppFromAsar',
];
const RELEASE_OFF = [
  'RunAsNode',
  'EnableNodeOptionsEnvironmentVariable',
  'EnableNodeCliInspectArguments',
  'GrantFileProtocolExtraPrivileges',
];

/** A decoded wire with every fuse of `expectedFuses(flavor)` as expected, plus the two left at the default. */
function goodWire(flavor: 'release' | 'test'): Record<string, FuseReading> {
  return {
    ...expectedFuses(flavor),
    LoadBrowserProcessSpecificV8Snapshot: 'OFF',
    WasmTrapHandlers: 'ON',
  };
}

describe('expectedFuses (from fusesFor of electron-builder.config.ts, never a copy)', () => {
  it('release: the four dangerous fuses OFF, asar-only, integrity and cookie encryption ON', () => {
    const expected = expectedFuses('release');
    for (const name of RELEASE_ON) expect(expected[name], name).toBe('ON');
    for (const name of RELEASE_OFF) expect(expected[name], name).toBe('OFF');
    expect(Object.keys(expected)).toHaveLength(7);
  });

  it('test: identical except EnableNodeCliInspectArguments ON (GT-18)', () => {
    const release = expectedFuses('release');
    const test = expectedFuses('test');
    const differences = Object.keys(release).filter((name) => release[name] !== test[name]);
    expect(differences).toEqual(['EnableNodeCliInspectArguments']);
    expect(test.EnableNodeCliInspectArguments).toBe('ON');
  });

  it('follows fusesFor: every key it sets maps to a FuseV1Options name', () => {
    for (const key of Object.keys(fusesFor('release'))) {
      expect(fuseOptionName(key) in FuseV1Options, key).toBe(true);
    }
    expect(fuseOptionName('runAsNode')).toBe('RunAsNode');
  });
});

describe('decodeFuseWire', () => {
  it('maps the wire states and marks missing indexes as absent', () => {
    const wire: Record<number, unknown> = {
      [FuseV1Options.RunAsNode]: FuseState.DISABLE,
      [FuseV1Options.EnableCookieEncryption]: FuseState.ENABLE,
      [FuseV1Options.OnlyLoadAppFromAsar]: FuseState.REMOVED,
    };
    const decoded = decodeFuseWire(wire);
    expect(decoded.RunAsNode).toBe('OFF');
    expect(decoded.EnableCookieEncryption).toBe('ON');
    expect(decoded.OnlyLoadAppFromAsar).toBe(`other(${String(FuseState.REMOVED)})`);
    expect(decoded.WasmTrapHandlers).toBe('absent');
  });
});

describe('compareFuses', () => {
  it('passes a wire that matches the flavour and reports the fuses it does not set', () => {
    const result = compareFuses('release', goodWire('release'));
    expect(result.ok).toBe(true);
    expect(result.fuses).toHaveLength(7);
    expect(result.unchecked).toEqual({
      LoadBrowserProcessSpecificV8Snapshot: 'OFF',
      WasmTrapHandlers: 'ON',
    });
    expect(formatFuseCheck(result).every((line) => line.startsWith('PASS '))).toBe(true);
  });

  it('fails on each single flipped fuse, naming only that fuse', () => {
    for (const flavor of ['release', 'test'] as const) {
      for (const [name, state] of Object.entries(expectedFuses(flavor))) {
        const wire = { ...goodWire(flavor), [name]: state === 'ON' ? 'OFF' : 'ON' } as const;
        const result = compareFuses(flavor, wire);
        expect(result.ok, `${flavor} ${name}`).toBe(false);
        expect(result.fuses.filter((fuse) => !fuse.ok).map((fuse) => fuse.name)).toEqual([name]);
      }
    }
  });

  it('a release wire is not a test wire and vice versa (the inspect fuse tells them apart)', () => {
    expect(compareFuses('test', goodWire('release')).ok).toBe(false);
    expect(compareFuses('release', goodWire('test')).ok).toBe(false);
  });

  it('fails when a fuse is absent or in an unknown state', () => {
    const absent: Record<string, FuseReading> = { ...goodWire('release') };
    delete absent.RunAsNode;
    expect(compareFuses('release', absent).ok).toBe(false);
    expect(
      compareFuses('release', { ...goodWire('release'), OnlyLoadAppFromAsar: 'other(114)' }).ok,
    ).toBe(false);
  });
});

// The plain Electron of node_modules has the default fuses (RunAsNode ON, inspect arguments ON...): reading it is a real,
// read-only negative case of the gate. Skipped when the binary was never downloaded (nothing is downloaded by tests).
const plainElectron = path.resolve(
  import.meta.dirname,
  '..',
  '..',
  'node_modules',
  'electron',
  'dist',
  'electron.exe',
);
describe.skipIf(!existsSync(plainElectron))(
  'checkExecutableFuses on the unhardened electron.exe',
  () => {
    it('fails the release gate (default fuses)', async () => {
      const result = await checkExecutableFuses(plainElectron, 'release');
      expect(result.ok).toBe(false);
      const byName = Object.fromEntries(result.fuses.map((fuse) => [fuse.name, fuse.actual]));
      expect(byName.RunAsNode).toBe('ON');
      expect(byName.EnableNodeCliInspectArguments).toBe('ON');
    });
  },
);

import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { nodeFs } from './node-fs.ts';
import {
  DEFAULT_SOUND_SETTINGS,
  SOUND_SETTINGS_FILE,
  createSoundSettingsStore,
} from './sound-settings.ts';

let tmp: string | undefined;
afterEach(async () => {
  if (tmp !== undefined) await rm(tmp, { recursive: true, force: true });
  tmp = undefined;
});

async function store() {
  tmp = await mkdtemp(path.join(os.tmpdir(), 'escritorio-sound-'));
  const warnings: string[] = [];
  let n = 0;
  const s = createSoundSettingsStore({
    fs: nodeFs,
    dir: path.join(tmp, 'settings'),
    newId: () => `id${String((n += 1))}`,
    warn: (w) => warnings.push(w),
  });
  return { s, warnings, dir: path.join(tmp, 'settings') };
}

describe('sound settings store', () => {
  it('defaults when there is no file; writes atomically (no temporary file left) and reads back', async () => {
    const { s, dir } = await store();
    expect(await s.read()).toEqual(DEFAULT_SOUND_SETTINGS);
    const bus = { enabled: true, volume: 0.5 };
    const value = { muted: true, volume: 0.25, buses: { ui: bus, cena: bus, ambiente: bus } };
    await s.write(value);
    expect(await s.read()).toEqual(value);
    expect(await readdir(dir)).toEqual([SOUND_SETTINGS_FILE]);
    expect(JSON.parse(await readFile(path.join(dir, SOUND_SETTINGS_FILE), 'utf8'))).toEqual(value);
  });

  it('an invalid or tampered file means the defaults', async () => {
    const { s, dir, warnings } = await store();
    await s.write({ muted: false, volume: 1 });
    await writeFile(path.join(dir, SOUND_SETTINGS_FILE), '{"muted":false,"volume":7}', 'utf8');
    expect(await s.read()).toEqual(DEFAULT_SOUND_SETTINGS);
    await writeFile(path.join(dir, SOUND_SETTINGS_FILE), 'x'.repeat(20_000), 'utf8');
    expect(await s.read()).toEqual(DEFAULT_SOUND_SETTINGS);
    expect(warnings).toEqual(['sound_settings_invalid', 'sound_settings_too_large']);
  });
});

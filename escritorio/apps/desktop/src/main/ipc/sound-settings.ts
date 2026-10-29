// Sound settings (get/setSoundSettings): one small JSON file in `settingsDir`, written atomically (temporary file +
// rename). A missing or invalid file means the defaults; the file is validated with the contract schema on read.
import path from 'node:path';

import { IPC_CONTRACT, type IpcOutput } from '@escritorio/contracts';

import type { IpcFs } from './types.ts';

export type SoundSettings = IpcOutput<'getSoundSettings'>;

export const SOUND_SETTINGS_FILE = 'sound-settings.json';
/** R29 (2026-10-29): the app starts silent (the user asked it to stop beeping); Configurações > Sons turns it on. */
export const DEFAULT_SOUND_SETTINGS: SoundSettings = Object.freeze({ muted: true, volume: 0.6 });
const MAX_FILE_BYTES = 16 * 1024;

export interface SoundSettingsStore {
  read(): Promise<SoundSettings>;
  write(settings: SoundSettings): Promise<void>;
}

export function createSoundSettingsStore(opts: {
  readonly fs: IpcFs;
  readonly dir: string;
  readonly newId: () => string;
  readonly warn: (code: string) => void;
}): SoundSettingsStore {
  const file = path.join(opts.dir, SOUND_SETTINGS_FILE);
  return {
    async read() {
      let data: Uint8Array;
      try {
        data = await opts.fs.readFile(file);
      } catch {
        return { ...DEFAULT_SOUND_SETTINGS };
      }
      if (data.byteLength > MAX_FILE_BYTES) {
        opts.warn('sound_settings_too_large');
        return { ...DEFAULT_SOUND_SETTINGS };
      }
      try {
        const parsed = IPC_CONTRACT.getSoundSettings.output.safeParse(
          JSON.parse(new TextDecoder().decode(data)),
        );
        if (parsed.success) return parsed.data;
      } catch {
        // fall through
      }
      opts.warn('sound_settings_invalid');
      return { ...DEFAULT_SOUND_SETTINGS };
    },
    async write(settings) {
      await opts.fs.mkdir(opts.dir);
      const tmp = `${file}.${opts.newId()}.tmp`;
      try {
        await opts.fs.writeFile(tmp, `${JSON.stringify(settings)}\n`);
        await opts.fs.rename(tmp, file);
      } catch (error) {
        try {
          await opts.fs.rm(tmp);
        } catch {
          // nothing to remove
        }
        throw error;
      }
    },
  };
}

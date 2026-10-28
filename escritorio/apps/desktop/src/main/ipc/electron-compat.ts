// Compile-time proof that the real Electron objects satisfy the slices of types.ts, so the composition (front .3) can
// pass `ipcMain`, `dialog`, `shell` and the main `BrowserWindow` to `registerIpc` as they are. Types only: nothing here
// is imported at runtime (no file imports this module).
import type { BrowserWindow, IpcMainInvokeEvent, dialog, ipcMain, shell } from 'electron';

import type {
  BrowserWindowLike,
  DialogLike,
  IpcElectron,
  IpcInvokeEventLike,
  IpcMainLike,
  ShellLike,
} from './types.ts';

type Assert<T extends true> = T;
type Extends<A, B> = [A] extends [B] ? true : false;

export type ElectronCompat = [
  Assert<Extends<BrowserWindow, BrowserWindowLike>>,
  Assert<Extends<IpcMainInvokeEvent, IpcInvokeEventLike>>,
  Assert<Extends<typeof ipcMain, IpcMainLike>>,
  Assert<Extends<typeof dialog, DialogLike<BrowserWindow>>>,
  Assert<Extends<typeof shell, ShellLike>>,
  Assert<
    Extends<
      { ipcMain: typeof ipcMain; dialog: typeof dialog; shell: typeof shell },
      IpcElectron<BrowserWindow>
    >
  >,
];

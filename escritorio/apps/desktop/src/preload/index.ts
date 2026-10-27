// Preload of the main window (bundled to dist/preload/index.cjs, CommonJS, runs with sandbox: true).
//
// No IPC channel on purpose: the IPC contract belongs to lead-backend (task O0-BE-01, packages/contracts),
// and every channel added here becomes attack surface for the renderer. The only thing exposed is a frozen,
// data-only marker (no functions, nothing from Node or Electron), so the smoke test can prove that the
// preload ran inside the sandbox and that contextBridge isolates it from the page.
import { contextBridge } from 'electron';

const shellInfo = Object.freeze({ preload: 'escritorio', version: 1 });

contextBridge.exposeInMainWorld('escritorioShell', shellInfo);

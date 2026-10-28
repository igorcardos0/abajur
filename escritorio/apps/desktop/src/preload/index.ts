// Preload of the main window (bundled to dist/preload/index.cjs, CommonJS, runs with sandbox: true).
//
// Exposes two things through contextBridge and nothing else (SR-073):
// - `window.escritorio`: the typed API of IPC_CONTRACT (api.ts), exactly the keys of IPC_METHOD_NAMES, frozen, with
//   no `ipcRenderer`, no generic invoke/send/on, no Buffer and nothing from Node;
// - `window.escritorioShell`: a frozen, data-only marker the infra smoke test uses to prove that the preload ran
//   inside the sandbox and that contextBridge isolates it from the page; `perfHook` (pedido O2-FE-02 P-1) is true only
//   when the main passed `--escritorio-perf=1` (it runs with ESCRITORIO_PERF=1).
// Only `electron` may survive bundling here (sandboxed preload): the contracts are plain zod/TypeScript, no node:*.
import { contextBridge, ipcRenderer } from 'electron';

import { createEscritorioApi } from './api.ts';
import { createShellInfo } from './shell-info.ts';

const shellInfo = createShellInfo(process.argv);

contextBridge.exposeInMainWorld('escritorioShell', shellInfo);
contextBridge.exposeInMainWorld('escritorio', createEscritorioApi(ipcRenderer));

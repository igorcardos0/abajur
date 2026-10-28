// Minimal Chrome DevTools Protocol client over Node's own WebSocket, for the installed-app smoke (task O4-IN-02.2).
// The packaged TEST build accepts `--remote-debugging-port`; the smoke starts the exe itself with pipes so it captures
// the main process output from the first byte (a listener attached after launch misses the early lines). Not for the
// release build, which refuses the switch. Pure of Electron and of Playwright.
import { spawnSync, type ChildProcess } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export interface CdpTarget {
  readonly type: string;
  readonly url: string;
  readonly title: string;
  readonly webSocketDebuggerUrl?: string;
}

/** The DevTools port, from the `DevTools listening on ws://127.0.0.1:<port>/` log line or the DevToolsActivePort file. */
export async function waitDevToolsPort(
  getOutput: () => string,
  userDataDir: string,
  isExited: () => boolean,
  timeoutMs = 30_000,
): Promise<number | undefined> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !isExited()) {
    const fromLog = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(getOutput());
    if (fromLog?.[1] !== undefined) return Number(fromLog[1]);
    try {
      const first = (await readFile(path.join(userDataDir, 'DevToolsActivePort'), 'utf8')).split(
        /\r?\n/,
      )[0];
      if (first !== undefined && /^\d+$/.test(first)) return Number(first);
    } catch {
      // not written yet
    }
    await sleep(200);
  }
  return undefined;
}

/** The page target whose URL starts with `urlPrefix`, polling `/json/list` until it has the expected title. */
export async function waitPageTarget(
  port: number,
  urlPrefix: string,
  title: string,
  timeoutMs = 30_000,
): Promise<CdpTarget | undefined> {
  const deadline = Date.now() + timeoutMs;
  let page: CdpTarget | undefined;
  while (Date.now() < deadline) {
    try {
      const targets = (await (
        await fetch(`http://127.0.0.1:${String(port)}/json/list`)
      ).json()) as CdpTarget[];
      page = targets.find((t) => t.type === 'page' && t.url.startsWith(urlPrefix));
      if (page?.title === title) return page;
    } catch {
      // endpoint not ready
    }
    await sleep(300);
  }
  return page;
}

/** Evaluates `expression` in the page via `Runtime.evaluate` (returnByValue, awaitPromise) and returns its value. */
export async function cdpEvaluate(wsUrl: string, expression: string): Promise<unknown> {
  const socket = new WebSocket(wsUrl);
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener('open', () => {
      resolve();
    });
    socket.addEventListener('error', () => {
      reject(new Error('CDP socket error'));
    });
  });
  const reply = new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('CDP evaluate timeout'));
    }, 20_000);
    socket.addEventListener('message', (event: MessageEvent<string>) => {
      const message = JSON.parse(event.data) as {
        id?: number;
        result?: { result?: { value?: unknown }; exceptionDetails?: unknown };
      };
      if (message.id === 1) {
        clearTimeout(timer);
        resolve(message.result?.result?.value);
      }
    });
  });
  socket.send(
    JSON.stringify({
      id: 1,
      method: 'Runtime.evaluate',
      params: { expression, returnByValue: true, awaitPromise: true },
    }),
  );
  const value = await reply;
  socket.close();
  return value;
}

/** Asks the browser endpoint to close (the app quits normally, will-quit hooks run). */
export async function browserClose(port: number): Promise<void> {
  const version = (await (await fetch(`http://127.0.0.1:${String(port)}/json/version`)).json()) as {
    webSocketDebuggerUrl: string;
  };
  const socket = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise<void>((resolve) => {
    socket.addEventListener('open', () => {
      resolve();
    });
    socket.addEventListener('error', () => {
      resolve();
    });
  });
  socket.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
  socket.close();
}

/** Waits up to `timeoutMs` for `child` to exit; returns the exit code or null, or undefined on timeout. */
export async function waitExit(
  getExit: () => number | null | undefined,
  timeoutMs: number,
): Promise<number | null | undefined> {
  const deadline = Date.now() + timeoutMs;
  while (getExit() === undefined && Date.now() < deadline) await sleep(200);
  return getExit();
}

/** Kills the whole process tree of `child` with taskkill /T /F (Windows). */
export function killTree(child: ChildProcess): void {
  const pid = child.pid;
  if (pid === undefined) return;
  try {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
      windowsHide: true,
      timeout: 15_000,
    });
  } catch {
    // best effort
  }
}

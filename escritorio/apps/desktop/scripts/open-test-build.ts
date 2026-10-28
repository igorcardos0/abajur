// One opening of the packaged TEST build (GT-18, task O4-IN-02.1) straight from `win-unpacked` (not installed), to prove
// that the page `app://escritorio/` loads from inside app.asar and that the preload exposed `window.escritorio`.
// The window stays hidden and everything the app could touch is isolated in one temporary folder, removed at the end:
//   ESCRITORIO_TEST_HIDE_WINDOW=1, ESCRITORIO_USER_DATA_DIR=<tmp>\userData (inside os.tmpdir(): GT-01 rule of the
//   packaged test build), LOCALAPPDATA=<tmp>\local, CLAUDE_CONFIG_DIR=<tmp>\claude (the packaged app reads its
//   settings.json from there; ESCRITORIO_CLAUDE_SETTINGS_PATH is set too, although only an unpackaged app honours it).
// It talks to the app over CDP (`--remote-debugging-port=0`, which only the test build accepts) with Node's own
// WebSocket. The full smoke of the installed app is task O4-IN-02.2.
// Run it ONLY through the Electron lock:
//   pnpm electron:lock run --owner o4-in-02.1 -- node apps/desktop/scripts/open-test-build.ts <win-unpacked dir>
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const unpacked = path.resolve(process.argv[2] ?? 'release/test/win-unpacked');
const exe = path.join(unpacked, 'Abajur Teste.exe');
if (!existsSync(exe)) {
  console.error(`not found: ${exe}`);
  process.exit(2);
}
const checks: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = ''): void => {
  checks.push({ name, ok, detail });
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `  (${detail})`}\n`);
};
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

check(
  'the renderer is not outside the asar (no resources\\renderer folder)',
  !existsSync(path.join(unpacked, 'resources', 'renderer')),
);

const tmp = await mkdtemp(path.join(os.tmpdir(), 'esc-o4-open-'));
const userData = path.join(tmp, 'userData');
const env: NodeJS.ProcessEnv = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith('ESCRITORIO_')),
);
Object.assign(env, {
  ESCRITORIO_TEST_HIDE_WINDOW: '1',
  ESCRITORIO_USER_DATA_DIR: userData,
  LOCALAPPDATA: path.join(tmp, 'local'),
  CLAUDE_CONFIG_DIR: path.join(tmp, 'claude'),
  ESCRITORIO_CLAUDE_SETTINGS_PATH: path.join(tmp, 'claude-settings', 'settings.json'),
});
for (const dir of ['local', 'claude']) await mkdir(path.join(tmp, dir), { recursive: true });

let output = '';
const child = spawn(exe, ['--remote-debugging-port=0'], {
  cwd: tmp,
  env,
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});
child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')));
child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')));
let exitCode: number | null | undefined;
child.on('exit', (code) => {
  exitCode = code;
});
const watchdog = setTimeout(() => {
  child.kill();
}, 120_000);

async function devToolsPort(): Promise<number | undefined> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline && exitCode === undefined) {
    const fromLog = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(output);
    if (fromLog?.[1] !== undefined) return Number(fromLog[1]);
    try {
      const first = (await readFile(path.join(userData, 'DevToolsActivePort'), 'utf8')).split(
        /\r?\n/,
      )[0];
      if (first !== undefined && /^\d+$/.test(first)) return Number(first);
    } catch {
      // not written yet
    }
    await sleep(250);
  }
  return undefined;
}

interface Target {
  readonly type: string;
  readonly url: string;
  readonly title: string;
  readonly webSocketDebuggerUrl?: string;
}

async function evaluate(wsUrl: string, expression: string): Promise<unknown> {
  const socket = new WebSocket(wsUrl);
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener('open', () => {
      resolve();
    });
    socket.addEventListener('error', () => {
      reject(new Error('CDP socket error'));
    });
  });
  const reply = new Promise<unknown>((resolve) => {
    socket.addEventListener('message', (event: MessageEvent<string>) => {
      const message = JSON.parse(event.data) as {
        id?: number;
        result?: { result?: { value?: unknown } };
      };
      if (message.id === 1) resolve(message.result?.result?.value);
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

try {
  const port = await devToolsPort();
  check(
    'CDP endpoint opened by --remote-debugging-port=0 (accepted only by the test build)',
    port !== undefined,
    `port ${String(port)}`,
  );
  if (port !== undefined) {
    let page: Target | undefined;
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      const targets = (await (
        await fetch(`http://127.0.0.1:${String(port)}/json/list`)
      ).json()) as Target[];
      page = targets.find(
        (target) => target.type === 'page' && target.url.startsWith('app://escritorio/'),
      );
      if (page?.title === 'Abajur') break;
      await sleep(500);
    }
    check('the window loaded app://escritorio/', page !== undefined, page?.url ?? 'no page');
    check('title "Abajur"', page?.title === 'Abajur', page?.title ?? '');
    if (page?.webSocketDebuggerUrl !== undefined) {
      const state = (await evaluate(
        page.webSocketDebuggerUrl,
        `(async () => ({
          href: location.href,
          escritorio: typeof window.escritorio,
          frozen: Object.isFrozen(window.escritorio),
          methods: window.escritorio ? Object.keys(window.escritorio).length : 0,
          shell: window.escritorioShell && window.escritorioShell.preload,
          index: (await fetch('app://escritorio/index.html')).status,
          visible: document.visibilityState,
        }))()`,
      )) as Record<string, unknown>;
      check(
        'window.escritorio exists (preload ran)',
        state.escritorio === 'object',
        `${String(state.methods)} methods, frozen ${String(state.frozen)}`,
      );
      check('window.escritorioShell.preload === "escritorio"', state.shell === 'escritorio');
      check(
        'app://escritorio/index.html is served (from the asar)',
        state.index === 200,
        `status ${String(state.index)}`,
      );
      // Informative: a window that is never shown reports `hidden` to the page.
      process.stdout.write(`INFO  document.visibilityState = ${String(state.visible)}
`);
    }
    const version = (await (
      await fetch(`http://127.0.0.1:${String(port)}/json/version`)
    ).json()) as {
      webSocketDebuggerUrl: string;
    };
    // Browser.close: the app quits normally (will-quit hooks run).
    const socket = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise<void>((resolve) => {
      socket.addEventListener('open', () => {
        resolve();
      });
    });
    socket.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
  }
  const closeDeadline = Date.now() + 30_000;
  while (exitCode === undefined && Date.now() < closeDeadline) await sleep(250);
  check('the app closed by itself', exitCode !== undefined, `exit code ${String(exitCode)}`);
  check('the test build logged "[main] test build"', output.includes('[main] test build'));
} finally {
  clearTimeout(watchdog);
  if (exitCode === undefined) child.kill();
  await sleep(1000);
  await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  check('temporary folder removed', !existsSync(tmp), tmp);
}
const failed = checks.filter((item) => !item.ok);
process.stdout.write(
  `${failed.length === 0 ? 'OK' : 'FAILED'}: ${String(checks.length - failed.length)}/${String(checks.length)} checks\n`,
);
if (failed.length > 0) {
  process.stdout.write(
    `--- app output (last 40 lines) ---\n${output.split(/\r?\n/).slice(-40).join('\n')}\n`,
  );
}
process.exit(failed.length === 0 ? 0 : 1);

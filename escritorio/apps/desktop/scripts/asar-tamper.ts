// Asar integrity proof against the packaged builds (task O4-IN-02.2, item 4). A copy of win-unpacked gets its app.asar
// tampered two ways (content byte, header name byte; scripts/lib/asar-tamper.ts), and the app must refuse to open each
// time while the untouched copy opens (control). The TEST build is proven first (4a, normal hidden launch); the RELEASE
// build only after that and only on the hidden desktop (4b, item 3). Writes docs/infra/evidencias/O4-IN-02-asar-tamper.txt.
//
//   pnpm electron:lock run --owner o4-in-02.2 -- node apps/desktop/scripts/asar-tamper.ts
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { getRawHeader } from '@electron/asar';

import {
  browserClose,
  cdpEvaluate,
  killTree,
  waitDevToolsPort,
  waitExit,
  waitPageTarget,
} from './lib/cdp.ts';
import { cleanupHelper, runOnHiddenDesktopAsync } from './lib/hidden-desktop.ts';
import { tamperContent, tamperHeader } from './lib/asar-tamper.ts';

const DESKTOP_DIR = path.resolve(import.meta.dirname, '..');
const REPO_ROOT = path.resolve(DESKTOP_DIR, '..', '..');
const EVIDENCE = path.join(REPO_ROOT, 'docs', 'infra', 'evidencias', 'O4-IN-02-asar-tamper.txt');
const ENTRY = path.join('dist', 'main', 'index.mjs');

const lines: string[] = [];
const checks: { name: string; ok: boolean }[] = [];
function say(line: string): void {
  lines.push(line);
  process.stdout.write(`${line}\n`);
}
function check(name: string, ok: boolean, detail = ''): void {
  checks.push({ name, ok });
  say(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `  (${detail})`}`);
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function isolatedEnv(tmp: string, testBuild: boolean): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !k.toUpperCase().startsWith('ESCRITORIO_')) env[k] = v;
  }
  env.LOCALAPPDATA = path.join(tmp, 'local');
  env.APPDATA = path.join(tmp, 'roaming');
  env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
  env.ESCRITORIO_CLAUDE_SETTINGS_PATH = path.join(tmp, 'claude-settings', 'settings.json');
  for (const dir of ['local', 'roaming', 'claude'])
    mkdirSync(path.join(tmp, dir), { recursive: true });
  if (testBuild) {
    env.ESCRITORIO_TEST_HIDE_WINDOW = '1';
    env.ESCRITORIO_USER_DATA_DIR = path.join(tmp, 'roaming', 'Escritorio');
    mkdirSync(env.ESCRITORIO_USER_DATA_DIR, { recursive: true });
  }
  return env;
}

interface OpenOutcome {
  readonly opened: boolean;
  readonly sawMain: boolean;
  readonly exitCode: number | null | undefined;
  readonly tail: string;
}

/** Launches the TEST exe with CDP, returns whether it opened (page + window.escritorio) and closes it. */
async function openTest(
  exe: string,
  userData: string,
  env: Record<string, string>,
): Promise<OpenOutcome> {
  let output = '';
  const child = spawn(exe, ['--remote-debugging-port=0'], {
    cwd: path.dirname(userData),
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout.on('data', (c: Buffer) => (output += c.toString('utf8')));
  child.stderr.on('data', (c: Buffer) => (output += c.toString('utf8')));
  let exitCode: number | null | undefined;
  child.on('exit', (code) => (exitCode = code));
  try {
    const port = await waitDevToolsPort(
      () => output,
      userData,
      () => exitCode !== undefined,
      20_000,
    );
    if (port === undefined) {
      await waitExit(() => exitCode, 8000);
      return { opened: false, sawMain: output.includes('[main]'), exitCode, tail: tailOf(output) };
    }
    const page = await waitPageTarget(port, 'app://escritorio/', 'Abajur', 20_000);
    let opened = false;
    if (page?.webSocketDebuggerUrl !== undefined) {
      const api = (await cdpEvaluate(
        page.webSocketDebuggerUrl,
        '(() => ({ e: typeof window.escritorio, href: location.href }))()',
      )) as { e?: string; href?: string };
      opened = api.e === 'object' && (api.href ?? '').startsWith('app://escritorio/');
    }
    try {
      await browserClose(port);
    } catch {
      /* ignore */
    }
    await waitExit(() => exitCode, 15_000);
    return { opened, sawMain: output.includes('[main]'), exitCode, tail: tailOf(output) };
  } finally {
    if (exitCode === undefined) killTree(child);
  }
}

function tailOf(output: string): string {
  return output
    .trim()
    .split(/\r?\n/)
    .filter((l) => l !== '')
    .slice(-4)
    .join(' | ');
}

/** Copies win-unpacked once; returns the copy folder, the exe path and the original asar bytes + header size. */
async function stageCopy(
  flavor: 'release' | 'test',
  tmp: string,
): Promise<{ dir: string; exe: string; asar: string; original: Buffer; headerSize: number }> {
  const srcDir = path.join(DESKTOP_DIR, 'release', flavor, 'win-unpacked');
  const exeName = flavor === 'release' ? 'Abajur.exe' : 'Abajur Teste.exe';
  const dir = path.join(tmp, 'win-unpacked');
  await cp(srcDir, dir, { recursive: true });
  const asar = path.join(dir, 'resources', 'app.asar');
  const original = readFileSync(asar);
  const headerSize = getRawHeader(asar).headerSize;
  return { dir, exe: path.join(dir, exeName), asar, original, headerSize };
}

async function proveTest(): Promise<boolean> {
  const exeSrc = path.join(DESKTOP_DIR, 'release', 'test', 'win-unpacked');
  if (!existsSync(exeSrc)) {
    check('test win-unpacked exists', false, exeSrc);
    return false;
  }
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'esc-tamper-test-'));
  try {
    const staged = await stageCopy('test', tmp);
    const env = isolatedEnv(tmp, true);
    const userData = env.ESCRITORIO_USER_DATA_DIR ?? path.join(tmp, 'roaming', 'Escritorio');

    // Control: the untouched copy opens.
    const control = await openTest(staged.exe, userData, env);
    check(
      '4a control: the untouched test copy opens (CDP + window.escritorio)',
      control.opened,
      `exit ${String(control.exitCode)}`,
    );

    // Content tamper.
    const content = tamperContent(staged.original, staged.asar, ENTRY, staged.headerSize);
    writeFileSync(staged.asar, content.bytes);
    say(
      `      content tamper: byte @${String(content.plan.index)} ${String(content.plan.before)}->${String(content.plan.after)}`,
    );
    const c = await openTest(staged.exe, userData, env);
    check(
      '4a content-tampered asar does NOT open and logs no [main]',
      !c.opened && !c.sawMain,
      `exit ${String(c.exitCode)}; ${c.tail}`,
    );

    // Restore then header tamper.
    writeFileSync(staged.asar, staged.original);
    const header = tamperHeader(staged.original, staged.headerSize, 'index.mjs');
    writeFileSync(staged.asar, header.bytes);
    say(
      `      header tamper: byte @${String(header.plan.index)} ${String(header.plan.before)}->${String(header.plan.after)}`,
    );
    const h = await openTest(staged.exe, userData, env);
    check(
      '4a header-tampered asar does NOT open and logs no [main]',
      !h.opened && !h.sawMain,
      `exit ${String(h.exitCode)}; ${h.tail}`,
    );

    writeFileSync(staged.asar, staged.original);
    return checks.filter((x) => !x.ok).length === 0;
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
}

async function proveRelease(): Promise<void> {
  const exeSrc = path.join(DESKTOP_DIR, 'release', 'release', 'win-unpacked');
  if (!existsSync(exeSrc)) {
    check('release win-unpacked exists', false, exeSrc);
    return;
  }
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'esc-tamper-rel-'));
  try {
    const staged = await stageCopy('release', tmp);
    const env = isolatedEnv(tmp, false);

    for (const [label, make] of [
      ['content', () => tamperContent(staged.original, staged.asar, ENTRY, staged.headerSize)],
      ['header', () => tamperHeader(staged.original, staged.headerSize, 'index.mjs')],
    ] as const) {
      const t = make();
      writeFileSync(staged.asar, t.bytes);
      say(
        `      release ${label} tamper: byte @${String(t.plan.index)} ${String(t.plan.before)}->${String(t.plan.after)}`,
      );
      const run = runOnHiddenDesktopAsync({
        exe: staged.exe,
        args: [],
        cwd: tmp,
        env,
        timeoutMs: 12_000,
      });
      // The release app has no CDP; give it time to fail integrity and exit (or sit in the hidden error box).
      await sleep(7000);
      const result = await run.done;
      check(
        `4b release ${label}-tampered asar does NOT open and logs no [main]`,
        !result.stdout.includes('[main]') && !result.stdout.includes('app://escritorio'),
        `launched=${String(result.launched)} exit=${String(result.exitCode)} timedOut=${String(result.timedOut)}`,
      );
      check(
        `4b release ${label}: no window reached the user desktop`,
        result.violations.length === 0,
        result.violations.map((v) => `${v.image}/${v.className}`).join(', '),
      );
      const err = tailOf(result.stderr);
      say(`      stderr(tail): ${err || '(empty)'}`);
      writeFileSync(staged.asar, staged.original);
    }
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
}

try {
  say(`asar tamper proof — ${new Date().toISOString()}`);
  const testOk = await proveTest();
  say('');
  if (testOk) await proveRelease();
  else check('4b skipped: 4a (test flavour) did not pass', false, 'release launch not attempted');
} finally {
  cleanupHelper();
}

const failed = checks.filter((c) => !c.ok);
say('');
say(
  `${failed.length === 0 ? 'OK' : 'FAILED'}: ${String(checks.length - failed.length)}/${String(checks.length)} checks`,
);
mkdirSync(path.dirname(EVIDENCE), { recursive: true });
writeFileSync(EVIDENCE, `${lines.join('\n')}\n`, 'utf8');
process.stdout.write(`\nevidence: ${path.relative(REPO_ROOT, EVIDENCE)}\n`);
process.exit(failed.length === 0 ? 0 : 1);

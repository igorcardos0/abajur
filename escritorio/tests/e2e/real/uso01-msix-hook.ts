/* eslint-disable no-console -- command line tool: the console is its output */
// QA-REV-USO.1, Frente B: the PRODUCTION hook (`escritorio-hook.exe`, staged build) in the REAL MSIX context of this
// machine. Run it FROM A PROCESS INSIDE THE CLAUDE DESKTOP PACKAGE (on the QA machine: the Bash tool of a Claude Code
// session of Claude Desktop), because that is where the hooks of the user's Claude Code sessions run:
//
//   node tests/e2e/real/uso01-msix-hook.ts [--keep] [--evidence-dir <dir>]
//
// Cases (docs/techlead/tarefas/QA-REV-USO.1-qa-unit-integracao.md, Frente B):
//   B1  new layout (`<sandbox>\home\.abajur`), config written by the real installer of @escritorio/hooks: the lines land in
//       `<home>\.abajur\spool\<UTC day>\<session>.jsonl`, exit 0, empty stdout, no active diagnostic. Two sandboxes:
//       one under %TEMP% and one under `<profile>\qa-rev-uso-<pid>` (a profile folder outside AppData, the same class of
//       place as the real `%USERPROFILE%\.abajur`).
//   B2  the old bug (case A'): `%LOCALAPPDATA%\qa-rev-uso-a1-<pid>\spool` created OUTSIDE the package (WMI), then touched
//       INSIDE (this process), then the hook runs with an OLD config (`spool_dir` there). Expected: nothing in the real
//       folder, a 0-byte file in the private copy of the package, `spool-reparse` in `<sandbox>\home\.abajur\diag`.
//   B3  no `escritorio-hook.json`: `config-absent` in `<sandbox>\home\.abajur\diag\observe.jsonl`.
//   B4  `escritorio-hook-ctl.exe ctl` with the new layout and no app: exits fast, code 0, empty stdout. ONLY when no
//       production Abajur is running (its control pipe is per user: the client would reach the REAL pipe otherwise).
//   B5  the B1 files seen from OUTSIDE the package (a process created through WMI): same size, lines and sha256.
//
// Isolation: every hook process gets ONLY SystemRoot, USERPROFILE, LOCALAPPDATA and APPDATA, all inside the sandbox.
// The executables are COPIES of the staged production build (tests/e2e/helpers/hooks-bin.ts). The probe folders outside
// the sandbox have the PID in the name and are removed by literal path (from outside the package, so the private copy
// goes too). Nothing reads or writes the real `%USERPROFILE%\.abajur`, `~/.claude` or `%LOCALAPPDATA%\Escritorio`.
// Every child process has windowsHide; the WMI process is created with SW_HIDE.
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { buildHookConfig, install } from '../../../packages/hooks/src/index.ts';
import { CTL_EXE, installHooksBinCopy, OBSERVE_EXE } from '../helpers/hooks-bin.ts';
import { REPO_ROOT } from '../helpers/paths.ts';
import { createSandbox, type Sandbox } from '../helpers/sandbox.ts';

const PAYLOADS_DIR = path.join(REPO_ROOT, 'tests', 'fixtures', 'spike', 'payloads', 'hooks');
const DEFAULT_EVIDENCE = path.join(
  REPO_ROOT,
  'docs',
  'qa',
  'evidencias',
  'rev-uso-2026-10-29',
  'uso01',
);
const PID = process.pid;
const CASE_TIMEOUT_MS = 30_000;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = Record<string, Json>;

interface RunResult {
  readonly code: number | null;
  readonly stdoutBytes: number;
  readonly stderr: string;
  readonly ms: number;
}

interface CaseReport {
  readonly id: string;
  verdict: 'PASSOU' | 'FALHOU' | 'NAO_VERIFICAVEL_AQUI' | 'INFORMATIVO';
  readonly checks: { readonly what: string; readonly ok: boolean; readonly detail: string }[];
  readonly notes: string[];
}

function newCase(id: string): CaseReport {
  return { id, verdict: 'PASSOU', checks: [], notes: [] };
}

function check(report: CaseReport, what: string, ok: boolean, detail: Json | string = ''): void {
  report.checks.push({
    what,
    ok,
    detail: typeof detail === 'string' ? detail : JSON.stringify(detail),
  });
  const informative = report.verdict === 'INFORMATIVO';
  if (!ok && !informative) report.verdict = 'FALHOU';
  console.log(
    `  [${ok ? 'ok' : informative ? 'visto' : 'FALHOU'}] ${what}${detail === '' ? '' : ` -> ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`,
  );
}

// ------------------------------------------------------------------------------------------------- payloads

function readPayload(name: string): JsonObject {
  return JSON.parse(readFileSync(path.join(PAYLOADS_DIR, name), 'utf8')) as JsonObject;
}

/** The payloads of one new session: copies of the spike fixtures with a fresh session id and sandbox paths. */
function sessionPayloads(
  sandbox: Sandbox,
  sessionId: string,
): { name: string; payload: JsonObject }[] {
  const cwd = path.join(sandbox.projectsDir, 'loja-qa');
  mkdirSync(cwd, { recursive: true });
  const transcript = path.join(
    sandbox.claudeConfigDir,
    'projects',
    'loja-qa',
    `${sessionId}.jsonl`,
  );
  const rebase = (payload: JsonObject): JsonObject => ({
    ...payload,
    session_id: sessionId,
    cwd,
    transcript_path: transcript,
  });
  const prompt = rebase(readPayload('UserPromptSubmit.main.json'));
  prompt.prompt = '/techlead teste';
  return [
    { name: 'SessionStart', payload: rebase(readPayload('SessionStart.startup.json')) },
    { name: 'UserPromptSubmit', payload: prompt },
    { name: 'PreToolUse', payload: rebase(readPayload('PreToolUse.main-bash.json')) },
    { name: 'Stop', payload: rebase(readPayload('Stop.main-final.json')) },
  ];
}

// ------------------------------------------------------------------------------------------------- processes

/** The ONLY environment of a hook process: the four variables, all inside the sandbox. */
function hookEnv(sandbox: Sandbox): Record<string, string> {
  return {
    SystemRoot: process.env.SystemRoot ?? 'C:\\Windows',
    USERPROFILE: sandbox.home,
    LOCALAPPDATA: sandbox.localAppData,
    APPDATA: sandbox.appData,
  };
}

function runExe(
  exe: string,
  args: readonly string[],
  env: Record<string, string>,
  stdin: string,
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const child = spawn(exe, args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdoutBytes = 0;
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length;
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({
        code,
        stdoutBytes,
        stderr: stderr.trim(),
        ms: Math.round(performance.now() - started),
      });
    });
    child.stdin.end(Buffer.from(stdin, 'utf8'));
  });
}

function observe(sandbox: Sandbox, payload: JsonObject): Promise<RunResult> {
  return runExe(
    path.join(sandbox.hooksBinDir, OBSERVE_EXE),
    ['observe', '--escritorio-hook=v1'],
    hookEnv(sandbox),
    JSON.stringify(payload),
  );
}

function runPowerShell(command: string, env: Record<string, string> = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command],
      { env: { ...process.env, ...env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      err += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(out.trim());
      else reject(new Error(`powershell exited ${String(code)}: ${err.trim()}`));
    });
  });
}

let outsideCounter = 0;

/**
 * Runs a PowerShell script OUTSIDE the package: `Win32_Process.Create` (WMI) starts it from the WMI provider host, which
 * has no package identity and no AppData virtualisation (measured by the lead-qa on 2026-10-29). The script's output
 * (text) is returned through a file under %TEMP% (not virtualised).
 */
async function runOutside(script: string): Promise<string> {
  outsideCounter += 1;
  const result = path.join(
    tmpdir(),
    `qa-rev-uso-outside-${String(PID)}-${String(outsideCounter)}.txt`,
  );
  const partial = `${result}.part`;
  const quote = (value: string): string => `'${value.replace(/'/g, "''")}'`;
  const inner =
    `$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'; ` +
    `try { $o = & { ${script} } | Out-String -Width 400 } catch { $o = "ERROR: $($_.Exception.Message)" }; ` +
    `[IO.File]::WriteAllText(${quote(partial)}, $o, [Text.UTF8Encoding]::new($false)); ` +
    `Move-Item -LiteralPath ${quote(partial)} -Destination ${quote(result)}`;
  const encoded = Buffer.from(inner, 'utf16le').toString('base64');
  const commandLine = `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand ${encoded}`;
  const created = await runPowerShell(
    '$si = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }; ' +
      '$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $env:QA_OUTSIDE_CL; ProcessStartupInformation = $si }; ' +
      '"$($r.ReturnValue) $($r.ProcessId)"',
    { QA_OUTSIDE_CL: commandLine },
  );
  if (!created.startsWith('0 ')) throw new Error(`Win32_Process.Create failed: ${created}`);
  const deadline = Date.now() + CASE_TIMEOUT_MS;
  while (!existsSync(result)) {
    if (Date.now() > deadline)
      throw new Error(`outside process did not answer in ${String(CASE_TIMEOUT_MS)} ms`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const text = readFileSync(result, 'utf8');
  await rm(result, { force: true });
  return text.trim();
}

const psQuote = (value: string): string => `'${value.replace(/'/g, "''")}'`;

/** Production Abajur processes (`%LOCALAPPDATA%\Programs\Abajur\*`). Read-only listing. */
async function productionAbajurPids(): Promise<number[]> {
  const out = await runPowerShell(
    "Get-Process | Where-Object { $_.Path -like '*\\Programs\\Abajur\\*' } | ForEach-Object { $_.Id }",
  );
  return out
    .split(/\s+/)
    .filter((token) => token !== '')
    .map(Number);
}

// ------------------------------------------------------------------------------------------------- files

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...filesUnder(full));
    else found.push(full);
  }
  return found;
}

function sha256(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function lines(file: string): string[] {
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '');
}

function diagCodes(dir: string, name: string): string[] {
  const file = path.join(dir, name);
  if (!existsSync(file)) return [];
  return lines(file).map((line) => {
    const parsed = JSON.parse(line) as { code?: string };
    return parsed.code ?? '?';
  });
}

function utcDay(): string {
  return new Date().toISOString().slice(0, 10);
}

async function newHookSandbox(parent: string, prefix: string): Promise<Sandbox> {
  const sandbox = createSandbox(parent, prefix);
  await installHooksBinCopy(sandbox);
  mkdirSync(sandbox.dataDir, { recursive: true });
  return sandbox;
}

/** The config the app writes (`install` of @escritorio/hooks, the same call the app makes), against the sandbox. */
async function installLikeTheApp(sandbox: Sandbox): Promise<JsonObject> {
  const appExePath = path.join(sandbox.root, 'app', 'Abajur.exe');
  mkdirSync(path.dirname(appExePath), { recursive: true });
  writeFileSync(appExePath, 'not an app');
  await install({
    settingsPath: sandbox.settingsPath,
    backupDir: path.join(sandbox.dataDir, 'backups'),
    binDir: sandbox.hooksBinDir,
    dataDir: sandbox.dataDir,
    hooksDir: path.join(sandbox.home, '.abajur'),
    controlEnabled: true,
    appExePath,
  });
  return JSON.parse(
    readFileSync(path.join(sandbox.hooksBinDir, 'escritorio-hook.json'), 'utf8'),
  ) as JsonObject;
}

// ------------------------------------------------------------------------------------------------- cases

interface B1Result {
  readonly report: CaseReport;
  readonly sandbox: Sandbox;
  readonly spoolFile: string;
  readonly sessionId: string;
}

async function caseB1(id: string, parent: string, prefix: string): Promise<B1Result> {
  console.log(`\n${id}: layout novo (sandbox em ${parent})`);
  const report = newCase(id);
  const sandbox = await newHookSandbox(parent, prefix);
  const config = await installLikeTheApp(sandbox);
  const spoolDir = typeof config.spool_dir === 'string' ? config.spool_dir : '';
  const keyFile = typeof config.key_file === 'string' ? config.key_file : '';
  const abajur = path.join(sandbox.home, '.abajur');
  check(
    report,
    'config.spool_dir = <home>\\.abajur\\spool',
    spoolDir.toLowerCase() === path.join(abajur, 'spool').toLowerCase(),
    spoolDir,
  );
  check(
    report,
    'config.key_file = <home>\\.abajur\\control\\ctl.key',
    keyFile.toLowerCase() === path.join(abajur, 'control', 'ctl.key').toLowerCase(),
    keyFile,
  );
  const sessionId = randomUUID();
  report.notes.push(`session_id ${sessionId}`);
  const day = utcDay();
  const runs: Json[] = [];
  for (const { name, payload } of sessionPayloads(sandbox, sessionId)) {
    const run = await observe(sandbox, payload);
    runs.push({ event: name, code: run.code, stdoutBytes: run.stdoutBytes, ms: run.ms });
    check(report, `${name}: saída 0 e stdout vazio`, run.code === 0 && run.stdoutBytes === 0, {
      code: run.code,
      stdout: run.stdoutBytes,
      ms: run.ms,
    });
  }
  const spoolFile = path.join(abajur, 'spool', day, `${sessionId}.jsonl`);
  const exists = existsSync(spoolFile);
  check(
    report,
    `arquivo <home>\\.abajur\\spool\\${day}\\<session>.jsonl existe`,
    exists,
    spoolFile,
  );
  const got = exists ? lines(spoolFile) : [];
  const events = got.map((line) => {
    const parsed = JSON.parse(line) as {
      schema_version?: number;
      source?: string;
      payload?: { hook_event_name?: string; prompt?: string };
    };
    return {
      v: parsed.schema_version ?? null,
      source: parsed.source ?? null,
      event: parsed.payload?.hook_event_name ?? null,
    };
  });
  check(
    report,
    '4 linhas, na ordem, envelope schema 1 source hook',
    JSON.stringify(events) ===
      JSON.stringify(
        ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'Stop'].map((event) => ({
          v: 1,
          source: 'hook',
          event,
        })),
      ),
    events,
  );
  const promptLine =
    got[1] === undefined ? undefined : (JSON.parse(got[1]) as { payload?: { prompt?: string } });
  check(
    report,
    'UserPromptSubmit guardou o prompt /techlead teste',
    promptLine?.payload?.prompt === '/techlead teste',
    promptLine?.payload?.prompt ?? '(sem linha)',
  );
  const diag = path.join(abajur, 'diag');
  check(
    report,
    'nenhum diagnóstico ativo (diag\\observe.jsonl ausente)',
    !existsSync(path.join(diag, 'observe.jsonl')),
    filesUnder(diag).map((f) => path.basename(f)),
  );
  const strays = filesUnder(sandbox.localAppData).filter((f) => f.toLowerCase().endsWith('.jsonl'));
  check(
    report,
    'nada gravado no LOCALAPPDATA do sandbox (spool antigo)',
    strays.length === 0,
    strays.map((f) => path.relative(sandbox.root, f)),
  );
  report.notes.push(`runs ${JSON.stringify(runs)}`);
  if (exists)
    report.notes.push(
      `spool ${spoolFile} bytes=${String(statSync(spoolFile).size)} sha256=${sha256(spoolFile)}`,
    );
  return { report, sandbox, spoolFile, sessionId };
}

/**
 * B2 in two orders of creation of the two copies of the folder:
 *   - `outside-first` (the order of the briefing): the real folder is created outside, then a process INSIDE the package
 *     touches it. Measured on 2026-10-29: the touch lands in the REAL folder (no private copy is created when the real
 *     one already exists), so the hook with the old config writes to the real folder. Recorded as observed
 *     (`INFORMATIVO`), not as a product verdict.
 *   - `inside-first` (what happened on the user's machine: development runs of the app INSIDE Claude Desktop created
 *     `LocalCache\Local\Escritorio` before the installed app created the real one): the folder is created inside (private
 *     copy), then outside (real). This is case A' of the lead-backend: the expected 0-byte file and `spool-reparse`.
 */
async function caseB2(
  realLocalAppData: string,
  order: 'outside-first' | 'inside-first',
): Promise<{ report: CaseReport; sandbox: Sandbox }> {
  const tag = order === 'outside-first' ? 'a1' : 'a1b';
  const id = order === 'outside-first' ? 'B2a' : 'B2b';
  console.log(`\n${id}: config antigo, pasta real e cópia privada do pacote (ordem ${order})`);
  const report = newCase(id);
  const a1 = path.join(realLocalAppData, `qa-rev-uso-${tag}-${String(PID)}`);
  const a1Spool = path.join(a1, 'spool');
  const a1Name = path.basename(a1);
  const packages = path.join(realLocalAppData, 'Packages');
  const sandbox = await newHookSandbox(tmpdir(), `qa-rev-uso01-${id.toLowerCase()}-`);
  const listOutside = (): Promise<string> =>
    runOutside(
      `$real = ${psQuote(a1)}; $pk = ${psQuote(packages)}; $n = ${psQuote(a1Name)}; ` +
        `'REAL exists=' + (Test-Path -LiteralPath $real); ` +
        `if (Test-Path -LiteralPath $real) { Get-ChildItem -LiteralPath $real -Recurse -Force | ForEach-Object { 'REAL ' + $_.FullName.Substring($real.Length) + ' ' + $(if ($_.PSIsContainer) { '<dir>' } else { $_.Length }) } }; ` +
        `Get-ChildItem -LiteralPath $pk -Directory -Force | ForEach-Object { $p = Join-Path $_.FullName ('LocalCache\\Local\\' + $n); if (Test-Path -LiteralPath $p) { 'PRIVATE ' + $_.Name + ' exists=True'; Get-ChildItem -LiteralPath $p -Recurse -Force | ForEach-Object { 'PRIVATE ' + $_.FullName.Substring($p.Length) + ' ' + $(if ($_.PSIsContainer) { '<dir>' } else { $_.Length }) } } }`,
    );
  const createOutside = async (): Promise<string> =>
    runOutside(
      `New-Item -ItemType Directory -Force -Path ${psQuote(a1Spool)} | Out-Null; 'created ' + (Test-Path -LiteralPath ${psQuote(a1Spool)})`,
    );
  const touchInside = (): void => {
    mkdirSync(a1Spool, { recursive: true });
    writeFileSync(path.join(a1Spool, '.qa-rev-uso-touch'), 'touch');
  };
  try {
    if (order === 'outside-first') {
      // 1. Outside the package: the real folder. 2. Inside (this process): touch the same folder.
      const made = await createOutside();
      check(report, '1. pasta real criada FORA do pacote (WMI)', made === 'created True', made);
      touchInside();
    } else {
      // 1. Inside (this process): the folder does not exist anywhere, so it is born in the private copy.
      touchInside();
      const born = await listOutside();
      report.notes.push(`depois da criação DENTRO (visto de fora):\n${born}`);
      check(
        report,
        '1. criada DENTRO do pacote: só na cópia privada (a real não existe)',
        /^REAL exists=False$/m.test(born) && /^PRIVATE \S+ exists=True$/m.test(born),
        born,
      );
      // 2. Outside: the real folder (what the installed app does on its first start).
      const made = await createOutside();
      check(report, '2. pasta real criada FORA do pacote (WMI)', made === 'created True', made);
    }
    const afterTouch = await listOutside();
    report.notes.push(`antes do hook (visto de fora):\n${afterTouch}`);
    const privateMade = /^PRIVATE \S+ exists=True$/m.test(afterTouch);
    const touchInReal = /^REAL \\spool\\\.qa-rev-uso-touch /m.test(afterTouch);
    if (order === 'outside-first') {
      report.verdict = 'INFORMATIVO';
      report.notes.push(
        `ordem do briefing: cópia privada criada=${String(privateMade)}, marcador do toque na pasta REAL=${String(touchInReal)}`,
      );
    } else {
      check(
        report,
        'as duas cópias existem (real e privada) antes do hook',
        privateMade && /^REAL exists=True$/m.test(afterTouch),
        { privateMade },
      );
    }
    // 3. The old config: `spool_dir` in that folder, same schema as the app's.
    const old = buildHookConfig({
      binDir: sandbox.hooksBinDir,
      hooksDir: path.join(sandbox.home, '.abajur'),
      appExePath: path.join(sandbox.root, 'app', 'Abajur.exe'),
    }) as unknown as JsonObject;
    old.spool_dir = a1Spool;
    old.key_file = path.join(a1, 'ctl.key');
    writeFileSync(
      path.join(sandbox.hooksBinDir, 'escritorio-hook.json'),
      `${JSON.stringify(old, null, 2)}\n`,
    );
    const sessionId = randomUUID();
    report.notes.push(`session_id ${sessionId}`);
    const payload = sessionPayloads(sandbox, sessionId)[1]?.payload ?? {};
    const run = await observe(sandbox, payload);
    check(report, 'hook: saída 0 e stdout vazio', run.code === 0 && run.stdoutBytes === 0, {
      code: run.code,
      stdout: run.stdoutBytes,
      ms: run.ms,
    });
    const after = await listOutside();
    report.notes.push(`depois do hook (visto de fora):\n${after}`);
    const realJsonl = after
      .split(/\r?\n/)
      .filter((l) => l.startsWith('REAL ') && l.includes('.jsonl'));
    check(
      report,
      'nenhuma linha na pasta REAL',
      realJsonl.every((l) => l.endsWith(' 0')) && realJsonl.length === 0,
      realJsonl,
    );
    const privJsonl = after
      .split(/\r?\n/)
      .filter((l) => l.startsWith('PRIVATE ') && l.includes(`${sessionId}.jsonl`));
    check(
      report,
      'arquivo de 0 byte na cópia privada',
      privJsonl.length === 1 && (privJsonl[0] ?? '').endsWith(' 0'),
      privJsonl,
    );
    const diag = path.join(sandbox.home, '.abajur', 'diag');
    const codes = diagCodes(diag, 'observe.jsonl');
    check(
      report,
      'spool-reparse em <sandbox>\\home\\.abajur\\diag\\observe.jsonl (visto de dentro)',
      codes.includes('spool-reparse'),
      codes,
    );
    const seenOutside = await runOutside(
      `$f = ${psQuote(path.join(diag, 'observe.jsonl'))}; if (Test-Path -LiteralPath $f) { Get-Content -LiteralPath $f } else { 'MISSING' }`,
    );
    check(
      report,
      'a mesma linha vista de FORA do pacote (PowerShell via WMI)',
      seenOutside.includes('"code":"spool-reparse"'),
      seenOutside,
    );
    report.notes.push(
      `diag derivado do spool_dir antigo (<a1>\\diag) visto de fora: ${
        after
          .split(/\r?\n/)
          .filter((l) => l.includes('\\diag'))
          .join(' | ') || '(nada)'
      }`,
    );
  } finally {
    // 4. Removal by literal path, from OUTSIDE (the real folder and every private copy).
    const removed = await runOutside(
      `$real = ${psQuote(a1)}; $pk = ${psQuote(packages)}; $n = ${psQuote(a1Name)}; ` +
        `if (Test-Path -LiteralPath $real) { Remove-Item -LiteralPath $real -Recurse -Force }; ` +
        `Get-ChildItem -LiteralPath $pk -Directory -Force | ForEach-Object { $p = Join-Path $_.FullName ('LocalCache\\Local\\' + $n); if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Recurse -Force; 'removed ' + $p } }; ` +
        `'real exists=' + (Test-Path -LiteralPath $real)`,
    );
    report.notes.push(`limpeza (de fora): ${removed.replace(/\r?\n/g, ' | ')}`);
    const leftovers = await listOutside();
    check(
      report,
      'limpeza: pasta real e cópias privadas removidas',
      leftovers.trim() === 'REAL exists=False',
      leftovers,
    );
  }
  return { report, sandbox };
}

async function caseB3(): Promise<{ report: CaseReport; sandbox: Sandbox }> {
  console.log('\nB3: sem escritorio-hook.json');
  const report = newCase('B3');
  const sandbox = await newHookSandbox(tmpdir(), 'qa-rev-uso01-b3-');
  check(
    report,
    'sem escritorio-hook.json ao lado do exe',
    !existsSync(path.join(sandbox.hooksBinDir, 'escritorio-hook.json')),
  );
  const sessionId = randomUUID();
  report.notes.push(`session_id ${sessionId}`);
  const run = await observe(sandbox, sessionPayloads(sandbox, sessionId)[0]?.payload ?? {});
  check(report, 'saída 0 e stdout vazio', run.code === 0 && run.stdoutBytes === 0, {
    code: run.code,
    stdout: run.stdoutBytes,
    ms: run.ms,
  });
  const codes = diagCodes(path.join(sandbox.home, '.abajur', 'diag'), 'observe.jsonl');
  check(
    report,
    'config-absent em <sandbox>\\home\\.abajur\\diag\\observe.jsonl',
    codes.length === 1 && codes[0] === 'config-absent',
    codes,
  );
  const raw = readFileSync(
    path.join(sandbox.home, '.abajur', 'diag', 'observe.jsonl'),
    'utf8',
  ).trim();
  check(
    report,
    'a linha de diagnóstico tem só metadados (sem session_id nem prompt)',
    !raw.includes(sessionId) && !raw.includes('prompt'),
    raw,
  );
  const strays = filesUnder(sandbox.root).filter(
    (f) => f.toLowerCase().endsWith('.jsonl') && !f.toLowerCase().includes('\\.abajur\\diag\\'),
  );
  check(
    report,
    'nenhum spool gravado em lugar nenhum do sandbox',
    strays.length === 0,
    strays.map((f) => path.relative(sandbox.root, f)),
  );
  return { report, sandbox };
}

async function caseB4(b1: B1Result): Promise<CaseReport> {
  console.log('\nB4: escritorio-hook-ctl.exe ctl sem app aberto');
  const report = newCase('B4');
  const pids = await productionAbajurPids();
  if (pids.length > 0) {
    report.verdict = 'NAO_VERIFICAVEL_AQUI';
    report.notes.push(
      `Abajur de produção aberto (PIDs ${pids.join(', ')}): o pipe de controle é por usuário e o cliente iria ao pipe REAL. O cliente NÃO foi executado.`,
    );
    console.log(`  NAO_VERIFICAVEL_AQUI: Abajur de produção aberto (PIDs ${pids.join(', ')})`);
    return report;
  }
  const payload = readPayload('PreToolUse.main-bash.json');
  payload.session_id = b1.sessionId;
  const run = await runExe(
    path.join(b1.sandbox.hooksBinDir, CTL_EXE),
    ['ctl', '--escritorio-hook=v1'],
    hookEnv(b1.sandbox),
    JSON.stringify(payload),
  );
  check(report, 'saída 0 e stdout vazio', run.code === 0 && run.stdoutBytes === 0, {
    code: run.code,
    stdout: run.stdoutBytes,
  });
  check(report, 'sai rápido (< 2 s)', run.ms < 2_000, `${String(run.ms)} ms`);
  const diag = path.join(b1.sandbox.home, '.abajur', 'diag');
  report.notes.push(
    `diag ctl.jsonl: ${JSON.stringify(diagCodes(diag, 'ctl.jsonl'))}; stderr: ${run.stderr}`,
  );
  return report;
}

async function caseB5(b1s: readonly B1Result[]): Promise<CaseReport> {
  console.log('\nB5: os arquivos do B1 vistos de FORA do pacote');
  const report = newCase('B5');
  for (const b1 of b1s) {
    if (!existsSync(b1.spoolFile)) {
      check(report, `${b1.report.id}: arquivo existe dentro`, false, b1.spoolFile);
      continue;
    }
    const inside = {
      bytes: statSync(b1.spoolFile).size,
      lines: lines(b1.spoolFile).length,
      sha256: sha256(b1.spoolFile),
    };
    const out = await runOutside(
      `$f = ${psQuote(b1.spoolFile)}; if (Test-Path -LiteralPath $f) { $i = Get-Item -LiteralPath $f; '{0} {1} {2}' -f $i.Length, @(Get-Content -LiteralPath $f).Count, (Get-FileHash -LiteralPath $f -Algorithm SHA256).Hash.ToLower() } else { 'MISSING' }`,
    );
    const [bytes, count, hash] = out.split(/\s+/);
    const outside = { bytes: Number(bytes), lines: Number(count), sha256: hash ?? '' };
    check(
      report,
      `${b1.report.id}: mesmo tamanho, linhas e sha256 dentro e fora`,
      JSON.stringify(inside) === JSON.stringify(outside),
      { inside, outside },
    );
  }
  return report;
}

// ------------------------------------------------------------------------------------------------- main

async function main(): Promise<number> {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: { keep: { type: 'boolean' }, 'evidence-dir': { type: 'string' } },
  });
  const evidenceDir = values['evidence-dir'] ?? DEFAULT_EVIDENCE;
  const realLocalAppData = process.env.LOCALAPPDATA;
  if (realLocalAppData === undefined || !path.isAbsolute(realLocalAppData)) {
    console.error('LOCALAPPDATA is not set');
    return 2;
  }
  const profileParent = path.join(homedir(), `qa-rev-uso-${String(PID)}`);
  if (existsSync(profileParent)) {
    console.error(`${profileParent} already exists`);
    return 2;
  }
  console.log(`QA-REV-USO.1 Frente B · pid ${String(PID)} · ${new Date().toISOString()}`);
  console.log(`LOCALAPPDATA (do processo) ${realLocalAppData} · perfil ${homedir()}`);
  const reports: CaseReport[] = [];
  const sandboxes: Sandbox[] = [];
  let exitCode = 0;
  try {
    const b1Temp = await caseB1('B1-temp', tmpdir(), 'qa-rev-uso01-b1-');
    const b1Profile = await caseB1('B1-perfil', profileParent, 'sb-');
    sandboxes.push(b1Temp.sandbox, b1Profile.sandbox);
    reports.push(b1Temp.report, b1Profile.report);
    for (const order of ['outside-first', 'inside-first'] as const) {
      const b2 = await caseB2(realLocalAppData, order);
      sandboxes.push(b2.sandbox);
      reports.push(b2.report);
    }
    const b3 = await caseB3();
    sandboxes.push(b3.sandbox);
    reports.push(b3.report);
    reports.push(await caseB4(b1Temp));
    reports.push(await caseB5([b1Temp, b1Profile]));
  } catch (error) {
    console.error(error);
    exitCode = 1;
  } finally {
    mkdirSync(evidenceDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const file = path.join(evidenceDir, `frente-b-${stamp}.json`);
    writeFileSync(
      file,
      `${JSON.stringify({ pid: PID, at: new Date().toISOString(), keep: values.keep === true, sandboxes: sandboxes.map((s) => s.root), reports }, null, 2)}\n`,
    );
    console.log(`\nevidência: ${file}`);
    if (values.keep === true) {
      console.log('--keep: sandboxes mantidos (remova depois):');
      for (const s of sandboxes) console.log(`  ${s.root}`);
      console.log(`  ${profileParent}`);
    } else {
      for (const s of sandboxes)
        await rm(s.root, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
      await rm(profileParent, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
      console.log(
        `sandboxes removidos; ${profileParent} existe=${String(existsSync(profileParent))}`,
      );
    }
  }
  for (const r of reports) {
    console.log(`${r.id}: ${r.verdict}`);
    if (r.verdict === 'FALHOU') exitCode = 1;
  }
  return exitCode;
}

process.exitCode = await main();

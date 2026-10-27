// Negative and positive tests of escritorio-hook-ctl `ctl` against the spike server (no Claude Code involved).
// Writes the full transcript to evidencias/ctl-tests.txt. Usage: node ctl-tests.mjs
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { anonymize } from './anon.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const home = join(process.env.LOCALAPPDATA, 'Escritorio-spike');
const EXE = join(home, 'bin', 'escritorio-hook-ctl.exe');
const NODE_OK =
  process.env.SPIKE_NODE_OK || 'X:\\tools\\fnm\\node-versions\\v24.22.0\\installation\\node.exe';
// A byte-identical node.exe outside the allowlist (impostor / not-allowlisted server); removed at the end.
const NODE_OTHER = join(home, 'other', 'node.exe');
if (!existsSync(NODE_OTHER)) {
  mkdirSync(dirname(NODE_OTHER), { recursive: true });
  copyFileSync(NODE_OK, NODE_OTHER);
}
const SERVER = join(here, 'ctl-server.mjs');
const payload = readFileSync(join(here, '..', 'payloads', 'hooks', 'PreToolUse.sub-b-bash.json'));
const lines = [];
const say = (s) => {
  lines.push(s);
  console.log(anonymize(s));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startServer(nodeExe, args) {
  const p = spawn(nodeExe, [SERVER, ...args], {
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
  });
  p.log = '';
  p.stderr.on('data', (d) => (p.log += d));
  return p;
}
async function stop(p) {
  if (p && p.exitCode == null) {
    p.kill();
    await new Promise((r) => p.on('close', r));
  }
}
function client(extra = [], input = payload) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const c = spawn(EXE, ['ctl', '--trace', '--allow', NODE_OK, ...extra], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let out = '';
    let err = '';
    c.stdout.on('data', (d) => (out += d));
    c.stderr.on('data', (d) => (err += d));
    c.on('close', (code) =>
      resolve({ code, out, err: err.trim(), ms: Math.round(performance.now() - t0) }),
    );
    c.stdin.end(input);
  });
}
async function scenario(name, servers, expect, extra, input) {
  const procs = [];
  for (const [exe, args, waitMs = 700] of servers) {
    procs.push(startServer(exe, args));
    await sleep(waitMs);
  }
  const r = await client(extra, input);
  const ok = expect(r);
  say(`\n### ${name}: ${ok ? 'PASS' : 'FAIL'}`);
  say(
    `client: exit=${r.code} ms=${r.ms} stdout=${JSON.stringify(r.out)} trace=${JSON.stringify(r.err)}`,
  );
  for (const [i, p] of procs.entries())
    say(`server[${i}] log: ${p.log.trim().split('\n').join(' | ')}`);
  for (const p of procs.reverse()) await stop(p);
  return ok;
}

const silent = (reason) => (r) => r.code === 0 && r.out === '' && r.err.includes(reason);
const results = [];
say(`# ctl-tests ${new Date().toISOString()}  exe=${EXE}`);
say(`# allowlist: ${NODE_OK}`);

results.push(
  await scenario('positive pass', [[NODE_OK, ['--mode', 'pass']]], silent('action-none')),
);
results.push(
  await scenario(
    'positive deny (target spike-b)',
    [[NODE_OK, ['--mode', 'deny', '--target', 'spike-b']]],
    (r) =>
      r.out ===
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: 'Parado pelo usuário via Escritório.',
        },
      }),
  ),
);
results.push(
  await scenario(
    'positive message (target spike-b)',
    [[NODE_OK, ['--mode', 'message', '--target', 'spike-b', '--text', 'ZEBRA-42']]],
    (r) =>
      r.out ===
      JSON.stringify({
        hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: 'ZEBRA-42' },
      }),
  ),
);
results.push(
  await scenario(
    'message for another target (main) is not delivered to spike-b',
    [[NODE_OK, ['--mode', 'message', '--target', 'main']]],
    silent('action-none'),
  ),
);
results.push(
  await scenario(
    'NEG wrong key (allowed exe, random key)',
    [[NODE_OK, ['--mode', 'deny', '--key-mode', 'random']]],
    silent('server-hmac-mismatch'),
  ),
);
results.push(
  await scenario(
    'NEG server exe outside allowlist (right key)',
    [[NODE_OTHER, ['--mode', 'deny']]],
    silent('server-image-not-allowed'),
  ),
);
results.push(
  await scenario(
    'NEG impostor created the pipe first, then the legit server starts',
    [
      [NODE_OTHER, ['--mode', 'evil']],
      [NODE_OK, ['--mode', 'deny']],
    ],
    silent('server-image-not-allowed'),
  ),
);
results.push(
  await scenario(
    'NEG allowed exe + right key answering forbidden shape (allow+updatedInput)',
    [[NODE_OK, ['--mode', 'evil']]],
    silent('response-unknown-action'),
  ),
);
results.push(
  await scenario(
    'NEG impostor holds the connection without answering (handshake timeout 100 ms)',
    [[NODE_OK, ['--mode', 'hold', '--key-mode', 'random']]],
    (r) => silent('deadline')(r) && r.ms < 1000,
  ),
);
results.push(
  await scenario(
    'pause 3 s with --max-wait-ms 1000 -> client gives up silently at ~1 s',
    [[NODE_OK, ['--mode', 'pause', '--pause-s', '3']]],
    (r) => silent('deadline')(r) && r.ms < 2500,
    ['--max-wait-ms', '1000'],
  ),
);
results.push(
  await scenario(
    'pause 2 s within max wait -> released with no output',
    [[NODE_OK, ['--mode', 'pause', '--pause-s', '2']]],
    (r) => silent('action-none')(r) && r.ms >= 2000,
  ),
);
// Oversized stdin (2 MiB tool_input): only metadata is forwarded; tool_use_id comes after tool_input and is still found.
const big = JSON.parse(payload);
big.tool_input = { command: 'x'.repeat(2 * 1024 * 1024) };
const bigOrdered = JSON.stringify({
  ...big,
  tool_use_id: undefined,
  tool_use_id2: undefined,
}).replace(/}$/, `,"tool_use_id":"${JSON.parse(payload).tool_use_id}"}`);
results.push(
  await scenario(
    'oversized stdin (2 MiB) -> metadata-only request, tool_use_id from the tail',
    [[NODE_OK, ['--mode', 'deny', '--target', 'spike-b']]],
    (r) => r.out.includes('"deny"'),
    [],
    Buffer.from(bigOrdered),
  ),
);

// Orphan check: the parent of the client dies while the client waits on a paused server.
{
  const srv = startServer(NODE_OK, ['--mode', 'pause', '--pause-s', '60']);
  await sleep(700);
  const parent = spawn(
    process.execPath,
    [
      '-e',
      `const c=require('child_process').spawn(${JSON.stringify(EXE)},['ctl','--trace','--allow',${JSON.stringify(NODE_OK)}],{stdio:['pipe','ignore','ignore']});c.stdin.end(require('fs').readFileSync(${JSON.stringify(join(here, '..', 'payloads', 'hooks', 'PreToolUse.main-bash.json'))}));console.log(c.pid);setInterval(()=>{},1000)`,
    ],
    { stdio: ['ignore', 'pipe', 'ignore'] },
  );
  const pid = await new Promise((r) =>
    parent.stdout.once('data', (d) => r(Number(String(d).trim()))),
  );
  await sleep(1500);
  const aliveBefore = (() => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  })();
  const tKill = performance.now();
  parent.kill('SIGKILL');
  let goneMs = null;
  for (let i = 0; i < 100; i++) {
    await sleep(20);
    try {
      process.kill(pid, 0);
    } catch {
      goneMs = Math.round(performance.now() - tKill);
      break;
    }
  }
  const ok = aliveBefore && goneMs != null;
  results.push(ok);
  say(`\n### orphan: parent killed while client waits on a 60 s pause: ${ok ? 'PASS' : 'FAIL'}`);
  say(`client pid=${pid} alive_before_kill=${aliveBefore} gone_after_parent_kill_ms=${goneMs}`);
  say(`server log: ${srv.log.trim().split('\n').join(' | ')}`);
  await stop(srv);
}

say(`\n# summary: ${results.filter(Boolean).length}/${results.length} PASS`);
rmSync(dirname(NODE_OTHER), { recursive: true, force: true });
rmSync(join(home, 'ctl.key'), { force: true });
writeFileSync(join(here, 'evidencias', 'ctl-tests.txt'), anonymize(lines.join('\n')) + '\n');

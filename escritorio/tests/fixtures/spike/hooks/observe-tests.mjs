// observe tests: envelope shape, exact payload, stdout empty, and concurrent appends (W workers x M events) without
// corrupted lines. node observe-tests.mjs [--exe path] [--workers 20] [--per 50]
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { anonymize } from './anon.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (n, d) => {
  const i = argv.indexOf(n);
  return i >= 0 ? argv[i + 1] : d;
};
const home = join(process.env.LOCALAPPDATA, 'Escritorio-spike');
const exe = opt('--exe', join(home, 'bin', 'escritorio-hook-ctl.exe'));
const exeArgs = exe.endsWith('escritorio-hook-ctl.exe') ? ['observe'] : [];
const workers = Number(opt('--workers', '20'));
const per = Number(opt('--per', '50'));
const spool = join(home, 'spool-test');
rmSync(spool, { recursive: true, force: true });
mkdirSync(spool, { recursive: true });
const out = [];
const say = (s) => {
  out.push(s);
  console.log(anonymize(s));
};

const fixture = readFileSync(
  join(here, '..', 'payloads', 'hooks', 'PostToolUse.sub-b-bash.json'),
  'utf8',
);
const compact = JSON.stringify(JSON.parse(fixture));

function run(input, env = {}) {
  return new Promise((resolve) => {
    const p = spawn(exe, [...exeArgs, '--spool-dir', spool], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...env },
    });
    let so = '';
    p.stdout.on('data', (d) => (so += d));
    p.on('close', (code) => resolve({ code, so }));
    p.stdin.end(input);
  });
}

// 1) single event with CLAUDE_PROJECT_DIR set; pretty-printed input (multi-line) must become one line.
const r1 = await run(fixture, { CLAUDE_PROJECT_DIR: 'C:\\proj\\x' });
// 2) invalid JSON and empty stdin
const r2 = await run('not json');
const r3 = await run('');
// 3) malicious session_id -> file name hashed, stays inside the spool
const evil = JSON.parse(compact);
evil.session_id = '..\\..\\evil:name';
const r4 = await run(JSON.stringify(evil));
say(`exe=${exe}`);
say(
  `single: exit=${r1.code} stdout_bytes=${r1.so.length}; invalid: exit=${r2.code} stdout_bytes=${r2.so.length}; empty: exit=${r3.code} stdout_bytes=${r3.so.length}; evil-session: exit=${r4.code}`,
);

// 4) concurrency
const t0 = performance.now();
await Promise.all(
  Array.from({ length: workers }, async (_, w) => {
    for (let i = 0; i < per; i++) {
      const o = JSON.parse(compact);
      o.session_id = 'concurrency-session';
      o.tool_use_id = `toolu_w${w}_i${i}`;
      await run(JSON.stringify(o));
    }
  }),
);
const elapsed = Math.round(performance.now() - t0);

const days = readdirSync(spool);
const files = days.flatMap((d) => readdirSync(join(spool, d)).map((f) => join(spool, d, f)));
say(`spool files: ${files.map((f) => f.slice(spool.length + 1)).join(', ')}`);
let total = 0;
let bad = 0;
const ids = new Set();
let first = null;
for (const f of files) {
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line) continue;
    total++;
    try {
      const o = JSON.parse(line);
      ids.add(o.event_id);
      if (!first && o.project_dir) first = o;
    } catch {
      bad++;
    }
  }
}
const conc = readFileSync(
  files.find((f) => f.endsWith('concurrency-session.jsonl')),
  'utf8',
)
  .split('\n')
  .filter(Boolean).length;
say(
  `concurrency: ${workers} workers x ${per} events in ${elapsed} ms -> ${conc} lines in concurrency-session.jsonl`,
);
say(`all lines: ${total}, unparseable: ${bad}, distinct event_id: ${ids.size}`);
const exact = first && JSON.stringify(first.payload) === compact;
say(
  `envelope keys: ${first ? Object.keys(first).join(',') : 'n/a'}; payload equals stdin: ${exact}`,
);
say(`sample envelope: ${first ? JSON.stringify({ ...first, payload: '<stdin exato>' }) : 'n/a'}`);
const pass =
  r1.so === '' &&
  r2.so === '' &&
  r3.so === '' &&
  bad === 0 &&
  conc === workers * per &&
  ids.size === total &&
  exact;
say(`RESULT: ${pass ? 'PASS' : 'FAIL'}`);
const label = exe.endsWith('observe-sea.exe') ? 'sea' : 'rust';
writeFileSync(
  join(here, 'evidencias', `observe-tests-${label}.txt`),
  anonymize(out.join('\n')) + '\n',
);
rmSync(spool, { recursive: true, force: true });

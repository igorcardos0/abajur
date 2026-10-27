// O0-BE-01.3 — compares the Rust regex crate and JS RegExp (flag u) on the shared redact rules file.
//
//   node tests/fixtures/spike/redact-compat/compare.mjs [--build] [--rules <file>] [--runs N]
//
// - Runs every pattern of the file (rules + exclusions) over its own vectors and over edge-case probes
//   (U+2028, CR, NBSP, Kelvin sign, long s, fullwidth, astral, ANSI, BOM, repetitions) in both engines and compares
//   the matched substrings: whole match + every named group (never offsets: UTF-8 x UTF-16).
// - Compares the canonical form (Rust serde_json with sorted maps x TS canonicalizeRedactRules) and its SHA-256.
// - Measures the start-up cost of the catalog in the Rust binary (fresh process per run: parse + compile).
// Exit code 1 on any divergence. Executable: %CARGO_TARGET_DIR%\release\redact-compat.exe (default
// %LOCALAPPDATA%\Escritorio-spike\target-redact, outside the repo because the root Prettier checks every .json).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalizeRedactRules } from '../../../../packages/contracts/src/redact-rules.ts';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};
const RULES = resolve(
  value(
    '--rules',
    join(HERE, '..', '..', '..', '..', 'packages', 'contracts', 'redact', 'rules.v0.example.json'),
  ),
);
const RUNS = Number(value('--runs', '30'));
const TARGET =
  process.env.CARGO_TARGET_DIR ??
  join(process.env.LOCALAPPDATA ?? tmpdir(), 'Escritorio-spike', 'target-redact');
const EXE = join(TARGET, 'release', 'redact-compat.exe');

// Synthetic probes: obviously fake values; none comes from docs/seguranca/corpus-segredos.md.
const FAKE_GH = `ghp_EXEMPLOFALSO${'0'.repeat(24)}`;
const PROBES = [
  'Authorization: Bearer EXEMPLO FALSO1234',
  'Authorization: Bearer EXEMPLOFALSO\rcontinua',
  'toKen: Xk9Qm2Zr7LpV4tB8nW3sYf6H',
  'ſecret=EXEMPLOFALSO9999',
  'AUTHORİZATION: Bearer EXEMPLOFALSO0000',
  'PASSWORD=ＳｅｎｈａEXEMPLO',
  'senha=EXEMPLO FALSO',
  'token=\u{1F600}\u{1F600}EXEMPLOFALSO\u{1F600}',
  '\u001B[33mDB_PASSWORD=EXEMPLOFALSO\u001B[0m',
  '﻿api_key: EXEMPLOFALSO-bom',
  `${FAKE_GH}\r\nfim`,
  `a=${FAKE_GH};b=ghs_EXEMPLOFALSO${'2'.repeat(24)}`,
  `${'x'.repeat(5000)} ${FAKE_GH}`,
  'eyJ'.repeat(60),
  '-----BEGIN PRIVATE KEY-----'.repeat(20),
  'password=password=password=password=EXEMPLOFALSO',
  'postgresql://u:p@h postgresql://u2:EXEMPLO@h2/db',
  'X-API-KEY="EXEMPLOFALSO00002222"',
  'chave secreta: Zq8Wm3Xr6LpT9vB2nK5sYf7H mais texto',
  'Proxy-Authorization: Basic RVhFTVBMTzpGQUxTTw==',
  '', // empty input
];

function jsPatterns(rules) {
  const out = [];
  for (const r of rules.rules) {
    out.push({
      id: `rule:${r.id}`,
      pattern: r.pattern,
      ci: r.case_insensitive,
      inputs: [...r.tests.positive.map((p) => p.input), ...r.tests.negative],
    });
  }
  for (const [list, prefix] of [
    ['identifier_exclusions', 'identifier'],
    ['reference_exclusions', 'reference'],
  ]) {
    for (const e of rules[list]) {
      out.push({
        id: `${prefix}:${e.id}`,
        pattern: e.pattern,
        ci: false,
        inputs: [...e.tests.match, ...e.tests.no_match],
      });
    }
  }
  return out;
}

function jsMatches(re, input) {
  const names = [...re.source.matchAll(/\(\?<([A-Za-z_][A-Za-z0-9_]*)>/g)].map((m) => m[1]);
  return [...input.matchAll(re)].map((m) => ({
    full: m[0],
    groups: Object.fromEntries(names.map((n) => [n, m.groups?.[n] ?? null])),
  }));
}

function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v !== null && typeof v === 'object')
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
      .join(',')}}`;
  return JSON.stringify(v);
}

function percentile(values, p) {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
}

if (flag('--build')) {
  const b = spawnSync('cargo', ['build', '--release', '--locked', '--offline'], {
    cwd: HERE,
    env: { ...process.env, CARGO_TARGET_DIR: TARGET },
    stdio: 'inherit',
  });
  if (b.status !== 0) process.exit(1);
}

const rulesText = readFileSync(RULES, 'utf8');
const rules = JSON.parse(rulesText);
const dir = mkdtempSync(join(tmpdir(), 'redact-compat-'));
const probesFile = join(dir, 'probes.json');
writeFileSync(probesFile, JSON.stringify(PROBES), 'utf8');
const run = spawnSync(EXE, [RULES, probesFile], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
rmSync(dir, { recursive: true, force: true });
if (run.status !== 0) {
  console.error(`redact-compat.exe falhou (status ${run.status}): ${run.stderr}`);
  process.exit(1);
}
const rust = JSON.parse(run.stdout);
const rustById = new Map(rust.results.map((r) => [r.id, r]));

let failures = 0;
let inputs = 0;
let matchCount = 0;
const report = [];
for (const p of jsPatterns(rules)) {
  const r = rustById.get(p.id);
  let re;
  try {
    re = new RegExp(p.pattern, `gu${p.ci ? 'i' : ''}`);
  } catch (e) {
    failures += 1;
    report.push(`${p.id}: não compila em JS (${e.message})`);
    continue;
  }
  if (!r || r.error) {
    failures += 1;
    report.push(`${p.id}: não compila em Rust (${r?.error ?? 'ausente'})`);
    continue;
  }
  const groups = [
    ['vetor', p.inputs, r.vectors],
    ['sonda', PROBES, r.probes],
  ];
  for (const [kind, list, rustList] of groups) {
    list.forEach((input, i) => {
      inputs += 1;
      const js = jsMatches(re, input);
      matchCount += js.length;
      if (canonical(js) !== canonical(rustList[i])) {
        failures += 1;
        report.push(
          `${p.id}: ${kind} ${i} diverge (JS ${js.length} casamento(s), Rust ${rustList[i]?.length ?? '-'})`,
        );
      }
    });
  }
}

const tsCanonical = canonicalizeRedactRules(rules);
const sha = (t) => createHash('sha256').update(t, 'utf8').digest('hex');
const canonicalEqual = tsCanonical === rust.canonical;
if (!canonicalEqual) {
  failures += 1;
  report.push('forma canônica diverge entre Rust e TS');
}

// Start-up cost of the catalog in a fresh process (what the hook pays on every event).
const cost = (replicate) => {
  const samples = [];
  for (let i = 0; i < RUNS; i += 1) {
    const t0 = process.hrtime.bigint();
    const c = spawnSync(EXE, ['--compile', RULES, String(replicate)], { encoding: 'utf8' });
    const wallUs = Number(process.hrtime.bigint() - t0) / 1000;
    if (c.status !== 0) throw new Error(c.stderr);
    samples.push({ ...JSON.parse(c.stdout), wall_us: wallUs });
  }
  const pick = (k) =>
    `p50 ${percentile(
      samples.map((s) => s[k]),
      50,
    ).toFixed(0)} / p95 ${percentile(
      samples.map((s) => s[k]),
      95,
    ).toFixed(0)} µs`;
  const perPattern = (samples[0]?.per_pattern_us ?? []).map((_, i) =>
    percentile(
      samples.map((s) => s.per_pattern_us[i]),
      50,
    ),
  );
  return {
    perPattern,
    patterns: samples[0]?.patterns,
    parse: pick('parse_us'),
    individual: pick('compile_individual_us'),
    set: pick('compile_set_us'),
    total: pick('total_us'),
    wall: pick('wall_us'),
  };
};

console.log(
  `regras: ${rules.rules.length} · exclusões: ${rules.identifier_exclusions.length + rules.reference_exclusions.length} · padrões comparados: ${jsPatterns(rules).length}`,
);
console.log(
  `entradas comparadas: ${inputs} (vetores + ${PROBES.length} sondas por padrão) · casamentos: ${matchCount}`,
);
console.log(
  `forma canônica igual: ${canonicalEqual} · ${tsCanonical.length} bytes · sha256 ${sha(tsCanonical)}`,
);
console.log(`REDACT_VERSION (exemplo): ${rules.catalog_version}+${sha(tsCanonical).slice(0, 12)}`);
let perPattern = [];
for (const n of [1, 4]) {
  const c = cost(n);
  if (n === 1) perPattern = c.perPattern;
  console.log(
    `custo de partida (Rust, processo novo, N=${RUNS}, ${c.patterns} regras): parse ${c.parse}; compilar individuais ${c.individual}; RegexSet ${c.set}; total interno ${c.total}; processo inteiro ${c.wall}`,
  );
}
console.log(
  `compilação por regra (p50, µs): ${rules.rules.map((r, i) => `${r.id} ${Math.round(perPattern[i] ?? 0)}`).join(' · ')}`,
);
// Lazy compilation: the hook compiles a rule only when one of its literals occurs in the payload. Estimate over the
// real hook payloads captured in the spike (tests/fixtures/spike/payloads/hooks/*.json).
const HOOKS = join(HERE, '..', 'payloads', 'hooks');
const lazy = readdirSync(HOOKS)
  .filter((f) => f.endsWith('.json'))
  .map((f) => {
    const text = readFileSync(join(HOOKS, f), 'utf8');
    const lower = text.toLowerCase();
    let us = 0;
    let n = 0;
    rules.rules.forEach((r, i) => {
      const hay = r.case_insensitive ? lower : text;
      if (r.literals.some((l) => hay.includes(l))) {
        us += perPattern[i] ?? 0;
        n += 1;
      }
    });
    return { us, n };
  });
console.log(
  `compilação sob demanda nos ${lazy.length} payloads reais do spike: regras acionadas p50 ${percentile(
    lazy.map((x) => x.n),
    50,
  )} / máx ${Math.max(...lazy.map((x) => x.n))}; custo estimado p50 ${Math.round(
    percentile(
      lazy.map((x) => x.us),
      50,
    ),
  )} / p95 ${Math.round(
    percentile(
      lazy.map((x) => x.us),
      95,
    ),
  )} µs`,
);
if (failures === 0) {
  console.log('RESULTADO: JS e Rust iguais em todos os padrões, vetores e sondas.');
} else {
  console.log(`RESULTADO: ${failures} divergência(s):`);
  for (const line of report.slice(0, 50)) console.log(`  - ${line}`);
  process.exitCode = 1;
}

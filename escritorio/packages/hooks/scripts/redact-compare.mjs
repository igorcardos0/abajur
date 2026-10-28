// Rust × TS comparator of the redact (O1-BE-02b.2; docs/contratos/redact-regras.md §9 item 5).
//
//   node packages/hooks/scripts/redact-compare.mjs [--build]
//
// 1. Canonical form: SHA-256 of `canonicalizeRedactRules` (packages/contracts, TS) over packages/core/redact/rules.json
//    × `RULES_SHA256` embedded in the Rust crate; also prints the SHA-256 of the file on disk and both REDACT_VERSION.
// 2. Runs the secrets corpus (docs/seguranca/corpus-segredos.md, read as its §1 says) and, when present, the
//    regression file (packages/core/src/redact/__fixtures__/regressao.jsonl) and the conformance vectors
//    (packages/core/src/redact/__fixtures__/conformidade.jsonl, field `entrada` or `input`) through BOTH sides:
//    - Rust: examples/redact-cli (JSONL on stdin → JSONL on stdout; `redact_text` / `redact_event`);
//    - TS:   `redactText(text)` and `redactEvent(value)` of @escritorio/core/redact (packages/core/src/redact/index.ts).
//    `redactText` outputs are compared BYTE FOR BYTE; `redactEvent` outputs as canonical JSON (keys sorted: the Rust
//    walker serializes objects with sorted keys, serde_json without `preserve_order`).
// Prints only ids and counts, never values. Exit 1 on any divergence; exit 0 with "TS indisponível" when the TS side
// does not export redactText/redactEvent yet. Child processes run with `windowsHide` (no console window).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..', '..');
const native = join(root, 'packages', 'hooks', 'native');
const exe = join(
  native,
  'target',
  'release',
  'examples',
  process.platform === 'win32' ? 'redact-cli.exe' : 'redact-cli',
);
const rulesPath = join(root, 'packages', 'core', 'redact', 'rules.json');
const sha = (s) => createHash('sha256').update(s).digest('hex');
// Output through the streams (lint `no-console`, same as bench/hooks-bench.mjs).
const out = (line) =>
  process.stdout.write(`${line}
`);
const err = (line) =>
  process.stderr.write(`${line}
`);

if (process.argv.includes('--build')) {
  const b = spawnSync(
    'cargo',
    ['build', '-j', '4', '--release', '-p', 'escritorio-redact', '--example', 'redact-cli'],
    {
      cwd: native,
      stdio: 'inherit',
      windowsHide: true,
    },
  );
  if (b.status !== 0) process.exit(1);
}
if (!existsSync(exe)) {
  err(`redact-cli ausente: ${exe} (rode com --build)`);
  process.exit(2);
}

const runRust = (entries) => {
  const r = spawnSync(exe, [], {
    input: entries.map((e) => JSON.stringify(e)).join('\n') + '\n',
    encoding: 'utf8',
    maxBuffer: 1 << 30,
    windowsHide: true,
  });
  if (r.status !== 0) throw new Error(`redact-cli falhou (status ${r.status})`);
  return r.stdout
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
};

// ------------------------------------------------------------------------------------------- canonical form
const info = JSON.parse(spawnSync(exe, ['--info'], { encoding: 'utf8', windowsHide: true }).stdout);
const { canonicalizeRedactRules } = await import(
  pathToFileURL(join(root, 'packages', 'contracts', 'src', 'redact-rules.ts')).href
);
const fileText = readFileSync(rulesPath);
const tsCanonical = canonicalizeRedactRules(JSON.parse(fileText.toString('utf8')));
const tsSha = sha(tsCanonical);
const catalog = JSON.parse(fileText.toString('utf8')).catalog_version;
out(`rules.json no disco: catalog_version ${catalog} · sha256 do arquivo ${sha(fileText)}`);
out(
  `forma canônica TS   sha256 ${tsSha} (${Buffer.byteLength(tsCanonical)} bytes) → REDACT_VERSION ${catalog}+${tsSha.slice(0, 12)}`,
);
out(
  `forma canônica Rust sha256 ${info.rules_sha256} (fonte ${info.rules_source}) → REDACT_VERSION ${info.redact_version}`,
);
let failures = 0;
if (tsSha !== info.rules_sha256) {
  failures += 1;
  out(
    'DIVERGE: forma canônica (o binário Rust foi compilado com outro rules.json? rode com --build)',
  );
}

// ------------------------------------------------------------------------------------------------ inputs
const md = readFileSync(join(root, 'docs', 'seguranca', 'corpus-segredos.md'), 'utf8');
const block = md.match(/^<!-- corpus:begin -->\r?\n([\s\S]*?)^<!-- corpus:end -->\r?$/m)?.[1] ?? '';
const body = block.slice(block.indexOf('```jsonl') + 8, block.lastIndexOf('```'));
const cases = body
  .split(/\r?\n/)
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l));
const extra = (file, prefix) => {
  const p = join(root, 'packages', 'core', 'src', 'redact', '__fixtures__', file);
  if (!existsSync(p)) return [];
  return readFileSync(p, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l, i) => {
      const c = JSON.parse(l);
      return {
        id: c.id ?? `${prefix}-${i + 1}`,
        contexto: c.contexto ?? 'texto',
        entrada: c.entrada ?? c.input ?? '',
      };
    });
};
const all = [...cases, ...extra('regressao.jsonl', 'R'), ...extra('conformidade.jsonl', 'C')];
const isJson = (c) => c.contexto === 'json' || c.contexto === 'json_escapado';

const rustText = runRust(all.map((c) => ({ id: c.id, mode: 'text', input: c.entrada })));
const rustEvent = runRust(
  all.filter(isJson).map((c) => ({ id: c.id, mode: 'event', input: JSON.parse(c.entrada) })),
);
out(
  `entradas: ${all.length} (corpus ${cases.length}, regressão/conformidade ${all.length - cases.length}) · eventos JSON: ${rustEvent.length}`,
);

// ---------------------------------------------------------------------------------------------- TS side
let ts = null;
for (const spec of [
  '@escritorio/core/redact',
  pathToFileURL(join(root, 'packages', 'core', 'src', 'redact', 'index.ts')).href,
]) {
  try {
    const m = await import(spec);
    if (typeof m.redactText === 'function' && typeof m.redactEvent === 'function') {
      ts = m;
      break;
    }
  } catch {
    // try the next specifier
  }
}
if (!ts) {
  out(
    'TS indisponível: packages/core/src/redact ainda não exporta redactText/redactEvent (interface assumida:',
  );
  out(
    '  redactText(text: string): string e redactEvent(value: unknown): unknown, de @escritorio/core/redact).',
  );
  out(
    failures === 0
      ? 'RESULTADO: forma canônica igual; comparação de saídas pendente do lado TS.'
      : 'RESULTADO: divergência na forma canônica.',
  );
  process.exit(failures === 0 ? 0 : 1);
}
if (ts.REDACT_VERSION !== undefined && ts.REDACT_VERSION !== info.redact_version) {
  failures += 1;
  out(`DIVERGE: REDACT_VERSION TS ${ts.REDACT_VERSION} × Rust ${info.redact_version}`);
}

const canonical = (v) => {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v !== null && typeof v === 'object')
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
      .join(',')}}`;
  return JSON.stringify(v);
};
const tsRun = (f) => {
  try {
    return { output: f() };
  } catch (e) {
    return { error: String(e?.name ?? 'erro') };
  }
};
// Fail closed (SR-061) never throws on the TS side: `redactText` returns the fail marker and `redactEvent` the payload
// `{redact_falhou, motivo, tamanho}`. The redact-cli reports the same outcome as `{"error": "<motivo>"}` (the hook
// writes `fail_closed_payload` from it), so an error on the Rust side equals that TS output with the same reason.
const FAIL_TEXT = '[REDACTED:falha_redact]';
const tsFailReason = (t) =>
  t.output !== null && typeof t.output === 'object' && t.output.redact_falhou === true
    ? t.output.motivo
    : undefined;

// A lone surrogate (not well-formed UTF-16) cannot exist in a Rust `String`: the hook's JSON parse rejects such a
// payload (fail closed), so those inputs are reported apart, not as divergences.
const unrepresentable = all.filter((c) => !c.entrada.isWellFormed()).map((c) => c.id);
const textDiff = [];
const failedBoth = [];
all.forEach((c, i) => {
  if (!c.entrada.isWellFormed()) return;
  const r = rustText[i];
  const t = tsRun(() => String(ts.redactText(c.entrada)));
  const same =
    r.error !== undefined ? t.error !== undefined || t.output === FAIL_TEXT : t.output === r.output;
  if (!same) textDiff.push(c.id);
  else if (r.error !== undefined) failedBoth.push(`texto:${c.id}`);
});
const eventDiff = [];
all.filter(isJson).forEach((c, i) => {
  if (!c.entrada.isWellFormed()) return;
  const r = rustEvent[i];
  const t = tsRun(() => ts.redactEvent(JSON.parse(c.entrada)));
  const same =
    r.error !== undefined
      ? t.error !== undefined || tsFailReason(t) === r.error
      : tsFailReason(t) === undefined && canonical(t.output) === canonical(r.output);
  if (!same) eventDiff.push(c.id);
  else if (r.error !== undefined) failedBoth.push(`evento:${c.id}`);
});
failures += textDiff.length + eventDiff.length;
if (failedBoth.length > 0)
  out(`falha fechada nos dois lados, mesmo motivo: ${failedBoth.join(' ')}`);
const comparable = all.length - unrepresentable.length;
if (unrepresentable.length > 0)
  out(
    `fora da comparação (surrogate solto, não representável em String Rust → o hook falha fechado): ${unrepresentable.join(' ')}`,
  );
out(
  `redactText byte a byte: ${comparable - textDiff.length}/${comparable} iguais · divergentes: ${textDiff.join(' ') || 'nenhum'}`,
);
out(
  `redactEvent (JSON canônico): ${rustEvent.length - eventDiff.length}/${rustEvent.length} iguais · divergentes: ${eventDiff.join(' ') || 'nenhum'}`,
);
out(failures === 0 ? 'RESULTADO: Rust e TS iguais.' : `RESULTADO: ${failures} divergência(s).`);
process.exit(failures === 0 ? 0 : 1);

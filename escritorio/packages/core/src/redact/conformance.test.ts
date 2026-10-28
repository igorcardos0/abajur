// Conformance vectors for the Rust hook (packages/hooks/native): __fixtures__/conformidade.jsonl holds synthetic
// inputs and the exact `redactText` output of this engine. The Rust side must produce the same bytes (contract §9.5).
// Regenerate with REDACT_WRITE_CONFORMANCE=1 after a rules.json or engine change; otherwise the file is verified.
// Only synthetic values: rule vectors of rules.json and hand-written edge cases (never the corpus).
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { RedactRulesFileSchema } from '@escritorio/contracts';
import { describe, expect, it } from 'vitest';
import { REDACT_VERSION, RULES_FILE, redactText } from './index.ts';
import { loadCorpus } from './test-utils/corpus.ts';

const PATH = fileURLToPath(new URL('./__fixtures__/conformidade.jsonl', import.meta.url));
const file = RedactRulesFileSchema.parse(RULES_FILE);

const GH = 'ghp_EXEMPLOFALSO000000000000000000000000';
const edge: [string, string][] = [
  ['vazio', ''],
  ['sem_segredo', 'texto comum sem nada'],
  ['fullwidth_nfkc', 'token: ｇｈｐ＿EXEMPLOFALSO000000000000000000000000'],
  ['kelvin_ci', 'PASSWORD\u212a=EXEMPLOFALSO-kelvin'],
  ['kelvin_na_palavra_chave', 'TO\u212aEN=EXEMPLOFALSO-kelvin2'],
  ['s_longo_ci', '\u017fecret=EXEMPLOFALSO-slongo'],
  ['ansi_em_volta', `\u001b[1m${GH}\u001b[22m`],
  ['ansi_osc', `\u001b]0;titulo\u0007${GH}`],
  ['zero_width_meio', `${GH.slice(0, 16)}\u200b${GH.slice(16)}`],
  ['soft_hyphen', `${GH.slice(0, 10)}\u00ad${GH.slice(10)}`],
  ['nbsp_bearer', 'Authorization: Bearer\u00a0EXEMPLOFALSOtoken000000'],
  ['crlf_env', 'DB_PASSWORD=EXEMPLOFALSO-1\r\nAPP_PORT=3000'],
  ['cr_solto', 'DB_PASSWORD=EXEMPLOFALSO-2\rAPP=1'],
  ['json_1x', JSON.stringify({ cmd: `export GITHUB_TOKEN="${GH}"` })],
  ['json_2x', JSON.stringify(JSON.stringify({ cmd: "PGPASSWORD='EXEMPLO\"FALSO\\0000' psql" }))],
  ['unicode_escape', 'senha\\u003dEXEMPLOFALSO-unicode'],
  ['percent_utf8', 'https://x.example.test/?q=DB_PASSWORD%3DEXEMPLOFALSO%C3%A9%2B1&y=2'],
  ['percent_invalido', 'a=%ZZ%E0%A4 token=%41EXEMPLOFALSO-pct'],
  [
    'base64_env',
    `echo ${Buffer.from(`GITHUB_TOKEN=${GH}\nNODE_ENV=dev\n`).toString('base64')} | base64 -d`,
  ],
  [
    'base64_binario',
    `x ${Buffer.from(Array.from({ length: 48 }, (_, i) => (i * 37) % 256)).toString('base64')} y`,
  ],
  ['base64url', Buffer.from('password=EXEMPLOFALSO-b64url-000').toString('base64url')],
  [
    'continuacao',
    'Value : sk-proj-EXEMPLOFALSO0000000000000000AAAA\n        Zq8RkT4mWx2NpL7vJ3sYc9HdF6gB1nQe\nfim',
  ],
  ['pem_truncado', '-----BEGIN PRIVATE KEY-----\nRVhFTVBMT0ZBTFNPLVRSVU5DQURPLTAwMDAwMDAwMDA='],
  ['marcador_existente', 'GITHUB_TOKEN=[REDACTED:github_pat] e [REDACTED:jwt]'],
  ['adjacentes', `AKIAEXEMPLOFALSO2345${GH}`],
  ['propagacao', 'export API_TOKEN=EXEMPLOFALSO-propaga-01 ; echo EXEMPLOFALSO-propaga-01'],
  ['imagem_grande', `<img src="data:image/png;base64,${'A'.repeat(20_000)}">`],
  ['astral', `😀 ${GH} 😀`],
  ['surrogate_solto', `\ud800 token: ${GH} \udc00`],
  ['url_usuario_vazio', 'redis://:EXEMPLOFALSO-redis@localhost:6379'],
  ['url_percent', 'postgres://app:EXEMPLO%40FALSO%23x@db.example.test/app'],
  // 1.1.0 (revisão O3 antecipada): engine semantics the Rust side must reproduce.
  ['sec004_marcador_depois', 'password=EXEMPLOFALSO-m1[REDACTED:x]fim'],
  ['sec004_marcador_antes', 'password=[REDACTED:x]EXEMPLOFALSO-m2'],
  ['sec004_marcador_fechamento', 'token: [REDACTED:x], ok'],
  ['sec004_contexto_url', `https://x-access-token:${GH}@github.example.test/o/r.git`],
  [
    'sec005_apos_64',
    `${Array.from({ length: 66 }, (_, i) => Buffer.from(`inocuo-blob-${String(i)}-xxxxxxxx`).toString('base64')).join(' ')} ${Buffer.from('password=EXEMPLOFALSO-b64-65').toString('base64')}`,
  ],
  [
    'sec005_blob_longo',
    `echo ${Buffer.from(`${'linha comum '.repeat(1500)}\npassword=EXEMPLOFALSO-b64-longo\n`).toString('base64')} | base64 -d`,
  ],
  [
    'sec018_jwt_grande',
    `cookie_value eyJhbGciOiJIUzI1NiJ9.eyJ${'QUFB'.repeat(2300)}.RVhFTVBMT0ZBTFNPLWFzc2luYXR1cmE`,
  ],
  ['sec018_bearer_longo', `Authorization: Bearer ${'A1b2C3d4E5'.repeat(150)} next`],
  // 1.1.1 (SEC-004b): every free piece around a forged marker is masked; a marker taken as a whole value is claimed.
  ['sec004b_pontuacao_depois', 'password=EXEMPLOFALSO-c1[REDACTED:x]!EXEMPLOFALSO-c2'],
  ['sec004b_valor_comeca_no_marcador', 'token: [REDACTED:x].EXEMPLOFALSO-c3'],
  ['sec004b_dois_marcadores', 'password=EXEMPLOFALSO-c4[REDACTED:x][REDACTED:y]~EXEMPLOFALSO-c5'],
  [
    'sec004b_url_meio',
    'postgres://app:EXEMPLOFALSOc6[REDACTED:x]%21EXEMPLOFALSOc7@db.example.test/app',
  ],
  ['sec004b_url_reivindicado', 'curl -u admin:[REDACTED:x]@host.example.test'],
  [
    'sec004b_url_proprio',
    'git clone https://x-access-token:[REDACTED:senha]@github.example.test/o/r.git',
  ],
  ['sec004b_bearer_cauda', 'Authorization: Bearer EXEMPLOFALSOc8[REDACTED:x]EXEMPLOFALSOc9 next'],
  [
    'sec004b_bearer_cauda_varios',
    'Authorization: Bearer EXEMPLOFALSOd1[REDACTED:x][REDACTED:y]d2[REDACTED:z]~d3.',
  ],
  ['sec004b_bearer_ponto_final', 'Authorization: Bearer EXEMPLOFALSOd4[REDACTED:x].'],
  [
    'sec004b_bearer_ponto_entre',
    'Authorization: Bearer EXEMPLOFALSOd0[REDACTED:x].[REDACTED:y]e0 n',
  ],
  ['sec004b_api_key_barra', 'x-api-key: EXEMPLOFALSOd5[REDACTED:x]/EXEMPLOFALSOd6'],
  ['sec004b_cookie', 'Cookie: session=EXEMPLOFALSOd7Zq7Xw2[REDACTED:x].EXEMPLOFALSOd8'],
  [
    'sec004b_jwt_assinatura',
    'cookie_value eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4eHh4In0.RVhFTVBMT0ZB[REDACTED:x]TFNPLWFzc2luYXR1cmE',
  ],
  ['sec004b_json', '{"secret":"EXEMPLOFALSOd9[REDACTED:x]!EXEMPLOFALSOe1"}'],
  ['sec004b_json_pem_escape', '{"private_key": "[REDACTED:chave_privada]\\n"}'],
  ['sec004b_continuacao', 'password=[REDACTED:x]\n    Zq8RkT4mWx2NpL7vJ3sYc9HdF6gB1nQe\nfim'],
  [
    'sec004b_continuacao_docker',
    'docker login registry.example.test -u ci -p [REDACTED:x]\n    Zq8RkT4mWx2NpL7vJ3sYc9HdF6gB1nQe',
  ],
  // 1.1.2 (SEC-004b, review of 80f3b6d): a claim never suppresses a wider lower-priority match.
  ['sec004b_aninhado_url', 'password=https://u:[REDACTED:x]@EXEMPLOFALSO-n1'],
  ['sec004b_aninhado_url_usuario', 'password=https://EXEMPLOFALSO-n2:[REDACTED:x]@EXEMPLOFALSO-n3'],
  ['sec004b_aninhado_json', '{"secret":"postgres://app:[REDACTED:x]@EXEMPLOFALSO-n4 fim"}'],
  ['sec004b_aninhado_xml', '<password>redis://:[REDACTED:x]@EXEMPLOFALSO-n5</password>'],
  ['sec004b_aninhado_header', 'api_key: "Bearer EXEMPLOFALSOn6[REDACTED:x]/EXEMPLOFALSOn7"'],
  ['sec004b_aninhado_token', 'password=ghp_[REDACTED:x]~EXEMPLOFALSO-n8'],
  // 1.1.3 (review of 443923f): no `keep`; only blanks, closing punctuation, quotes and `@` stay.
  ['sec004b_sem_keep_percent', '{"secret":"postgres://u:[REDACTED:x]%40EXEMPLOFALSO-k1"}'],
  ['sec004b_sem_keep_nfkc', '{"secret":"postgres://u:[REDACTED:x]\uff20EXEMPLOFALSO-k2"}'],
  ['sec004b_sem_keep_zero_width', 'api_key: "https://u:[REDACTED:x]\u200b@EXEMPLOFALSO-k3"'],
  ['sec004b_arroba_sozinho', 'password=[REDACTED:x]@[REDACTED:y]'],
  // 1.1.4 (CORR-04, review of f94f955): value spans are absorbed; a partly covered base64 sequence is rescanned.
  [
    'corr04_propagacao_contida',
    'password=EXEMPLOFALSO-s1 token=EXEMPLOFALSO-s1-longo-XYZ e EXEMPLOFALSO-s1-longo-XYZ',
  ],
  [
    'corr04_propagacao_sobreposta',
    'password=EXEMPLOFALSO-ab-12345 token=12345-cd-EXEMPLOFALSO echo EXEMPLOFALSO-ab-12345-cd-EXEMPLOFALSO',
  ],
  [
    'corr04_base64_parcial',
    `echo ${Buffer.from('linha comum '.repeat(20)).toString('base64')}AA/AKIAEXEMPLOFALSO2345A${Buffer.from('password=EXEMPLOFALSO-b64-parcial\nfim de arquivo comum\n').toString('base64')} | base64 -d`,
  ],
];

function cases(): { id: string; input: string }[] {
  const out: { id: string; input: string }[] = [];
  for (const r of file.rules) {
    r.tests.positive.forEach((v, i) =>
      out.push({ id: `${r.id}:pos:${String(i)}`, input: v.input }),
    );
    r.tests.negative.forEach((v, i) => out.push({ id: `${r.id}:neg:${String(i)}`, input: v }));
  }
  for (const e of [...file.identifier_exclusions, ...file.reference_exclusions]) {
    e.tests.match.forEach((v, i) =>
      out.push({ id: `${e.id}:match:${String(i)}`, input: `token: ${v}` }),
    );
  }
  for (const [id, input] of edge) out.push({ id: `borda:${id}`, input });
  return out;
}

describe('conformance vectors (TS × Rust)', () => {
  const current = cases().map((c) => ({ ...c, output: redactText(c.input) }));

  if (process.env.REDACT_WRITE_CONFORMANCE === '1') {
    it('writes __fixtures__/conformidade.jsonl', () => {
      const meta = { meta: true, redact_version: REDACT_VERSION, casos: current.length };
      writeFileSync(PATH, `${[meta, ...current].map((l) => JSON.stringify(l)).join('\n')}\n`);
      expect(current.length).toBeGreaterThan(100);
    });
    return;
  }

  it('the file matches this engine and this rules.json byte for byte', () => {
    const lines = readFileSync(PATH, 'utf8')
      .split('\n')
      .filter((l) => l !== '');
    const [metaLine, ...rest] = lines;
    const meta = JSON.parse(metaLine ?? '{}') as { redact_version?: string };
    expect(meta.redact_version).toBe(REDACT_VERSION);
    const stored = rest.map((l) => JSON.parse(l) as { id: string; input: string; output: string });
    expect(stored.map((s) => s.id)).toEqual(current.map((c) => c.id));
    for (const [i, s] of stored.entries()) expect(s.output, s.id).toBe(current[i]?.output);
  });

  it('contains no value of the secrets corpus', () => {
    const text = readFileSync(PATH, 'utf8');
    const leaked = loadCorpus().flatMap((c) =>
      c.mascarar.filter((m) => text.includes(m)).map(() => c.id),
    );
    expect(leaked).toEqual([]);
  });
});

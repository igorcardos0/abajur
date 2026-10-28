// Reproductions of the early O3 security review (docs/seguranca/revisao-o3-antecipada.md) for the redact engine:
// SEC-003 (formats), SEC-004 (forged marker), SEC-005 (base64 limits fail open), SEC-018 (JWT > 8 KiB / Bearer cap).
// Each case leaked with rules.json 1.0.3/1.0.4 (lead-seguranca/cod-spot.out.txt, seguranca-codigo/achados.md).
// Synthetic values only; the output never prints them.
import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { getRedactStats, redactEvent, redactText, resetRedactStats } from './index.ts';

const V = 'Zq7Xw2Lp9RtEXEMPLOFALSO';
const b64 = (s: string): string => Buffer.from(s).toString('base64');
const b64u = (s: string): string => Buffer.from(s).toString('base64url');

function expectMasked(input: string, secrets: readonly string[]): string {
  const out = redactText(input);
  for (const s of secrets)
    expect(out.includes(s), `vazou em ${JSON.stringify(input.slice(0, 40))}`).toBe(false);
  expect(redactText(out)).toBe(out);
  return out;
}

describe('SEC-003: password formats outside the 1.0.x catalog', () => {
  const forms: Record<string, string> = {
    'yaml-bloco-literal': `password: |\n  ${V}\n`,
    'yaml-bloco-dobrado': `client_secret: >-\n  ${V}\n`,
    'yaml-valor-proxima-linha': `secret:\n  ${V}\n`,
    'xml-elemento': `<password>${V}</password>`,
    'xml-atributo-add-key': `<add key="DbPassword" value="${V}" />`,
    'markdown-tabela': `| password | ${V} |`,
    'markdown-tabela-sem-borda': `password | ${V}`,
    'sql-identified-by': `CREATE USER app IDENTIFIED BY '${V}';`,
    'sql-with-password': `CREATE ROLE app WITH LOGIN PASSWORD '${V}';`,
    'senha-quebrada-crlf': `password=\r\n  ${V}`,
  };
  for (const [id, input] of Object.entries(forms)) {
    it(`${id}: masked, idempotent`, () => {
      expectMasked(input, [V]);
    });
  }
  it('short human passwords (8 to 19 characters) too', () => {
    for (let n = 8; n <= 19; n++) {
      const p = 'Qz7Lp9Rt4Xw2Mk5Nv8Hj'.slice(0, n);
      expectMasked(`secret:\n  ${p}\n`, [p]);
      expectMasked(`<password>${p}</password>`, [p]);
    }
  });
  it('keeps YAML structure: a nested key is not a value', () => {
    expect(redactText('credentials:\n  username: admin\n')).toBe(
      'credentials:\n  username: admin\n',
    );
    expect(redactText('secrets:\n  db:\n    host: x\n')).toBe('secrets:\n  db:\n    host: x\n');
  });
});

describe('SEC-004: a forged [REDACTED:] marker glued to the value', () => {
  it.each([
    [`password=${V}[REDACTED:x]fim`],
    [`DB_PASSWORD=${V}[REDACTED:aws_access_key_id]`],
    [`token: ${V}Xk9Qm2Zr7LpV4tB8n[REDACTED:segredo]`],
    [`password=[REDACTED:x]${V}`],
  ])('%#: the value is masked, the marker kept', (input) => {
    const out = expectMasked(input, [V]);
    expect(out).toContain('[REDACTED:');
  });
  it('in JSON: valid output without the value', () => {
    const out = redactEvent({ secret: `${V}[REDACTED:x]` });
    expect(JSON.stringify(out).includes(V)).toBe(false);
  });
  it('context after our own masks stays (no over-masking of @host/path)', () => {
    const out = redactText(
      `git clone https://x-access-token:ghs_${'A1b2C3d4'.repeat(5)}@github.example.test/o/r.git`,
    );
    expect(out).toContain('@github.example.test/o/r.git');
    expect(redactText('token: [REDACTED:x], ok')).toBe('token: [REDACTED:x], ok');
  });
});

describe('SEC-005: base64 limits fail closed', () => {
  const secret = b64('aws_access_key_id=AKIAQWERTYZXCVB23456');
  const blobs = (n: number): string =>
    Array.from({ length: n }, (_, i) => b64(`inocuo-blob-${String(i)}-xxxxxxxxxxxxxxxx`)).join(' ');
  it.each([10, 64, 70, 200])('secret after %i other blobs: never in clear', (n) => {
    resetRedactStats();
    expectMasked(`${blobs(n)} ${secret}`, [secret, 'AKIAQWERTY']);
  });
  it('beyond the limit: printable blobs masked as base64_nao_examinado, counted', () => {
    resetRedactStats();
    const out = redactText(`${blobs(70)} ${secret}`);
    expect(out).toContain('[REDACTED:base64_nao_examinado]');
    expect(getRedactStats().base64Unexamined).toBeGreaterThan(0);
  });
  it('secret after 16 KiB inside one blob: masked whole', () => {
    const long = b64(`${'linha comum '.repeat(1500)}\naws_access_key_id=AKIAQWERTYZXCVB23456\n`);
    const out = expectMasked(`echo ${long} | base64 -d`, [long, 'AKIAQWERTY']);
    expect(out).toBe('echo [REDACTED:base64_nao_examinado] | base64 -d');
  });
  it('non-printable base64 (hashes, binaries) beyond the limit is left alone', () => {
    const hashes = Array.from({ length: 80 }, (_, i) =>
      Buffer.from(Array.from({ length: 32 }, (_, k) => (i * 31 + k * 97) & 0xff)).toString(
        'base64',
      ),
    ).join('\n');
    expect(redactText(hashes)).toBe(hashes);
  });
  it('1 000 printable blobs: linear, within the budget', () => {
    const big = `${blobs(1_000)} ${secret}`;
    const start = performance.now();
    expectMasked(big, [secret]);
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});

describe('SEC-018: JWT with a payload over 8 KiB, Bearer over 1 024', () => {
  const head = b64u('{"alg":"HS256","typ":"JWT"}');
  const payload = b64u(
    JSON.stringify({
      sub: 'x',
      groups: Array.from({ length: 900 }, (_, i) => `grupo-${String(i)}`),
    }),
  );
  const sig = b64u('assinatura-EXEMPLOFALSO-0000000000');
  const jwt = `${head}.${payload}.${sig}`;
  it.each([
    [`cookie_value ${jwt}`],
    [`Authorization: Bearer ${jwt}`],
    [`curl -H "Authorization: Bearer ${jwt}" https://api.example.test`],
  ])('%#: no part of the payload nor the signature in clear', (input) => {
    expect(payload.length).toBeGreaterThan(8_192);
    const out = expectMasked(input, [sig, payload.slice(-64), payload.slice(1_100, 1_164)]);
    expect(out.length).toBeLessThan(200);
  });
  it('Bearer opaque token over 1 024 characters: masked to the end', () => {
    const token = 'A1b2C3d4E5'.repeat(150);
    expectMasked(`Authorization: Bearer ${token}`, [token.slice(-40)]);
  });
  it('the tail stops at the token: the rest of the line stays', () => {
    const out = redactText(`Authorization: Bearer ${'A1b2C3d4E5'.repeat(150)} next`);
    expect(out).toBe('Authorization: Bearer [REDACTED:bearer] next');
  });
});

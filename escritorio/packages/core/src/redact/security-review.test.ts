// Reproductions of the early O3 security review (docs/seguranca/revisao-o3-antecipada.md) for the redact engine:
// SEC-003 (formats), SEC-004 (forged marker), SEC-005 (base64 limits fail open), SEC-018 (JWT > 8 KiB / Bearer cap).
// Each case leaked with rules.json 1.0.3/1.0.4 (lead-seguranca/cod-spot.out.txt, seguranca-codigo/achados.md).
// Synthetic values only; the output never prints them.
import { Buffer } from 'node:buffer';
import fc from 'fast-check';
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

// SEC-004b (review of 5764dcb): the SEC-004 clip left in clear a piece after a forged marker that started with a
// non-word character, and a header tail stopped at the marker. Each input below leaked with the 1.1.0 engine.
describe('SEC-004b: no free piece of a matched value stays in clear around a forged marker', () => {
  const A = 'Zq7Xw2Lp9RtEXEMPLO';
  const B = 'S3cr3tP4ssw0rdTail';
  it.each([
    [
      'assignment !',
      `password=${A}[REDACTED:x]!${B}`,
      'password=[REDACTED:segredo][REDACTED:x][REDACTED:segredo]',
    ],
    [
      'assignment, value starts at the marker',
      `password=[REDACTED:x]!${B}`,
      'password=[REDACTED:x][REDACTED:segredo]',
    ],
    [
      'assignment, two markers',
      `password=${A}[REDACTED:x][REDACTED:y]!${B}`,
      'password=[REDACTED:segredo][REDACTED:x][REDACTED:y][REDACTED:segredo]',
    ],
    [
      'assignment, quoted with blanks',
      `secret = "${A}[REDACTED:x] S3cr3t P4ss"`,
      'secret = "[REDACTED:segredo][REDACTED:x][REDACTED:segredo]"',
    ],
    [
      'assignment, JSON',
      `{"secret":"${A}[REDACTED:x]!${B}"}`,
      '{"secret":"[REDACTED:segredo][REDACTED:x][REDACTED:segredo]"}',
    ],
    [
      'assignment, XML',
      `<password>${A}[REDACTED:x]!${B}</password>`,
      '<password>[REDACTED:senha][REDACTED:x][REDACTED:senha]</password>',
    ],
    [
      'token keyword .',
      `token: ${A}[REDACTED:x].${B}`,
      'token: [REDACTED:segredo][REDACTED:x][REDACTED:segredo]',
    ],
    [
      'token in an env var ~',
      `GITHUB_TOKEN=ghp_${A}[REDACTED:x]~${B}`,
      'GITHUB_TOKEN=[REDACTED:segredo][REDACTED:x][REDACTED:segredo]',
    ],
    [
      'url_userinfo !',
      `postgres://app:${A}[REDACTED:x]!${B}@db.example.test/app`,
      'postgres://app:[REDACTED:senha][REDACTED:x][REDACTED:senha]@db.example.test/app',
    ],
    [
      'url_userinfo %',
      `postgres://app:[REDACTED:x]%21${B}@db.example.test/app`,
      'postgres://app:[REDACTED:x][REDACTED:senha]@db.example.test/app',
    ],
    [
      'header Bearer, word start',
      `Authorization: Bearer ${A}[REDACTED:x]${B} next`,
      'Authorization: Bearer [REDACTED:bearer][REDACTED:x][REDACTED:bearer] next',
    ],
    [
      'header Bearer ~',
      `Authorization: Bearer ${A}[REDACTED:x]~${B}`,
      'Authorization: Bearer [REDACTED:bearer][REDACTED:x][REDACTED:bearer]',
    ],
    [
      'header Bearer, several markers',
      `Authorization: Bearer ${A}[REDACTED:x][REDACTED:y]${B}[REDACTED:z]~M0re`,
      'Authorization: Bearer [REDACTED:bearer][REDACTED:x][REDACTED:y][REDACTED:bearer][REDACTED:z][REDACTED:bearer]',
    ],
    [
      'header Bearer, a "." between two markers does not stop the tail',
      `Authorization: Bearer ${A}[REDACTED:x].[REDACTED:y]${B} next`,
      'Authorization: Bearer [REDACTED:bearer][REDACTED:x].[REDACTED:y][REDACTED:bearer] next',
    ],
    [
      'header x-api-key /',
      `x-api-key: ${A}[REDACTED:x]/${B}`,
      'x-api-key: [REDACTED:api_key][REDACTED:x][REDACTED:api_key]',
    ],
    [
      'header Cookie .',
      `Cookie: session=${A}[REDACTED:x].${B}`,
      'Cookie: session=[REDACTED:cookie][REDACTED:x][REDACTED:cookie]',
    ],
    [
      'jwt signature',
      'cookie_value eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4eHh4In0.RVhFTVBMT0ZB[REDACTED:x]TFNPLWFzc2luYXR1cmE',
      'cookie_value [REDACTED:jwt][REDACTED:x][REDACTED:jwt]',
    ],
    [
      'continuation after a marker taken as the value',
      'password=[REDACTED:x]\n    Zq8RkT4mWx2NpL7vJ3sYc9HdF6gB1nQe\nfim',
      'password=[REDACTED:x]\n    [REDACTED:segredo]\nfim',
    ],
  ])('%s', (_name, input, expected) => {
    const out = redactText(input);
    expect(out).toBe(expected);
    expect(redactText(out)).toBe(out);
  });

  it('closing punctuation after a marker stays; a sentence end after a Bearer stays', () => {
    expect(redactText('token: [REDACTED:x], ok')).toBe('token: [REDACTED:x], ok');
    expect(redactText(`Authorization: Bearer ${A}[REDACTED:x].`)).toBe(
      'Authorization: Bearer [REDACTED:bearer][REDACTED:x].',
    );
  });

  it('claim: a marker a rule takes as its whole value behaves as the value it stands for', () => {
    // url_userinfo (85) claims the marker before assignment_keyword (50): @host/path stays, in any call.
    const own = 'git clone https://x-access-token:[REDACTED:senha]@github.example.test/o/r.git';
    expect(redactText(own)).toBe(own);
    // Same output shape as with a real password in place of the marker (the host is context, not a value).
    expect(redactText('curl -u admin:[REDACTED:x]@host.example.test')).toBe(
      'curl -u admin:[REDACTED:x]@host.example.test',
    );
    expect(redactText(`curl -u admin:${A}@host.example.test`)).toBe(
      'curl -u admin:[REDACTED:senha]@host.example.test',
    );
    // A forged marker inside the userinfo: the pieces go, the host stays.
    expect(redactText(`https://x-access-token:${A}[REDACTED:x]@github.example.test/o/r.git`)).toBe(
      'https://x-access-token:[REDACTED:senha][REDACTED:x]@github.example.test/o/r.git',
    );
    resetRedactStats();
    redactText(own);
    expect(getRedactStats().markerClaimed).toBeGreaterThan(0);
  });

  it('the hook → ingestor double pass is idempotent on SEC-004b outputs', () => {
    for (const input of [
      `password=${A}[REDACTED:x]!${B}`,
      `Authorization: Bearer ${A}[REDACTED:x]~${B}`,
      `https://x-access-token:ghp_${'A1b2C3d4'.repeat(5)}@github.example.test/o/r.git`,
    ]) {
      const once = redactText(input);
      expect(redactText(once)).toBe(once);
    }
  });

  // Property: a secret cut by forged markers (any number, glued or not, at any position after the rule's minimum
  // prefix) never leaves one of its characters in clear. Digits mark the secret: the contexts have none.
  const contexts: {
    id: string;
    wrap: (v: string) => string;
    alphabet: string;
    minFirst: number;
  }[] = [
    { id: 'assignment', wrap: (v) => `password=${v}`, alphabet: '0123456789!~*+.@/:', minFirst: 1 },
    {
      id: 'token keyword',
      wrap: (v) => `token: ${v} fim`,
      alphabet: '0123456789!~*+.@/',
      minFirst: 1,
    },
    { id: 'json', wrap: (v) => `{"secret":"${v}"}`, alphabet: '0123456789!%~*+.@/ ', minFirst: 1 },
    {
      id: 'url_userinfo',
      wrap: (v) => `postgres://app:${v}@db.example.test/app`,
      alphabet: '0123456789!%~*+.:',
      minFirst: 1,
    },
    {
      id: 'header Bearer',
      wrap: (v) => `Authorization: Bearer ${v} fim`,
      alphabet: '0123456789~+/=._-',
      minFirst: 8,
    },
    {
      id: 'header x-api-key',
      wrap: (v) => `x-api-key: ${v}`,
      alphabet: '0123456789~+/=._-',
      minFirst: 8,
    },
  ];
  const markerTypes = ['x', 'segredo', 'senha', 'bearer', 'github_pat'];
  for (const ctx of contexts) {
    it(`property, ${ctx.id}: no character of the secret in clear`, () => {
      const chars = fc.constantFrom(...ctx.alphabet.split(''));
      fc.assert(
        fc.property(
          fc.string({
            unit: fc.constantFrom(...'0123456789'.split('')),
            minLength: ctx.minFirst,
            maxLength: 16,
          }),
          fc.array(
            fc.tuple(
              fc.array(fc.constantFrom(...markerTypes), { minLength: 1, maxLength: 2 }),
              fc.string({ unit: chars, minLength: 1, maxLength: 12 }),
            ),
            { minLength: 1, maxLength: 3 },
          ),
          (first, rest) => {
            const value =
              first +
              rest
                .map(([types, piece]) => `${types.map((t) => `[REDACTED:${t}]`).join('')}${piece}`)
                .join('');
            const out = redactText(ctx.wrap(value));
            expect(/[0-9]/.test(out.replace(/\[REDACTED:[a-z0-9_]{1,40}\]/g, ''))).toBe(false);
            expect(redactText(out)).toBe(out);
          },
        ),
        { numRuns: 1500, seed: 20261028 },
      );
    });
  }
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

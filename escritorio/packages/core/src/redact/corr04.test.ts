// O1-BE-02-CORR-04 (catalog 1.1.4): the three MEDIUM findings of the automatic security review of f94f955, which
// pointed at the Rust crate; the TS engine had the same three. Each case below leaked (or dropped a span in silence)
// with the 1.1.3 engine; the Rust twin is `corr04_*` in packages/hooks/native/crates/escritorio-redact/src/tests.rs.
// Synthetic values only.
import { Buffer } from 'node:buffer';
import { afterEach, describe, expect, it } from 'vitest';
import {
  RULES_FILE,
  RedactFailure,
  clearKnownSecrets,
  createRedactor,
  redactEvent,
  redactText,
  registerKnownSecret,
} from './index.ts';

afterEach(() => {
  clearKnownSecrets();
});

const b64 = (s: string): string => Buffer.from(s).toString('base64');

/** Final verification pass of `redactEvent` (`jsonFinal`) over a serialized JSON text. */
const finalPass = (text: string): string =>
  createRedactor(RULES_FILE).redactTextStrict(
    text,
    performance.now() + 10_000,
    undefined,
    undefined,
    true,
  );

describe('CORR-04 item 1: a short value accepted first never stops a longer one', () => {
  it('propagation: the longer value that contains the shorter one is masked whole', () => {
    const input =
      'password=EXEMPLOFALSO-s1 token=EXEMPLOFALSO-s1-longo-XYZ e EXEMPLOFALSO-s1-longo-XYZ';
    expect(redactText(input)).toBe(
      'password=[REDACTED:segredo] token=[REDACTED:segredo] e [REDACTED:segredo]',
    );
  });

  it('propagation: two values that overlap in part are masked as their union', () => {
    const input =
      'password=EXEMPLOFALSO-ab-12345 token=12345-cd-EXEMPLOFALSO echo EXEMPLOFALSO-ab-12345-cd-EXEMPLOFALSO';
    const out = redactText(input);
    expect(out).toBe(
      'password=[REDACTED:segredo] token=[REDACTED:segredo] echo [REDACTED:segredo]',
    );
    expect(out).not.toContain('-cd-');
  });

  it('known secrets: the result does not depend on the registration order', () => {
    const short = 'EXEMPLOFALSO-k1';
    const long = 'EXEMPLOFALSO-k1-mais-longo';
    for (const order of [
      [short, long],
      [long, short],
    ]) {
      clearKnownSecrets();
      for (const v of order) registerKnownSecret(v);
      expect(redactText(`a ${long} b ${short} c`)).toBe(
        'a [REDACTED:conhecido] b [REDACTED:conhecido] c',
      );
    }
  });

  it('known secrets that overlap in part: their union', () => {
    registerKnownSecret('EXEMPLOFALSO-left-1234');
    registerKnownSecret('1234-right-EXEMPLOFALSO');
    expect(redactText('x EXEMPLOFALSO-left-1234-right-EXEMPLOFALSO y')).toBe(
      'x [REDACTED:conhecido] y',
    );
  });

  it('a rule match absorbs a known secret inside the token (the rest of the token never stays)', () => {
    registerKnownSecret('EXEMPLOFALSO0000');
    const out = redactText('t ghp_EXEMPLOFALSO000000000000000000000000 fim');
    expect(out).toBe('t [REDACTED:github_pat] fim');
  });

  it('event: the walker values (extras of the final pass) in collection order', () => {
    const out = redactEvent({
      x: 'password=EXEMPLOFALSO-r35',
      y: 'token=EXEMPLOFALSO-r35-longo-XYZ',
      z: 'EXEMPLOFALSO-r35-longo-XYZ',
    });
    expect(out).toEqual({
      x: 'password=[REDACTED:segredo]',
      y: 'token=[REDACTED:segredo]',
      z: '[REDACTED:conhecido]',
    });
  });
});

describe('CORR-04 item 2: a base64 sequence covered only in part is still rescanned', () => {
  const plain = b64('linha comum '.repeat(20));
  const secret = b64('password=EXEMPLOFALSO-b64-parcial\nfim de arquivo comum\n');
  // A rule (aws_access_key_id) matches in the middle of the sequence, shifting what follows out of base64 alignment:
  // without the rescan the encoded password stays in clear in every pass.
  const seq = `${plain}AA/AKIAEXEMPLOFALSO2345A${secret}`;

  it('the hit in the decoded text masks the whole sequence, with the spans inside it', () => {
    expect(redactText(`echo ${seq} | base64 -d`)).toBe('echo [REDACTED:segredo] | base64 -d');
  });

  it('the same inside an event', () => {
    expect(redactEvent({ cmd: `echo ${seq} | base64 -d` })).toEqual({
      cmd: 'echo [REDACTED:segredo] | base64 -d',
    });
  });

  it('a sequence covered whole is still neither decoded nor counted', () => {
    const token = 'ghp_EXEMPLOFALSO000000000000000000000000';
    expect(redactText(`${token} ${plain}`)).toBe(`[REDACTED:github_pat] ${plain}`);
  });
});

describe('CORR-04 item 3: the final JSON pass never drops a span in silence', () => {
  it('a span that ends inside an escape sequence is widened to it (output still valid JSON)', () => {
    const out = finalPass('{"a":"Cookie: sid=EXEMPLOFALSOck01Zq7\\"x"}');
    expect(out).not.toContain('EXEMPLOFALSOck01');
    expect(out).toBe('{"a":"Cookie: sid=[REDACTED:cookie]"}');
    expect(() => JSON.parse(out) as unknown).not.toThrow();
  });

  it('a span that starts on JSON punctuation is moved into the literal it reaches', () => {
    registerKnownSecret('":"EXEMPLOFALSOpunct1');
    const out = finalPass('{"k":"EXEMPLOFALSOpunct1"}');
    expect(out).toBe('{"k":"[REDACTED:conhecido]"}');
  });

  it('a value outside any literal (a JSON number) fails closed', () => {
    registerKnownSecret('123456789012');
    expect(() => finalPass('{"n":123456789012,"s":"ok"}')).toThrow(RedactFailure);
    expect(redactEvent({ n: 123456789012, s: 'ok' })).toEqual({
      redact_falhou: true,
      motivo: 'exception',
      tamanho: 27,
    });
  });

  it('a rule match that runs across the serialization into a number is an artifact: dropped, no fail closed', () => {
    // `"$senha ="` followed by `,1,null]` (found by the fuzz test): assignment_keyword takes `",1,null]` as a value.
    const value = { tool_input: { command: '$senha =' }, arr: ['$senha =', 1, null] };
    expect(redactEvent(value)).toEqual(value);
    const text = JSON.stringify(value);
    expect(finalPass(text)).toBe(text);
  });

  it('event: a masked value that comes back as a number fails closed', () => {
    expect(redactEvent(JSON.parse('{"a":"password=123456789012345","n":123456789012345}'))).toEqual(
      { redact_falhou: true, motivo: 'exception', tamanho: 52 },
    );
  });

  it('token tail in the final pass: to the end of the token, never past its literal', () => {
    const token = 'A1b2C3d4E5'.repeat(103);
    expect(finalPass(`{"h":"Authorization: Bearer ${token}"}`)).toBe(
      '{"h":"Authorization: Bearer [REDACTED:bearer]"}',
    );
    const two = finalPass(`{"h":"Authorization: Bearer ${token}","k":"abc"}`);
    expect(two).toBe('{"h":"Authorization: Bearer [REDACTED:bearer]","k":"abc"}');
    expect(() => JSON.parse(two) as unknown).not.toThrow();
  });
});

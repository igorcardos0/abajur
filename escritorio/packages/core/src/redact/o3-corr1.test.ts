// O3-CORR ciclo 1 (catalog 1.1.5): SEC-035 (seven password forms that leaked in 1.1.4, TS and Rust) and SEC-049
// (a secret in a JSON number under a sensitive key was never masked by the walker). Each case leaked with 1.1.4;
// the Rust twin is `o3corr1_*` in packages/hooks/native/crates/escritorio-redact/src/tests.rs. Synthetic values only.
import { describe, expect, it } from 'vitest';
import { detectSecrets, getRedactStats, redactEvent, redactText } from './index.ts';

const V = 'Kq8Zr2Vx7Lm4';

describe('SEC-035: the seven forms of the gate O3-SE-02 (COD-G05) are masked', () => {
  const forms: [string, string, string][] = [
    [
      'xml element with an attribute',
      `<password type="plain">${V}</password>`,
      '<password type="plain">',
    ],
    ['java properties xml', `<entry key="db.password">${V}</entry>`, '<entry key="db.password">'],
    ['yaml anchor', `password: &pw ${V}`, 'password: &pw '],
    ['net use (UNC)', `net use \\\\srv\\share ${V} /user:app`, 'net use \\\\srv\\share '],
    ['net use (as in the repro, one backslash)', `net use \\srvshare ${V} /user:app`, ' /user:app'],
    ['redis-cli -a', `redis-cli -h db -a ${V} ping`, 'redis-cli -h db -a '],
    ['sshpass -p', `sshpass -p ${V} ssh app@h`, 'sshpass -p '],
    ['.pgpass line', `db.local:5432:app:appuser:${V}`, 'db.local:5432:app:appuser:'],
  ];
  it.each(forms)('%s', (_name, input, kept) => {
    const out = redactText(input);
    expect(out).not.toContain(V);
    expect(out).toContain(kept);
    expect(out).toContain('[REDACTED:');
  });

  it('keeps what is not a password next to the new forms', () => {
    for (const s of [
      'sshpass -f ~/.senha ssh deploy@h.example.test',
      'net use Z: /delete',
      'net use \\\\srv\\share * /user:app',
      'redis-cli -h db ping',
      '<secret name="x"/>texto comum</p>',
      '12:30:45 build ok',
    ]) {
      expect(redactText(s), s).toBe(s);
    }
  });

  it('SEC-052 fallback (techlead): any `-p` in a text that cites sshpass, with 4+ options or options with arguments', () => {
    for (const s of [
      'sshpass -v -v -v -v -p EXEMPLOFALSO-fb-01 ssh h',
      'sshpass -P Password: -o x -d 3 -v -p EXEMPLOFALSO-fb-02 ssh h',
      'sshpass -v -P "Senha:" -o StrictHostKeyChecking=no -p"EXEMPLOFALSO-fb-03" ssh h',
    ]) {
      expect(redactText(s), s).not.toContain('EXEMPLOFALSO-fb');
    }
    // Security before preservation: the port of a later `ssh -p` is masked too.
    expect(redactText('sshpass -f ~/.senha ssh -p 2222 deploy@h')).toBe(
      'sshpass -f ~/.senha ssh -p [REDACTED:senha] deploy@h',
    );
  });
});

describe('SEC-049: a secret in a JSON number under a sensitive key', () => {
  it('is masked like the same value in a string', () => {
    expect(redactEvent({ password: 12345678901234 })).toEqual({ password: '[REDACTED:segredo]' });
    expect(redactEvent({ tool_input: { db_password: 48213377 } })).toEqual({
      tool_input: { db_password: '[REDACTED:segredo]' },
    });
    expect(redactEvent({ password: '12345678901234' })).toEqual({ password: '[REDACTED:segredo]' });
    // Beyond 2^53 and as a float: same decision as the Rust walker (which reads u64 exactly).
    expect(redactEvent(JSON.parse('{"secret":12345678901234567890,"token":1e21}'))).toEqual({
      secret: '[REDACTED:segredo]',
      token: '[REDACTED:segredo]',
    });
  });

  it('keeps numbers that are not secrets: counters, small values, keys without context', () => {
    const ev = {
      usage: { input_tokens: 12345, output_tokens: 678, cache_read_input_tokens: 99999 },
      max_tokens: 4096,
      pin: 4821,
      password_min_length: 12000,
      password: 7,
      pid: 31337,
      arr: [12345678901234],
    };
    expect(redactEvent(ev)).toEqual(ev);
  });

  it('a masked number that comes back elsewhere as a number fails the event closed (CORR-04 item 3)', () => {
    expect(redactEvent({ password: 123456789012345, n: 123456789012345 })).toMatchObject({
      redact_falhou: true,
      motivo: 'exception',
    });
  });

  it('is idempotent', () => {
    const once = redactEvent({ secret: 987654321, ok: 1 });
    expect(once).toEqual({ secret: '[REDACTED:segredo]', ok: 1 });
    expect(redactEvent(once)).toEqual(once);
  });
});

describe('detectSecrets (SR-116, pedido P-2 do lead-frontend)', () => {
  it('returns only rule ids, sorted, and nothing for clean text', () => {
    expect(detectSecrets(`sshpass -p ${V} ssh h`)).toEqual(['cli_sshpass']);
    expect(detectSecrets('texto comum sem nada')).toEqual([]);
    expect(detectSecrets('')).toEqual([]);
    const ids = detectSecrets(`password=${V} e ghp_EXEMPLOFALSO000000000000000000000000`);
    expect(ids).toEqual([...ids].sort());
    expect(ids).toContain('github_token');
    expect(ids.join(' ')).not.toContain(V);
  });

  it('does not touch the counters of the default redactor', () => {
    const before = getRedactStats().calls;
    detectSecrets(`password=${V}`);
    expect(getRedactStats().calls).toBe(before);
  });
});

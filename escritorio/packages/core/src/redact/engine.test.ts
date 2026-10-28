// Engine behaviour: known secrets (SR-060), fail closed (SR-061), not located (SR-054), images (SR-063), walker
// (SR-053), structural fields (SR-064), continuation line (SR-059 b), stats (ids only).
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  NormalizedEventSchema,
  type NormalizedEvent,
  type RedactRulesFile,
} from '@escritorio/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRedactor } from './engine.ts';
import { rawView } from './views.ts';
import * as redact from './index.ts';
import {
  IMAGE_OMITTED_TEXT,
  REDACT_VERSION,
  RULES_FILE,
  clearKnownSecrets,
  getRedactStats,
  redactEvent,
  redactNormalizedEvent,
  redactText,
  registerKnownSecret,
  resetRedactStats,
} from './index.ts';

afterEach(() => {
  clearKnownSecrets();
  resetRedactStats();
});

const SECRET = 'Kx7EXEMPLOFALSOqZ9pW2vL';

describe('registerKnownSecret (SR-060)', () => {
  it('masks the value raw, JSON-escaped, percent-encoded and in base64', () => {
    const value = `${SECRET}"/+ é`;
    registerKnownSecret(value);
    const b64 = Buffer.from(value, 'utf8').toString('base64');
    const inputs = [
      `saida: ${value} fim`,
      `{"x":${JSON.stringify(value)}}`,
      JSON.stringify(JSON.stringify({ x: value })),
      `https://x.example.test/?q=${encodeURIComponent(value)}&y=1`,
      `blob ${b64} fim`,
    ];
    for (const input of inputs) {
      const out = redactText(input);
      expect(out).toContain('[REDACTED:conhecido]');
      expect(out).not.toContain(SECRET);
      expect(out).not.toContain(b64.slice(0, 16));
    }
    expect(getRedactStats().knownSecret).toBeGreaterThan(0);
  });

  it('masks the base64 of a short value (below the 24-char base64 view)', () => {
    registerKnownSecret('EXEMPLOFAL12');
    const b64 = Buffer.from('EXEMPLOFAL12').toString('base64');
    expect(b64.length).toBeLessThan(24);
    expect(redactText(`x ${b64} y`)).toBe('x [REDACTED:conhecido] y');
  });

  it('rejects values shorter than 12 and never exposes the value', () => {
    expect(() => {
      registerKnownSecret('curto');
    }).toThrow(TypeError);
    const spy = vi.spyOn(console, 'log');
    registerKnownSecret(SECRET, 'api_key');
    expect(redactText(`a ${SECRET} b`)).toBe('a [REDACTED:api_key] b');
    expect(JSON.stringify(redact)).not.toContain(SECRET);
    expect(JSON.stringify(getRedactStats())).not.toContain(SECRET);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    clearKnownSecrets();
    expect(redactText(`a ${SECRET} b`)).toBe(`a ${SECRET} b`);
  });
});

describe('fail closed (SR-061)', () => {
  const failText = '[REDACTED:falha_redact]';
  it('a rule that throws → marker, never the input', () => {
    const r = createRedactor(RULES_FILE, { throwOnRule: 'jwt' });
    expect(r.redactText('qualquer texto com ghp_ nada')).toBe(failText);
    expect(r.stats.failClosed.exception).toBe(1);
  });
  it('time budget exceeded → marker', () => {
    expect(redactText('token=EXEMPLOFALSO-0000', { budgetMs: -1 })).toBe(failText);
    expect(getRedactStats().failClosed.budget_exceeded).toBe(1);
  });
  it('more than MAX_SPANS_PER_PASS masked values in one string → marker (pathological density)', () => {
    const dense = 'password: x '.repeat(20_000);
    expect(redactText(dense)).toBe(failText);
    expect(getRedactStats().failClosed.budget_exceeded).toBe(1);
    expect(redactText('password: x '.repeat(100))).not.toBe(failText);
  });
  it('string above 8 MiB → marker (and an event → metadata only)', () => {
    const big = `ghp_${'A'.repeat(9 * 1024 * 1024)}`;
    expect(redactText(big)).toBe(failText);
    const ev = redactEvent({ stdout: big }) as Record<string, unknown>;
    expect(ev).toEqual({
      redact_falhou: true,
      motivo: 'too_large',
      tamanho: expect.any(Number) as number,
    });
    expect(JSON.stringify(ev)).not.toContain('AAAA');
  });
  it('cycles, depth > 64 and a thrown rule inside an event → payload with metadata only', () => {
    const cyc: Record<string, unknown> = { a: 'x' };
    cyc.self = cyc;
    expect(redactEvent(cyc)).toMatchObject({ redact_falhou: true, motivo: 'exception' });
    let deep: unknown = 'fundo';
    for (let i = 0; i < 1000; i++) deep = [deep];
    expect(redactEvent(deep)).toMatchObject({ redact_falhou: true, motivo: 'too_large' });
  });
  it('non-JSON values are converted the way JSON.stringify would, never thrown', () => {
    const out = redactEvent({
      n: 1n,
      u: undefined,
      f: () => 1,
      d: new Date(0),
      buf: new Uint8Array([1, 2, 3]),
      inf: Number.POSITIVE_INFINITY,
      arr: [undefined, Symbol('s')],
    });
    expect(out).toEqual({
      n: '1',
      d: '1970-01-01T00:00:00.000Z',
      buf: { omitido: true, tipo: 'binario', bytes: 3 },
      inf: null,
      arr: [null, null],
    });
  });
});

describe('nao_localizado (SR-054)', () => {
  it('a detection whose map cannot be resolved turns the whole string into the marker', () => {
    const r = createRedactor(RULES_FILE, {
      extraView: (text) => (text.includes('alvo') ? rawView('token=EXEMPLOFALSO-0000') : null),
    });
    expect(r.redactText('texto alvo sem segredo')).toBe('[REDACTED:nao_localizado]');
    expect(r.stats.notLocated).toBe(1);
  });
});

describe('images (SR-063)', () => {
  it('replaces image blocks by a placeholder and drops big data: URIs from text', () => {
    const data = Buffer.alloc(200 * 1024, 7).toString('base64');
    const ev = redactEvent({
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data } },
        { type: 'text', text: 'oi' },
      ],
    });
    const s = JSON.stringify(ev);
    expect(s).not.toContain(data.slice(0, 64));
    expect(ev).toEqual({
      content: [
        { type: 'image', omitido: true, mime: 'image/png', bytes: 200 * 1024 },
        { type: 'text', text: 'oi' },
      ],
    });
    const uri = `<img src="data:image/png;base64,${data}">`;
    expect(redactText(uri)).toBe(`<img src="${IMAGE_OMITTED_TEXT}">`);
    const small =
      '<img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==">';
    expect(redactText(small)).toBe(small);
  });
});

describe('redactEvent walker (SR-053)', () => {
  it('masks values with their key, keys, and JSON inside strings', () => {
    const ev = redactEvent({
      tool_input: { password: 'EXEMPLOFALSO-senha-01' },
      tokens: { ghp_EXEMPLOFALSO000000000000000000000000: { scopes: ['repo'] } },
      tool_response: JSON.stringify({
        stdout: JSON.stringify({ SessionToken: 'EXEMPLOFALSOsessao0000000000' }),
      }),
    });
    const s = JSON.stringify(ev);
    expect(s).not.toContain('EXEMPLOFALSO-senha-01');
    expect(s).not.toContain('ghp_EXEMPLOFALSO');
    expect(s).not.toContain('EXEMPLOFALSOsessao');
    expect(s).toContain('"scopes":["repo"]');
  });
  it('propagates a value masked in one field to the other fields (final pass)', () => {
    const ev = redactEvent({
      command: 'export API_TOKEN=EXEMPLOFALSO-cruzado-0001',
      stdout: 'valor: EXEMPLOFALSO-cruzado-0001',
    });
    expect(JSON.stringify(ev)).not.toContain('EXEMPLOFALSO-cruzado-0001');
  });
  it('keeps the structural fields and leaves events without secrets byte-identical', () => {
    const ev = {
      session_id: 'e12ca06e-bc9c-4932-bd25-4c385f05314a',
      hook_event_name: 'PreToolUse',
      n: 3,
    };
    expect(redactEvent(ev)).toEqual(ev);
  });
  it('uniquifies keys that mask to the same marker', () => {
    const out = redactEvent({
      ghp_EXEMPLOFALSO000000000000000000000000: 1,
      ghp_EXEMPLOFALSO111111111111111111111111: 2,
    }) as Record<string, number>;
    expect(Object.values(out).sort()).toEqual([1, 2]);
    expect(JSON.stringify(out)).not.toContain('EXEMPLOFALSO');
  });
});

describe('continuation line (SR-059 b)', () => {
  it('masks an indented high-entropy line right after a masked value', () => {
    const input =
      'Value : sk-proj-EXEMPLOFALSO0000000000000000AAAA\n        Zq8RkT4mWx2NpL7vJ3sYc9HdF6gB1nQe\nfim';
    const out = redactText(input);
    expect(out).not.toContain('Zq8RkT4mWx2NpL7vJ3sYc9HdF6gB1nQe');
    expect(out).toContain('\nfim');
    expect(getRedactStats().continuation).toBeGreaterThan(0);
  });
  it('does not touch the next .env line (no indentation)', () => {
    const input = 'DB_PASSWORD=EXEMPLOFALSO-1\r\nAPP_NAME=Zq8RkT4mWx2NpL7vJ3sYc9HdF6gB1nQe';
    expect(redactText(input)).toContain('APP_NAME=Zq8RkT4mWx2NpL7vJ3sYc9HdF6gB1nQe');
  });
});

describe('redactNormalizedEvent (SR-064) on the 3 event fixtures', () => {
  const dir = fileURLToPath(new URL('../../../../tests/fixtures/events/', import.meta.url));
  const files = readdirSync(dir).filter((f) => f.endsWith('.jsonl'));
  const STRUCTURAL = [
    'event_id',
    'session_id',
    'agent_id',
    'parent_agent_id',
    'spawned_agent_id',
    'tool_use_id',
    'message_id',
    'hook_event_name',
    'tool',
    'agent_type',
    'kind',
    'source',
    'ts',
    'duration_ms',
    'usage',
    'schema_version',
    'project_dir',
    'action',
    'outcome',
    'confirmation',
    'content_sha256',
  ] as const;

  it.each(files)(
    '%s: structural fields identical, redact_version set, schema still valid',
    (name) => {
      const lines = readFileSync(dir + name, 'utf8')
        .split(/\r?\n/)
        .filter((l) => l.trim() !== '');
      expect(lines.length).toBeGreaterThan(100);
      for (const line of lines) {
        const ev: NormalizedEvent = NormalizedEventSchema.parse(JSON.parse(line));
        const out = redactNormalizedEvent(ev);
        const a = ev as unknown as Record<string, unknown>;
        const b = out as unknown as Record<string, unknown>;
        for (const k of STRUCTURAL) expect(b[k]).toEqual(a[k]);
        expect(out.redact_version).toBe(REDACT_VERSION);
        expect(NormalizedEventSchema.safeParse(out).success).toBe(true);
      }
    },
    120_000,
  );

  it('masks target and payload, P-087 session_id preserved', () => {
    const ev = NormalizedEventSchema.parse({
      event_id: '01a15408-6a00-736f-af1a-965196f5f9a6',
      schema_version: 1,
      source: 'hook',
      session_id: 'e12ca06e-bc9c-4932-bd25-4c385f05314a',
      project_dir: null,
      hook_event_name: 'PreToolUse',
      tool: 'Bash',
      target: 'export GITHUB_TOKEN=ghp_EXEMPLOFALSO000000000000000000000000',
      ts: '2026-10-19T12:00:00.000Z',
      redact_version: 'x',
      payload: {
        tool_input: { command: 'export GITHUB_TOKEN=ghp_EXEMPLOFALSO000000000000000000000000' },
      },
      kind: 'tool_start',
    });
    const out = redactNormalizedEvent(ev);
    expect(JSON.stringify(out)).not.toContain('ghp_EXEMPLOFALSO');
    expect(out.session_id).toBe(ev.session_id);
    expect(out.target).toBe('export GITHUB_TOKEN=[REDACTED:github_pat]');
  });

  it('keeps target within TARGET_MAX_LENGTH without splitting a marker', () => {
    const target = `${'x=1 '.repeat(240)}token=a b c`;
    const ev = NormalizedEventSchema.parse({
      event_id: '01a15408-6a00-736f-af1a-965196f5f9a6',
      schema_version: 1,
      source: 'hook',
      session_id: 'e12ca06e-bc9c-4932-bd25-4c385f05314a',
      project_dir: null,
      target: `${target}${' token=a'.repeat(4)}`.slice(0, 1000),
      ts: '2026-10-19T12:00:00.000Z',
      redact_version: 'x',
      payload: {},
      kind: 'tool_start',
    });
    const out = redactNormalizedEvent(ev);
    expect(NormalizedEventSchema.safeParse(out).success).toBe(true);
    expect(out.target?.length).toBeLessThanOrEqual(1000);
  });
});

describe('stats', () => {
  it('count rule ids only', () => {
    resetRedactStats();
    redactText('export GITHUB_TOKEN=ghp_EXEMPLOFALSO000000000000000000000000');
    const s = getRedactStats();
    expect(s.rules.github_token).toBe(1);
    expect(JSON.stringify(s)).not.toContain('EXEMPLOFALSO');
  });
  it('the production file is the one loaded', () => {
    expect((RULES_FILE as RedactRulesFile).catalog_version).toMatch(/^1\.\d+\.\d+$/);
  });
});

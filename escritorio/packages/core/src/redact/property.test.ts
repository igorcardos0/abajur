// Property-based test (SR-069): one generator per secret type (formats of SR-057, keyword assignments of SR-058 and
// an opaque token near a keyword, SR-059), inserted in random contexts (surrounding text, quotes, JSON.stringify
// 0–2×, ANSI, CRLF, NBSP, zero-width, percent-encoding, base64 blob, continuation line). ≥ 10 000 runs per type.
// Checks: no leak in any encoding, idempotent, redactEvent output is valid JSON without the secret.
// The seed is fixed (and printed) so a failure is reproducible; failing seeds become regression cases (SR-072).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { redactEvent, redactText } from './index.ts';

export const PROPERTY_SEED = 20261028;
/** Generated cases per type; some encodings do not apply to every type (skipped), so ≥ 10 000 remain valid. */
const RUNS = Math.max(100, Number(process.env.REDACT_PROPERTY_RUNS) || 12_000);
const MIN_VALID = RUNS >= 12_000 ? 10_000 : 0;

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const B64 = `${ALNUM}+/`;
const B64URL = `${ALNUM}_-`;
const chars = (alphabet: string, min: number, max = min): fc.Arbitrary<string> =>
  fc
    .array(fc.constantFrom(...alphabet.split('')), { minLength: min, maxLength: max })
    .map((a) => a.join(''));

interface SecretType {
  readonly id: string;
  /** Secret value; `mask` is the part that must disappear (defaults to the whole value). */
  readonly gen: fc.Arbitrary<{ value: string; mask?: string[]; name?: string; ctx?: string }>;
  /** Builds the snippet that carries the value. */
  readonly contexts: readonly ((v: string) => string)[];
  /** The value is long enough to survive a split at its end (continuation line). */
  readonly long?: boolean;
  /** Accepted leak rate (0 except the entropy complement, SR-059: recall ≥ 99 %). */
  readonly maxLeakRate?: number;
}

const kv = (name: string): ((v: string) => string)[] => [
  (v) => `${name}=${v}`,
  (v) => `export ${name}="${v}"`,
  (v) => `${name}: ${v}`,
  (v) => `{"${name}":"${v}"}`,
  (v) => `$env:${name} = '${v}'`,
  (v) => `set ${name}=${v}`,
];
const bare = [
  (v: string): string => v,
  (v: string): string => `usando ${v} agora`,
  (v: string): string => `"${v}"`,
];

const word = fc.constantFrom('API', 'DB', 'APP', 'SERVICE', 'MY', 'PROD', 'CI');
const keyword = fc.constantFrom(
  'PASSWORD',
  'SECRET',
  'TOKEN',
  'API_KEY',
  'ACCESS_KEY',
  'PRIVATE_KEY',
  'CLIENT_SECRET',
  'PASSWD',
  'SENHA',
  'AUTH',
  'CREDENTIALS',
);

const types: SecretType[] = [
  {
    id: 'aws_access_key_id',
    gen: fc
      .tuple(
        fc.constantFrom('AKIA', 'ASIA', 'ABIA', 'ACCA'),
        chars('ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', 16),
      )
      .map(([p, s]) => ({ value: p + s })),
    contexts: [...bare, ...kv('AWS_ACCESS_KEY_ID')],
  },
  {
    id: 'github_token',
    gen: fc.oneof(
      fc
        .tuple(fc.constantFrom('ghp_', 'gho_', 'ghu_', 'ghs_', 'ghr_'), chars(ALNUM, 36, 40))
        .map(([p, s]) => ({ value: p + s })),
      chars(`${ALNUM}_`, 82).map((s) => ({ value: `github_pat_${s}` })),
    ),
    contexts: [
      ...bare,
      ...kv('GITHUB_TOKEN'),
      (v) => `https://x-access-token:${v}@github.example.test/o/r.git`,
    ],
  },
  {
    id: 'gitlab_token',
    gen: chars(`${ALNUM}_-`, 20, 30).map((s) => ({ value: `glpat-${s}` })),
    contexts: [...bare, ...kv('GITLAB_TOKEN')],
  },
  {
    id: 'anthropic_api_key',
    gen: chars(`${ALNUM}_-`, 93).map((s) => ({ value: `sk-ant-api03-${s}AA` })),
    contexts: [
      ...bare,
      ...kv('ANTHROPIC_API_KEY'),
      (v) => `curl -H "x-api-key: ${v}" https://api.example.test`,
    ],
    long: true,
  },
  {
    id: 'anthropic_oauth_token',
    gen: chars(`${ALNUM}_-`, 90).map((s) => ({ value: `sk-ant-oat01-${s}AA` })),
    contexts: [...bare, ...kv('CLAUDE_CODE_OAUTH_TOKEN')],
    long: true,
  },
  {
    id: 'openai_api_key',
    gen: fc
      .tuple(
        fc.constantFrom('sk-', 'sk-proj-', 'sk-svcacct-', 'sk-admin-'),
        chars(`${ALNUM}_-`, 40, 120),
      )
      .map(([p, s]) => ({ value: p + s })),
    contexts: [...bare, ...kv('OPENAI_API_KEY')],
    long: true,
  },
  {
    id: 'stripe_key',
    gen: fc
      .tuple(fc.constantFrom('sk_live_', 'sk_test_', 'rk_live_', 'rk_test_'), chars(ALNUM, 24, 99))
      .map(([p, s]) => ({ value: p + s })),
    contexts: [...bare, ...kv('STRIPE_SECRET_KEY'), (v) => `new Stripe('${v}', {})`],
  },
  {
    id: 'stripe_webhook_secret',
    gen: chars(ALNUM, 32).map((s) => ({ value: `whsec_${s}` })),
    contexts: [...bare, ...kv('STRIPE_WEBHOOK_SECRET')],
  },
  {
    id: 'slack_token',
    gen: fc.oneof(
      fc
        .tuple(
          fc.constantFrom('xoxb-', 'xoxp-', 'xoxa-', 'xoxs-'),
          chars('0123456789', 12),
          chars(ALNUM, 24),
        )
        .map(([p, a, b]) => ({ value: `${p}${a}-${b}` })),
      fc
        .tuple(chars('0123456789', 10), chars(ALNUM, 32))
        .map(([a, b]) => ({ value: `xapp-1-A${a}-${b}` })),
    ),
    contexts: [...bare, ...kv('SLACK_BOT_TOKEN')],
  },
  {
    id: 'slack_webhook',
    gen: fc
      .tuple(
        chars('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 10),
        chars('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 10),
        chars(ALNUM, 24),
      )
      .map(([t, b, s]) => ({
        value: `https://hooks.slack.com/services/T${t}/B${b}/${s}`,
        mask: [s],
      })),
    contexts: [(v) => v, (v) => `{"webhook":"${v}"}`, (v) => `curl -X POST ${v} -d x`],
  },
  {
    id: 'google_api_key',
    gen: chars(`${ALNUM}_-`, 35).map((s) => ({ value: `AIza${s}` })),
    contexts: [
      ...bare,
      (v) => `https://maps.example.test/api?key=${v}&x=1`,
      (v) => `apiKey: "${v}"`,
    ],
  },
  {
    id: 'npm_token',
    gen: chars(ALNUM, 36).map((s) => ({ value: `npm_${s}` })),
    contexts: [
      ...bare,
      (v) => `//registry.example.test/:_authToken=${v}`,
      (v) => `setx NPM_TOKEN ${v}`,
    ],
  },
  {
    id: 'azure_storage_key',
    gen: chars(B64, 86).map((s) => ({ value: `${s}==` })),
    contexts: [
      (v) =>
        `DefaultEndpointsProtocol=https;AccountName=conta;AccountKey=${v};EndpointSuffix=core.example.test`,
    ],
  },
  {
    id: 'telegram_bot_token',
    gen: fc
      .tuple(chars('123456789', 9, 10), chars(`${ALNUM}_-`, 33))
      .map(([a, b]) => ({ value: `${a}:AA${b}` })),
    contexts: [
      (v) => `https://api.telegram.example.test/bot${v}/getMe`,
      (v) => `TELEGRAM_BOT_TOKEN=${v}`,
    ],
  },
  {
    id: 'jwt',
    gen: fc
      .tuple(chars(B64URL, 20, 60), chars(B64URL, 20, 200), chars(B64URL, 20, 86))
      .map(([h, p, s]) => ({ value: `eyJ${h}.eyJ${p}.${s}`, mask: [`eyJ${p}`, s] })),
    contexts: [
      ...bare,
      (v) => `Authorization: Bearer ${v}`,
      (v) => `Cookie: session=${v}; theme=dark`,
      (v) => `?access_token=${v}&x=1`,
    ],
  },
  {
    id: 'private_key_pem',
    gen: fc
      .tuple(
        fc.constantFrom('', 'RSA ', 'EC ', 'OPENSSH ', 'ENCRYPTED '),
        fc.array(chars(B64, 64), { minLength: 2, maxLength: 8 }),
      )
      .map(([label, lines]) => ({
        value: `-----BEGIN ${label}PRIVATE KEY-----\n${lines.join('\n')}\n-----END ${label}PRIVATE KEY-----`,
        mask: lines,
      })),
    contexts: [(v) => v, (v) => `Conteúdo:\n${v}\nFim.`, (v) => JSON.stringify({ content: v })],
  },
  {
    id: 'url_userinfo',
    gen: fc
      .tuple(
        fc.constantFrom('postgresql', 'mysql', 'redis', 'mongodb+srv', 'https', 'amqp'),
        chars(`${ALNUM}-`, 3, 12),
        chars(`${ALNUM}-_!*`, 10, 40),
      )
      .map(([scheme, user, pw]) => ({
        value: `${scheme}://${user}:${pw}@db.example.test:5432/app`,
        mask: [pw],
      })),
    contexts: [(v) => v, (v) => `DATABASE_URL=${v}`, (v) => `git remote add origin ${v}`],
  },
  {
    id: 'assignment_keyword',
    gen: fc
      .tuple(word, keyword, fc.constantFrom('', 'A', 'x'), chars(`${ALNUM}!@#*_+-`, 10, 40))
      .map(([w, k, lead, v]) => ({ value: `${lead}${v}`, name: `${w}_${k}` }))
      .map(({ value, name }) => ({ value, name })),
    contexts: [],
  },
  {
    id: 'token_opaco_perto_de_palavra_chave',
    gen: fc
      .tuple(
        fc.constantFrom(
          'a secret do serviço é',
          'token criado:',
          'senha nova',
          'Bearer',
          'the api_key is',
          'chave gerada',
        ),
        chars(ALNUM, 24, 40),
      )
      .map(([ctx, v]) => ({ value: v, ctx })),
    contexts: [],
    maxLeakRate: 0.01,
  },
];

type Encoding =
  | 'none'
  | 'json1'
  | 'json2'
  | 'ansi'
  | 'crlf'
  | 'nbsp'
  | 'zero_width'
  | 'percent'
  | 'base64'
  | 'continuation';
const ENCODINGS: readonly Encoding[] = [
  'none',
  'json1',
  'json2',
  'ansi',
  'crlf',
  'nbsp',
  'zero_width',
  'percent',
  'base64',
  'continuation',
];

interface Built {
  text: string;
  /** Strings that must not appear in the output. */
  forbidden: string[];
  json: boolean;
}

function build(
  snippet: string,
  value: string,
  mask: string[],
  enc: Encoding,
  pos: number,
  long: boolean,
): Built | null {
  const forbidden = [...mask];
  const pre = 'log inicio\n';
  const post = '\nlog fim';
  switch (enc) {
    case 'none':
      return { text: pre + snippet + post, forbidden, json: false };
    case 'json1': {
      const text = JSON.stringify(pre + snippet + post);
      return {
        text,
        forbidden: [...forbidden, ...mask.map((m) => JSON.stringify(m).slice(1, -1))],
        json: true,
      };
    }
    case 'json2':
      return {
        text: JSON.stringify(JSON.stringify({ cmd: snippet })),
        forbidden: [
          ...forbidden,
          ...mask.map((m) => JSON.stringify(JSON.stringify(m).slice(1, -1)).slice(1, -1)),
        ],
        json: true,
      };
    case 'ansi':
      return {
        text: pre + snippet.replace(value, `\u001b[1m${value}\u001b[22m`) + post,
        forbidden,
        json: false,
      };
    case 'crlf':
      return { text: (pre + snippet + post).replace(/\n/g, '\r\n'), forbidden, json: false };
    case 'nbsp':
      return { text: pre + snippet.replace(/ /g, ' ') + post, forbidden, json: false };
    case 'zero_width': {
      const m = mask[0] ?? value;
      const p = 4 + (pos % Math.max(1, m.length - 8));
      const split = `${m.slice(0, p)}\u200b${m.slice(p)}`;
      const halves = [m.slice(0, p), m.slice(p)].filter((h) => h.length >= 12);
      return {
        text: pre + snippet.replace(m, split) + post,
        forbidden: [...forbidden.filter((f) => f !== m), split, ...halves],
        json: false,
      };
    }
    case 'percent': {
      const enc = encodeURIComponent(value);
      return {
        text: `GET https://x.example.test/cb?q=${encodeURIComponent(snippet)}&ok=1`,
        forbidden: [enc, value, ...mask, ...mask.map(encodeURIComponent)],
        json: false,
      };
    }
    case 'base64': {
      const b64 = Buffer.from(snippet, 'utf8').toString('base64');
      if (b64.length < 24) return null;
      return {
        text: `echo ${b64} | base64 -d > .env`,
        forbidden: [b64, ...forbidden],
        json: false,
      };
    }
    case 'continuation': {
      if (!long) return null;
      const tail = 24 + (pos % 16);
      if (value.length - tail < 50) return null;
      const head = value.slice(0, -tail);
      const rest = value.slice(-tail);
      return {
        text: `Value : ${head}\n        ${rest}\nfim`,
        forbidden: [value, rest],
        json: false,
      };
    }
  }
}

describe(`property-based (SR-069): seed ${String(PROPERTY_SEED)}, ${String(RUNS)} runs per type`, () => {
  it.each(types)(
    '$id: no leak, idempotent, valid JSON',
    (type) => {
      let leaks = 0;
      let runs = 0;
      // A continuation line only falls under the entropy complement (SR-059 b): a random tail of 24–39 characters is
      // below 4.0 bits about 1 % of the time, so it is counted apart (≤ 2 %, reported; see the report's caveats).
      let contRuns = 0;
      let contLeaks = 0;
      const arb = fc.tuple(
        type.gen,
        fc.nat(),
        fc.constantFrom(...ENCODINGS),
        fc.nat(),
        fc.constantFrom(...kv('X').keys()),
      );
      fc.assert(
        fc.property(arb, ([sec, ctxIndex, enc, pos, kvIndex]) => {
          let snippet: string;
          if (sec.name !== undefined)
            snippet = (kv(sec.name)[kvIndex] ?? ((v: string) => v))(sec.value);
          else if (sec.ctx !== undefined) snippet = `${sec.ctx} ${sec.value}`;
          else
            snippet = (type.contexts[ctxIndex % type.contexts.length] ?? ((v: string) => v))(
              sec.value,
            );
          const b = build(
            snippet,
            sec.value,
            sec.mask ?? [sec.value],
            enc,
            pos,
            type.long === true,
          );
          if (b === null) return;
          runs++;
          const out = redactText(b.text);
          const leaked = b.forbidden.some((f) => out.includes(f));
          if (enc === 'continuation') {
            contRuns++;
            if (leaked) contLeaks++;
          } else {
            if (leaked) leaks++;
            if (type.maxLeakRate === undefined) expect(leaked).toBe(false);
          }
          expect(redactText(out)).toBe(out);
          if (b.json) {
            const parsed = JSON.parse(b.text) as unknown;
            const s = JSON.stringify(redactEvent({ value: parsed }));
            expect(() => JSON.parse(s) as unknown).not.toThrow();
            if (type.maxLeakRate === undefined)
              for (const f of b.forbidden) expect(s.includes(f)).toBe(false);
          }
        }),
        { numRuns: RUNS, seed: PROPERTY_SEED + types.indexOf(type) },
      );
      process.stdout.write(
        `property ${type.id}: ${String(runs)} execuções válidas, ${String(leaks)} vazamentos${contRuns ? `; continuação ${String(contLeaks)}/${String(contRuns)}` : ''}\n`,
      );
      expect(contLeaks / Math.max(1, contRuns)).toBeLessThanOrEqual(0.02);
      expect(runs).toBeGreaterThanOrEqual(MIN_VALID);
      expect(leaks / Math.max(1, runs)).toBeLessThanOrEqual(type.maxLeakRate ?? 0);
    },
    600_000,
  );
});

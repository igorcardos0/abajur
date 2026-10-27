// Node SEA version of `escritorio-hook-ctl observe` (spike O0-BE-01.1, REC-05 comparison). Same envelope and behavior:
// reads stdin, appends one line to %LOCALAPPDATA%\Escritorio-spike\spool\<YYYY-MM-DD>\<session>.jsonl, prints nothing,
// always exits 0, 2 s watchdog, ~40 regexes compiled and scanned to simulate the start-up cost of `redact`.
'use strict';
const { randomBytes, createHash } = require('node:crypto');
const { appendFileSync, mkdirSync } = require('node:fs');
const { join } = require('node:path');

const watchdog = setTimeout(() => process.exit(0), 2000);
const trace = process.argv.includes('--trace');
const noRedact = process.argv.includes('--no-redact-sim');
const t0 = process.hrtime.bigint();
const done = (code) => {
  if (trace) {
    const ms = Number((process.hrtime.bigint() - t0) / 1000000n);
    process.stderr.write(
      `observe-sea: ${code} t=${ms}ms peak_ws_kb=${Math.round(process.resourceUsage().maxRSS)}\n`,
    );
  }
  clearTimeout(watchdog);
  process.exit(0);
};
process.on('uncaughtException', () => done('exception'));

const REDACT_SIM = [
  [/sk-ant-(?:api|admin)\d{2}-[A-Za-z0-9_-]{20,}/g],
  [/sk-[A-Za-z0-9]{20,}/g],
  [/sk-proj-[A-Za-z0-9_-]{20,}/g],
  [/gh[pousr]_[A-Za-z0-9]{36,}/g],
  [/github_pat_[A-Za-z0-9_]{22,}/g],
  [/glpat-[A-Za-z0-9_-]{20,}/g],
  [/xox[abprs]-[A-Za-z0-9-]{10,}/g],
  [/AKIA[0-9A-Z]{16}/g],
  [/ASIA[0-9A-Z]{16}/g],
  [/aws_secret_access_key\s*[:=]\s*\S+/gi],
  [/AIza[0-9A-Za-z_-]{35}/g],
  [/ya29\.[0-9A-Za-z_-]+/g],
  [/-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/g],
  [/-----BEGIN CERTIFICATE-----/g],
  [/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g],
  [/bearer\s+[A-Za-z0-9._~+/-]{16,}=*/gi],
  [/basic\s+[A-Za-z0-9+/]{16,}=*/gi],
  [/(?:password|passwd|pwd)\s*[:=]\s*\S+/gi],
  [/(?:secret|token|api[_-]?key|apikey|access[_-]?key)\s*[:=]\s*\S+/gi],
  [/client[_-]?secret\s*[:=]\s*\S+/gi],
  [/authorization\s*:\s*\S+/gi],
  [/x-api-key\s*:\s*\S+/gi],
  [/(?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^\s:@/]+:[^\s@/]+@/gi],
  [/https?:\/\/[^\s:@/]+:[^\s@/]+@/g],
  [/sk_live_[0-9A-Za-z]{24,}/g],
  [/rk_live_[0-9A-Za-z]{24,}/g],
  [/pk_live_[0-9A-Za-z]{24,}/g],
  [/whsec_[0-9A-Za-z]{24,}/g],
  [/SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}/g],
  [/key-[0-9a-f]{32}/g],
  [/npm_[A-Za-z0-9]{36}/g],
  [/pypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{50,}/g],
  [/dop_v1_[a-f0-9]{64}/g],
  [/hf_[A-Za-z0-9]{34,}/g],
  [/DefaultEndpointsProtocol=https;AccountName=[^;]+;AccountKey=[^;]+/gi],
  [/SharedAccessSignature=[^;\s]+/gi],
  [/AccountKey=[A-Za-z0-9+/=]{40,}/g],
  [/[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2}/g],
  [/\b[0-9]{4}[ -]?[0-9]{4}[ -]?[0-9]{4}[ -]?[0-9]{4}\b/g],
  [/\b(?:export|set)\s+[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD)[A-Z0-9_]*\s*=\s*\S+/gi],
];

function uuidv7() {
  const b = randomBytes(16);
  const ms = BigInt(Date.now());
  for (let i = 0; i < 6; i++) b[i] = Number((ms >> BigInt(8 * (5 - i))) & 0xffn);
  b[6] = 0x70 | (b[6] & 0x0f);
  b[8] = 0x80 | (b[8] & 0x3f);
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const chunks = [];
let total = 0;
process.stdin.on('data', (c) => {
  total += c.length;
  if (total <= 64 * 1024 * 1024) chunks.push(c);
});
process.stdin.on('end', () => {
  try {
    const text = Buffer.concat(chunks).toString('utf8');
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
    if (!noRedact) {
      let hits = 0;
      for (const [re] of REDACT_SIM)
        hits += (text.match(new RegExp(re.source, re.flags)) || []).length;
      void hits;
    }
    const now = new Date();
    const env = {
      schema_version: 1,
      event_id: uuidv7(),
      spool_ts: now.toISOString(),
      source: 'hook',
      redact_version: 'none',
      project_dir: process.env.CLAUDE_PROJECT_DIR ?? null,
    };
    let line;
    if (parsed && typeof parsed === 'object') {
      const raw = text.trim().replace(/[\r\n]/g, ' ');
      line = JSON.stringify(env).slice(0, -1) + `,"payload":${raw}}\n`;
    } else {
      line =
        JSON.stringify({
          ...env,
          payload: null,
          payload_error: 'invalid_json',
          stdin_bytes: total,
        }) + '\n';
    }
    const sid = parsed && typeof parsed.session_id === 'string' ? parsed.session_id : 'unknown';
    const safe = /^[A-Za-z0-9_-]{1,64}$/.test(sid)
      ? sid
      : createHash('sha256').update(sid).digest('hex');
    const i = process.argv.indexOf('--spool-dir');
    const base =
      i >= 0
        ? process.argv[i + 1]
        : join(process.env.LOCALAPPDATA || '', 'Escritorio-spike', 'spool');
    const dir = join(base, now.toISOString().slice(0, 10));
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, `${safe}.jsonl`), line);
    done('observed');
  } catch {
    done('error');
  }
});

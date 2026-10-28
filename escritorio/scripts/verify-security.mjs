// `pnpm verify:security` (SR-148, SC-08, SEC-031): known vulnerabilities in the dependencies, with exceptions only in
// docs/seguranca/scanners/osv-scanner.toml.
//
//   1. `pnpm audit --json` (the COMPLETE tree: Electron and the build tools are devDependencies, which `--prod` does not
//      see) and `pnpm audit --prod --json`;
//   2. `osv-scanner scan source -r . --config <toml>` (its exit code: 0 = nothing found);
//   3. the exceptions file itself: every [[IgnoredVulns]] needs id, ignoreUntil (a review date in the future, at most 90
//      days ahead) and a reason "<NAO_ALCANCAVEL|SO_DEV|SEM_CORRECAO> - ... - SEC-NNN - ...". EXPLORAVEL is never an
//      exception, and SO_DEV is refused when the advisory also reaches a production dependency.
//
// A HIGH or CRITICAL advisory that is not an exception fails. LOW and MODERATE ones are listed and do not fail.
// `--skip-osv` skips step 2 and prints NAO_VERIFICADO (the SR is then not met): for machines without OSV-Scanner.
// Usage: node scripts/verify-security.mjs [--root <dir>] [--skip-osv]
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const OSV_CONFIG = 'docs/seguranca/scanners/osv-scanner.toml';
const CLASSIFICATIONS = ['NAO_ALCANCAVEL', 'SO_DEV', 'SEM_CORRECAO'];
const MAX_REVIEW_DAYS = 90;
const BLOCKING = new Set(['high', 'critical']);
const ADVISORY_ID = /^(GHSA(-[23456789cfghjmpqrvwx]{4}){3}|CVE-\d{4}-\d{4,})$/;

/**
 * @typedef {{ id: string, ignoreUntil: string | null, reason: string | null }} Exception
 * @typedef {{ id: string, severity: string, module: string, dev: boolean, ids: string[] }} Advisory
 * @typedef {{ id: string, ok: boolean, message: string }} CheckResult
 */

/**
 * The small subset of TOML the exceptions file uses: comments, `[[IgnoredVulns]]` blocks, and `key = "string"` or
 * `key = <RFC 3339 date>`. Any other table (for example [[PackageOverrides]], which can ignore a whole package) or
 * line is reported, so the file cannot hide an exception from this check.
 * @param {string} text
 * @returns {{ exceptions: Exception[], problems: string[] }}
 */
export function parseOsvConfig(text) {
  /** @type {Exception[]} */
  const exceptions = [];
  /** @type {string[]} */
  const problems = [];
  /** @type {Exception | null} */
  let current = null;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line === '' || line.startsWith('#')) continue;
    const table = /^\[\[?\s*([^\]]+?)\s*\]\]?$/.exec(line);
    if (table) {
      if (line === '[[IgnoredVulns]]') {
        current = { id: '', ignoreUntil: null, reason: null };
        exceptions.push(current);
      } else {
        current = null;
        problems.push(`linha ${i + 1}: tabela ${line} não é aceita (só [[IgnoredVulns]])`);
      }
      continue;
    }
    const pair = /^([A-Za-z][A-Za-z0-9_]*)\s*=\s*(.+)$/.exec(line);
    if (!pair || current === null) {
      problems.push(
        `linha ${i + 1}: fora de um [[IgnoredVulns]] ou ilegível: ${line.slice(0, 60)}`,
      );
      continue;
    }
    const [, key, rawValue] = pair;
    const value = parseTomlValue(rawValue.trim());
    if (value === null) {
      problems.push(`linha ${i + 1}: valor de ${key} ilegível`);
      continue;
    }
    if (key === 'id') current.id = value;
    else if (key === 'ignoreUntil') current.ignoreUntil = value;
    else if (key === 'reason') current.reason = value;
    else problems.push(`linha ${i + 1}: chave ${key} não é aceita`);
  }
  return { exceptions, problems };
}

/** @param {string} raw @returns {string | null} */
function parseTomlValue(raw) {
  const quoted = /^"((?:[^"\\]|\\.)*)"\s*(#.*)?$/.exec(raw) ?? /^'([^']*)'\s*(#.*)?$/.exec(raw);
  if (quoted) return quoted[1].replace(/\\(["\\])/g, '$1');
  const date =
    /^(\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})?)?)\s*(#.*)?$/.exec(
      raw,
    );
  return date ? date[1] : null;
}

/**
 * Problems of the exceptions themselves (SR-148: ID, justification with classification, review date).
 * @param {Exception[]} exceptions
 * @param {Date} now
 * @returns {string[]}
 */
export function exceptionProblems(exceptions, now) {
  /** @type {string[]} */
  const problems = [];
  const seen = new Set();
  for (const entry of exceptions) {
    const label = entry.id || '(sem id)';
    if (!ADVISORY_ID.test(entry.id)) problems.push(`${label}: id não é GHSA-… nem CVE-…`);
    if (seen.has(entry.id)) problems.push(`${label}: exceção repetida`);
    seen.add(entry.id);
    const until = entry.ignoreUntil === null ? Number.NaN : Date.parse(entry.ignoreUntil);
    if (Number.isNaN(until)) problems.push(`${label}: sem ignoreUntil válido (data de revisão)`);
    else if (until <= now.getTime())
      problems.push(`${label}: ignoreUntil vencido (${entry.ignoreUntil})`);
    else if (until - now.getTime() > MAX_REVIEW_DAYS * 86_400_000) {
      problems.push(`${label}: ignoreUntil a mais de ${MAX_REVIEW_DAYS} dias`);
    }
    const reason = entry.reason ?? '';
    const parts = reason.split(/\s+[—-]\s+/).map((part) => part.trim());
    if (!CLASSIFICATIONS.some((c) => parts[0]?.split(/\s*\+\s*/).includes(c))) {
      problems.push(
        `${label}: reason não começa por ${CLASSIFICATIONS.join(' | ')} (EXPLORAVEL nunca é exceção)`,
      );
    }
    if (parts.length < 5)
      problems.push(
        `${label}: reason sem as 5 partes (classe, justificativa, mitigação, SEC-NNN, aprovação)`,
      );
    if (!/\bSEC-\d{3}\b/.test(reason)) problems.push(`${label}: reason sem o ID do achado SEC-NNN`);
  }
  return problems;
}

/**
 * Advisories of `pnpm audit --json`.
 * @param {unknown} json
 * @returns {Advisory[]}
 */
export function parseAudit(json) {
  if (typeof json !== 'object' || json === null || !('advisories' in json)) {
    throw new Error('saída do pnpm audit sem "advisories"');
  }
  const advisories = /** @type {Record<string, any>} */ (json.advisories);
  return Object.values(advisories).map((a) => {
    const findings = Array.isArray(a.findings) ? a.findings : [];
    /** @type {string[]} */
    const ids = [a.github_advisory_id, ...(Array.isArray(a.cves) ? a.cves : [])].filter(
      (id) => typeof id === 'string',
    );
    return {
      id: String(a.github_advisory_id ?? a.id),
      severity: String(a.severity ?? 'unknown').toLowerCase(),
      module: String(a.module_name ?? '?'),
      dev: findings.length > 0 && findings.every((f) => f?.dev === true),
      ids,
    };
  });
}

/**
 * @param {Advisory[]} full `pnpm audit` (the whole tree)
 * @param {Advisory[]} prod `pnpm audit --prod`
 * @param {Exception[]} exceptions
 * @returns {CheckResult[]}
 */
export function evaluateAudit(full, prod, exceptions) {
  const prodIds = new Set(prod.flatMap((a) => a.ids));
  const byId = new Map(exceptions.map((e) => [e.id, e]));
  /** @type {string[]} */
  const blocking = [];
  /** @type {string[]} */
  const info = [];
  for (const advisory of full) {
    const exception = advisory.ids.map((id) => byId.get(id)).find((e) => e !== undefined);
    const text = `${advisory.id} (${advisory.module}, ${advisory.severity}${advisory.dev ? ', só dev' : ''})`;
    if (!BLOCKING.has(advisory.severity)) {
      info.push(text);
      continue;
    }
    if (exception === undefined) {
      blocking.push(`${text} sem exceção em ${OSV_CONFIG}`);
      continue;
    }
    const soDev = /(^|\s|\+)SO_DEV\b/.test(exception.reason ?? '');
    if (soDev && (!advisory.dev || advisory.ids.some((id) => prodIds.has(id)))) {
      blocking.push(
        `${text}: a exceção diz SO_DEV, mas o advisory alcança dependência de produção`,
      );
    }
  }
  const staleIds = new Set(full.flatMap((a) => a.ids));
  const stale = exceptions.filter((e) => !staleIds.has(e.id)).map((e) => e.id);
  const results = [
    {
      id: 'SR-148 pnpm audit',
      ok: blocking.length === 0,
      message:
        blocking.length === 0
          ? `0 ALTA/CRITICA sem exceção em ${full.length} advisory(ies) da árvore completa (${prod.length} em produção)` +
            (info.length ? `; sem bloqueio: ${info.join(', ')}` : '')
          : blocking.join('; '),
    },
  ];
  if (stale.length > 0) {
    results.push({
      id: 'SR-148 exceções sem advisory',
      ok: true,
      message: `exceção(ões) que não casam com nenhum advisory atual (remover na revisão): ${stale.join(', ')}`,
    });
  }
  return results;
}

/**
 * @param {string[]} args
 * @param {string} cwd
 * @returns {{ status: number | null, stdout: string, stderr: string, error?: string }}
 */
function runPnpm(args, cwd) {
  const exec = process.env.npm_execpath ?? '';
  const base = path.basename(exec).toLowerCase();
  /** @type {[string, string[], boolean][]} */
  const candidates = [];
  if (base === 'pnpm.exe' || base === 'pnpm') candidates.push([exec, args, false]);
  else if (/^pnpm\.c?js$/.test(base)) candidates.push([process.execPath, [exec, ...args], false]);
  candidates.push(['pnpm', args, false]);
  if (process.platform === 'win32') candidates.push(['pnpm.cmd', args, true]);
  for (const [file, argv, shell] of candidates) {
    const r = spawnSync(file, argv, {
      cwd,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 180_000,
      maxBuffer: 64 * 1024 * 1024,
      shell,
    });
    if (r.error && /** @type {NodeJS.ErrnoException} */ (r.error).code === 'ENOENT') continue;
    if (r.error) return { status: null, stdout: '', stderr: '', error: r.error.message };
    return { status: r.status, stdout: String(r.stdout), stderr: String(r.stderr) };
  }
  return { status: null, stdout: '', stderr: '', error: 'pnpm não encontrado no PATH' };
}

/**
 * `pnpm audit` exits 1 when it finds something, so the exit code is not the verdict: the JSON is.
 * @param {string} root
 * @param {string[]} extra
 * @returns {Advisory[]}
 */
function auditTree(root, extra) {
  const r = runPnpm(['audit', '--json', ...extra], root);
  if (r.error) throw new Error(r.error);
  try {
    return parseAudit(JSON.parse(r.stdout));
  } catch (e) {
    const detail = r.stderr.trim().split(/\r?\n/)[0] ?? '';
    throw new Error(
      `pnpm audit ${extra.join(' ')} sem JSON legível (${e instanceof Error ? e.message : String(e)}; ${detail}). Sem rede o gate não verifica.`,
      { cause: e },
    );
  }
}

/**
 * @param {string} root
 * @param {boolean} skip
 * @returns {CheckResult}
 */
function runOsv(root, skip) {
  const id = 'SR-148 osv-scanner';
  if (skip) {
    return {
      id,
      ok: true,
      message: 'NAO_VERIFICADO (--skip-osv): o SR-148 não está cumprido sem o OSV-Scanner',
    };
  }
  const config = path.join(root, OSV_CONFIG);
  const r = spawnSync('osv-scanner', ['scan', 'source', '-r', '--config', config, root], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 300_000,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.error && /** @type {NodeJS.ErrnoException} */ (r.error).code === 'ENOENT') {
    return {
      id,
      ok: false,
      message:
        'osv-scanner não está no PATH (instale-o ou use --skip-osv e registre NAO_VERIFICADO)',
    };
  }
  if (r.error) return { id, ok: false, message: r.error.message };
  if (r.status === 0)
    return {
      id,
      ok: true,
      message: 'nenhuma vulnerabilidade fora das exceções do osv-scanner.toml',
    };
  const tail = `${r.stdout}\n${r.stderr}`.trim().split(/\r?\n/).slice(-8).join(' | ');
  return { id, ok: false, message: `osv-scanner saiu com ${String(r.status)}: ${tail}` };
}

/**
 * @param {{ root: string, skipOsv?: boolean, now?: Date, audits?: { full: unknown, prod: unknown } }} options
 * @returns {CheckResult[]}
 */
export function runChecks({ root, skipOsv = false, now = new Date(), audits }) {
  /** @type {CheckResult[]} */
  const results = [];
  const configPath = path.join(root, OSV_CONFIG);
  /** @type {Exception[]} */
  let exceptions = [];
  if (!existsSync(configPath)) {
    results.push({ id: 'SR-148 exceções', ok: false, message: `${OSV_CONFIG} não existe` });
  } else {
    const parsed = parseOsvConfig(readFileSync(configPath, 'utf8'));
    exceptions = parsed.exceptions;
    const problems = [...parsed.problems, ...exceptionProblems(parsed.exceptions, now)];
    results.push({
      id: 'SR-148 exceções',
      ok: problems.length === 0,
      message:
        problems.length === 0
          ? `${exceptions.length} exceção(ões), todas com id, revisão ≤ ${MAX_REVIEW_DAYS} dias e justificativa`
          : problems.join('; '),
    });
  }
  try {
    const full = audits ? parseAudit(audits.full) : auditTree(root, []);
    const prod = audits ? parseAudit(audits.prod) : auditTree(root, ['--prod']);
    results.push(...evaluateAudit(full, prod, exceptions));
  } catch (e) {
    results.push({
      id: 'SR-148 pnpm audit',
      ok: false,
      message: e instanceof Error ? e.message : String(e),
    });
  }
  results.push(runOsv(root, skipOsv));
  return results;
}

function main() {
  let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  let skipOsv = false;
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--') continue;
    else if (argv[i] === '--skip-osv') skipOsv = true;
    else if (argv[i] === '--root' && argv[i + 1]) root = path.resolve(argv[++i]);
    else {
      console.log(`FAIL argumentos — desconhecido: ${argv[i]}`);
      console.log('Uso: node scripts/verify-security.mjs [--root <dir>] [--skip-osv]');
      process.exitCode = 1;
      return;
    }
  }
  const results = runChecks({ root, skipOsv });
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.id} — ${r.message}`);
  const failed = results.filter((r) => !r.ok).length;
  console.log(
    failed === 0
      ? `verify:security: ${results.length} checagens, todas PASS${skipOsv ? ' (OSV-Scanner NAO_VERIFICADO)' : ''}`
      : `verify:security: ${failed} de ${results.length} checagens FAIL`,
  );
  process.exitCode = failed === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
  main();

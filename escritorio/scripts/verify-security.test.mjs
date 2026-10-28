// Tests of scripts/verify-security.mjs (SR-148). Run with `pnpm test:scripts`. No network: the audit JSON is injected.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';

import {
  evaluateAudit,
  exceptionProblems,
  parseAudit,
  parseOsvConfig,
  runChecks,
} from './verify-security.mjs';

const NOW = new Date('2026-10-28T12:00:00Z');
/** @type {string[]} */
const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const GOOD_REASON =
  'SO_DEV + SEM_CORRECAO — deepmerge só no CLI do shadcn — entrada do próprio repositório — SEC-050 — lead-seguranca';

/** @param {Record<string, unknown>} [extra] */
function toml(extra = {}) {
  const fields = {
    id: 'GHSA-gcqx-w48m-w2h4',
    ignoreUntil: '2026-12-01T00:00:00Z',
    reason: GOOD_REASON,
    ...extra,
  };
  return [
    '# comentário',
    '[[IgnoredVulns]]',
    `id = "${String(fields.id)}"`,
    `ignoreUntil = ${String(fields.ignoreUntil)}`,
    `reason = "${String(fields.reason)}"`,
  ].join('\n');
}

/** @param {string} id @param {string} severity @param {boolean} dev */
function advisory(id, severity, dev) {
  return {
    findings: [{ version: '1.0.0', paths: ['a>b'], dev }],
    id: 1,
    module_name: 'pacote',
    severity,
    github_advisory_id: id,
  };
}
/** @param {...ReturnType<typeof advisory>} list */
function audit(...list) {
  return { advisories: Object.fromEntries(list.map((a, i) => [String(i), a])) };
}

describe('parseOsvConfig', () => {
  test('lê um bloco IgnoredVulns com string e data', () => {
    const { exceptions, problems } = parseOsvConfig(toml());
    assert.deepEqual(problems, []);
    assert.equal(exceptions.length, 1);
    assert.equal(exceptions[0].id, 'GHSA-gcqx-w48m-w2h4');
    assert.equal(exceptions[0].ignoreUntil, '2026-12-01T00:00:00Z');
    assert.equal(exceptions[0].reason, GOOD_REASON);
  });

  test('arquivo só com comentários: nenhuma exceção', () => {
    assert.deepEqual(parseOsvConfig('# nada\n\n# [[IgnoredVulns]]\n'), {
      exceptions: [],
      problems: [],
    });
  });

  test('outra tabela (PackageOverrides ignora um pacote inteiro) é reportada', () => {
    const { problems } = parseOsvConfig('[[PackageOverrides]]\nname = "x"\nignore = true\n');
    assert.ok(
      problems.some((p) => p.includes('[[PackageOverrides]]')),
      problems.join('|'),
    );
  });

  test('linha solta e chave desconhecida são reportadas', () => {
    assert.ok(parseOsvConfig('id = "GHSA-aaaa-bbbb-cccc"').problems.length > 0);
    assert.ok(parseOsvConfig('[[IgnoredVulns]]\nfoo = "x"').problems.length > 0);
  });
});

describe('exceptionProblems', () => {
  /** @param {Record<string, unknown>} [extra] */
  const problemsOf = (extra) =>
    exceptionProblems(parseOsvConfig(toml(extra)).exceptions, NOW).join('; ');

  test('exceção completa não tem problema', () => {
    assert.equal(problemsOf(), '');
  });

  test('sem justificativa de classe, sem SEC e EXPLORAVEL falham', () => {
    assert.match(problemsOf({ reason: 'não afeta' }), /reason não começa/);
    assert.match(problemsOf({ reason: 'EXPLORAVEL — x — y — SEC-050 — z' }), /EXPLORAVEL nunca/);
    assert.match(
      problemsOf({ reason: 'SO_DEV — justificativa — mitigação — sem id — alguém' }),
      /sem o ID do achado/,
    );
    assert.match(problemsOf({ reason: 'SO_DEV — só duas partes' }), /5 partes/);
  });

  test('data vencida, ausente ou a mais de 90 dias falha', () => {
    assert.match(problemsOf({ ignoreUntil: '2026-10-01T00:00:00Z' }), /vencido/);
    assert.match(problemsOf({ ignoreUntil: '2027-06-01T00:00:00Z' }), /mais de 90 dias/);
    const { exceptions } = parseOsvConfig(
      '[[IgnoredVulns]]\nid = "CVE-2026-1234"\nreason = "SO_DEV"',
    );
    assert.match(exceptionProblems(exceptions, NOW).join('; '), /sem ignoreUntil/);
  });

  test('id que não é GHSA nem CVE falha', () => {
    assert.match(problemsOf({ id: 'lodash' }), /id não é GHSA/);
  });
});

describe('evaluateAudit', () => {
  const exception = parseOsvConfig(toml()).exceptions;

  test('ALTA sem exceção falha, mesmo só em dev (o Electron é devDependency)', () => {
    const full = parseAudit(audit(advisory('GHSA-aaaa-bbbb-cccc', 'high', true)));
    const [result] = evaluateAudit(full, [], []);
    assert.equal(result.ok, false);
    assert.match(result.message, /GHSA-aaaa-bbbb-cccc.*sem exceção/);
  });

  test('CRITICA sem exceção falha; BAIXA e MODERADA só informam', () => {
    const critical = parseAudit(audit(advisory('GHSA-aaaa-bbbb-cccc', 'critical', false)));
    assert.equal(evaluateAudit(critical, critical, [])[0].ok, false);
    const mild = parseAudit(
      audit(
        advisory('GHSA-aaaa-bbbb-cccc', 'low', true),
        advisory('GHSA-dddd-eeee-ffff', 'moderate', false),
      ),
    );
    const [result] = evaluateAudit(mild, [], []);
    assert.equal(result.ok, true);
    assert.match(result.message, /sem bloqueio/);
  });

  test('ALTA com exceção SO_DEV passa quando só alcança dev', () => {
    const full = parseAudit(audit(advisory('GHSA-gcqx-w48m-w2h4', 'high', true)));
    assert.equal(evaluateAudit(full, [], exception)[0].ok, true);
  });

  test('exceção SO_DEV falha quando o advisory alcança produção', () => {
    const full = parseAudit(audit(advisory('GHSA-gcqx-w48m-w2h4', 'high', false)));
    const [result] = evaluateAudit(full, full, exception);
    assert.equal(result.ok, false);
    assert.match(result.message, /SO_DEV.*produção/);
  });

  test('exceção sem advisory correspondente é avisada, sem falhar', () => {
    const results = evaluateAudit([], [], exception);
    assert.equal(
      results.every((r) => r.ok),
      true,
    );
    assert.ok(results.some((r) => r.id === 'SR-148 exceções sem advisory'));
  });

  test('saída sem advisories é erro, não aprovação', () => {
    assert.throws(() => parseAudit({ error: 'ENOTFOUND' }), /sem "advisories"/);
  });
});

describe('runChecks (arquivos reais, auditoria injetada, OSV dispensado)', () => {
  /** @param {string | null} config */
  function repo(config) {
    const dir = mkdtempSync(path.join(tmpdir(), 'escritorio-verify-security-'));
    tempDirs.push(dir);
    if (config !== null) {
      mkdirSync(path.join(dir, 'docs/seguranca/scanners'), { recursive: true });
      writeFileSync(path.join(dir, 'docs/seguranca/scanners/osv-scanner.toml'), config);
    }
    return dir;
  }
  const clean = { full: audit(), prod: audit() };

  test('sem exceções e sem advisory: tudo PASS, OSV marcado NAO_VERIFICADO', () => {
    const results = runChecks({ root: repo('# vazio\n'), skipOsv: true, now: NOW, audits: clean });
    assert.equal(
      results.every((r) => r.ok),
      true,
      JSON.stringify(results),
    );
    assert.match(results.at(-1)?.message ?? '', /NAO_VERIFICADO/);
  });

  test('ALTA de produção sem exceção reprova o gate', () => {
    const high = audit(advisory('GHSA-aaaa-bbbb-cccc', 'high', false));
    const results = runChecks({
      root: repo('# vazio\n'),
      skipOsv: true,
      now: NOW,
      audits: { full: high, prod: high },
    });
    assert.equal(
      results.some((r) => !r.ok),
      true,
    );
  });

  test('exceção sem justificativa reprova o gate', () => {
    const results = runChecks({
      root: repo(toml({ reason: 'ok' })),
      skipOsv: true,
      now: NOW,
      audits: clean,
    });
    assert.equal(results.find((r) => r.id === 'SR-148 exceções')?.ok, false);
  });

  test('arquivo de exceções ausente reprova o gate', () => {
    const results = runChecks({ root: repo(null), skipOsv: true, now: NOW, audits: clean });
    assert.equal(results.find((r) => r.id === 'SR-148 exceções')?.ok, false);
  });

  test('sem --skip-osv e sem osv-scanner no PATH, falha fechado', () => {
    const results = runChecks({ root: repo('# vazio\n'), now: NOW, audits: clean });
    const osv = results.find((r) => r.id === 'SR-148 osv-scanner');
    assert.ok(osv);
    // On a machine that has osv-scanner the command runs; without it the check must not pass in silence.
    if (/PATH/.test(osv.message)) assert.equal(osv.ok, false);
  });
});

#!/usr/bin/env node
// Supply-chain policy gate (docs/seguranca/threat-model.md SR-145, SR-146, SR-147; SC-02..SC-06, SC-17).
// It only READS files: pnpm-workspace.yaml, pnpm-lock.yaml, the workspace package.json files,
// docs/infra/runbook.md (§8.2 and §8.3) and docs/infra/dependencias.md. It never redefines the policy:
// it fails (exit 1) when the policy is weakened. Every check prints one line: PASS or FAIL + reason.
//
// Usage: node scripts/verify-supply-chain.mjs [--root <dir>] [--effective]
// --effective also asks the installed pnpm (read-only `pnpm config list --json`) for the configuration it
// really applies in the root and in every workspace package, after all static checks pass.
// Documentation: docs/infra/runbook.md §8.6.

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { assertNoLooseBreaks, parseYaml, parseYamlDocuments } from './lib/mini-yaml.mjs';

const MIN_RELEASE_AGE = 4320;
// `name@x.y.z` (optionally scoped, optional prerelease/build). No ranges, no `||`, no patterns.
const EXACT_VERSION_ENTRY =
  /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*@\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;
const EXACT_VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;
const INTEGRITY = /^sha(1|256|384|512)-[A-Za-z0-9+/]+=*$/;
const INTERNAL_SCOPE = '@escritorio/';
const DEP_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
const LOCK_DIRECT_KINDS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'configDependencies',
];
// Directories never scanned as workspace packages (spike fixtures are deliberately outside the workspace).
const IGNORED_DIRS = new Set(['node_modules', '.next', '.turbo', 'dist', 'out']);
const IGNORED_PATHS = ['tests/fixtures'];

// The only registry the project resolves from (SEC-013). No other registry, no per-scope override.
const OFFICIAL_REGISTRY = 'https://registry.npmjs.org/';

// Settings whose value is part of the policy. Used to detect alternative spellings, env overrides and
// policy keys hidden in the "pnpm" field of a package.json.
const POLICY_KEYS = [
  'strictDepBuilds',
  'dangerouslyAllowAllBuilds',
  'minimumReleaseAge',
  'minimumReleaseAgeIgnoreMissingTime',
  'minimumReleaseAgeStrict',
  'minimumReleaseAgeExclude',
  'trustPolicy',
  'trustPolicyExclude',
  'trustPolicyIgnoreAfter',
  'trustLockfile',
  'blockExoticSubdeps',
  'allowBuilds',
  'permissions',
  'skills',
  'registry',
  'registries',
  'pnpmfile',
  'globalPnpmfile',
  'packageExtensions',
  'patchedDependencies',
  'configDependencies',
  'overrides',
  'auditConfig',
  'pmOnFail',
  'managePackageManagerVersions',
  'packageManagerStrict',
  'packageManagerStrictVersion',
  'verifyDepsBeforeRun',
];

// SEC-047: the only values of verifyDepsBeforeRun that keep an implicit `pnpm install` out of `pnpm run`/`exec`
// (the pnpm default and `install` start one, outside the install lock of _regras-paralelo.md §1).
const VERIFY_DEPS_VALUES = ['warn', 'error', false];

// Settings that run code or change dependency resolution/auditing outside the reviewed YAML values. Each
// one present in pnpm-workspace.yaml needs a PM-NN row in runbook §8.2 (table "ID | Mecanismo |
// Justificativa") and the same ID in a YAML comment. `permissions` (pnpm 12.11) grants build scripts and
// agent skills and takes precedence over `allowBuilds` (SEC-001); `overrides` swaps transitive packages
// and `auditConfig` silences advisories (SEC-014).
const MECHANISM_KEYS = [
  'pnpmfile',
  'globalPnpmfile',
  'packageExtensions',
  'patchedDependencies',
  'configDependencies',
  'overrides',
  'auditConfig',
  'permissions',
];

// Allowlist of top-level keys of pnpm-workspace.yaml (SEC-001). A key outside it fails, so a setting that
// a future pnpm starts to honour never enters silently. Adding a key here needs lead-seguranca review
// (runbook §8.6). Policy keys are validated by checkPolicy; mechanisms need PM-NN; the rest are layout.
const TOP_LEVEL_KEYS = new Set([
  // layout / authoring (no supply-chain effect)
  'packages',
  'catalog',
  'catalogs',
  'catalogMode',
  'saveExact',
  // policy (values validated below)
  'strictDepBuilds',
  'dangerouslyAllowAllBuilds',
  'minimumReleaseAge',
  'minimumReleaseAgeIgnoreMissingTime',
  'minimumReleaseAgeStrict',
  'minimumReleaseAgeExclude',
  'trustPolicy',
  'trustPolicyExclude',
  'trustLockfile',
  'blockExoticSubdeps',
  'verifyDepsBeforeRun',
  'allowBuilds',
  'skills',
  'registry',
  // forbidden: listed so the dedicated check reports them (it fails when they are present)
  'trustPolicyIgnoreAfter',
  'registries',
  // mechanisms (PM-NN in runbook §8.2)
  ...MECHANISM_KEYS,
]);

// pnpmfile files that pnpm loads from the project root by default (code executed on install).
const PNPMFILE_NAMES = [
  '.pnpmfile.cjs',
  '.pnpmfile.mjs',
  '.pnpmfile.js',
  'pnpmfile.cjs',
  'pnpmfile.mjs',
  'pnpmfile.js',
];
// Files that change pnpm's configuration for the directory they are in (SEC-002). Compared lower-cased:
// Windows file names are case-insensitive.
const WORKSPACE_FILE_NAMES = ['pnpm-workspace.yaml', 'pnpm-workspace.yml'];
const CONFIG_FILE_NAMES = new Set([...WORKSPACE_FILE_NAMES, '.npmrc', ...PNPMFILE_NAMES]);
// Directories never walked when looking for nested configuration files. Matched against the LITERAL folder name
// (SEC-048): `Node_Modules` or a full-width spelling is an ordinary package folder for pnpm and Turborepo.
const CONFIG_WALK_SKIP = new Set(['node_modules', '.git']);

// Format/invisible characters and non-ASCII spaces: removed by normalizeKey so a key such as
// "trustPolicy\uFEFF" is still recognised as a policy key (SEC-012).
const INVISIBLE = /[\p{Cf}\p{Zs}\p{Cc}\u3164\u115F\u1160\uFFA0\u17B4\u17B5]/gu;

/** NFKC + invisible characters removed + case and separators folded. @param {string} key */
const normalizeKey = (key) =>
  key.normalize('NFKC').replace(INVISIBLE, '').toLowerCase().replace(/[-_.]/g, '');
/** @param {string} name */
const normalizeName = (name) => name.normalize('NFKC').replace(INVISIBLE, '');

/**
 * @typedef {{ id: string, ok: boolean, message: string }} CheckResult
 */

/**
 * Runs every check against the files under `root`. With `effective`, the installed pnpm is also asked
 * for the configuration it really applies (`pnpm config list --json`, read-only), but only when every
 * static check passed: pnpm never runs on a configuration that this script rejected.
 * @param {{ root: string, env?: Record<string, string | undefined>, effective?: boolean }} options
 * @returns {CheckResult[]}
 */
export function runChecks({ root, env = {}, effective = false }) {
  const results = runStaticChecks({ root, env });
  if (effective) results.push(...checkEffective(root, env, results));
  return results;
}

/**
 * @param {{ root: string, env: Record<string, string | undefined> }} options
 * @returns {CheckResult[]}
 */
function runStaticChecks({ root, env }) {
  /** @type {CheckResult[]} */
  const results = [];
  const pass = (/** @type {string} */ id, /** @type {string} */ message) =>
    results.push({ id, ok: true, message });
  const fail = (/** @type {string} */ id, /** @type {string} */ message) =>
    results.push({ id, ok: false, message });

  const read = (/** @type {string} */ rel) => readFileSync(path.join(root, rel), 'utf8');

  // ---- Inputs -------------------------------------------------------------------------------
  /** @type {Record<string, any> | null} */
  let ws = null;
  let wsRaw = '';
  try {
    wsRaw = read('pnpm-workspace.yaml');
    const parsed = parseYaml(wsRaw);
    if (!isPlainObject(parsed)) throw new Error('a raiz do YAML não é um mapa');
    ws = parsed;
    pass('SR-145 pnpm-workspace.yaml', 'lido e interpretado sem construções ambíguas');
  } catch (e) {
    fail('SR-145 pnpm-workspace.yaml', `não foi possível ler/interpretar: ${errMsg(e)}`);
  }

  /** @type {string | null} */
  let runbook = null;
  try {
    runbook = read('docs/infra/runbook.md');
    assertNoLooseBreaks(runbook);
  } catch (e) {
    fail('SR-145 runbook', `docs/infra/runbook.md ilegível: ${errMsg(e)}`);
  }

  if (ws) checkPolicy(ws, wsRaw, runbook, pass, fail);
  checkEnv(env, pass, fail);
  checkNpmrc(root, pass, fail);
  checkPnpmfile(root, pass, fail);
  checkNestedConfig(root, runbook, pass, fail);
  checkManifestPnpmFields(root, ws, pass, fail);
  checkVerifyScript(root, pass, fail);

  // ---- Lockfile (SC-06) ---------------------------------------------------------------------
  /** @type {Record<string, any>[] | null} */
  let lockDocs = null;
  let lockRaw = '';
  try {
    lockRaw = read('pnpm-lock.yaml');
    assertNoLooseBreaks(lockRaw);
    const docs = parseYamlDocuments(lockRaw);
    if (docs.length === 0 || !docs.every(isPlainObject))
      throw new Error('documento vazio ou não-mapa');
    lockDocs = /** @type {Record<string, any>[]} */ (docs);
  } catch (e) {
    fail('SC-06 lockfile', `pnpm-lock.yaml ilegível: ${errMsg(e)}`);
  }
  if (lockDocs) checkLockfileSources(lockDocs, lockRaw, pass, fail);
  checkPackageManager(root, ws, runbook, lockDocs, pass, fail);

  // ---- SR-146 (SC-04) -----------------------------------------------------------------------
  if (ws) checkInternalDeps(root, ws, lockDocs, pass, fail);

  // ---- SR-147 (SC-05) -----------------------------------------------------------------------
  if (lockDocs) checkFichas(root, lockDocs, pass, fail);

  return results;
}

// ================================================================================================
// SR-145: pnpm-workspace.yaml policy
// ================================================================================================

/**
 * @param {Record<string, any>} ws
 * @param {string} wsRaw
 * @param {string | null} runbook
 * @param {(id: string, msg: string) => void} pass
 * @param {(id: string, msg: string) => void} fail
 */
function checkPolicy(ws, wsRaw, runbook, pass, fail) {
  // Alternative spellings (kebab/snake/case variants) of a policy key would be read by some config
  // loaders and ignored by this script: refuse them.
  const canonical = new Map(POLICY_KEYS.map((k) => [normalizeKey(k), k]));
  const odd = Object.keys(ws).filter((k) => {
    const c = canonical.get(normalizeKey(k));
    return c !== undefined && c !== k;
  });
  if (odd.length) fail('SR-145 grafia das chaves', `grafia não canônica: ${odd.join(', ')}`);
  else pass('SR-145 grafia das chaves', 'todas as chaves da política com a grafia canônica');

  // SEC-001: allowlist of top-level keys. Alternative spellings are already reported above.
  const unknown = Object.keys(ws).filter((k) => !TOP_LEVEL_KEYS.has(k) && !odd.includes(k));
  if (unknown.length) {
    fail(
      'SR-145 chaves de topo (allowlist)',
      `chave(s) fora da lista revisada: ${unknown.map((k) => JSON.stringify(k)).join(', ')} (runbook §8.6)`,
    );
  } else
    pass('SR-145 chaves de topo (allowlist)', `${Object.keys(ws).length} chaves, todas revisadas`);

  /**
   * @param {string} key
   * @param {(v: unknown) => boolean} ok
   * @param {string} expected
   * @param {boolean} [mayBeAbsent]
   */
  const expect = (key, ok, expected, mayBeAbsent = false) => {
    const id = `SR-145 ${key}`;
    if (!Object.hasOwn(ws, key)) {
      if (mayBeAbsent) pass(id, `ausente (${expected})`);
      else fail(id, `ausente; esperado ${expected} explícito`);
      return;
    }
    const v = ws[key];
    if (ok(v)) pass(id, `${JSON.stringify(v)} (${expected})`);
    else fail(id, `valor ${JSON.stringify(v)}; esperado ${expected}`);
  };

  expect('strictDepBuilds', (v) => v === true, 'true');
  expect('dangerouslyAllowAllBuilds', (v) => v === false, 'ausente ou false', true);
  expect(
    'minimumReleaseAge',
    (v) => typeof v === 'number' && Number.isInteger(v) && v >= MIN_RELEASE_AGE,
    `inteiro >= ${MIN_RELEASE_AGE}`,
  );
  expect('minimumReleaseAgeIgnoreMissingTime', (v) => v === false, 'false');
  expect('minimumReleaseAgeStrict', (v) => v === true, 'ausente ou true', true);
  expect('trustPolicy', (v) => v === 'no-downgrade', "'no-downgrade'");
  expect('trustPolicyIgnoreAfter', () => false, 'ausente (ignora a trust policy por idade)', true);
  expect('trustLockfile', (v) => v === false, 'false');
  expect('blockExoticSubdeps', (v) => v === true, 'true');
  // SEC-047: absent would mean the pnpm default (install), so it must be explicit.
  expect('verifyDepsBeforeRun', (v) => VERIFY_DEPS_VALUES.includes(v), "'warn', 'error' ou false");
  // SEC-013: only the official registry, and no registry map (per-scope override) at all.
  expect('registry', (v) => isOfficialRegistry(v), `ausente ou ${OFFICIAL_REGISTRY}`, true);
  expect('registries', () => false, 'ausente (sem registro por escopo)', true);

  // SC-17: no dependency-provided agent skills linked into .claude/skills.
  const skills = ws.skills;
  if (
    isPlainObject(skills) &&
    Object.keys(skills).length === 1 &&
    Array.isArray(skills.dirs) &&
    skills.dirs.length === 0
  ) {
    pass('SR-145/SC-17 skills.dirs', 'lista vazia');
  } else {
    fail(
      'SR-145/SC-17 skills.dirs',
      `esperado "skills: { dirs: [] }"; encontrado ${JSON.stringify(skills ?? null)}`,
    );
  }

  checkWorkspaceGlobs(ws, pass, fail);

  const sec82 = runbook === null ? null : markdownSection(runbook, '8.2');
  const sec83 = runbook === null ? null : markdownSection(runbook, '8.3');

  // allowBuilds: every key justified in runbook §8.3, decision consistent with the YAML value.
  (() => {
    const id = 'SR-145 allowBuilds';
    const ab = ws.allowBuilds;
    if (ab === undefined || ab === null)
      return pass(id, 'ausente: nenhum script de instalação liberado');
    if (!isPlainObject(ab)) return fail(id, 'não é um mapa pacote -> true/false');
    if (sec83 === null) return fail(id, 'runbook §8.3 não encontrado');
    const table = findTable(sec83, ['pacote', 'decisão', 'justificativa']);
    if (!table)
      return fail(id, 'tabela "Pacote | Decisão | Justificativa" não encontrada no runbook §8.3');
    /** @type {string[]} */
    const problems = [];
    for (const [name, value] of Object.entries(ab)) {
      problems.push(...buildDecisionProblems(name, value, table));
    }
    if (problems.length) return fail(id, problems.join('; '));
    return pass(id, `${Object.keys(ab).length} entrada(s), todas justificadas no runbook §8.3`);
  })();

  checkPermissions(ws, sec83, pass, fail);
  checkOverrides(ws, pass, fail);
  checkCatalogs(ws, pass, fail);
  checkExceptions(ws, wsRaw, sec82, 'trustPolicyExclude', 'TP', pass, fail);
  checkExceptions(ws, wsRaw, sec82, 'minimumReleaseAgeExclude', 'MRA', pass, fail);
  checkMechanisms(ws, wsRaw, sec82, pass, fail);
}

/**
 * One build-script decision (allowBuilds or permissions.<pkg>.build) against runbook §8.3.
 * @param {string} name
 * @param {unknown} value
 * @param {{ rows: Record<string, string>[] }} table
 * @returns {string[]}
 */
function buildDecisionProblems(name, value, table) {
  if (typeof value !== 'boolean')
    return [`${name}: valor ${JSON.stringify(value)} (esperado true/false)`];
  const rows = table.rows.filter((r) => r.pacote === name);
  if (rows.length !== 1) {
    return [`${name}: ${rows.length === 0 ? 'sem linha' : 'linhas duplicadas'} no runbook §8.3`];
  }
  /** @type {string[]} */
  const problems = [];
  const decision = normalizeDecision(rows[0]['decisão']);
  if (decision === null) {
    problems.push(`${name}: decisão "${rows[0]['decisão']}" (use "aprovado" ou "negado")`);
  } else if (decision !== value) {
    problems.push(`${name}: YAML ${value} mas runbook diz "${rows[0]['decisão']}"`);
  }
  if (rows[0].justificativa.trim().length < 10) problems.push(`${name}: sem justificativa`);
  return problems;
}

// Package name or name@x.y.z, nothing else: no "*", no pattern, no range (SEC-001).
const PACKAGE_SELECTOR =
  /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*(@\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?)?$/;

/**
 * SEC-001: `permissions` (pnpm 12.11) grants build scripts and agent skills and wins over `allowBuilds`.
 * Besides the PM-NN row (checkMechanisms), every entry must name one package (never "*" or a pattern),
 * may only carry `build` (and `skills: false`), and `build` must match runbook §8.3 and `allowBuilds`.
 * @param {Record<string, any>} ws
 * @param {string | null} sec83
 * @param {(id: string, msg: string) => void} pass
 * @param {(id: string, msg: string) => void} fail
 */
function checkPermissions(ws, sec83, pass, fail) {
  const id = 'SR-145 permissions';
  if (!Object.hasOwn(ws, 'permissions'))
    return pass(id, 'ausente: nenhuma permissão além do allowBuilds');
  const perms = ws.permissions;
  if (!isPlainObject(perms)) return fail(id, 'não é um mapa pacote -> {build}');
  const table = sec83 === null ? null : findTable(sec83, ['pacote', 'decisão', 'justificativa']);
  const allowBuilds = isPlainObject(ws.allowBuilds) ? ws.allowBuilds : {};
  /** @type {string[]} */
  const problems = [];
  for (const [name, entry] of Object.entries(perms)) {
    if (!PACKAGE_SELECTOR.test(name)) {
      problems.push(
        `${JSON.stringify(name)}: seletor proibido (só nome de pacote ou nome@x.y.z; nunca "*")`,
      );
      continue;
    }
    if (!isPlainObject(entry)) {
      problems.push(`${name}: não é um mapa {build: true|false}`);
      continue;
    }
    for (const [k, v] of Object.entries(entry)) {
      if (k === 'skills') {
        if (v !== false) problems.push(`${name}: skills ${JSON.stringify(v)} (proibido, SC-17)`);
      } else if (k !== 'build') {
        problems.push(`${name}: permissão "${k}" não revisada`);
      }
    }
    if (!Object.hasOwn(entry, 'build')) continue;
    if (table === null) {
      problems.push(
        `${name}: tabela "Pacote | Decisão | Justificativa" do runbook §8.3 não encontrada`,
      );
      continue;
    }
    problems.push(...buildDecisionProblems(name, entry.build, table));
    if (Object.hasOwn(allowBuilds, name) && allowBuilds[name] !== entry.build) {
      problems.push(
        `${name}: permissions.build ${entry.build} contradiz allowBuilds ${allowBuilds[name]}`,
      );
    }
  }
  if (problems.length) return fail(id, problems.join('; '));
  return pass(
    id,
    `${Object.keys(perms).length} entrada(s), por pacote, coerentes com o runbook §8.3`,
  );
}

/**
 * SEC-014: an override may only pin an exact registry version. An alias (`npm:other@1.0.0`), a range, a
 * removal ("-") or a reference ("$foo") swaps a transitive dependency without a ficha. The PM-NN row is
 * checked by checkMechanisms; internal names are checked by SR-146.
 * @param {Record<string, any>} ws
 * @param {(id: string, msg: string) => void} pass
 * @param {(id: string, msg: string) => void} fail
 */
function checkOverrides(ws, pass, fail) {
  const id = 'SR-145 overrides';
  if (!Object.hasOwn(ws, 'overrides')) return pass(id, 'ausente');
  const ov = ws.overrides;
  if (!isPlainObject(ov)) return fail(id, 'não é um mapa seletor -> versão');
  const bad = Object.entries(ov)
    .filter(
      ([sel, v]) =>
        !(
          typeof v === 'string' &&
          (EXACT_VERSION.test(v) || (sel.includes(INTERNAL_SCOPE) && v.startsWith('workspace:')))
        ),
    )
    .map(([sel, v]) => `${sel} = ${JSON.stringify(v)}`);
  if (bad.length)
    return fail(id, `só versão exata x.y.z (sem alias npm:, faixa, "-" ou "$"): ${bad.join('; ')}`);
  return pass(id, `${Object.keys(ov).length} override(s), todos por versão exata`);
}

/**
 * Runbook §8.1: catalog entries are exact versions (or workspace: for internal packages). An alias
 * `npm:other@x` in the catalog would swap a direct dependency under the name that has the ficha.
 * @param {Record<string, any>} ws
 * @param {(id: string, msg: string) => void} pass
 * @param {(id: string, msg: string) => void} fail
 */
function checkCatalogs(ws, pass, fail) {
  const id = 'SR-145 catalog (versões exatas)';
  /** @type {string[]} */
  const bad = [];
  let count = 0;
  if (Object.hasOwn(ws, 'catalog') && !isPlainObject(ws.catalog)) bad.push('catalog não é um mapa');
  if (Object.hasOwn(ws, 'catalogs') && !isPlainObject(ws.catalogs))
    bad.push('catalogs não é um mapa');
  for (const [catName, cat] of Object.entries(collectCatalogs(ws))) {
    for (const [name, v] of Object.entries(cat)) {
      count++;
      if (!(typeof v === 'string' && (EXACT_VERSION.test(v) || v.startsWith('workspace:')))) {
        bad.push(`${catName}: ${name} = ${JSON.stringify(v)}`);
      }
    }
  }
  if (bad.length) return fail(id, `entrada que não é versão exata: ${bad.join('; ')}`);
  return pass(id, `${count} entrada(s) de catálogo, todas por versão exata`);
}

/** @param {unknown} v */
function isOfficialRegistry(v) {
  return typeof v === 'string' && (v === OFFICIAL_REGISTRY || v === OFFICIAL_REGISTRY.slice(0, -1));
}

/**
 * @param {Record<string, any>} ws
 * @param {(id: string, msg: string) => void} pass
 * @param {(id: string, msg: string) => void} fail
 */
function checkWorkspaceGlobs(ws, pass, fail) {
  const id = 'SR-145 packages (globs do workspace)';
  const pkgs = ws.packages;
  if (!Array.isArray(pkgs) || !pkgs.every((p) => typeof p === 'string')) {
    return fail(id, 'packages ausente ou não é lista de strings');
  }
  // tests/fixtures holds spike package.json files that must never become workspace projects.
  const bad = pkgs.filter((p) => IGNORED_PATHS.some((ign) => globMayMatch(p, ign)));
  if (bad.length) return fail(id, `globs que incluem tests/fixtures: ${bad.join(', ')}`);
  return pass(id, `${pkgs.join(', ')}; tests/fixtures fora do workspace`);
}

/**
 * Conservative: true when the glob could match `target` or something inside it.
 * @param {string} glob
 * @param {string} target
 */
function globMayMatch(glob, target) {
  const g = glob.replace(/^\.\//, '').replace(/\/+$/, '');
  if (g.startsWith('!')) return false;
  const gs = g.split('/');
  const ts = target.split('/');
  for (let i = 0; i < gs.length; i++) {
    if (gs[i] === '**') return true;
    if (i >= ts.length) return true; // glob goes deeper inside target
    if (!segmentMatches(gs[i], ts[i])) return false;
  }
  return gs.length >= ts.length;
}

/**
 * @param {string} pattern
 * @param {string} name
 */
function segmentMatches(pattern, name) {
  if (!/[*?[{]/.test(pattern)) return pattern === name;
  if (/[[{]/.test(pattern)) return true; // classes/braces: assume it may match (fail closed)
  const re = new RegExp(
    `^${pattern
      .replace(/[.+^$()|\\]/g, '\\$&')
      .replace(/\*/g, '.*')
      .replace(/\?/g, '.')}$`,
  );
  return re.test(name);
}

/**
 * trustPolicyExclude / minimumReleaseAgeExclude: exact versions, each with an ID in runbook §8.2
 * and that ID in a YAML comment.
 * @param {Record<string, any>} ws
 * @param {string} wsRaw
 * @param {string | null} sec82
 * @param {string} key
 * @param {string} prefix
 * @param {(id: string, msg: string) => void} pass
 * @param {(id: string, msg: string) => void} fail
 */
function checkExceptions(ws, wsRaw, sec82, key, prefix, pass, fail) {
  const id = `SR-145 ${key}`;
  const list = ws[key];
  if (list === undefined || list === null || (Array.isArray(list) && list.length === 0)) {
    return pass(id, 'nenhuma exceção');
  }
  if (!Array.isArray(list)) return fail(id, 'não é uma lista');
  if (sec82 === null) return fail(id, 'runbook §8.2 não encontrado');
  const table = findTable(sec82, ['id', 'opção', 'entrada', 'justificativa']);
  if (!table)
    return fail(id, 'tabela de exceções "ID | Opção | Entrada | Justificativa" ausente no §8.2');
  const idRe = new RegExp(`^${prefix}-\\d{2,}$`);
  /** @type {string[]} */
  const problems = [];
  const seen = new Set();
  for (const entry of list) {
    if (typeof entry !== 'string' || !EXACT_VERSION_ENTRY.test(entry)) {
      problems.push(`${JSON.stringify(entry)} não é versão exata nome@x.y.z`);
      continue;
    }
    if (seen.has(entry)) problems.push(`${entry} duplicada`);
    seen.add(entry);
    const rows = table.rows.filter((r) => r['opção'] === key && r.entrada === entry);
    if (rows.length !== 1) {
      problems.push(
        `${entry}: ${rows.length === 0 ? 'sem linha' : 'linhas duplicadas'} no runbook §8.2`,
      );
      continue;
    }
    const rowId = rows[0].id;
    if (!idRe.test(rowId)) {
      problems.push(`${entry}: ID "${rowId}" fora do padrão ${prefix}-NN`);
      continue;
    }
    if (table.rows.filter((r) => r.id === rowId).length !== 1)
      problems.push(`${rowId} usado em mais de uma linha`);
    if (rows[0].justificativa.trim().length < 10) problems.push(`${entry}: sem justificativa`);
    if (!new RegExp(`#.*\\b${rowId}\\b`).test(wsRaw)) {
      problems.push(`${entry}: ${rowId} sem comentário no pnpm-workspace.yaml`);
    }
  }
  if (problems.length) return fail(id, problems.join('; '));
  return pass(
    id,
    `${list.length} exceção(ões) por versão exata, todas com ID ${prefix}-NN no runbook §8.2`,
  );
}

/**
 * pnpm also reads settings from npm_config_* / pnpm_config_* environment variables. A policy key
 * set there (e.g. pnpm_config_trust_lockfile=true) would override the YAML at install time.
 * @param {Record<string, string | undefined>} env
 * @param {(id: string, msg: string) => void} pass
 * @param {(id: string, msg: string) => void} fail
 */
function checkEnv(env, pass, fail) {
  const id = 'SR-145 variáveis de ambiente';
  /** @type {Record<string, (v: string) => boolean>} */
  const allowed = {
    strictdepbuilds: (v) => v === 'true',
    dangerouslyallowallbuilds: (v) => v === 'false',
    minimumreleaseage: (v) => /^\d+$/.test(v) && Number(v) >= MIN_RELEASE_AGE,
    minimumreleaseageignoremissingtime: (v) => v === 'false',
    minimumreleaseagestrict: (v) => v === 'true',
    trustpolicy: (v) => v === 'no-downgrade',
    trustlockfile: (v) => v === 'false',
    blockexoticsubdeps: (v) => v === 'true',
    verifydepsbeforerun: (v) => VERIFY_DEPS_VALUES.map(String).includes(v),
    registry: (v) => isOfficialRegistry(v),
  };
  const policy = new Set(POLICY_KEYS.map(normalizeKey));
  // Prefixes of nested/related settings (e.g. pnpm_config_skills_dirs, pnpm_config_@scope:registry)
  // and of rc-file locations that can carry a registry (SEC-013).
  const prefixes = [
    'skills',
    'allowbuilds',
    'permissions',
    'overrides',
    'auditconfig',
    'packagemanager',
    'devengines',
    '@',
    'userconfig',
    'globalconfig',
    'npmrcauthfile',
  ];
  /** @type {string[]} */
  const bad = [];
  for (const [name, value] of Object.entries(env)) {
    const m = /^(npm|pnpm)_config_(.+)$/i.exec(normalizeName(name));
    if (!m) continue;
    const key = normalizeKey(m[2]);
    const relevant =
      policy.has(key) || key.includes('registr') || prefixes.some((p) => key.startsWith(p));
    if (!relevant) continue;
    const check = allowed[key];
    if (!check || !check(String(value ?? '').trim())) bad.push(`${name}=${value}`);
  }
  if (bad.length) return fail(id, `sobrescrevem a política: ${bad.join(', ')}`);
  return pass(id, 'nenhuma variável npm_config_*/pnpm_config_* enfraquece a política');
}

/**
 * @param {string} root
 * @param {(id: string, msg: string) => void} pass
 * @param {(id: string, msg: string) => void} fail
 */
function checkNpmrc(root, pass, fail) {
  const id = 'SR-145 .npmrc';
  if (existsSync(path.join(root, '.npmrc'))) {
    return fail(
      id,
      '.npmrc na raiz (proibido pelo runbook §8: registry/políticas ficam no pnpm-workspace.yaml)',
    );
  }
  return pass(id, 'ausente');
}

/**
 * A pnpmfile in the project root is code that pnpm runs on install. No exception: the file must not exist.
 * @param {string} root
 * @param {(id: string, msg: string) => void} pass
 * @param {(id: string, msg: string) => void} fail
 */
function checkPnpmfile(root, pass, fail) {
  const id = 'SR-145 pnpmfile';
  const found = PNPMFILE_NAMES.filter((n) => existsSync(path.join(root, n)));
  if (found.length) {
    return fail(
      id,
      `${found.join(', ')} na raiz: código que o pnpm executa na instalação (proibido)`,
    );
  }
  return pass(id, 'nenhum pnpmfile na raiz');
}

/**
 * SEC-002: pnpm takes the nearest pnpm-workspace.yaml above its cwd as the workspace root. One nested in
 * a package makes that folder a new root without any of the policy (and with verifyDepsBeforeRun back to
 * `install`). The whole tree is walked (only node_modules and .git skipped) and every pnpm-workspace.y(a)ml,
 * .npmrc or pnpmfile outside the root fails. The only exception is an isolated spike under tests/fixtures/
 * (outside the workspace) registered as WS-NN in runbook §8.2 whose file passes the same policy checks.
 * Links to directories are not followed, so they fail too (none exist outside node_modules).
 * @param {string} root
 * @param {string | null} runbook
 * @param {(id: string, msg: string) => void} pass
 * @param {(id: string, msg: string) => void} fail
 */
function checkNestedConfig(root, runbook, pass, fail) {
  const id = 'SR-145 configuração aninhada';
  /** @type {string[]} */
  const found = [];
  /** @type {string[]} */
  const links = [];
  /** @param {string} rel */
  const walk = (rel) => {
    let entries;
    try {
      entries = readdirSync(path.join(root, rel), { withFileTypes: true });
    } catch (e) {
      links.push(`${rel || '.'}: ilegível (${errMsg(e)})`);
      return;
    }
    for (const d of entries) {
      const child = rel ? `${rel}/${d.name}` : d.name;
      const lower = d.name.normalize('NFKC').replace(INVISIBLE, '').toLowerCase();
      if (CONFIG_FILE_NAMES.has(lower)) found.push(child);
      if (CONFIG_WALK_SKIP.has(d.name)) continue;
      if (d.isSymbolicLink()) {
        if (isDir(path.join(root, child)))
          links.push(`${child}: link para diretório (não seguido)`);
      } else if (d.isDirectory()) walk(child);
    }
  };
  walk('');

  const sec82 = runbook === null ? null : markdownSection(runbook, '8.2');
  const table = sec82 === null ? null : findTable(sec82, ['id', 'arquivo', 'justificativa']);
  /** @type {string[]} */
  const problems = [...links];
  /** @type {string[]} */
  const accepted = [];
  for (const rel of found) {
    const name = rel.slice(rel.lastIndexOf('/') + 1);
    const lname = name.toLowerCase();
    const isRoot = !rel.includes('/');
    if (isRoot && lname !== 'pnpm-workspace.yml') {
      continue; // root files have their own checks (SR-145 pnpm-workspace.yaml, .npmrc, pnpmfile)
    }
    if (isRoot) {
      problems.push(`${rel}: segundo arquivo de workspace na raiz (ambíguo, proibido)`);
      continue;
    }
    if (!WORKSPACE_FILE_NAMES.includes(lname)) {
      problems.push(
        `${rel}: ${lname === '.npmrc' ? '.npmrc' : 'pnpmfile'} fora da raiz (proibido, sem exceção)`,
      );
      continue;
    }
    if (name !== 'pnpm-workspace.yaml' || !rel.startsWith('tests/fixtures/')) {
      problems.push(
        `${rel}: pnpm-workspace aninhado vira raiz do pnpm e anula a política (proibido)`,
      );
      continue;
    }
    const rows = table ? table.rows.filter((r) => r.arquivo === rel) : [];
    if (
      rows.length !== 1 ||
      !/^WS-\d{2,}$/.test(rows[0].id) ||
      rows[0].justificativa.trim().length < 10
    ) {
      problems.push(
        `${rel}: sem linha WS-NN com justificativa na tabela "ID | Arquivo | Justificativa" do runbook §8.2`,
      );
      continue;
    }
    // The isolated file must enforce the same policy as the root one.
    /** @type {string[]} */
    const sub = [];
    try {
      const raw = readFileSync(path.join(root, rel), 'utf8');
      const parsed = parseYaml(raw);
      if (!isPlainObject(parsed)) throw new Error('a raiz do YAML não é um mapa');
      if (!Array.isArray(parsed.packages) || parsed.packages.length !== 0) {
        sub.push('packages diferente de [] (o spike não pode ter pacotes)');
      }
      checkPolicy(
        parsed,
        raw,
        runbook,
        () => {},
        (cid, msg) => sub.push(`${cid}: ${msg}`),
      );
    } catch (e) {
      sub.push(`ilegível: ${errMsg(e)}`);
    }
    if (sub.length) problems.push(`${rel} (${rows[0].id}): ${sub.join('; ')}`);
    else accepted.push(`${rel} (${rows[0].id})`);
  }
  if (problems.length) return fail(id, problems.join('; '));
  return pass(
    id,
    accepted.length
      ? `nenhum pnpm-workspace/.npmrc/pnpmfile fora da raiz além de ${accepted.join(', ')}, com a mesma política`
      : 'nenhum pnpm-workspace/.npmrc/pnpmfile fora da raiz',
  );
}

/**
 * pnpm also reads a "pnpm" field in package.json files. Every policy or mechanism key placed there would
 * bypass the reviewed pnpm-workspace.yaml, so any such key fails. Unlike the YAML, JSON has no comment in
 * which a PM-NN id could be registered, so there is no exception path here.
 * @param {string} root
 * @param {Record<string, any> | null} ws
 * @param {(id: string, msg: string) => void} pass
 * @param {(id: string, msg: string) => void} fail
 */
function checkManifestPnpmFields(root, ws, pass, fail) {
  const id = 'SR-145 pnpm no package.json';
  const rels = ws ? workspaceManifests(root, ws) : ['package.json'];
  const policy = new Set(POLICY_KEYS.map(normalizeKey));
  /** @type {string[]} */
  const problems = [];
  for (const rel of rels) {
    /** @type {unknown} */
    let json;
    try {
      json = JSON.parse(readFileSync(path.join(root, rel), 'utf8'));
    } catch (e) {
      problems.push(`${rel}: JSON ilegível (${errMsg(e)})`);
      continue;
    }
    // SEC-014: pnpm honours "resolutions" like overrides; npm-style "overrides" is refused as well, so
    // the only override path is pnpm-workspace.yaml with a PM-NN row.
    for (const f of ['resolutions', 'overrides']) {
      if (isPlainObject(json) && Object.hasOwn(json, f)) {
        problems.push(`${rel}: campo "${f}" (overrides só no pnpm-workspace.yaml, com PM-NN)`);
      }
    }
    const field = isPlainObject(json) ? json.pnpm : undefined;
    if (field === undefined) continue;
    if (!isPlainObject(field)) {
      problems.push(`${rel}: campo pnpm não é objeto`);
      continue;
    }
    for (const key of Object.keys(field)) {
      if (policy.has(normalizeKey(key))) {
        problems.push(
          `${rel}: pnpm.${key} (chave de política/mecanismo: declare só no pnpm-workspace.yaml, com PM-NN se for mecanismo)`,
        );
      }
    }
  }
  if (problems.length) return fail(id, problems.join('; '));
  return pass(id, `${rels.length} package.json sem chave de política no campo pnpm`);
}

/** Package managers whose install-like verbs are policed in the `verify` script (SR-144, SEC-059). */
const PACKAGE_MANAGERS = new Set(['pnpm', 'npm', 'yarn', 'bun', 'npx', 'pnpx', 'corepack']);
/** Verbs that install, resolve or rewrite dependencies (and the lockfile). */
const INSTALL_VERBS = new Set([
  'install',
  'i',
  'add',
  'update',
  'up',
  'upgrade',
  'remove',
  'rm',
  'uninstall',
  'un',
  'dedupe',
  'import',
  'ci',
  'fetch',
  'link',
  'ln',
]);
/** The one installation the `verify` script may run, token by token. */
const FROZEN_INSTALL = 'pnpm install --frozen-lockfile';

/**
 * Why the `verify` script does not guarantee a frozen install, or `null` (SR-144, SEC-059). Rules:
 * - commands are chained with `&&` only: `||`, `;`, a single `|` or `&`, backticks and `$(` are refused (an `|| exit 0`
 *   would swallow the failure of the frozen install; a pipe or subshell hides commands from this check);
 * - exactly one install-like command (`pnpm|npm|yarn|bun ... install|i|add|update|...`) exists, it is exactly
 *   `pnpm install --frozen-lockfile` and it is the first package-manager command that touches dependencies;
 * - no `--config.*` override, no flag that undoes the freeze, anywhere in the script.
 * @param {string} script
 * @returns {string | null}
 */
export function verifyScriptProblem(script) {
  const operator = /\|\||;|`|\$\(|(?<![&|])[&|](?![&|])/.exec(script);
  if (operator) {
    return `o script "verify" usa o operador de shell "${operator[0]}" (só "&&" é aceito)`;
  }
  const undo =
    /--no-frozen-lockfile|--frozen-lockfile=\S*|--fix-lockfile|--force\b|--config\.\S+|--prefer-offline=false/.exec(
      script,
    );
  if (undo) return `o script "verify" desfaz o lockfile congelado (${undo[0]})`;
  const segments = script.split('&&').map((s) => s.trim());
  if (segments.some((s) => s === '')) return 'o script "verify" tem um comando vazio entre "&&"';
  /** @type {string[]} */
  const installs = [];
  for (const segment of segments) {
    const tokens = segment.split(/\s+/);
    const manager = tokens[0]?.toLowerCase().replace(/\.(cmd|exe|ps1)$/, '');
    if (manager === undefined || !PACKAGE_MANAGERS.has(manager)) continue;
    if (tokens.slice(1).some((t) => INSTALL_VERBS.has(t.toLowerCase()))) installs.push(segment);
  }
  if (installs.length === 0) return `o script "verify" não roda "${FROZEN_INSTALL}"`;
  if (installs.length > 1) {
    return `o script "verify" tem ${String(installs.length)} comandos de instalação (só "${FROZEN_INSTALL}" é aceito): ${installs.join(' | ')}`;
  }
  if (installs[0].split(/\s+/).join(' ') !== FROZEN_INSTALL) {
    return `o comando de instalação do "verify" tem de ser exatamente "${FROZEN_INSTALL}" (achado: "${installs[0]}")`;
  }
  return null;
}

/**
 * SR-144 (SC-01): `pnpm verify` installs with a frozen lockfile, so a package.json changed without the lockfile fails
 * instead of resolving new versions. Flags that undo the freeze are refused, and the frozen install is the only one
 * (SEC-059: a `pnpm install` before it, an `|| exit 0` or a `pnpm update` used to pass).
 * @param {string} root
 * @param {(id: string, msg: string) => void} pass
 * @param {(id: string, msg: string) => void} fail
 */
function checkVerifyScript(root, pass, fail) {
  const id = 'SR-144 verify com lockfile congelado';
  try {
    const json = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    const script =
      isPlainObject(json) && isPlainObject(json.scripts) ? json.scripts.verify : undefined;
    if (typeof script !== 'string')
      return fail(id, 'o package.json da raiz não tem o script "verify"');
    const problem = verifyScriptProblem(script);
    if (problem !== null) return fail(id, problem);
    return pass(id, '"verify" roda "pnpm install --frozen-lockfile" como única instalação');
  } catch (e) {
    return fail(id, `package.json da raiz ilegível: ${errMsg(e)}`);
  }
}

/**
 * Mechanisms that alter installation (MECHANISM_KEYS) are allowed only with a PM-NN row in runbook
 * §8.2 whose "Mecanismo" cell is the key, a justification, and the same ID in a comment of the YAML.
 * @param {Record<string, any>} ws
 * @param {string} wsRaw
 * @param {string | null} sec82
 * @param {(id: string, msg: string) => void} pass
 * @param {(id: string, msg: string) => void} fail
 */
function checkMechanisms(ws, wsRaw, sec82, pass, fail) {
  const id = 'SR-145 mecanismos de instalação';
  const present = MECHANISM_KEYS.filter((k) => Object.hasOwn(ws, k));
  if (present.length === 0) {
    return pass(id, `nenhum mecanismo (${MECHANISM_KEYS.join(', ')}) declarado`);
  }
  if (sec82 === null) return fail(id, 'runbook §8.2 não encontrado');
  const table = findTable(sec82, ['id', 'mecanismo', 'justificativa']);
  if (!table) return fail(id, 'tabela "ID | Mecanismo | Justificativa" ausente no §8.2');
  /** @type {string[]} */
  const problems = [];
  for (const key of present) {
    const rows = table.rows.filter((r) => r.mecanismo === key);
    if (rows.length !== 1) {
      problems.push(
        `${key}: ${rows.length === 0 ? 'sem linha' : 'linhas duplicadas'} no runbook §8.2`,
      );
      continue;
    }
    const rowId = rows[0].id;
    if (!/^PM-\d{2,}$/.test(rowId)) problems.push(`${key}: ID "${rowId}" fora do padrão PM-NN`);
    if (rows[0].justificativa.trim().length < 10) problems.push(`${key}: sem justificativa`);
    if (!new RegExp(`#.*\\b${rowId}\\b`).test(wsRaw)) {
      problems.push(`${key}: ${rowId} sem comentário no pnpm-workspace.yaml`);
    }
  }
  if (problems.length) return fail(id, problems.join('; '));
  return pass(id, `${present.join(', ')} justificado no runbook §8.2 (PM-NN)`);
}

// ================================================================================================
// SC-06: lockfile sources
// ================================================================================================

/**
 * @param {Record<string, any>[]} docs
 * @param {string} raw
 * @param {(id: string, msg: string) => void} pass
 * @param {(id: string, msg: string) => void} fail
 */
function checkLockfileSources(docs, raw, pass, fail) {
  const id = 'SC-06 lockfile';
  /** @type {string[]} */
  const problems = [];
  let packages = 0;

  // Textual safety net, independent of the parser: every resolution line must be registry-only.
  raw.split(/\r?\n/).forEach((line, idx) => {
    const t = line.trim();
    if (/^resolution:/.test(t) && !/^resolution: \{integrity: [A-Za-z0-9+/=-]+\}$/.test(t)) {
      problems.push(`linha ${idx + 1}: ${truncate(t)}`);
    } else if (/^(tarball|repo|commit):\s/.test(t) || /^type:\s*(git|directory)\s*$/.test(t)) {
      problems.push(`linha ${idx + 1}: ${truncate(t)}`);
    }
  });

  for (const doc of docs) {
    for (const section of ['packages', 'snapshots']) {
      const map = doc[section];
      if (map === undefined || map === null) continue;
      if (!isPlainObject(map)) {
        problems.push(`${section} não é um mapa`);
        continue;
      }
      for (const [key, entry] of Object.entries(map)) {
        const { version } = splitPackageKey(key);
        if (!EXACT_VERSION.test(stripPeerSuffix(version))) {
          problems.push(`${section}: "${truncate(key)}" não é versão do registro`);
        }
        if (section !== 'packages') continue;
        packages++;
        const res = isPlainObject(entry) ? entry.resolution : undefined;
        const keys = isPlainObject(res) ? Object.keys(res) : [];
        if (!(
          keys.length === 1 &&
          keys[0] === 'integrity' &&
          INTEGRITY.test(String(res.integrity))
        )) {
          problems.push(`packages: "${truncate(key)}" resolução ${JSON.stringify(res ?? null)}`);
        }
      }
    }
    for (const [importer, deps] of importerDeps(doc, true)) {
      for (const [name, spec, version] of deps) {
        if (name.startsWith(INTERNAL_SCOPE)) continue; // checked by SR-146 (must be link:)
        if (isExoticSpecifier(spec) || !EXACT_VERSION.test(stripPeerSuffix(version))) {
          problems.push(
            `importer ${importer}: ${name} specifier "${spec}" versão "${truncate(version)}"`,
          );
        }
      }
    }
  }
  if (problems.length) {
    const shown = problems.slice(0, 10).join('; ');
    const more = problems.length > 10 ? ` (+${problems.length - 10})` : '';
    return fail(id, `resolução fora do registro (tarball/git/URL/arquivo): ${shown}${more}`);
  }
  return pass(id, `${packages} pacotes, todos do registro com integrity; 0 tarball/git/URL`);
}

/**
 * SEC-014: the pnpm that runs the install is the one the policy was written for. `packageManager` of the
 * root package.json is exactly `pnpm@<version of runbook §1>` (optionally +sha512.<hash>); other manifests
 * repeat it or omit it; `devEngines` never asks for a download (`onFail: download` would fetch and run
 * another pnpm or Node) and, for the package manager, names the same pnpm version. The lockfile's
 * packageManagerDependencies must agree.
 * @param {string} root
 * @param {Record<string, any> | null} ws
 * @param {string | null} runbook
 * @param {Record<string, any>[] | null} lockDocs
 * @param {(id: string, msg: string) => void} pass
 * @param {(id: string, msg: string) => void} fail
 */
function checkPackageManager(root, ws, runbook, lockDocs, pass, fail) {
  const id = 'SR-145 packageManager/devEngines';
  const version = runbook === null ? null : runbookPnpmVersion(runbook);
  if (version === null) {
    return fail(id, 'versão do pnpm não encontrada na tabela "Ferramenta | Versão" do runbook §1');
  }
  /** @type {string[]} */
  const problems = [];
  const pinned = new RegExp(
    `^pnpm@${version.replace(/[.+]/g, '\\$&')}(\\+sha(256|512)\\.[0-9a-f]+)?$`,
  );
  /** @type {unknown} */
  let rootPm;
  const rels = ws ? workspaceManifests(root, ws) : ['package.json'];
  for (const rel of rels) {
    /** @type {any} */
    let pkg;
    try {
      pkg = JSON.parse(readFileSync(path.join(root, rel), 'utf8'));
    } catch (e) {
      problems.push(`${rel}: JSON ilegível (${errMsg(e)})`);
      continue;
    }
    if (!isPlainObject(pkg)) continue;
    if (rel === 'package.json') {
      rootPm = pkg.packageManager;
      if (typeof rootPm !== 'string' || !pinned.test(rootPm)) {
        problems.push(
          `package.json: packageManager ${JSON.stringify(rootPm ?? null)} (esperado "pnpm@${version}")`,
        );
      }
    } else if (Object.hasOwn(pkg, 'packageManager') && pkg.packageManager !== rootPm) {
      problems.push(
        `${rel}: packageManager ${JSON.stringify(pkg.packageManager)} diferente do da raiz`,
      );
    }
    if (!Object.hasOwn(pkg, 'devEngines')) continue;
    if (!isPlainObject(pkg.devEngines)) {
      problems.push(`${rel}: devEngines não é objeto`);
      continue;
    }
    for (const [kind, raw] of Object.entries(pkg.devEngines)) {
      for (const spec of Array.isArray(raw) ? raw : [raw]) {
        if (!isPlainObject(spec)) {
          problems.push(`${rel}: devEngines.${kind} não é objeto`);
          continue;
        }
        if (spec.onFail === 'download') {
          problems.push(
            `${rel}: devEngines.${kind}.onFail "download" (baixaria e rodaria outro binário)`,
          );
        }
        if (kind !== 'packageManager') continue;
        if (spec.name !== 'pnpm' || spec.version !== version) {
          problems.push(
            `${rel}: devEngines.packageManager ${JSON.stringify({ name: spec.name, version: spec.version })} (esperado pnpm ${version})`,
          );
        }
        if (spec.onFail !== undefined && spec.onFail !== 'error') {
          problems.push(
            `${rel}: devEngines.packageManager.onFail ${JSON.stringify(spec.onFail)} (só "error")`,
          );
        }
      }
    }
  }
  for (const doc of lockDocs ?? []) {
    const pmDeps = doc.importers?.['.']?.packageManagerDependencies;
    if (!isPlainObject(pmDeps)) continue;
    for (const [name, info] of Object.entries(pmDeps)) {
      const v = isPlainObject(info) ? info.version : info;
      if (name !== 'pnpm' || v !== version) {
        problems.push(
          `pnpm-lock.yaml: packageManagerDependencies ${name}@${String(v)} (esperado pnpm@${version})`,
        );
      }
    }
  }
  if (problems.length) return fail(id, problems.join('; '));
  return pass(id, `pnpm@${version} (runbook §1) no packageManager, sem download por devEngines`);
}

/**
 * Version of pnpm in the first "Ferramenta | Versão" table of the runbook (§1).
 * @param {string} runbook
 */
function runbookPnpmVersion(runbook) {
  const table = findTable(runbook, ['ferramenta', 'versão']);
  const rows = table ? table.rows.filter((r) => r.ferramenta === 'pnpm') : [];
  if (rows.length !== 1 || !EXACT_VERSION.test(rows[0]['versão'])) return null;
  return rows[0]['versão'];
}

/** @param {string} spec */
function isExoticSpecifier(spec) {
  if (
    /^(git\+|git:|github:|gitlab:|bitbucket:|https?:|file:|link:|portal:|workspace:)/i.test(spec)
  ) {
    return true;
  }
  // GitHub shorthand "user/repo" (an unscoped name never contains "/").
  return /^[^@][^:]*\//.test(spec);
}

/**
 * Lockfile package key "name@version" (name may be scoped).
 * @param {string} key
 */
function splitPackageKey(key) {
  const at = key.indexOf('@', key.startsWith('@') ? 1 : 0);
  if (at <= 0) return { name: key, version: '' };
  return { name: key.slice(0, at), version: key.slice(at + 1) };
}

/** @param {string} v "1.2.3(peer@4.5.6(x@1.0.0))" -> "1.2.3" */
function stripPeerSuffix(v) {
  const p = v.indexOf('(');
  return p === -1 ? v : v.slice(0, p);
}

/**
 * Direct dependencies of every importer of one lockfile document.
 * @param {Record<string, any>} doc
 * @param {boolean} includePackageManager
 * @returns {[string, [string, string, string][]][]}
 */
function importerDeps(doc, includePackageManager) {
  const importers = doc.importers;
  if (!isPlainObject(importers)) return [];
  const kinds = includePackageManager
    ? [...LOCK_DIRECT_KINDS, 'packageManagerDependencies']
    : LOCK_DIRECT_KINDS;
  /** @type {[string, [string, string, string][]][]} */
  const out = [];
  for (const [importer, data] of Object.entries(importers)) {
    /** @type {[string, string, string][]} */
    const deps = [];
    if (isPlainObject(data)) {
      for (const kind of kinds) {
        const map = data[kind];
        if (!isPlainObject(map)) continue;
        for (const [name, info] of Object.entries(map)) {
          if (isPlainObject(info))
            deps.push([name, String(info.specifier ?? ''), String(info.version ?? '')]);
          else deps.push([name, String(info ?? ''), String(info ?? '')]);
        }
      }
    }
    out.push([importer, deps]);
  }
  return out;
}

// ================================================================================================
// SR-146: internal packages only through workspace:
// ================================================================================================

/**
 * @param {string} root
 * @param {Record<string, any>} ws
 * @param {Record<string, any>[] | null} lockDocs
 * @param {(id: string, msg: string) => void} pass
 * @param {(id: string, msg: string) => void} fail
 */
function checkInternalDeps(root, ws, lockDocs, pass, fail) {
  const id = 'SR-146 package.json';
  /** @type {string[]} */
  const problems = [];
  const catalogs = collectCatalogs(ws);

  // Catalog entries that point an internal name anywhere but the workspace.
  for (const [catName, cat] of Object.entries(catalogs)) {
    for (const [name, spec] of Object.entries(cat)) {
      if (refersToInternal(name, spec) && !String(spec).startsWith('workspace:')) {
        problems.push(`pnpm-workspace.yaml catálogo "${catName}": ${name} = "${spec}"`);
      }
    }
  }
  // pnpm-workspace.yaml overrides (pnpm 12 location) aimed at internal names.
  if (isPlainObject(ws.overrides)) {
    for (const [sel, spec] of Object.entries(ws.overrides)) {
      if (refersToInternal(sel, spec) && !String(spec).startsWith('workspace:')) {
        problems.push(`pnpm-workspace.yaml overrides: ${sel} = "${spec}"`);
      }
    }
  }

  const manifests = workspaceManifests(root, ws);
  for (const rel of manifests) {
    /** @type {any} */
    let pkg;
    try {
      pkg = JSON.parse(readFileSync(path.join(root, rel), 'utf8'));
    } catch (e) {
      problems.push(`${rel}: JSON inválido (${errMsg(e)})`);
      continue;
    }
    const fields = [
      ...DEP_FIELDS.map((f) => [f, pkg?.[f]]),
      ['overrides', pkg?.overrides],
      ['resolutions', pkg?.resolutions],
      ['pnpm.overrides', pkg?.pnpm?.overrides],
    ];
    for (const [field, map] of fields) {
      if (!isPlainObject(map)) continue;
      for (const [name, rawSpec] of Object.entries(map)) {
        const spec = String(rawSpec);
        if (!refersToInternal(name, spec)) continue;
        const resolved = resolveCatalog(spec, catalogs, name);
        if (resolved === undefined) {
          problems.push(`${rel} ${field}: ${name} = "${spec}" (catálogo sem a entrada)`);
        } else if (!resolved.startsWith('workspace:')) {
          problems.push(`${rel} ${field}: ${name} = "${spec}"`);
        }
      }
    }
  }
  if (problems.length)
    fail(id, `dependência interna fora do protocolo workspace: ${problems.join('; ')}`);
  else pass(id, `${manifests.length} package.json; toda dependência @escritorio/* usa workspace:`);

  // Cross-check: in the lockfile every internal importer dependency must resolve to a local link.
  if (!lockDocs) return;
  const lockId = 'SR-146 lockfile';
  /** @type {string[]} */
  const lockProblems = [];
  for (const doc of lockDocs) {
    for (const [importer, deps] of importerDeps(doc, true)) {
      for (const [name, , version] of deps) {
        if (name.startsWith(INTERNAL_SCOPE) && !version.startsWith('link:')) {
          lockProblems.push(`${importer}: ${name} -> "${version}"`);
        }
      }
    }
  }
  if (lockProblems.length)
    fail(lockId, `@escritorio/* resolvido fora do workspace: ${lockProblems.join('; ')}`);
  else pass(lockId, 'toda dependência @escritorio/* dos importers resolve para link: local');
}

/**
 * A dependency entry is "internal" when its name or its alias target is in the @escritorio scope.
 * @param {string} name
 * @param {unknown} spec
 */
function refersToInternal(name, spec) {
  return name.includes(INTERNAL_SCOPE) || String(spec ?? '').includes(INTERNAL_SCOPE);
}

/**
 * @param {Record<string, any>} ws
 * @returns {Record<string, Record<string, unknown>>}
 */
function collectCatalogs(ws) {
  /** @type {Record<string, Record<string, unknown>>} */
  const out = {};
  if (isPlainObject(ws.catalogs)) {
    for (const [name, cat] of Object.entries(ws.catalogs)) if (isPlainObject(cat)) out[name] = cat;
  }
  if (isPlainObject(ws.catalog)) out.default = { ...(out.default ?? {}), ...ws.catalog };
  return out;
}

/**
 * "catalog:" / "catalog:<name>" -> the catalog value; other specs are returned unchanged.
 * @param {string} spec
 * @param {Record<string, Record<string, unknown>>} catalogs
 * @param {string} depName
 * @returns {string | undefined}
 */
function resolveCatalog(spec, catalogs, depName) {
  if (!spec.startsWith('catalog:')) return spec;
  const catName = spec.slice('catalog:'.length).trim() || 'default';
  const cat = catalogs[catName];
  if (!cat || !Object.hasOwn(cat, depName)) return undefined;
  return String(cat[depName]);
}

/**
 * Root package.json + every package.json matched by the workspace globs, plus apps/* and packages/*
 * even if a glob is removed. tests/fixtures, node_modules and build folders are never scanned.
 * @param {string} root
 * @param {Record<string, any>} ws
 */
function workspaceManifests(root, ws) {
  const globs = Array.isArray(ws.packages) ? ws.packages.filter((p) => typeof p === 'string') : [];
  const dirs = new Set(['.']);
  for (const glob of [...globs, 'apps/*', 'packages/*']) {
    for (const dir of expandGlob(root, glob)) dirs.add(dir);
  }
  return [...dirs]
    .filter((d) => !IGNORED_PATHS.some((ign) => d === ign || d.startsWith(`${ign}/`)))
    .map((d) => (d === '.' ? 'package.json' : `${d}/package.json`))
    .filter((rel) => existsSync(path.join(root, rel)))
    .sort();
}

/**
 * Supports the glob forms used by pnpm workspaces here: exact paths and "*" / "**" segments.
 * @param {string} root
 * @param {string} glob
 * @returns {string[]}
 */
function expandGlob(root, glob) {
  if (glob.startsWith('!')) return [];
  const segs = glob.replace(/^\.\//, '').replace(/\/+$/, '').split('/');
  /** @type {string[]} */
  let current = ['.'];
  for (const seg of segs) {
    /** @type {string[]} */
    const next = [];
    for (const base of current) {
      if (seg === '**') {
        next.push(base, ...walkDirs(root, base));
      } else if (/[*?]/.test(seg)) {
        for (const child of listDirs(root, base)) {
          if (segmentMatches(seg, child)) next.push(join(base, child));
        }
      } else if (isDir(path.join(root, base, seg))) next.push(join(base, seg));
    }
    current = next;
  }
  return current;
}

/** @param {string} a @param {string} b */
const join = (a, b) => (a === '.' ? b : `${a}/${b}`);

/** @param {string} p */
function isDir(p) {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** @param {string} root @param {string} base */
function listDirs(root, base) {
  try {
    return readdirSync(path.join(root, base), { withFileTypes: true })
      .filter((d) => d.isDirectory() && !IGNORED_DIRS.has(d.name) && !d.name.startsWith('.'))
      .map((d) => d.name);
  } catch {
    return [];
  }
}

/** @param {string} root @param {string} base @returns {string[]} */
function walkDirs(root, base) {
  return listDirs(root, base).flatMap((child) => {
    const rel = join(base, child);
    return [rel, ...walkDirs(root, rel)];
  });
}

// ================================================================================================
// SR-147: one ficha per direct external dependency
// ================================================================================================

/**
 * @param {string} root
 * @param {Record<string, any>[]} lockDocs
 * @param {(id: string, msg: string) => void} pass
 * @param {(id: string, msg: string) => void} fail
 */
function checkFichas(root, lockDocs, pass, fail) {
  const id = 'SR-147 fichas';
  const direct = new Set();
  for (const doc of lockDocs) {
    // packageManagerDependencies (pnpm itself) is pinned by "packageManager" and is not a project
    // dependency, so it does not need a ficha.
    for (const [, deps] of importerDeps(doc, false)) {
      for (const [name] of deps) if (!name.startsWith(INTERNAL_SCOPE)) direct.add(name);
    }
  }
  const file = path.join(root, 'docs/infra/dependencias.md');
  if (!existsSync(file)) {
    return fail(
      id,
      `docs/infra/dependencias.md ausente; ${direct.size} dependência(s) direta(s) sem ficha`,
    );
  }
  const titles = new Set(
    [...readFileSync(file, 'utf8').matchAll(/^## `([^`\s]+)`\s*$/gm)].map((m) => m[1]),
  );
  const missing = [...direct].filter((n) => !titles.has(n)).sort();
  if (missing.length)
    return fail(id, `${missing.length} dependência(s) direta(s) sem ficha: ${missing.join(', ')}`);
  return pass(
    id,
    `${direct.size} dependências diretas externas, todas com ficha em docs/infra/dependencias.md`,
  );
}

// ================================================================================================
// --effective: what the installed pnpm really applies (read-only `pnpm config list --json`)
// ================================================================================================

// Registries that pnpm 12.11 configures by default (jsr scope and the "gh" prefix). Only the official one
// may serve the default scope "@".
const DEFAULT_REGISTRIES = new Set([
  OFFICIAL_REGISTRY,
  'https://npm.jsr.io/',
  'https://npm.pkg.github.com/',
]);
// Effective keys compared between the root and every workspace package directory (a nested
// pnpm-workspace.yaml, a link or anything else that changes them per directory shows up here).
const EFFECTIVE_KEYS = [...POLICY_KEYS, 'audit', '@jsr:registry'];

/**
 * @param {string} root
 * @param {Record<string, string | undefined>} env
 * @param {CheckResult[]} staticResults
 * @returns {CheckResult[]}
 */
function checkEffective(root, env, staticResults) {
  const id = 'SR-145 política efetiva (pnpm config list)';
  const result = (/** @type {boolean} */ ok, /** @type {string} */ message) => [
    { id, ok, message },
  ];
  if (staticResults.some((r) => !r.ok)) {
    return result(
      false,
      'não executada: há checagem estática em FAIL (o pnpm não roda sobre configuração reprovada)',
    );
  }
  const version = runbookPnpmVersion(
    readFileSync(path.join(root, 'docs/infra/runbook.md'), 'utf8'),
  );
  const ws = /** @type {Record<string, any>} */ (
    parseYaml(readFileSync(path.join(root, 'pnpm-workspace.yaml'), 'utf8'))
  );
  const got = runPnpm(['--version'], root, env);
  if (got.error) return result(false, `pnpm não executou: ${got.error}`);
  if (got.stdout.trim() !== version) {
    return result(false, `pnpm ${got.stdout.trim()} instalado; o runbook §1 fixa ${version}`);
  }
  const dirs = [
    '.',
    ...workspaceManifests(root, ws)
      .map((m) => path.posix.dirname(m))
      .filter((d) => d !== '.'),
  ];
  /** @type {string[]} */
  const problems = [];
  /** @type {string | null} */
  let rootSnapshot = null;
  for (const dir of dirs) {
    const r = runPnpm(['config', 'list', '--json'], path.join(root, dir), env);
    /** @type {any} */
    let cfg;
    try {
      if (r.error) throw new Error(r.error);
      cfg = JSON.parse(r.stdout);
      if (!isPlainObject(cfg)) throw new Error('saída não é um objeto JSON');
    } catch (e) {
      problems.push(`${dir}: config list ilegível (${errMsg(e)})`);
      continue;
    }
    const snapshot = stableJson(
      Object.fromEntries(
        EFFECTIVE_KEYS.filter((k) => Object.hasOwn(cfg, k)).map((k) => [k, cfg[k]]),
      ),
    );
    if (dir === '.') {
      rootSnapshot = snapshot;
      problems.push(...effectiveProblems(cfg, ws));
    } else if (rootSnapshot !== null && snapshot !== rootSnapshot) {
      problems.push(...effectiveProblems(cfg, ws).map((p) => `${dir}: ${p}`));
      problems.push(`${dir}: configuração efetiva diferente da raiz`);
    }
  }
  if (problems.length) return result(false, problems.join('; '));
  return result(
    true,
    `pnpm ${version}: raiz e ${dirs.length - 1} pacote(s) com a política efetiva do runbook §8`,
  );
}

/**
 * @param {Record<string, any>} cfg `pnpm config list --json`
 * @param {Record<string, any>} ws the statically checked root pnpm-workspace.yaml
 * @returns {string[]}
 */
function effectiveProblems(cfg, ws) {
  /** @type {string[]} */
  const p = [];
  /** @param {string} k @param {(v: any) => boolean} ok @param {string} expected */
  const want = (k, ok, expected) => {
    if (!ok(cfg[k])) p.push(`${k}=${JSON.stringify(cfg[k] ?? null)} (esperado ${expected})`);
  };
  want('strictDepBuilds', (v) => v === true, 'true');
  want('dangerouslyAllowAllBuilds', (v) => v === undefined || v === false, 'ausente/false');
  want(
    'minimumReleaseAge',
    (v) => Number.isInteger(v) && v >= MIN_RELEASE_AGE,
    `>= ${MIN_RELEASE_AGE}`,
  );
  want('minimumReleaseAgeIgnoreMissingTime', (v) => v === false, 'false');
  want('minimumReleaseAgeStrict', (v) => v === undefined || v === true, 'ausente/true');
  want('trustPolicy', (v) => v === 'no-downgrade', 'no-downgrade');
  want('trustPolicyIgnoreAfter', (v) => v === undefined, 'ausente');
  want('trustLockfile', (v) => v === false, 'false');
  want('blockExoticSubdeps', (v) => v === true, 'true');
  want('verifyDepsBeforeRun', (v) => VERIFY_DEPS_VALUES.includes(v), "'warn', 'error' ou false");
  want('skills', (v) => stableJson(v) === stableJson({ dirs: [] }), '{dirs: []}');
  want('registry', (v) => isOfficialRegistry(v), OFFICIAL_REGISTRY);
  const regs = isPlainObject(cfg.registries) ? cfg.registries : {};
  for (const [url, spec] of Object.entries(regs)) {
    const scopes = isPlainObject(spec) && Array.isArray(spec.scopes) ? spec.scopes : [];
    if (!DEFAULT_REGISTRIES.has(url)) p.push(`registries: ${url} (só os registros padrão do pnpm)`);
    else if (url !== OFFICIAL_REGISTRY && scopes.includes('@'))
      p.push(`registries: ${url} serve o escopo "@"`);
  }
  for (const k of Object.keys(cfg)) {
    if (/^@.+:registry$/.test(k) && !(k === '@jsr:registry' && cfg[k] === 'https://npm.jsr.io/')) {
      p.push(`${k}=${JSON.stringify(cfg[k])} (registro por escopo)`);
    }
  }
  // Mechanisms must come only from the reviewed YAML (not from global config or the environment).
  /** @type {[string, string][]} */
  const mech = [
    ['permissions', 'permissions'],
    ['overrides', 'overrides'],
    ['audit', 'auditConfig'],
    ['packageExtensions', 'packageExtensions'],
    ['patchedDependencies', 'patchedDependencies'],
    ['pnpmfile', 'pnpmfile'],
    ['globalPnpmfile', 'globalPnpmfile'],
  ];
  for (const [k, yamlKey] of mech) {
    if (Object.hasOwn(cfg, k) && !Object.hasOwn(ws, yamlKey))
      p.push(`${k} ativo sem estar no pnpm-workspace.yaml`);
  }
  return p;
}

/**
 * Runs the installed pnpm read-only, without a visible window. `npm_execpath` (set by pnpm for scripts)
 * is preferred; on Windows a pnpm.cmd shim needs a shell (the arguments are constants of this script).
 * @param {string[]} args
 * @param {string} cwd
 * @param {Record<string, string | undefined>} env
 * @returns {{ stdout: string, error?: string }}
 */
function runPnpm(args, cwd, env) {
  const exec = env.npm_execpath ?? '';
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
      env: /** @type {NodeJS.ProcessEnv} */ (env),
      encoding: 'utf8',
      windowsHide: true,
      timeout: 60_000,
      shell,
    });
    if (r.error && /** @type {NodeJS.ErrnoException} */ (r.error).code === 'ENOENT') continue;
    if (r.error) return { stdout: '', error: errMsg(r.error) };
    if (r.status !== 0)
      return { stdout: '', error: `saiu com ${r.status}: ${truncate(String(r.stderr).trim())}` };
    return { stdout: String(r.stdout) };
  }
  return { stdout: '', error: 'pnpm não encontrado no PATH' };
}

/** JSON with object keys sorted (stable comparison). @param {unknown} v @returns {string} */
function stableJson(v) {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (isPlainObject(v)) {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson(v[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

// ================================================================================================
// Helpers
// ================================================================================================

/** @param {unknown} v @returns {v is Record<string, any>} */
function isPlainObject(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** @param {unknown} e */
function errMsg(e) {
  return e instanceof Error ? e.message : String(e);
}

/** @param {string} s */
function truncate(s, max = 120) {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

/** @param {string} value */
function normalizeDecision(value) {
  const v = value.trim().toLowerCase();
  if (/^(negado|negada)\b/.test(v)) return false;
  if (/^(aprovado|aprovada|permitido|permitida)\b/.test(v)) return true;
  return null;
}

/**
 * Text of a "### <number> ..." section until the next heading of level 1-3.
 * @param {string} md
 * @param {string} number
 */
function markdownSection(md, number) {
  const lines = md.split(/\r?\n/);
  const start = lines.findIndex((l) => l.startsWith(`### ${number} `) || l === `### ${number}`);
  if (start === -1) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^#{1,3} /.test(lines[i])) {
      end = i;
      break;
    }
  }
  return lines.slice(start + 1, end).join('\n');
}

/**
 * First markdown table whose header contains every wanted column (case-insensitive).
 * Rows are returned as objects keyed by the lower-cased header, backticks removed.
 * @param {string} text
 * @param {string[]} wanted
 */
function findTable(text, wanted) {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length - 1; i++) {
    if (!lines[i].trim().startsWith('|') || !/^\s*\|[\s|:-]+\|\s*$/.test(lines[i + 1])) continue;
    const header = splitRow(lines[i]).map((h) => h.toLowerCase());
    if (!wanted.every((w) => header.includes(w))) continue;
    /** @type {Record<string, string>[]} */
    const rows = [];
    for (let j = i + 2; j < lines.length && lines[j].trim().startsWith('|'); j++) {
      const cells = splitRow(lines[j]);
      /** @type {Record<string, string>} */
      const row = {};
      header.forEach((h, k) => {
        row[h] = cells[k] ?? '';
      });
      rows.push(row);
    }
    return { header, rows };
  }
  return null;
}

/** @param {string} line */
function splitRow(line) {
  const inner = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return inner.split(/(?<!\\)\|/).map((c) => c.replace(/`/g, '').trim());
}

// ================================================================================================
// CLI
// ================================================================================================

/** @param {string[]} argv */
function parseArgs(argv) {
  let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  let effective = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--') {
      continue; // `pnpm run verify:supply-chain -- --effective` passes the separator through
    } else if (argv[i] === '--effective') {
      effective = true;
    } else if (argv[i] === '--root') {
      const value = argv[++i];
      if (!value) throw new Error('--root exige um diretório');
      root = path.resolve(value);
    } else if (argv[i].startsWith('--root=')) {
      root = path.resolve(argv[i].slice('--root='.length));
    } else {
      throw new Error(`argumento desconhecido: ${argv[i]}`);
    }
  }
  if (!isDir(root)) throw new Error(`--root não é um diretório: ${root}`);
  return { root, effective };
}

function main() {
  let root;
  let effective;
  try {
    ({ root, effective } = parseArgs(process.argv.slice(2)));
  } catch (e) {
    console.log(`FAIL argumentos — ${errMsg(e)}`);
    console.log('Uso: node scripts/verify-supply-chain.mjs [--root <dir>] [--effective]');
    process.exitCode = 1;
    return;
  }
  /** @type {CheckResult[]} */
  let results;
  try {
    results = runChecks({ root, env: process.env, effective });
  } catch (e) {
    console.log(`FAIL execução — erro inesperado: ${errMsg(e)}`);
    process.exitCode = 1;
    return;
  }
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.id} — ${r.message}`);
  const failed = results.filter((r) => !r.ok).length;
  console.log(
    failed === 0
      ? `verify:supply-chain: ${results.length} checagens, todas PASS (raiz: ${root})`
      : `verify:supply-chain: ${failed} de ${results.length} checagens FAIL (raiz: ${root})`,
  );
  process.exitCode = failed === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
  main();

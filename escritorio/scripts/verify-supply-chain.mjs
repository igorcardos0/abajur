#!/usr/bin/env node
// Supply-chain policy gate (docs/seguranca/threat-model.md SR-145, SR-146, SR-147; SC-02..SC-06, SC-17).
// It only READS files: pnpm-workspace.yaml, pnpm-lock.yaml, the workspace package.json files,
// docs/infra/runbook.md (§8.2 and §8.3) and docs/infra/dependencias.md. It never redefines the policy:
// it fails (exit 1) when the policy is weakened. Every check prints one line: PASS or FAIL + reason.
//
// Usage: node scripts/verify-supply-chain.mjs [--root <dir>]
// Documentation: docs/infra/runbook.md §8.6.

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

// Settings whose value is part of the policy. Used to detect alternative spellings and env overrides.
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
  'skills',
  'pnpmfile',
  'globalPnpmfile',
  'packageExtensions',
  'patchedDependencies',
  'configDependencies',
];

// Settings that run code or change dependency resolution outside the reviewed YAML values. Each one present
// in pnpm-workspace.yaml needs a PM-NN row in runbook §8.2 (table "ID | Mecanismo | Justificativa").
const MECHANISM_KEYS = [
  'pnpmfile',
  'globalPnpmfile',
  'packageExtensions',
  'patchedDependencies',
  'configDependencies',
];

// pnpmfile files that pnpm loads from the project root by default (code executed on install).
const PNPMFILE_NAMES = ['.pnpmfile.cjs', '.pnpmfile.mjs', '.pnpmfile.js', 'pnpmfile.cjs', 'pnpmfile.mjs', 'pnpmfile.js'];

/** @param {string} key */
const normalizeKey = (key) => key.toLowerCase().replace(/[-_.]/g, '');

/**
 * @typedef {{ id: string, ok: boolean, message: string }} CheckResult
 */

/**
 * Runs every check against the files under `root`.
 * @param {{ root: string, env?: Record<string, string | undefined> }} options
 * @returns {CheckResult[]}
 */
export function runChecks({ root, env = {} }) {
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
  checkManifestPnpmFields(root, ws, pass, fail);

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

  // SC-17: no dependency-provided agent skills linked into .claude/skills.
  const skills = ws.skills;
  if (isPlainObject(skills) && Array.isArray(skills.dirs) && skills.dirs.length === 0) {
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
      if (typeof value !== 'boolean') {
        problems.push(`${name}: valor ${JSON.stringify(value)} (esperado true/false)`);
        continue;
      }
      const rows = table.rows.filter((r) => r.pacote === name);
      if (rows.length !== 1) {
        problems.push(
          `${name}: ${rows.length === 0 ? 'sem linha' : 'linhas duplicadas'} no runbook §8.3`,
        );
        continue;
      }
      const decision = normalizeDecision(rows[0]['decisão']);
      if (decision === null) {
        problems.push(`${name}: decisão "${rows[0]['decisão']}" (use "aprovado" ou "negado")`);
      } else if (decision !== value) {
        problems.push(`${name}: YAML ${value} mas runbook diz "${rows[0]['decisão']}"`);
      }
      if (rows[0].justificativa.trim().length < 10) problems.push(`${name}: sem justificativa`);
    }
    if (problems.length) return fail(id, problems.join('; '));
    return pass(id, `${Object.keys(ab).length} entrada(s), todas justificadas no runbook §8.3`);
  })();

  checkExceptions(ws, wsRaw, sec82, 'trustPolicyExclude', 'TP', pass, fail);
  checkExceptions(ws, wsRaw, sec82, 'minimumReleaseAgeExclude', 'MRA', pass, fail);
  checkMechanisms(ws, wsRaw, sec82, pass, fail);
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
  };
  const policy = new Set(POLICY_KEYS.map(normalizeKey));
  /** @type {string[]} */
  const bad = [];
  for (const [name, value] of Object.entries(env)) {
    const m = /^(npm|pnpm)_config_(.+)$/i.exec(name);
    if (!m) continue;
    const key = normalizeKey(m[2]);
    if (!policy.has(key) && !key.startsWith('skills') && !key.startsWith('allowbuilds')) continue;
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
    return fail(id, `${found.join(', ')} na raiz: código que o pnpm executa na instalação (proibido)`);
  }
  return pass(id, 'nenhum pnpmfile na raiz');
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
    return pass(id, 'nenhum mecanismo (pnpmfile, packageExtensions, patchedDependencies) declarado');
  }
  if (sec82 === null) return fail(id, 'runbook §8.2 não encontrado');
  const table = findTable(sec82, ['id', 'mecanismo', 'justificativa']);
  if (!table) return fail(id, 'tabela "ID | Mecanismo | Justificativa" ausente no §8.2');
  /** @type {string[]} */
  const problems = [];
  for (const key of present) {
    const rows = table.rows.filter((r) => r.mecanismo === key);
    if (rows.length !== 1) {
      problems.push(`${key}: ${rows.length === 0 ? 'sem linha' : 'linhas duplicadas'} no runbook §8.2`);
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
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root') {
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
  return { root };
}

function main() {
  let root;
  try {
    ({ root } = parseArgs(process.argv.slice(2)));
  } catch (e) {
    console.log(`FAIL argumentos — ${errMsg(e)}`);
    console.log('Uso: node scripts/verify-supply-chain.mjs [--root <dir>]');
    process.exitCode = 1;
    return;
  }
  /** @type {CheckResult[]} */
  let results;
  try {
    results = runChecks({ root, env: process.env });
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

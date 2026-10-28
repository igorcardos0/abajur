// Tests of scripts/verify-supply-chain.mjs (node:test, no dependencies).
// Every negative case runs the CLI with --root against a temporary copy of the policy files, so the
// real repository is never modified. Run: node --test scripts/
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { verifyScriptProblem } from './verify-supply-chain.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(REPO, 'scripts', 'verify-supply-chain.mjs');
/** @type {string[]} */
const tempDirs = [];

after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

/** Environment without npm_config_* / pnpm_config_* so copy-based cases are deterministic. */
function cleanEnv(extra = {}) {
  /** @type {Record<string, string>} */
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !/^(npm|pnpm)_config_/i.test(k)) env[k] = v;
  }
  return { ...env, ...extra };
}

/**
 * @param {string[]} args
 * @param {Record<string, string>} [env]
 */
function run(args, env = cleanEnv()) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
    env,
    windowsHide: true,
  });
  const failed = new Set(
    r.stdout
      .split(/\r?\n/)
      .map((l) => /^FAIL (.+?) — /.exec(l)?.[1])
      .filter(Boolean),
  );
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, failed };
}

/**
 * Copies only the files the script reads into a fresh temporary directory. The copy's
 * dependencias.md gets a stub title for each direct dependency that the real file still lacks, so
 * the negative cases do not depend on fichas being written in parallel (the real-repository case
 * above covers that).
 */
function makeCopy() {
  const dir = rawCopy();
  const file = path.join(dir, 'docs/infra/dependencias.md');
  if (!existsSync(file)) writeFileSync(file, '# Fichas (cópia de teste)\n');
  const r = run(['--root', dir]);
  const missing = /^FAIL SR-147 fichas — \d+ dependência\(s\) direta\(s\) sem ficha: (.+)$/m.exec(
    r.stdout,
  );
  if (missing) {
    const stubs = missing[1]
      .split(', ')
      .map((n) => `\n## \`${n}\`\n\nficha sintética do teste\n`)
      .join('');
    writeFileSync(file, readFileSync(file, 'utf8') + stubs);
  }
  return dir;
}

/** @type {Set<string> | undefined} */
let baseline;
/** Failures of an unmutated copy: expected to be none, but a repo-wide issue must not mask a case. */
function baselineFails() {
  baseline ??= run(['--root', makeCopy()]).failed;
  return baseline;
}

function rawCopy() {
  const dir = mkdtempSync(path.join(tmpdir(), 'escritorio-supply-chain-'));
  tempDirs.push(dir);
  /** @param {string} rel */
  const copy = (rel) => {
    const src = path.join(REPO, rel);
    if (!existsSync(src)) return;
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    copyFileSync(src, path.join(dir, rel));
  };
  for (const rel of [
    'package.json',
    'pnpm-workspace.yaml',
    'pnpm-lock.yaml',
    'docs/infra/runbook.md',
    'docs/infra/dependencias.md',
  ]) {
    copy(rel);
  }
  for (const group of ['apps', 'packages', 'tests']) {
    const base = path.join(REPO, group);
    if (!existsSync(base)) continue;
    for (const d of readdirSync(base, { withFileTypes: true })) {
      if (d.isDirectory() && d.name !== 'node_modules') copy(`${group}/${d.name}/package.json`);
    }
  }
  return dir;
}

/**
 * Replaces the first match in a copied file and fails the test if nothing matched (a mutation that
 * silently does nothing would make a negative test pass for the wrong reason).
 * @param {string} dir
 * @param {string} rel
 * @param {RegExp} re
 * @param {string} replacement
 */
function mutate(dir, rel, re, replacement) {
  const file = path.join(dir, rel);
  const before = readFileSync(file, 'utf8');
  const afterText = before.replace(re, replacement);
  assert.notEqual(afterText, before, `mutação sem efeito em ${rel}: ${re}`);
  writeFileSync(file, afterText);
}

/**
 * @param {string} dir
 * @param {string} rel
 * @param {(pkg: any) => void} fn
 */
function editJson(dir, rel, fn) {
  const file = path.join(dir, rel);
  const pkg = JSON.parse(readFileSync(file, 'utf8'));
  fn(pkg);
  writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);
}

/**
 * Asserts exit 1 and that exactly the expected checks fail on top of the unmutated copy's failures,
 * each of them caused by the mutation (not already failing before it).
 * @param {ReturnType<typeof run>} r
 * @param {string[]} expected
 */
function assertFails(r, expected) {
  const base = baselineFails();
  for (const id of expected) assert.ok(!base.has(id), `"${id}" já falhava antes da mutação`);
  assert.equal(r.code, 1, r.stdout);
  assert.deepEqual([...r.failed].sort(), [...new Set([...base, ...expected])].sort(), r.stdout);
}

describe('repositório atual', () => {
  test('passa (exit 0) com o ambiente atual', () => {
    const r = run([], process.env);
    assert.equal(r.code, 0, r.stdout);
    assert.equal(r.failed.size, 0, r.stdout);
    assert.match(r.stdout, /todas PASS/);
  });

  test('a cópia temporária passa (base dos casos negativos)', () => {
    const r = run(['--root', makeCopy()]);
    assert.equal(r.code, 0, r.stdout);
  });
});

describe('aceite: política enfraquecida (SR-145)', () => {
  test('minimumReleaseAge 1440 falha', () => {
    const dir = makeCopy();
    mutate(dir, 'pnpm-workspace.yaml', /^minimumReleaseAge: \d+$/m, 'minimumReleaseAge: 1440');
    const r = run(['--root', dir]);
    assertFails(r, ['SR-145 minimumReleaseAge']);
    assert.match(r.stdout, /FAIL SR-145 minimumReleaseAge — valor 1440; esperado inteiro >= 4320/);
  });

  test('trustPolicy off falha', () => {
    const dir = makeCopy();
    mutate(dir, 'pnpm-workspace.yaml', /^trustPolicy: .*$/m, 'trustPolicy: off');
    assertFails(run(['--root', dir]), ['SR-145 trustPolicy']);
  });

  test('dangerouslyAllowAllBuilds: true falha (teste negativo do SR-145)', () => {
    const dir = makeCopy();
    mutate(
      dir,
      'pnpm-workspace.yaml',
      /^strictDepBuilds: true$/m,
      'strictDepBuilds: true\ndangerouslyAllowAllBuilds: true',
    );
    assertFails(run(['--root', dir]), ['SR-145 dangerouslyAllowAllBuilds']);
  });

  test('valores frouxos nas demais chaves falham', () => {
    const dir = makeCopy();
    mutate(dir, 'pnpm-workspace.yaml', /^strictDepBuilds: true$/m, 'strictDepBuilds: false');
    mutate(dir, 'pnpm-workspace.yaml', /^trustLockfile: false$/m, 'trustLockfile: true');
    mutate(dir, 'pnpm-workspace.yaml', /^blockExoticSubdeps: true$/m, 'blockExoticSubdeps: false');
    mutate(
      dir,
      'pnpm-workspace.yaml',
      /^minimumReleaseAgeIgnoreMissingTime: false$/m,
      'minimumReleaseAgeIgnoreMissingTime: true\nminimumReleaseAgeStrict: false\ntrustPolicyIgnoreAfter: 1',
    );
    assertFails(run(['--root', dir]), [
      'SR-145 strictDepBuilds',
      'SR-145 trustLockfile',
      'SR-145 blockExoticSubdeps',
      'SR-145 minimumReleaseAgeIgnoreMissingTime',
      'SR-145 minimumReleaseAgeStrict',
      'SR-145 trustPolicyIgnoreAfter',
    ]);
  });

  test('minimumReleaseAge como string ou com zero à esquerda falha (sem ambiguidade de tipo)', () => {
    const dir = makeCopy();
    mutate(dir, 'pnpm-workspace.yaml', /^minimumReleaseAge: \d+$/m, "minimumReleaseAge: '4320'");
    assertFails(run(['--root', dir]), ['SR-145 minimumReleaseAge']);
    const dir2 = makeCopy();
    mutate(dir2, 'pnpm-workspace.yaml', /^minimumReleaseAge: \d+$/m, 'minimumReleaseAge: 04320');
    assertFails(run(['--root', dir2]), ['SR-145 minimumReleaseAge']);
  });

  test('chave ausente falha (o padrão do pnpm não conta)', () => {
    const dir = makeCopy();
    mutate(dir, 'pnpm-workspace.yaml', /^trustLockfile: false\n/m, '');
    assertFails(run(['--root', dir]), ['SR-145 trustLockfile']);
  });

  test('skills.dirs com entrada falha (SC-17)', () => {
    const dir = makeCopy();
    mutate(dir, 'pnpm-workspace.yaml', /^ {2}dirs: \[\]$/m, '  dirs: [.claude/skills]');
    assertFails(run(['--root', dir]), ['SR-145/SC-17 skills.dirs']);
  });

  test('grafia alternativa e chave de merge falham', () => {
    const dir = makeCopy();
    mutate(
      dir,
      'pnpm-workspace.yaml',
      /^saveExact: true$/m,
      'saveExact: true\ndangerously-allow-all-builds: true',
    );
    assertFails(run(['--root', dir]), ['SR-145 grafia das chaves']);
    const dir2 = makeCopy();
    mutate(
      dir2,
      'pnpm-workspace.yaml',
      /^saveExact: true$/m,
      'saveExact: true\n<<: {dangerouslyAllowAllBuilds: true}',
    );
    const r = run(['--root', dir2]);
    assert.equal(r.code, 1);
    assert.ok(r.failed.has('SR-145 pnpm-workspace.yaml'), r.stdout);
    assert.match(r.stdout, /merge "<<" não suportada/);
  });

  test('chave duplicada falha', () => {
    const dir = makeCopy();
    mutate(
      dir,
      'pnpm-workspace.yaml',
      /^saveExact: true$/m,
      'saveExact: true\ntrustLockfile: true',
    );
    const r = run(['--root', dir]);
    assert.equal(r.code, 1);
    assert.match(r.stdout, /FAIL SR-145 pnpm-workspace.yaml — .*chave duplicada "trustLockfile"/);
  });

  test('allowBuilds sem linha no runbook §8.3 ou com decisão divergente falha', () => {
    const dir = makeCopy();
    mutate(dir, 'pnpm-workspace.yaml', /^allowBuilds:$/m, 'allowBuilds:\n  esbuild: true');
    const r = run(['--root', dir]);
    assertFails(r, ['SR-145 allowBuilds']);
    assert.match(r.stdout, /esbuild: sem linha no runbook §8\.3/);
    const dir2 = makeCopy();
    mutate(dir2, 'pnpm-workspace.yaml', /^ {2}unrs-resolver: false$/m, '  unrs-resolver: true');
    assert.match(run(['--root', dir2]).stdout, /unrs-resolver: YAML true mas runbook diz "negado"/);
  });

  test('trustPolicyExclude por faixa ou sem ID TP-NN falha', () => {
    const dir = makeCopy();
    mutate(
      dir,
      'pnpm-workspace.yaml',
      /^trustPolicyExclude:$/m,
      "trustPolicyExclude:\n  - 'semver@^6'\n  - 'left-pad@1.3.0'",
    );
    const r = run(['--root', dir]);
    assertFails(r, ['SR-145 trustPolicyExclude']);
    assert.match(r.stdout, /"semver@\^6" não é versão exata/);
    assert.match(r.stdout, /left-pad@1\.3\.0: sem linha no runbook §8\.2/);
  });

  test('minimumReleaseAgeExclude por nome falha', () => {
    const dir = makeCopy();
    mutate(
      dir,
      'pnpm-workspace.yaml',
      /^minimumReleaseAge: (\d+)$/m,
      "minimumReleaseAge: $1\nminimumReleaseAgeExclude: ['next']",
    );
    assertFails(run(['--root', dir]), ['SR-145 minimumReleaseAgeExclude']);
  });

  test('glob tests/* (inclui tests/fixtures) falha', () => {
    const dir = makeCopy();
    mutate(dir, 'pnpm-workspace.yaml', /^ {2}- 'tests\/e2e'$/m, "  - 'tests/*'");
    assertFails(run(['--root', dir]), ['SR-145 packages (globs do workspace)']);
  });

  test('variável de ambiente que sobrescreve a política falha', () => {
    const r = run(['--root', makeCopy()], cleanEnv({ pnpm_config_trust_lockfile: 'true' }));
    assertFails(r, ['SR-145 variáveis de ambiente']);
    const ok = run(['--root', makeCopy()], cleanEnv({ npm_config_store_dir: 'X:\\store' }));
    assert.deepEqual([...ok.failed].sort(), [...baselineFails()].sort(), ok.stdout);
  });

  test('SEC-047: verifyDepsBeforeRun só aceita warn, error ou false (install e ausente falham)', () => {
    const install = makeCopy();
    mutate(
      install,
      'pnpm-workspace.yaml',
      /^verifyDepsBeforeRun: warn$/m,
      'verifyDepsBeforeRun: install',
    );
    assertFails(run(['--root', install]), ['SR-145 verifyDepsBeforeRun']);
    const absent = makeCopy();
    mutate(absent, 'pnpm-workspace.yaml', /^verifyDepsBeforeRun: warn\n/m, '');
    assertFails(run(['--root', absent]), ['SR-145 verifyDepsBeforeRun']);
    for (const value of ['error', 'false']) {
      const dir = makeCopy();
      mutate(
        dir,
        'pnpm-workspace.yaml',
        /^verifyDepsBeforeRun: warn$/m,
        `verifyDepsBeforeRun: ${value}`,
      );
      const r = run(['--root', dir]);
      assert.deepEqual([...r.failed].sort(), [...baselineFails()].sort(), `${value}: ${r.stdout}`);
    }
  });

  test('SEC-047: pnpm_config_verify_deps_before_run=install no ambiente falha', () => {
    const r = run(
      ['--root', makeCopy()],
      cleanEnv({ pnpm_config_verify_deps_before_run: 'install' }),
    );
    assertFails(r, ['SR-145 variáveis de ambiente']);
    const ok = run(
      ['--root', makeCopy()],
      cleanEnv({ pnpm_config_verify_deps_before_run: 'error' }),
    );
    assert.deepEqual([...ok.failed].sort(), [...baselineFails()].sort(), ok.stdout);
  });

  test('SEC-047: verifyDepsBeforeRun no campo pnpm do package.json falha', () => {
    const dir = makeCopy();
    editJson(dir, 'apps/web/package.json', (j) => {
      j.pnpm = { verifyDepsBeforeRun: 'install' };
    });
    assertFails(run(['--root', dir]), ['SR-145 pnpm no package.json']);
  });

  test('SR-144: o script verify precisa rodar pnpm install --frozen-lockfile', () => {
    for (const verify of [
      'node scripts/verify-supply-chain.mjs --effective && pnpm run lint',
      'pnpm install && pnpm run lint',
      'pnpm install --frozen-lockfile --no-frozen-lockfile && pnpm run lint',
      'pnpm install --frozen-lockfile --fix-lockfile && pnpm run lint',
    ]) {
      const dir = makeCopy();
      editJson(dir, 'package.json', (j) => {
        j.scripts.verify = verify;
      });
      assertFails(run(['--root', dir]), ['SR-144 verify com lockfile congelado']);
    }
    const ok = makeCopy();
    editJson(ok, 'package.json', (j) => {
      j.scripts.verify = 'pnpm install --frozen-lockfile && pnpm run lint';
    });
    assert.deepEqual([...run(['--root', ok]).failed], [...baselineFails()]);
  });

  test('SEC-059: só uma instalação, exatamente a congelada, encadeada com && (N50-N53)', () => {
    const bad = [
      // N50: an unfrozen install before the frozen one rewrites the lockfile first.
      'pnpm install && pnpm install --frozen-lockfile && pnpm run lint',
      // N51: the failure of the frozen install is swallowed.
      'pnpm install --frozen-lockfile || exit 0 && pnpm run lint',
      // N52: an update after the frozen install resolves new versions.
      'pnpm install --frozen-lockfile && pnpm update && pnpm run lint',
      // N53: config override of the freeze.
      'pnpm install --frozen-lockfile --config.frozen-lockfile=false && pnpm run lint',
      'pnpm i && pnpm install --frozen-lockfile',
      'pnpm install --frozen-lockfile; pnpm add left-pad',
      'pnpm install --frozen-lockfile && npm install',
      'pnpm install --frozen-lockfile && pnpm --filter web add x',
      'pnpm install --frozen-lockfile | tee log',
      'pnpm install --frozen-lockfile & pnpm run lint',
      'pnpm install --frozen-lockfile && $(pnpm up)',
      'pnpm install --frozen-lockfile --prod && pnpm run lint',
      'pnpm install --frozen-lockfile=true && pnpm run lint',
      'pnpm install --frozen-lockfile && pnpm dedupe',
    ];
    for (const verify of bad) {
      assert.notEqual(verifyScriptProblem(verify), null, verify);
    }
    for (const verify of [
      'node scripts/verify-supply-chain.mjs --effective && pnpm install --frozen-lockfile && pnpm run lint && pnpm run typecheck && pnpm run test && pnpm run build',
      'pnpm install  --frozen-lockfile && pnpm run lint',
    ]) {
      assert.equal(verifyScriptProblem(verify), null, verify);
    }
    // End to end through the CLI for the four cases of the security report.
    for (const verify of bad.slice(0, 4)) {
      const dir = makeCopy();
      editJson(dir, 'package.json', (j) => {
        j.scripts.verify = verify;
      });
      assertFails(run(['--root', dir]), ['SR-144 verify com lockfile congelado']);
    }
  });

  test('.npmrc na raiz falha', () => {
    const dir = makeCopy();
    writeFileSync(path.join(dir, '.npmrc'), 'registry=https://example.invalid/\n');
    assertFails(run(['--root', dir]), ['SR-145 .npmrc']);
  });
});

describe('aceite: dependência git/tarball no lockfile (SC-06)', () => {
  const firstRegistryResolution = /^( {4}resolution: )\{integrity: [^}]+\}$/m;

  test('resolução tarball falha', () => {
    const dir = makeCopy();
    mutate(
      dir,
      'pnpm-lock.yaml',
      firstRegistryResolution,
      '$1{tarball: https://example.invalid/pkg-1.0.0.tgz}',
    );
    const r = run(['--root', dir]);
    assertFails(r, ['SC-06 lockfile']);
    assert.match(r.stdout, /FAIL SC-06 lockfile — resolução fora do registro/);
  });

  test('resolução git falha', () => {
    const dir = makeCopy();
    mutate(
      dir,
      'pnpm-lock.yaml',
      firstRegistryResolution,
      '$1{commit: 0123456789abcdef0123456789abcdef01234567, repo: https://github.com/example/pkg.git, type: git}',
    );
    assertFails(run(['--root', dir]), ['SC-06 lockfile']);
  });

  test('dependência direta por URL no importer falha', () => {
    const dir = makeCopy();
    mutate(
      dir,
      'pnpm-lock.yaml',
      /^( {6}prettier:\n {8}specifier: )'catalog:'\n( {8}version: )\S+$/m,
      '$1github:example/prettier\n$2git+https://github.com/example/prettier.git#0123456',
    );
    assertFails(run(['--root', dir]), ['SC-06 lockfile']);
  });

  test('lockfile ilegível falha', () => {
    const dir = makeCopy();
    writeFileSync(path.join(dir, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\nimporters: &a\n");
    const r = run(['--root', dir]);
    assert.equal(r.code, 1);
    assert.ok(r.failed.has('SC-06 lockfile'), r.stdout);
  });
});

describe('aceite: dependência interna fora do workspace (SR-146)', () => {
  test('"@escritorio/core": "0.0.0" falha', () => {
    const dir = makeCopy();
    editJson(dir, 'apps/web/package.json', (pkg) => {
      pkg.dependencies = { ...pkg.dependencies, '@escritorio/core': '0.0.0' };
    });
    const r = run(['--root', dir]);
    assertFails(r, ['SR-146 package.json']);
    assert.match(r.stdout, /apps\/web\/package\.json dependencies: @escritorio\/core = "0\.0\.0"/);
  });

  test('alias npm para @escritorio/* falha', () => {
    const dir = makeCopy();
    editJson(dir, 'packages/core/package.json', (pkg) => {
      pkg.devDependencies = { ...pkg.devDependencies, helper: 'npm:@escritorio/config@0.0.0' };
    });
    assertFails(run(['--root', dir]), ['SR-146 package.json']);
  });

  test('catalog: sem entrada para o pacote interno falha', () => {
    const dir = makeCopy();
    editJson(dir, 'apps/web/package.json', (pkg) => {
      pkg.dependencies = { ...pkg.dependencies, '@escritorio/office-engine': 'catalog:' };
    });
    assert.match(
      run(['--root', dir]).stdout,
      /@escritorio\/office-engine = "catalog:" \(catálogo sem a entrada\)/,
    );
  });

  test('versão literal em tests/fixtures é ignorada (fora do workspace)', () => {
    const dir = makeCopy();
    mkdirSync(path.join(dir, 'tests/fixtures/spike/x'), { recursive: true });
    writeFileSync(
      path.join(dir, 'tests/fixtures/spike/x/package.json'),
      JSON.stringify({ name: 'spike', dependencies: { '@escritorio/core': '0.0.0' } }),
    );
    const r = run(['--root', dir]);
    assert.deepEqual([...r.failed].sort(), [...baselineFails()].sort(), r.stdout);
  });

  test('@escritorio/* resolvido pelo registro no lockfile falha', () => {
    const dir = makeCopy();
    mutate(dir, 'pnpm-lock.yaml', /^( {8}version: )link:packages\/config$/m, '$10.0.0');
    assertFails(run(['--root', dir]), ['SR-146 lockfile']);
  });
});

describe('fichas de dependências (SR-147)', () => {
  test('dependência direta sem ficha falha com a lista', () => {
    const dir = makeCopy();
    mutate(dir, 'docs/infra/dependencias.md', /^## `prettier`\s*$/m, '## prettier (sem crase)');
    const r = run(['--root', dir]);
    assertFails(r, ['SR-147 fichas']);
    assert.match(
      r.stdout,
      /FAIL SR-147 fichas — 1 dependência\(s\) direta\(s\) sem ficha: prettier/,
    );
  });

  test('docs/infra/dependencias.md ausente falha', () => {
    const dir = makeCopy();
    rmSync(path.join(dir, 'docs/infra/dependencias.md'), { force: true });
    assertFails(run(['--root', dir]), ['SR-147 fichas']);
  });
});

/** @param {string} dir @param {string} rel @param {string} text */
function appendFile(dir, rel, text) {
  const file = path.join(dir, rel);
  writeFileSync(file, readFileSync(file, 'utf8') + text);
}

describe('aceite: pnpmfile e mecanismos de instalação (SR-145)', () => {
  for (const name of ['.pnpmfile.cjs', 'pnpmfile.mjs']) {
    test(`${name} na raiz falha (código executado na instalação)`, () => {
      const dir = makeCopy();
      writeFileSync(path.join(dir, name), 'module.exports = { hooks: {} };\n');
      assertFails(run(['--root', dir]), ['SR-145 pnpmfile']);
    });
  }

  test('chave pnpmfile sem linha PM-NN no runbook falha', () => {
    const dir = makeCopy();
    appendFile(dir, 'pnpm-workspace.yaml', 'pnpmfile: ./x.cjs\n');
    assertFails(run(['--root', dir]), ['SR-145 mecanismos de instalação']);
  });

  test('chave globalPnpmfile sem justificativa falha', () => {
    const dir = makeCopy();
    appendFile(dir, 'pnpm-workspace.yaml', 'globalPnpmfile: /tmp/g.cjs\n');
    assertFails(run(['--root', dir]), ['SR-145 mecanismos de instalação']);
  });

  test('chave packageExtensions sem linha PM-NN no runbook falha', () => {
    const dir = makeCopy();
    appendFile(
      dir,
      'pnpm-workspace.yaml',
      'packageExtensions:\n  foo:\n    dependencies:\n      bar: 1.0.0\n',
    );
    assertFails(run(['--root', dir]), ['SR-145 mecanismos de instalação']);
  });

  test('chave patchedDependencies sem linha PM-NN no runbook falha', () => {
    const dir = makeCopy();
    appendFile(
      dir,
      'pnpm-workspace.yaml',
      'patchedDependencies:\n  foo@1.0.0: patches/foo.patch\n',
    );
    assertFails(run(['--root', dir]), ['SR-145 mecanismos de instalação']);
  });

  test('grafia alternativa de packageExtensions falha (grafia canônica)', () => {
    const dir = makeCopy();
    appendFile(dir, 'pnpm-workspace.yaml', 'packageextensions: {}\n');
    assertFails(run(['--root', dir]), ['SR-145 grafia das chaves']);
  });
});

describe('aceite: quebra de linha isolada esconde chave (parser fail-closed)', () => {
  const CR = String.fromCharCode(13);
  const LF = String.fromCharCode(10);
  const LS = String.fromCharCode(0x2028);
  test('CR solto escondendo minimumReleaseAge falha no pnpm-workspace.yaml', () => {
    const dir = makeCopy();
    appendFile(dir, 'pnpm-workspace.yaml', '# comentário' + CR + 'minimumReleaseAge: 1440' + LF);
    const r = run(['--root', dir]);
    assertFails(r, ['SR-145 pnpm-workspace.yaml']);
    assert.ok(r.stdout.includes('quebra de linha isolada (U+000D)'), r.stdout);
  });

  test('U+2028 escondendo minimumReleaseAge falha no pnpm-workspace.yaml', () => {
    const dir = makeCopy();
    appendFile(dir, 'pnpm-workspace.yaml', '# comentário' + LS + 'minimumReleaseAge: 1440' + LF);
    assertFails(run(['--root', dir]), ['SR-145 pnpm-workspace.yaml']);
  });

  test('CR solto no lockfile falha (checagem de texto do SC-06)', () => {
    const dir = makeCopy();
    appendFile(
      dir,
      'pnpm-lock.yaml',
      '# nota' + CR + 'resolution: {tarball: https://example.invalid/x.tgz}' + LF,
    );
    assertFails(run(['--root', dir]), ['SC-06 lockfile']);
  });

  test('CRLF continua válido (não é quebra isolada)', () => {
    const dir = makeCopy();
    const file = path.join(dir, 'pnpm-workspace.yaml');
    writeFileSync(
      file,
      readFileSync(file, 'utf8')
        .split(LF)
        .join(CR + LF),
    );
    assert.equal(run(['--root', dir]).code, 0);
  });
});

describe('aceite: configDependencies e campo pnpm dos package.json (SR-145)', () => {
  test('configDependencies sem linha PM-NN no runbook falha', () => {
    const dir = makeCopy();
    appendFile(dir, 'pnpm-workspace.yaml', 'configDependencies:\n  foo: 1.0.0\n');
    assertFails(run(['--root', dir]), ['SR-145 mecanismos de instalação']);
  });

  for (const key of [
    'packageExtensions',
    'patchedDependencies',
    'pnpmfile',
    'globalPnpmfile',
    'configDependencies',
  ]) {
    test(`pnpm.${key} no package.json da raiz falha`, () => {
      const dir = makeCopy();
      editJson(dir, 'package.json', (j) => {
        j.pnpm = { [key]: 'x' };
      });
      assertFails(run(['--root', dir]), ['SR-145 pnpm no package.json']);
    });
  }

  test('pnpm.minimumReleaseAge no package.json da raiz falha (chave de política)', () => {
    const dir = makeCopy();
    editJson(dir, 'package.json', (j) => {
      j.pnpm = { minimumReleaseAge: 1440 };
    });
    assertFails(run(['--root', dir]), ['SR-145 pnpm no package.json']);
  });

  test('pnpm.trustPolicy em manifest de workspace (apps/web) falha', () => {
    const dir = makeCopy();
    editJson(dir, 'apps/web/package.json', (j) => {
      j.pnpm = { trustPolicy: 'off' };
    });
    assertFails(run(['--root', dir]), ['SR-145 pnpm no package.json']);
  });
});

// ================================================================================================
// O3-IN-CORR-01: findings of docs/seguranca/revisao-o3-antecipada.md (SEC-001, 002, 012, 013, 014)
// ================================================================================================

/**
 * Registers a PM-NN row for a mechanism in the copy's runbook §8.2 and appends the YAML with the same ID
 * in a comment, so the only remaining failure is the value check of the mechanism itself.
 * @param {string} dir
 * @param {string} id
 * @param {string} mechanism
 * @param {string} yaml
 */
function addJustifiedMechanism(dir, id, mechanism, yaml) {
  mutate(
    dir,
    'docs/infra/runbook.md',
    /(\| ID \| Mecanismo \| Justificativa \| Revisar quando \|\r?\n\|---\|---\|---\|---\|)/,
    `$1\n| ${id} | \`${mechanism}\` | Justificativa sintética do teste negativo. | nunca |`,
  );
  appendFile(dir, 'pnpm-workspace.yaml', `# ${id}: teste\n${yaml}`);
}

describe('SEC-001: permissions do pnpm 12.11 (build e skills)', () => {
  test('permissions "*" com build e skills falha (B20)', () => {
    const dir = makeCopy();
    appendFile(
      dir,
      'pnpm-workspace.yaml',
      'permissions:\n  "*":\n    build: true\n    skills: true\n',
    );
    const r = run(['--root', dir]);
    assertFails(r, ['SR-145 permissions', 'SR-145 mecanismos de instalação']);
    assert.match(r.stdout, /"\*": seletor proibido/);
  });

  test('permissions "*" falha mesmo com PM-NN no runbook (nunca aceito)', () => {
    const dir = makeCopy();
    addJustifiedMechanism(dir, 'PM-01', 'permissions', 'permissions:\n  "*":\n    build: true\n');
    assertFails(run(['--root', dir]), ['SR-145 permissions']);
  });

  test('permissions com padrão de escopo ("@img/*") falha', () => {
    const dir = makeCopy();
    addJustifiedMechanism(
      dir,
      'PM-01',
      'permissions',
      'permissions:\n  "@img/*":\n    build: true\n',
    );
    assertFails(run(['--root', dir]), ['SR-145 permissions']);
  });

  test('permissions.unrs-resolver.build true (runbook "negado") falha (B21)', () => {
    const dir = makeCopy();
    appendFile(dir, 'pnpm-workspace.yaml', 'permissions:\n  unrs-resolver:\n    build: true\n');
    const r = run(['--root', dir]);
    assertFails(r, ['SR-145 permissions', 'SR-145 mecanismos de instalação']);
    assert.match(r.stdout, /unrs-resolver: YAML true mas runbook diz "negado"/);
    assert.match(r.stdout, /contradiz allowBuilds false/);
  });

  test('skills: true para um pacote falha mesmo com PM-NN (SC-17)', () => {
    const dir = makeCopy();
    addJustifiedMechanism(
      dir,
      'PM-01',
      'permissions',
      'permissions:\n  unrs-resolver:\n    skills: true\n',
    );
    const r = run(['--root', dir]);
    assertFails(r, ['SR-145 permissions']);
    assert.match(r.stdout, /skills true \(proibido, SC-17\)/);
  });

  test('permissão desconhecida falha', () => {
    const dir = makeCopy();
    addJustifiedMechanism(
      dir,
      'PM-01',
      'permissions',
      'permissions:\n  unrs-resolver:\n    network: true\n',
    );
    assertFails(run(['--root', dir]), ['SR-145 permissions']);
  });

  test('permissions por pacote, com PM-NN e coerente com a §8.3, passa (caminho de exceção)', () => {
    const dir = makeCopy();
    addJustifiedMechanism(
      dir,
      'PM-01',
      'permissions',
      'permissions:\n  unrs-resolver:\n    build: false\n',
    );
    const r = run(['--root', dir]);
    assert.deepEqual([...r.failed].sort(), [...baselineFails()].sort(), r.stdout);
  });

  test('chave de topo desconhecida falha (allowlist)', () => {
    const dir = makeCopy();
    appendFile(dir, 'pnpm-workspace.yaml', 'fooBar: 1\n');
    const r = run(['--root', dir]);
    assertFails(r, ['SR-145 chaves de topo (allowlist)']);
    assert.match(r.stdout, /"fooBar"/);
  });

  test('skills com chave além de dirs falha', () => {
    const dir = makeCopy();
    mutate(dir, 'pnpm-workspace.yaml', /^ {2}dirs: \[\]$/m, '  dirs: []\n  allow: true');
    assertFails(run(['--root', dir]), ['SR-145/SC-17 skills.dirs']);
  });

  test('pnpm_config_permissions no ambiente falha', () => {
    const r = run(
      ['--root', makeCopy()],
      cleanEnv({ pnpm_config_permissions: '{"*":{"build":true}}' }),
    );
    assertFails(r, ['SR-145 variáveis de ambiente']);
  });

  test('pnpm.permissions no package.json falha', () => {
    const dir = makeCopy();
    editJson(dir, 'apps/web/package.json', (j) => {
      j.pnpm = { permissions: { '*': { build: true } } };
    });
    assertFails(run(['--root', dir]), ['SR-145 pnpm no package.json']);
  });
});

describe('SEC-002: arquivos de configuração do pnpm fora da raiz', () => {
  const nested = 'dangerouslyAllowAllBuilds: true\nminimumReleaseAge: 0\n';

  test('apps/web/pnpm-workspace.yaml falha (B39)', () => {
    const dir = makeCopy();
    writeFileSync(path.join(dir, 'apps/web/pnpm-workspace.yaml'), nested);
    const r = run(['--root', dir]);
    assertFails(r, ['SR-145 configuração aninhada']);
    assert.match(r.stdout, /apps\/web\/pnpm-workspace\.yaml: pnpm-workspace aninhado/);
  });

  for (const rel of [
    'packages/core/pnpm-workspace.yml',
    'apps/web/src/PNPM-WORKSPACE.YAML',
    'packages/core/.npmrc',
    'apps/web/.pnpmfile.cjs',
    'docs/pnpmfile.mjs',
    'pnpm-workspace.yml',
  ]) {
    test(`${rel} falha`, () => {
      const dir = makeCopy();
      mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      writeFileSync(path.join(dir, rel), nested);
      assertFails(run(['--root', dir]), ['SR-145 configuração aninhada']);
    });
  }

  test('dentro de node_modules é ignorado', () => {
    const dir = makeCopy();
    mkdirSync(path.join(dir, 'apps/web/node_modules/foo'), { recursive: true });
    writeFileSync(path.join(dir, 'apps/web/node_modules/foo/pnpm-workspace.yaml'), nested);
    const r = run(['--root', dir]);
    assert.deepEqual([...r.failed].sort(), [...baselineFails()].sort(), r.stdout);
  });

  test('SEC-048: Node_Modules (grafia diferente) e largura total não são node_modules', () => {
    for (const folder of [
      'packages/Node_Modules',
      'packages/NODE_MODULES',
      'packages/ｎｏｄｅ_ｍｏｄｕｌｅｓ',
      'packages/.GIT',
    ]) {
      const dir = makeCopy();
      mkdirSync(path.join(dir, folder), { recursive: true });
      writeFileSync(path.join(dir, folder, 'pnpm-workspace.yaml'), nested);
      const r = run(['--root', dir]);
      assertFails(r, ['SR-145 configuração aninhada']);
      assert.match(r.stdout, /pnpm-workspace aninhado/);
    }
  });

  test('link para diretório fora de node_modules falha (não é seguido)', () => {
    const dir = makeCopy();
    const target = mkdtempSync(path.join(tmpdir(), 'escritorio-supply-chain-link-'));
    tempDirs.push(target);
    writeFileSync(path.join(target, 'pnpm-workspace.yaml'), nested);
    symlinkSync(target, path.join(dir, 'apps/web/linked'), 'junction');
    const r = run(['--root', dir]);
    assertFails(r, ['SR-145 configuração aninhada']);
    assert.match(r.stdout, /apps\/web\/linked: link para diretório/);
  });

  test('spike registrado (WS-NN) com a mesma política passa; enfraquecido falha', () => {
    const rel = 'tests/fixtures/spike/sdk/pnpm-workspace.yaml';
    const dir = makeCopy();
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    copyFileSync(path.join(REPO, rel), path.join(dir, rel));
    const ok = run(['--root', dir]);
    assert.deepEqual([...ok.failed].sort(), [...baselineFails()].sort(), ok.stdout);
    assert.match(ok.stdout, /PASS SR-145 configuração aninhada — .*\(WS-02\)/);
    mutate(dir, rel, /^minimumReleaseAge: \d+$/m, 'minimumReleaseAge: 0');
    const r = run(['--root', dir]);
    assertFails(r, ['SR-145 configuração aninhada']);
    assert.match(r.stdout, /\(WS-02\): SR-145 minimumReleaseAge: valor 0/);
  });

  test('pnpm-workspace.yaml em tests/fixtures sem linha WS-NN falha', () => {
    const dir = makeCopy();
    const rel = 'tests/fixtures/spike/novo/pnpm-workspace.yaml';
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    copyFileSync(
      path.join(REPO, 'tests/fixtures/spike/sdk/pnpm-workspace.yaml'),
      path.join(dir, rel),
    );
    assertFails(run(['--root', dir]), ['SR-145 configuração aninhada']);
  });
});

describe('SEC-012: espaço Unicode e caracteres invisíveis na chave', () => {
  /** @type {[string, RegExp, string][]} */
  const cases = [
    ['U+FEFF depois de trustPolicy (B02)', /^trustPolicy:/m, 'trustPolicy\uFEFF:'],
    ['U+00A0 antes de minimumReleaseAge (B01)', /^minimumReleaseAge:/m, '\u00A0minimumReleaseAge:'],
    [
      'U+3000 depois de minimumReleaseAgeIgnoreMissingTime (B03)',
      /^minimumReleaseAgeIgnoreMissingTime:/m,
      'minimumReleaseAgeIgnoreMissingTime\u3000:',
    ],
    ['U+200B dentro do valor', /^trustPolicy: no-downgrade$/m, 'trustPolicy: no-\u200Bdowngrade'],
    [
      'controle bidi U+202E num comentário',
      /^# Supply chain policy/m,
      '# \u202E Supply chain policy',
    ],
  ];
  for (const [name, re, replacement] of cases) {
    test(`${name} falha (pnpm-workspace.yaml ilegível)`, () => {
      const dir = makeCopy();
      mutate(dir, 'pnpm-workspace.yaml', re, replacement);
      const r = run(['--root', dir]);
      assertFails(r, ['SR-145 pnpm-workspace.yaml']);
      assert.match(r.stdout, /caractere invisível ou espaço não ASCII/);
    });
  }

  test('homóglifo cirílico numa chave falha', () => {
    const dir = makeCopy();
    mutate(dir, 'pnpm-workspace.yaml', /^trustPolicy:/m, 'trustP\u043Elicy:');
    const r = run(['--root', dir]);
    assertFails(r, ['SR-145 pnpm-workspace.yaml']);
    assert.match(r.stdout, /fora de ASCII imprimível/);
  });

  test('chave de política com U+FEFF no campo pnpm do package.json falha (normalizada)', () => {
    const dir = makeCopy();
    editJson(dir, 'package.json', (j) => {
      j.pnpm = { 'minimumReleaseAge\uFEFF': 0 };
    });
    assertFails(run(['--root', dir]), ['SR-145 pnpm no package.json']);
  });

  test('grafia em largura total é normalizada (NFKC) e falha', () => {
    const dir = makeCopy();
    editJson(dir, 'package.json', (j) => {
      j.pnpm = { '\uFF54rustPolicy': 'off' };
    });
    assertFails(run(['--root', dir]), ['SR-145 pnpm no package.json']);
  });
});

describe('SEC-013: registro alternativo', () => {
  test('registry de outro host no YAML falha (B24)', () => {
    const dir = makeCopy();
    appendFile(dir, 'pnpm-workspace.yaml', 'registry: https://registry.example.invalid/\n');
    assertFails(run(['--root', dir]), ['SR-145 registry']);
  });

  test('registry oficial explícito passa', () => {
    const dir = makeCopy();
    appendFile(dir, 'pnpm-workspace.yaml', 'registry: https://registry.npmjs.org/\n');
    const r = run(['--root', dir]);
    assert.deepEqual([...r.failed].sort(), [...baselineFails()].sort(), r.stdout);
  });

  test('registries com scopes ["@"] falha (B23)', () => {
    const dir = makeCopy();
    appendFile(
      dir,
      'pnpm-workspace.yaml',
      'registries:\n  "https://registry.example.invalid/":\n    scopes: ["@"]\n',
    );
    assertFails(run(['--root', dir]), ['SR-145 registries']);
  });

  test('"@escopo:registry" no YAML falha (allowlist)', () => {
    const dir = makeCopy();
    appendFile(dir, 'pnpm-workspace.yaml', "'@evil:registry': https://registry.example.invalid/\n");
    assertFails(run(['--root', dir]), ['SR-145 chaves de topo (allowlist)']);
  });

  for (const [name, value] of [
    ['pnpm_config_registry', 'https://registry.example.invalid/'],
    ['npm_config_registry', 'https://registry.example.invalid/'],
    ['npm_config_@evil:registry', 'https://registry.example.invalid/'],
    ['pnpm_config_registries', '{"https://registry.example.invalid/":{"scopes":["@"]}}'],
    ['npm_config_userconfig', 'C:\\outro\\.npmrc'],
  ]) {
    test(`${name} no ambiente falha (B26)`, () => {
      assertFails(run(['--root', makeCopy()], cleanEnv({ [name]: value })), [
        'SR-145 variáveis de ambiente',
      ]);
    });
  }

  test('pnpm_config_registry oficial no ambiente passa', () => {
    const r = run(
      ['--root', makeCopy()],
      cleanEnv({ pnpm_config_registry: 'https://registry.npmjs.org/' }),
    );
    assert.deepEqual([...r.failed].sort(), [...baselineFails()].sort(), r.stdout);
  });
});

describe('SEC-014: overrides, auditConfig, packageManager e devEngines', () => {
  test('overrides com alias npm: para pacote sem ficha falha (B28)', () => {
    const dir = makeCopy();
    appendFile(dir, 'pnpm-workspace.yaml', "overrides:\n  semver@6: 'npm:semver-evil@6.3.1'\n");
    assertFails(run(['--root', dir]), ['SR-145 overrides', 'SR-145 mecanismos de instalação']);
  });

  test('overrides com faixa falha mesmo com PM-NN', () => {
    const dir = makeCopy();
    addJustifiedMechanism(dir, 'PM-01', 'overrides', "overrides:\n  semver@6: '^6.3.1'\n");
    assertFails(run(['--root', dir]), ['SR-145 overrides']);
  });

  test('overrides por versão exata com PM-NN passa (caminho de exceção)', () => {
    const dir = makeCopy();
    addJustifiedMechanism(dir, 'PM-01', 'overrides', 'overrides:\n  semver@6: 6.3.1\n');
    const r = run(['--root', dir]);
    assert.deepEqual([...r.failed].sort(), [...baselineFails()].sort(), r.stdout);
  });

  test('auditConfig sem PM-NN falha (B29)', () => {
    const dir = makeCopy();
    appendFile(dir, 'pnpm-workspace.yaml', 'auditConfig:\n  ignoreGhsas: [GHSA-xxxx-xxxx-xxxx]\n');
    assertFails(run(['--root', dir]), ['SR-145 mecanismos de instalação']);
  });

  test('catálogo com alias npm: falha', () => {
    const dir = makeCopy();
    mutate(dir, 'pnpm-workspace.yaml', /^ {2}zod: (\S+)$/m, "  zod: 'npm:zod-evil@$1'");
    assertFails(run(['--root', dir]), ['SR-145 catalog (versões exatas)']);
  });

  test('packageManager pnpm@11.0.0 na raiz falha (B30)', () => {
    const dir = makeCopy();
    editJson(dir, 'package.json', (j) => {
      j.packageManager = 'pnpm@11.0.0';
    });
    const r = run(['--root', dir]);
    assertFails(r, ['SR-145 packageManager/devEngines']);
    assert.match(r.stdout, /packageManager "pnpm@11\.0\.0" \(esperado "pnpm@12\.11\.2"\)/);
  });

  test('packageManager diferente num pacote do workspace falha', () => {
    const dir = makeCopy();
    editJson(dir, 'apps/web/package.json', (j) => {
      j.packageManager = 'yarn@4.0.0';
    });
    assertFails(run(['--root', dir]), ['SR-145 packageManager/devEngines']);
  });

  test('devEngines.packageManager com onFail download falha (B30)', () => {
    const dir = makeCopy();
    editJson(dir, 'package.json', (j) => {
      j.devEngines = { packageManager: { name: 'pnpm', version: '11.0.0', onFail: 'download' } };
    });
    const r = run(['--root', dir]);
    assertFails(r, ['SR-145 packageManager/devEngines']);
    assert.match(r.stdout, /onFail "download"/);
  });

  test('devEngines.runtime com onFail download falha', () => {
    const dir = makeCopy();
    editJson(dir, 'packages/core/package.json', (j) => {
      j.devEngines = { runtime: [{ name: 'node', version: '24.0.0', onFail: 'download' }] };
    });
    assertFails(run(['--root', dir]), ['SR-145 packageManager/devEngines']);
  });

  test('devEngines.packageManager igual ao fixado e onFail error passa', () => {
    const dir = makeCopy();
    editJson(dir, 'package.json', (j) => {
      j.devEngines = { packageManager: { name: 'pnpm', version: '12.11.2', onFail: 'error' } };
    });
    const r = run(['--root', dir]);
    assert.deepEqual([...r.failed].sort(), [...baselineFails()].sort(), r.stdout);
  });

  test('resolutions no package.json da raiz falha', () => {
    const dir = makeCopy();
    editJson(dir, 'package.json', (j) => {
      j.resolutions = { semver: 'npm:semver-evil@6.3.1' };
    });
    assertFails(run(['--root', dir]), ['SR-145 pnpm no package.json']);
  });

  test('pmOnFail no YAML falha (allowlist) e no ambiente falha', () => {
    const dir = makeCopy();
    appendFile(dir, 'pnpm-workspace.yaml', 'pmOnFail: download\n');
    assertFails(run(['--root', dir]), ['SR-145 chaves de topo (allowlist)']);
    const r = run(['--root', makeCopy()], cleanEnv({ pnpm_config_pm_on_fail: 'download' }));
    assertFails(r, ['SR-145 variáveis de ambiente']);
  });
});

// ------------------------------------------------------------------------------------------------
// Differential tests against the real pnpm (read-only `pnpm config list --json` / `permissions list`).
// They prove that each mutation above really weakens what pnpm 12.11.2 applies, and that --effective
// confirms the policy of the repository. Skipped when the pinned pnpm is not installed.
// ------------------------------------------------------------------------------------------------

/**
 * @param {string[]} args
 * @param {string} cwd
 * @param {Record<string, string>} [env]
 */
function pnpm(args, cwd, env = cleanEnv()) {
  const opts = {
    cwd,
    env,
    encoding: /** @type {const} */ ('utf8'),
    windowsHide: true,
    timeout: 60_000,
  };
  let r = spawnSync('pnpm', args, opts);
  if (r.error && process.platform === 'win32')
    r = spawnSync('pnpm.cmd', args, { ...opts, shell: true });
  return { code: r.status, stdout: String(r.stdout ?? ''), stderr: String(r.stderr ?? '') };
}

const PNPM_VERSION = /\| pnpm \| (\d+\.\d+\.\d+) \|/.exec(
  readFileSync(path.join(REPO, 'docs/infra/runbook.md'), 'utf8'),
)?.[1];
const pnpmReady = (() => {
  try {
    return pnpm(['--version'], REPO).stdout.trim() === PNPM_VERSION;
  } catch {
    return false;
  }
})();

/** @param {string} cwd @param {Record<string, string>} [env] @returns {Record<string, any>} */
function effectiveConfig(cwd, env) {
  const r = pnpm(['config', 'list', '--json'], cwd, env);
  assert.equal(r.code, 0, r.stderr);
  return JSON.parse(r.stdout);
}

describe(
  'pnpm real: a política efetiva (--effective) e a prova de cada ataque',
  { skip: !pnpmReady && `pnpm ${PNPM_VERSION} não instalado` },
  () => {
    test('repositório atual: --effective passa (raiz e todos os pacotes)', () => {
      const r = run(['--effective'], process.env);
      assert.equal(r.code, 0, r.stdout);
      assert.match(
        r.stdout,
        /PASS SR-145 política efetiva \(pnpm config list\) — pnpm \d+\.\d+\.\d+: raiz e \d+ pacote/,
      );
    });

    test('repositório atual: valores efetivos da raiz conferem com o runbook §8.2', () => {
      const cfg = effectiveConfig(REPO);
      assert.equal(cfg.minimumReleaseAge, 4320);
      assert.equal(cfg.minimumReleaseAgeIgnoreMissingTime, false);
      assert.equal(cfg.trustPolicy, 'no-downgrade');
      assert.equal(cfg.trustLockfile, false);
      assert.equal(cfg.blockExoticSubdeps, true);
      assert.equal(cfg.strictDepBuilds, true);
      assert.equal(cfg.registry, 'https://registry.npmjs.org/');
      assert.deepEqual(cfg.skills, { dirs: [] });
      assert.equal(cfg.permissions, undefined);
      assert.equal(cfg.dangerouslyAllowAllBuilds, undefined);
      const perms = pnpm(['permissions', 'list'], REPO);
      assert.equal(perms.code, 0, perms.stderr);
      assert.doesNotMatch(perms.stdout, /Granted/);
    });

    test('cópia: --effective passa', () => {
      const r = run(['--root', makeCopy(), '--effective']);
      assert.equal(r.code, 0, r.stdout);
    });

    test('--effective não roda o pnpm quando uma checagem estática falha', () => {
      const dir = makeCopy();
      appendFile(dir, 'pnpm-workspace.yaml', 'permissions:\n  "*":\n    build: true\n');
      const r = run(['--root', dir, '--effective']);
      assert.equal(r.code, 1);
      assert.match(r.stdout, /FAIL SR-145 política efetiva \(pnpm config list\) — não executada/);
    });

    test('SEC-001: o pnpm concede build+skills a "*"; o gate falha', () => {
      const dir = makeCopy();
      appendFile(
        dir,
        'pnpm-workspace.yaml',
        'permissions:\n  "*":\n    build: true\n    skills: true\n',
      );
      const perms = pnpm(['permissions', 'list'], dir);
      assert.match(perms.stdout, /Granted:\s+\*\s+build, skills/);
      assert.ok(run(['--root', dir]).failed.has('SR-145 permissions'));
    });

    test('SEC-002: com cwd em apps/web o pnpm perde a política; o gate falha', () => {
      const dir = makeCopy();
      writeFileSync(
        path.join(dir, 'apps/web/pnpm-workspace.yaml'),
        'dangerouslyAllowAllBuilds: true\nminimumReleaseAge: 0\n',
      );
      const cfg = effectiveConfig(path.join(dir, 'apps/web'));
      assert.equal(cfg.minimumReleaseAge, 0);
      assert.equal(cfg.dangerouslyAllowAllBuilds, true);
      assert.equal(cfg.trustPolicy, undefined);
      assert.equal(effectiveConfig(dir).minimumReleaseAge, 4320);
      assert.ok(run(['--root', dir]).failed.has('SR-145 configuração aninhada'));
    });

    test('SEC-012: o pnpm ignora "trustPolicy\\uFEFF"; o gate falha', () => {
      const dir = makeCopy();
      mutate(dir, 'pnpm-workspace.yaml', /^trustPolicy:/m, 'trustPolicy\uFEFF:');
      assert.equal(effectiveConfig(dir).trustPolicy, undefined);
      assert.ok(run(['--root', dir]).failed.has('SR-145 pnpm-workspace.yaml'));
    });

    test('SEC-013: registry no YAML e pnpm_config_registry mudam o registro efetivo; o gate falha', () => {
      const dir = makeCopy();
      appendFile(dir, 'pnpm-workspace.yaml', 'registry: https://registry.example.invalid/\n');
      assert.equal(effectiveConfig(dir).registry, 'https://registry.example.invalid/');
      assert.ok(run(['--root', dir]).failed.has('SR-145 registry'));
      const env = cleanEnv({ pnpm_config_registry: 'https://registry.example.invalid/' });
      const copy = makeCopy();
      assert.equal(effectiveConfig(copy, env).registry, 'https://registry.example.invalid/');
      assert.ok(run(['--root', copy], env).failed.has('SR-145 variáveis de ambiente'));
    });

    test('SEC-014: overrides e auditConfig são aplicados pelo pnpm; o gate falha', () => {
      const dir = makeCopy();
      appendFile(
        dir,
        'pnpm-workspace.yaml',
        "overrides:\n  semver@6: 'npm:semver-evil@6.3.1'\nauditConfig:\n  ignoreGhsas: [GHSA-xxxx-xxxx-xxxx]\n",
      );
      const cfg = effectiveConfig(dir);
      assert.deepEqual(cfg.overrides, { 'semver@6': 'npm:semver-evil@6.3.1' });
      assert.ok(cfg.audit, JSON.stringify(cfg));
      const r = run(['--root', dir]);
      assert.ok(
        r.failed.has('SR-145 overrides') && r.failed.has('SR-145 mecanismos de instalação'),
        r.stdout,
      );
    });
  },
);

describe('--effective com um pnpm simulado (lógica da comparação, sem depender do pnpm instalado)', () => {
  /**
   * Writes a fake pnpm.cjs (picked through npm_execpath) that answers --version and config list with
   * the real policy plus `patch` (and `webPatch` only when cwd is apps/web).
   * @param {Record<string, unknown>} patch
   * @param {Record<string, unknown>} [webPatch]
   */
  function fakePnpm(patch, webPatch = {}) {
    const dir = mkdtempSync(path.join(tmpdir(), 'escritorio-fake-pnpm-'));
    tempDirs.push(dir);
    const base = {
      allowBuilds: { 'unrs-resolver': false },
      blockExoticSubdeps: true,
      minimumReleaseAge: 4320,
      minimumReleaseAgeIgnoreMissingTime: false,
      registry: 'https://registry.npmjs.org/',
      registries: {
        'https://npm.jsr.io/': { scopes: ['@jsr'] },
        'https://npm.pkg.github.com/': { prefix: 'gh' },
        'https://registry.npmjs.org/': { scopes: ['@'], prefix: 'npmjs' },
      },
      '@jsr:registry': 'https://npm.jsr.io/',
      skills: { dirs: [] },
      strictDepBuilds: true,
      trustLockfile: false,
      trustPolicy: 'no-downgrade',
      verifyDepsBeforeRun: 'warn',
    };
    const file = path.join(dir, 'pnpm.cjs');
    writeFileSync(
      file,
      [
        `const base = ${JSON.stringify({ ...base, ...patch })};`,
        `const web = ${JSON.stringify(webPatch)};`,
        "if (process.argv[2] === '--version') { console.log('12.11.2'); process.exit(0); }",
        'const inWeb = /[\\\\/]apps[\\\\/]web$/.test(process.cwd());',
        'console.log(JSON.stringify(inWeb ? { ...base, ...web } : base));',
      ].join('\n'),
    );
    return cleanEnv({ npm_execpath: file });
  }

  test('configuração simulada igual à política passa', () => {
    const r = run(['--root', makeCopy(), '--effective'], fakePnpm({}));
    assert.equal(r.code, 0, r.stdout);
  });

  test('registro global de outro host (fora do que o script lê) falha', () => {
    const r = run(
      ['--root', makeCopy(), '--effective'],
      fakePnpm({ registry: 'https://registry.example.invalid/' }),
    );
    assertFails(r, ['SR-145 política efetiva (pnpm config list)']);
    assert.match(r.stdout, /registry="https:\/\/registry\.example\.invalid\/"/);
  });

  test('outro registro servindo o escopo "@" falha', () => {
    const env = fakePnpm({
      registries: { 'https://registry.example.invalid/': { scopes: ['@'] } },
    });
    assertFails(run(['--root', makeCopy(), '--effective'], env), [
      'SR-145 política efetiva (pnpm config list)',
    ]);
  });

  test('SEC-047: verifyDepsBeforeRun=install na configuração efetiva falha', () => {
    const r = run(
      ['--root', makeCopy(), '--effective'],
      fakePnpm({ verifyDepsBeforeRun: 'install' }),
    );
    assertFails(r, ['SR-145 política efetiva (pnpm config list)']);
    assert.match(r.stdout, /verifyDepsBeforeRun="install"/);
  });

  test('permissions ativo sem estar no YAML (config global) falha', () => {
    const env = fakePnpm({ permissions: { '*': { build: true } } });
    const r = run(['--root', makeCopy(), '--effective'], env);
    assertFails(r, ['SR-145 política efetiva (pnpm config list)']);
    assert.match(r.stdout, /permissions ativo sem estar no pnpm-workspace\.yaml/);
  });

  test('pacote com configuração efetiva diferente da raiz falha', () => {
    const env = fakePnpm({}, { minimumReleaseAge: 0, verifyDepsBeforeRun: 'install' });
    const r = run(['--root', makeCopy(), '--effective'], env);
    assertFails(r, ['SR-145 política efetiva (pnpm config list)']);
    assert.match(r.stdout, /apps\/web: minimumReleaseAge=0/);
    assert.match(r.stdout, /apps\/web: configuração efetiva diferente da raiz/);
  });
});

describe('CLI', () => {
  test('--root inexistente sai com 1', () => {
    const r = run(['--root', path.join(tmpdir(), 'escritorio-nao-existe-0b9f')]);
    assert.equal(r.code, 1);
    assert.match(r.stdout, /^FAIL argumentos/m);
  });

  test('argumento desconhecido sai com 1', () => {
    assert.equal(run(['--fix']).code, 1);
  });
});

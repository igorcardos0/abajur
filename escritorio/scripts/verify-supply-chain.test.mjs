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
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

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
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env });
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
    appendFile(dir, 'pnpm-workspace.yaml', 'patchedDependencies:\n  foo@1.0.0: patches/foo.patch\n');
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
    appendFile(dir, 'pnpm-lock.yaml', '# nota' + CR + 'resolution: {tarball: https://example.invalid/x.tgz}' + LF);
    assertFails(run(['--root', dir]), ['SC-06 lockfile']);
  });

  test('CRLF continua válido (não é quebra isolada)', () => {
    const dir = makeCopy();
    const file = path.join(dir, 'pnpm-workspace.yaml');
    writeFileSync(file, readFileSync(file, 'utf8').split(LF).join(CR + LF));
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

// Tests of the fail-closed YAML subset parser (node:test). Run: node --test scripts/
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { parseYaml, parseYamlDocuments, YamlSubsetError } from './mini-yaml.mjs';

/** @param {unknown} v */
const plain = (v) => JSON.parse(JSON.stringify(v));

describe('subconjunto suportado', () => {
  test('mapas, listas, escalares e comentários', () => {
    const doc = parseYaml(
      [
        '# comentário',
        'packages:',
        "  - 'apps/*' # glob",
        '  - packages/*',
        'n: 4320',
        'neg: -1',
        'b: true',
        'f: False',
        'z: ~',
        "q: 'it''s'",
        'dq: "a\\"b\\u0041"',
        "texto: isn't quoted",
        'url: https://example.invalid/a#b',
        'nested:',
        '  dirs: []',
        '  map: {integrity: sha512-AbC+/=, type: x}',
        '  list: [a, "b", 3]',
        'compact:',
        '- x',
        '- k: v',
        '  k2: v2',
      ].join('\n'),
    );
    assert.deepEqual(plain(doc), {
      packages: ['apps/*', 'packages/*'],
      n: 4320,
      neg: -1,
      b: true,
      f: false,
      z: null,
      q: "it's",
      dq: 'a"bA',
      texto: "isn't quoted",
      url: 'https://example.invalid/a#b',
      nested: { dirs: [], map: { integrity: 'sha512-AbC+/=', type: 'x' }, list: ['a', 'b', 3] },
      compact: ['x', { k: 'v', k2: 'v2' }],
    });
  });

  test('números ambíguos ficam como string', () => {
    const doc = /** @type {Record<string, unknown>} */ (
      parseYaml('a: 04320\nb: 0x10E0\nc: 4320.0\nd: 1e4\ne: yes')
    );
    assert.deepEqual(plain(doc), { a: '04320', b: '0x10E0', c: '4320.0', d: '1e4', e: 'yes' });
  });

  test('vários documentos', () => {
    const docs = parseYamlDocuments("---\na: 1\n\n---\nb: '2'\n");
    assert.deepEqual(plain(docs), [{ a: 1 }, { b: '2' }]);
  });

  test('chaves de pacote do lockfile', () => {
    const doc = parseYaml(
      [
        'packages:',
        "  '@types/node@24.19.2':",
        '    resolution: {integrity: sha512-x==}',
        '    engines: {node: ^14.18.0 || >=16.0.0}',
        '  eslint-plugin-react@7.37.5(eslint@9.39.5(jiti@2.6.1)):',
        '    optional: true',
      ].join('\n'),
    );
    assert.deepEqual(plain(doc), {
      packages: {
        '@types/node@24.19.2': {
          resolution: { integrity: 'sha512-x==' },
          engines: { node: '^14.18.0 || >=16.0.0' },
        },
        'eslint-plugin-react@7.37.5(eslint@9.39.5(jiti@2.6.1))': { optional: true },
      },
    });
  });
});

describe('construções recusadas (fail-closed)', () => {
  const cases = {
    âncora: 'a: &x 1',
    alias: 'a: *x',
    tag: 'a: !!str 1',
    'bloco literal': 'a: |\n  texto',
    'bloco dobrado': 'a: >\n  texto',
    'merge <<': '<<: {a: 1}',
    'chave duplicada': 'a: 1\na: 2',
    'chave duplicada em {}': 'a: {b: 1, b: 2}',
    'multilinha simples': 'a: b\n  c',
    'aspas sem fechamento': "a: 'abc",
    'tab na indentação': 'a:\n\tb: 1',
    diretiva: '%YAML 1.2\n---\na: 1',
    'chave complexa': '? a\n: b',
    'escape desconhecido': 'a: "\\q"',
    'dois-pontos no escalar': 'a: b: c',
  };
  for (const [name, text] of Object.entries(cases)) {
    test(name, () => {
      assert.throws(() => parseYaml(text), YamlSubsetError);
    });
  }
});

describe('SEC-012: caracteres invisíveis e espaço não ASCII (diferencial com o pnpm)', () => {
  const invisible = {
    'U+FEFF depois da chave': 'trustPolicy\uFEFF: no-downgrade\n',
    'U+00A0 antes da chave': '\u00A0minimumReleaseAge: 4320\n',
    'U+3000 depois da chave': 'minimumReleaseAgeIgnoreMissingTime\u3000: false\n',
    'U+2003 entre chave e dois-pontos': 'trustLockfile\u2003: false\n',
    'U+200B no valor': 'trustPolicy: no-\u200Bdowngrade\n',
    'U+00A0 no fim do valor': 'minimumReleaseAge: 4320\u00A0\n',
    'controle bidi U+202E em comentário': '# \u202Ecomentário\na: 1\n',
    'isolador bidi U+2066 em comentário': 'a: 1 # \u2066x\u2069\n',
    'BOM duplo': '\uFEFF\uFEFFa: 1\n',
    'U+3164 (filler) como chave': '\u3164: 1\n',
    'controle C0 (U+0007)': 'a: b\u0007\n',
  };
  for (const [name, text] of Object.entries(invisible)) {
    test(`${name} lança`, () => {
      assert.throws(() => parseYaml(text), /caractere invisível ou espaço não ASCII/);
    });
  }

  const keys = {
    'homóglifo cirílico': 'trustP\u043Elicy: no-downgrade\n',
    'largura total': '\uFF54rustPolicy: no-downgrade\n',
    'escape \\u200B em chave entre aspas': '"trust\\u200BPolicy": no-downgrade\n',
    'escape \\uFEFF em chave de {}': 'a: {"b\\uFEFF": 1}\n',
    'espaço dentro da chave': 'trust Policy: no-downgrade\n',
  };
  for (const [name, text] of Object.entries(keys)) {
    test(`chave com ${name} lança`, () => {
      assert.throws(() => parseYaml(text), /fora de ASCII imprimível/);
    });
  }

  test('um BOM no início, letras acentuadas, "§" e "—" em comentários e valores continuam válidos', () => {
    const doc = parseYaml('\uFEFF# política — runbook §8.2\na: ação # comentário\nb: [x, "é"]\n');
    assert.deepEqual(plain(doc), { a: 'ação', b: ['x', 'é'] });
  });

  test('só espaço e tab são aparados (o resto fica e falha)', () => {
    assert.deepEqual(plain(parseYaml('a:   b \t\n')), { a: 'b' });
  });
});

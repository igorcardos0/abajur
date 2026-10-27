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

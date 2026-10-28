// SEC-034: the linear parser must give EXACTLY the output of the previous (quadratic) one wherever that one finished.
// The previous parser is kept verbatim in src/test/legacy as the oracle. Seeded, so a failure is reproducible.
import { describe, expect, it } from 'vitest';

import {
  parseInlines as legacyInlines,
  parseMarkdown as legacyParse,
} from '@/test/legacy/markdown-parse.legacy';

import { parseInlines, parseMarkdown } from './markdown-parse';

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TOKENS = [
  '[',
  ']',
  '(',
  ')',
  '![',
  '](',
  '\\',
  '\\[',
  '`',
  '``',
  '```',
  '~~~',
  '*',
  '**',
  '***',
  '_',
  '__',
  '<',
  '>',
  '<https://x.io>',
  '\n',
  '\n\n',
  ' ',
  '  ',
  '  \n',
  '\t',
  '\r',
  // SEC-051: the other terminators `.` does not match.
  ' ',
  ' ',
  ' ',
  '-',
  '--',
  '---',
  '#',
  '##',
  '#######',
  '|',
  ':',
  ':-',
  '-:',
  '|-|',
  'a',
  'b',
  'ab',
  '1.',
  '2)',
  '- ',
  '* ',
  '+ ',
  '> ',
  '    ',
  'https://x.io/p',
  'http://x.io',
  'javascript:1',
  '"t"',
  "'t'",
  'é',
];

function randomDoc(next: () => number, tokens: number): string {
  let out = '';
  for (let i = 0; i < tokens; i += 1) out += TOKENS[Math.floor(next() * TOKENS.length)] ?? '';
  return out;
}

describe('SEC-034: linear parser = previous parser (differential)', () => {
  it('matches on 25 000 random documents of markdown-significant tokens', () => {
    const next = mulberry32(0x5ec034);
    for (let n = 0; n < 25_000; n += 1) {
      const doc = randomDoc(next, 1 + Math.floor(next() * 24));
      expect(parseMarkdown(doc), JSON.stringify(doc)).toEqual(legacyParse(doc));
    }
  });

  it('matches on inlines fed directly (hard breaks and blank lines inside a destination never reach them through a paragraph)', () => {
    const next = mulberry32(0x1111);
    for (let n = 0; n < 25_000; n += 1) {
      const text = randomDoc(next, 1 + Math.floor(next() * 24));
      expect(parseInlines(text), JSON.stringify(text)).toEqual(legacyInlines(text));
    }
    for (let n = 0; n < 1_500; n += 1) {
      const text = randomDoc(next, 60 + Math.floor(next() * 120));
      expect(parseInlines(text), JSON.stringify(text)).toEqual(legacyInlines(text));
    }
  });

  it('matches on longer random documents', () => {
    const next = mulberry32(0xd1ff);
    for (let n = 0; n < 1_500; n += 1) {
      const doc = randomDoc(next, 60 + Math.floor(next() * 120));
      expect(parseMarkdown(doc), JSON.stringify(doc)).toEqual(legacyParse(doc));
    }
  });

  it('matches on headings, fences and table delimiter rows built from their own alphabets', () => {
    const next = mulberry32(0xface);
    const alphabets = [
      ['#', '#', ' ', '  ', 'a', '\t', '\r', ' ', ' ', '`', '~'],
      ['`', '`', '`', '~', '~', '~', ' ', 'js', 'a', '\t', ' '],
      ['|', '-', ':', ' ', '\t', ' ', 'x', '\\'],
    ];
    for (const alphabet of alphabets) {
      for (let n = 0; n < 12_000; n += 1) {
        let line = '';
        const length = 1 + Math.floor(next() * 14);
        for (let k = 0; k < length; k += 1)
          line += alphabet[Math.floor(next() * alphabet.length)] ?? '';
        const doc = `${line}\n${line}\nx|y\n${line}`;
        expect(parseMarkdown(doc), JSON.stringify(doc)).toEqual(legacyParse(doc));
        expect(parseMarkdown(line), JSON.stringify(line)).toEqual(legacyParse(line));
      }
    }
  });

  // SEC-051: list item lines built from their own alphabet, with the terminators that broke the old regular expression.
  it('matches on list item lines with spaces, markers and CR / U+2028 / U+2029', () => {
    const next = mulberry32(0x51051);
    const alphabet = [
      ' ',
      ' ',
      '  ',
      '-',
      '*',
      '+',
      '1',
      '9',
      '.',
      ')',
      '1.',
      '2)',
      '\r',
      ' ',
      ' ',
      'x',
      '\t',
    ];
    for (let n = 0; n < 20_000; n += 1) {
      let line = '';
      const length = 1 + Math.floor(next() * 12);
      for (let k = 0; k < length; k += 1)
        line += alphabet[Math.floor(next() * alphabet.length)] ?? '';
      const doc = `${line}\n${line}\na\n${line}`;
      expect(parseMarkdown(doc), JSON.stringify(doc)).toEqual(legacyParse(doc));
      expect(parseMarkdown(line), JSON.stringify(line)).toEqual(legacyParse(line));
    }
    for (const line of [
      '1234567890. a',
      '123456789. a',
      '- ',
      '-',
      '1.',
      '  - a',
      '-a',
      '- a\r',
      '-  ',
    ]) {
      expect(parseMarkdown(line), JSON.stringify(line)).toEqual(legacyParse(line));
    }
  });

  it('matches on a realistic document with every construct', () => {
    const doc = [
      '# Relatório da sessão',
      '',
      'Texto com **negrito**, *itálico*, __outro__, _mais_, `código`, ``co`de``, [link](https://exemplo.com/a "t"),',
      '![img](https://exemplo.com/p.png) e <https://exemplo.com> e [js](javascript:alert(1)) e \\*escapado\\*.  ',
      'Quebra dura acima.\\',
      'Outra.',
      '',
      '## Lista ##',
      '',
      '- a',
      '  - b',
      '    continuação',
      '',
      '  parágrafo do item',
      '- c',
      '',
      '1. um',
      '2) dois',
      '',
      '> citação',
      '> > aninhada',
      '',
      '~~~ts extra',
      'const x = 1;',
      '~~~',
      '',
      '| h1 | h2 | h3 |',
      '|---|:-:|--:|',
      '| 1 | 2 \\| 3 |',
      '| só um |',
      '',
      '---',
      '',
      '[a](b\n\nc) [ref](https://x.io/(par)) *a **b** c* _a_b_',
    ].join('\n');
    expect(parseMarkdown(doc)).toEqual(legacyParse(doc));
  });
});

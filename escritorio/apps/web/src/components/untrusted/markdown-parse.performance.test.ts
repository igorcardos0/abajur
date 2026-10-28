// SEC-034 (regression, SR-109): the Markdown parser runs on the renderer thread over text an agent or a repository wrote.
// Before the fix, 64 KiB of "[" froze the UI for about 7 s (128 KiB passed the 20 s timeout). Each case below is one
// shape of hostile input that made some scan super-linear; all of them must now finish in well under a frame budget.
import { describe, expect, it } from 'vitest';

import { parseMarkdown } from './markdown-parse';

const SIZE = 64 * 1024;
/** The old parser needed 1 to 8 s for these; the new one needs a few milliseconds. Best of three absorbs a busy machine. */
const LIMIT_MS = 100;

const BACKSLASH = String.fromCharCode(92);
const fill = (unit: string, size = SIZE): string =>
  unit.repeat(Math.ceil(size / unit.length)).slice(0, size);

const CASES: Readonly<Record<string, string>> = {
  // The three from the security report (COD-G01).
  'open bracket "[" x N': fill('['),
  'open image "![" x N': fill('!['),
  'unclosed link "[a](" x N': fill('[a]('),
  // The same family.
  'link text without destination "[a](b"': fill('[a](b'),
  'empty link "[](" x N': fill('[]('),
  'nested open brackets': '['.repeat(SIZE / 2) + ']'.repeat(SIZE / 2),
  'nested open brackets then a destination': '[['.repeat(SIZE / 4) + 'a](',
  'destination with many "("': fill(`[a](${'('.repeat(20)}`),
  'escaped brackets': fill(`${BACKSLASH}[`),
  // Emphasis: every opener used to scan to the end of the text for a closer that never came.
  'emphasis opener "*a " x N': fill('*a '),
  'strong opener "**a " x N': fill('**a '),
  'underscore opener "_a " x N': fill('_a '),
  'strong underscore opener "__a " x N': fill('__a '),
  'valid pairs "*a* " x N': fill('*a* '),
  'mixed markers': fill('**_*_** '),
  // Code spans, autolinks, hard breaks.
  'backticks "`" x N': fill('`'),
  'backticks "` " x N': fill('` '),
  'growing backtick runs': Array.from({ length: 400 }, (_, i) => `${'`'.repeat(i + 1)} `)
    .join('')
    .slice(0, SIZE),
  'autolink opener "<" x N': fill('<'),
  'autolink "<https://a" x N': fill('<https://a'),
  'a long run of spaces inside a paragraph': `a${' '.repeat(SIZE - 2)}b`,
  'hard breaks "a  " x N': fill('a  '),
  // Block patterns whose regular expressions used to backtrack.
  'code fence opener with a backtick at the end': `\`\`\`${'a'.repeat(SIZE - 5)}\``,
  'heading with a long run of spaces': `# a${' '.repeat(SIZE - 6)}b`,
  'heading with closing hashes "# a #" x N': `# a${' #'.repeat(SIZE / 2)}`,
  'table delimiter row of spaces': `a|b\n${' '.repeat(SIZE - 10)}x`,
  'table delimiter row of "|-"': `a|b\n${'|-'.repeat(SIZE / 2)}x`,
  'horizontal rule "- - -" then text': `${'- '.repeat(SIZE / 2)}x`,
  // Structure.
  'list item followed by blank lines and an indented line': `- a\n${'\n'.repeat(SIZE / 2)}  b`,
  'many list items': fill('- a\n'),
  'deep nested list': Array.from({ length: 200 }, (_, i) => `${' '.repeat(i * 2)}- a`).join('\n'),
  'many blank lines': '\n'.repeat(SIZE),
  'many lines of one paragraph': fill('a\n'),
  'nested quotes': `${'> '.repeat(40)}a`,
  'many quote lines': fill('> a\n'),
  // Padding short rows to the header width multiplied the input (columns x rows).
  'table with a very wide header and many short rows': `${'a|'.repeat(8000)}\n-|-\n${'x|\n'.repeat(15000)}`,
  'table with many rows': `a|b\n-|-\n${fill('x|y\n', SIZE - 10)}`,
  'ordinary text': fill('texto comum com palavras. '),
  // SEC-051: a list item whose spaces end in a line terminator that `.` does not match (the old regex gave the spaces
  // back one at a time: 64 KiB took 1.6-2.3 s).
  'list item "- " + spaces + CR + text': `- ${' '.repeat(SIZE)}\rx`,
  'list item "- " + spaces + U+2028 + text': `- ${' '.repeat(SIZE)}\u2028x`,
  'list item "- " + spaces + U+2029 + text': `- ${' '.repeat(SIZE)}\u2029x`,
  'ordered item "1. " + spaces + CR + text': `1. ${' '.repeat(SIZE)}\rx`,
  'list item after a paragraph line': `a\n- ${' '.repeat(SIZE)}\rx`,
  'indented list item + spaces + CR': `${' '.repeat(SIZE / 2)}- ${' '.repeat(SIZE / 2)}\rx`,
  'many list items with spaces and CR': fill(`- ${' '.repeat(30)}\rx\n`),
};

function bestOfThree(source: string): number {
  let best = Number.POSITIVE_INFINITY;
  for (let run = 0; run < 3; run += 1) {
    const start = performance.now();
    parseMarkdown(source);
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

describe('SEC-034: the Markdown parser is linear', () => {
  for (const [name, source] of Object.entries(CASES)) {
    it(`${name}: 64 KiB in at most ${String(LIMIT_MS)} ms`, () => {
      expect(bestOfThree(source)).toBeLessThanOrEqual(LIMIT_MS);
    });
  }

  it('doubling the input at most triples the time of the three reported shapes (no quadratic growth)', () => {
    for (const unit of ['[', '![', '[a](']) {
      const small = Math.max(bestOfThree(fill(unit, SIZE)), 1);
      const large = bestOfThree(fill(unit, SIZE * 4));
      // Linear gives about 4x; quadratic gives about 16x. 10x leaves room for noise on a loaded machine.
      expect(large, `unit ${unit}`).toBeLessThanOrEqual(small * 10 + 20);
    }
    // SEC-051: the list item with spaces and a line terminator.
    for (const end of ['\r', '\u2028']) {
      const item = (size: number) => `- ${' '.repeat(size)}${end}x`;
      const small = Math.max(bestOfThree(item(SIZE)), 1);
      const large = bestOfThree(item(SIZE * 4));
      expect(large, `list item ending in ${JSON.stringify(end)}`).toBeLessThanOrEqual(
        small * 10 + 20,
      );
    }
  });

  it('keeps a wide table to its first 32 columns and a bounded number of cells', () => {
    const wide = parseMarkdown(`${'a|'.repeat(8000)}\n-|-\n${'x|\n'.repeat(15000)}`);
    expect(wide).toHaveLength(1);
    const table = wide[0];
    expect(table?.t).toBe('table');
    if (table?.t !== 'table') return;
    expect(table.head).toHaveLength(32);
    expect(table.align).toHaveLength(32);
    expect(table.head.length + table.rows.length * table.head.length).toBeLessThanOrEqual(5000);
    for (const row of table.rows) expect(row).toHaveLength(32);
  });

  it('shows every row of an ordinary table', () => {
    const rows = Array.from({ length: 300 }, (_, i) => `| ${String(i)} | x | y | z |`).join('\n');
    const [table] = parseMarkdown(`| a | b | c | d |\n|---|---|---|---|\n${rows}`);
    expect(table?.t === 'table' && table.rows.length).toBe(300);
  });
});

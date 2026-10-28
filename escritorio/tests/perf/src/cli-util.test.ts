import { describe, expect, it } from 'vitest';

import { cliArgs, commandLine, numberOption } from './cli-util.ts';

describe('cliArgs / commandLine', () => {
  it('drops node and the script, and a leading -- added by pnpm', () => {
    expect(cliArgs(['node', 'x.ts', '--smoke'])).toEqual(['--smoke']);
    expect(cliArgs(['node', 'x.ts', '--', '--smoke'])).toEqual(['--smoke']);
    expect(commandLine('pnpm run x', ['node', 'x.ts', '--events', '200'])).toBe(
      'pnpm run x --events 200',
    );
    expect(commandLine('pnpm run x', ['node', 'x.ts'])).toBe('pnpm run x');
  });
});

describe('numberOption', () => {
  it('returns the fallback when the option is absent', () => {
    expect(numberOption('events', undefined, 200)).toBe(200);
  });

  it('parses numbers and enforces the rule', () => {
    expect(numberOption('events', '250', 200, { min: 1, integer: true })).toBe(250);
    expect(() => numberOption('events', '0', 200, { min: 1 })).toThrow(/>= 1/);
    expect(() => numberOption('events', '2.5', 200, { integer: true })).toThrow(/an integer/);
    expect(() => numberOption('agents', '40', 33, { max: 33 })).toThrow(/<= 33/);
  });

  it('rejects text, empty and non-finite values', () => {
    for (const raw of ['abc', '', ' ', 'Infinity', 'NaN']) {
      expect(() => numberOption('n', raw, 1)).toThrow(/--n must be/);
    }
  });
});

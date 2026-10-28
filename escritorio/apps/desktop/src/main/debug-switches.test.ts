import { describe, expect, it } from 'vitest';

import { findForbiddenSwitches, refusedSwitches } from './debug-switches.ts';

describe('findForbiddenSwitches', () => {
  it.each([
    ['--inspect', 'inspect'],
    ['--inspect=9229', 'inspect'],
    ['--inspect-brk=0.0.0.0:9229', 'inspect-brk'],
    ['--remote-debugging-port=9222', 'remote-debugging-port'],
    ['--Remote-Debugging-Port=0', 'remote-debugging-port'],
    ['--remote-debugging-pipe', 'remote-debugging-pipe'],
    ['--no-sandbox', 'no-sandbox'],
    ['--disable-web-security', 'disable-web-security'],
    ['--js-flags=--expose-gc', 'js-flags'],
    ['/remote-debugging-port=9222', 'remote-debugging-port'],
  ])('flags %s', (arg, name) => {
    expect(findForbiddenSwitches(['C:/app/Escritorio.exe', arg])).toEqual([name]);
  });

  it('ignores harmless arguments and values that only look like switches', () => {
    expect(
      findForbiddenSwitches(['Escritorio.exe', '--lang=pt-BR', 'C:/x/--inspect', 'inspect', '-x']),
    ).toEqual([]);
  });

  it('reports every offending switch without its value', () => {
    expect(findForbiddenSwitches(['--inspect=secret', '--no-sandbox'])).toEqual([
      'inspect',
      'no-sandbox',
    ]);
  });
});

describe('refusedSwitches', () => {
  it('refuses in the packaged app only', () => {
    expect(refusedSwitches(['--inspect'], true)).toEqual(['inspect']);
    expect(refusedSwitches(['--inspect'], false)).toEqual([]);
  });
});

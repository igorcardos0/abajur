import { describe, expect, it } from 'vitest';

import { findForbiddenSwitches, guardDevTools, refusedSwitches } from './debug-switches.ts';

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
    // SEC-036: Chromium also reads a single dash (and `/`) on Windows.
    ['-remote-debugging-port=9229', 'remote-debugging-port'],
    ['-no-sandbox', 'no-sandbox'],
    ['-js-flags=--expose-gc', 'js-flags'],
    ['-Inspect', 'inspect'],
    ['/no-sandbox', 'no-sandbox'],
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

  it('SEC-036: also refuses what Chromium parsed (app.commandLine.hasSwitch), without duplicates', () => {
    const parsed = new Set(['remote-debugging-port', 'no-sandbox']);
    expect(refusedSwitches(['Escritorio.exe', '-no-sandbox'], true, (n) => parsed.has(n))).toEqual([
      'no-sandbox',
      'remote-debugging-port',
    ]);
    expect(refusedSwitches(['Escritorio.exe'], true, () => false)).toEqual([]);
    expect(refusedSwitches(['Escritorio.exe'], false, () => true)).toEqual([]);
  });
});

describe('guardDevTools (SR-086)', () => {
  const fake = () => {
    const listeners: (() => void)[] = [];
    let closed = 0;
    return {
      on: (_event: 'devtools-opened', fn: () => void) => listeners.push(fn),
      closeDevTools: () => {
        closed += 1;
      },
      open: () => {
        for (const fn of listeners) fn();
      },
      closed: () => closed,
    };
  };

  it('closes DevTools as soon as they open in the packaged app', () => {
    const c = fake();
    expect(guardDevTools(c, true)).toBe(true);
    c.open();
    expect(c.closed()).toBe(1);
  });

  it('leaves DevTools alone in the unpackaged app', () => {
    const c = fake();
    expect(guardDevTools(c, false)).toBe(false);
    c.open();
    expect(c.closed()).toBe(0);
  });
});

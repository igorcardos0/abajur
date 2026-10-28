import { describe, expect, it } from 'vitest';

import { nodeToValue, parseJson, type JsonObject } from './json.ts';
import { collectOurEntries, matchOurs } from './ours.ts';

const BIN = 'C:\\Users\\x\\Escritorio\\resources\\hooks';

function cmd(command: string, args?: unknown[]): unknown {
  return args === undefined ? { type: 'command', command } : { type: 'command', command, args };
}

describe('matchOurs (SR-017)', () => {
  it.each([
    [
      'observe v1',
      cmd(`${BIN}\\escritorio-hook.exe`, ['observe', '--escritorio-hook=v1']),
      'observe',
      1,
    ],
    ['ctl v1', cmd(`${BIN}\\escritorio-hook-ctl.exe`, ['ctl', '--escritorio-hook=v1']), 'ctl', 1],
    [
      'upper case exe',
      cmd(`${BIN}\\ESCRITORIO-HOOK.EXE`, ['observe', '--escritorio-hook=v1']),
      'observe',
      1,
    ],
    [
      'forward slashes',
      cmd('C:/x/hooks/escritorio-hook.exe', ['observe', '--escritorio-hook=v1']),
      'observe',
      1,
    ],
    [
      'future version v2',
      cmd(`${BIN}\\escritorio-hook.exe`, ['--escritorio-hook=v2']),
      'observe',
      2,
    ],
    [
      'old command v0',
      cmd(`${BIN}\\escritorio-hook.exe`, ['observe', '--escritorio-hook=v0']),
      'legacy-command',
      0,
    ],
    [
      'old shell form v0',
      cmd('"C:\\a b\\escritorio-hook.exe" observe --escritorio-hook=v0'),
      'legacy-command',
      0,
    ],
    [
      'old http with our header',
      {
        type: 'http',
        url: 'http://127.0.0.1:4000/hooks/control',
        headers: { 'x-escritorio-hook': 'v1' },
      },
      'legacy-http',
      0,
    ],
    [
      'old http with token header + control url',
      {
        type: 'http',
        url: 'http://127.0.0.1:51234/hooks/control',
        headers: { 'X-Escritorio-Token': 'SYNTHETIC' },
      },
      'legacy-http',
      0,
    ],
  ])('recognises %s', (_name, handler, kind, version) => {
    expect(matchOurs(handler)).toEqual({ kind, version });
  });

  it.each([
    ['same exe, no marker', cmd(`${BIN}\\escritorio-hook.exe`, ['observe'])],
    ['marker, other exe', cmd('C:\\Tools\\other.exe', ['--escritorio-hook=v1'])],
    [
      'marker, exe name only similar',
      cmd('C:\\Tools\\meu-escritorio-hook.exe', ['--escritorio-hook=v1']),
    ],
    ['marker, exe with suffix', cmd(`${BIN}\\escritorio-hook.exe.bak`, ['--escritorio-hook=v1'])],
    ['marker without digits', cmd(`${BIN}\\escritorio-hook.exe`, ['--escritorio-hook=v'])],
    ['marker inside a longer arg', cmd(`${BIN}\\escritorio-hook.exe`, ['x--escritorio-hook=v1'])],
    ['marker as non-string arg', cmd(`${BIN}\\escritorio-hook.exe`, [1, null])],
    [
      'shell form v1 (never generated)',
      cmd('C:\\a\\escritorio-hook.exe observe --escritorio-hook=v1'),
    ],
    ['plain user command', cmd('echo hi')],
    [
      'http, control url without our headers',
      { type: 'http', url: 'http://127.0.0.1:4000/hooks/control' },
    ],
    [
      'http, token header on another url',
      {
        type: 'http',
        url: 'https://example.com/hooks/control',
        headers: { 'X-Escritorio-Token': 'x' },
      },
    ],
    [
      'http, localhost instead of 127.0.0.1',
      { type: 'http', url: 'http://localhost:4000/hooks/control' },
    ],
    ['not a command/http type', { type: 'prompt', prompt: 'x' }],
    ['not an object', 'escritorio-hook.exe --escritorio-hook=v1'],
    ['null', null],
    ['array', []],
    ['missing type', { command: `${BIN}\\escritorio-hook.exe`, args: ['--escritorio-hook=v1'] }],
  ])('leaves %s to the user', (_name, handler) => {
    expect(matchOurs(handler)).toBeNull();
  });
});

describe('collectOurEntries', () => {
  it('finds ours in file order and skips malformed shapes', () => {
    const settings = nodeToValue(
      parseJson(
        JSON.stringify({
          hooks: {
            Stop: [
              'not a group',
              { hooks: 'not an array' },
              {
                matcher: '*',
                hooks: [cmd(`${BIN}\\escritorio-hook.exe`, ['--escritorio-hook=v1']), cmd('echo')],
              },
            ],
            Other: 'not an array',
            PreToolUse: [
              { hooks: [cmd(`${BIN}\\escritorio-hook-ctl.exe`, ['ctl', '--escritorio-hook=v1'])] },
            ],
          },
        }),
      ),
    ) as JsonObject;
    const found = collectOurEntries(settings);
    expect(found.map((f) => [f.event, f.matcher, f.match.kind])).toEqual([
      ['Stop', '*', 'observe'],
      ['PreToolUse', undefined, 'ctl'],
    ]);
  });

  it('returns nothing when there is no hooks object', () => {
    expect(collectOurEntries({})).toEqual([]);
    expect(collectOurEntries({ hooks: [] })).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';

import { HooksInstallError } from './errors.ts';
import { buildHooksPlan } from './hooks-block.ts';
import type { JsonObject } from './json.ts';
import { mergeInstall, mergeUninstall } from './merge.ts';
import { parseSettingsBytes, renderSettings } from './settings-file.ts';
import { decode } from './test-utils/format.ts';

const PATH = 'C:\\tmp\\settings.json';
const plan = buildHooksPlan({ binDir: 'C:\\Escritorio\\hooks', controlEnabled: false });
const enc = (text: string): Uint8Array => new TextEncoder().encode(text);

function install(bytes: Uint8Array | null): Uint8Array {
  const parsed = parseSettingsBytes(bytes, PATH);
  const next = mergeInstall(parsed.value, plan);
  return next === parsed.value && bytes !== null ? bytes : renderSettings(parsed, next);
}

function uninstall(bytes: Uint8Array): Uint8Array {
  const parsed = parseSettingsBytes(bytes, PATH);
  const outcome = mergeUninstall(parsed.value);
  return outcome.removed === 0 ? bytes : renderSettings(parsed, outcome.settings);
}

describe('parseSettingsBytes', () => {
  it('treats a missing file, an empty file and whitespace as empty settings', () => {
    expect(parseSettingsBytes(null, PATH).state).toBe('missing');
    expect(parseSettingsBytes(new Uint8Array(0), PATH).state).toBe('blank');
    expect(parseSettingsBytes(enc(' \r\n\t\n'), PATH).state).toBe('blank');
    expect(parseSettingsBytes(null, PATH).value).toEqual({});
  });

  it('accepts UTF-8 with and without BOM and remembers the BOM', () => {
    expect(parseSettingsBytes(enc('{"a":1}'), PATH).bom).toBe(false);
    const withBom = Uint8Array.from([0xef, 0xbb, 0xbf, ...enc('{"a":1}')]);
    const parsed = parseSettingsBytes(withBom, PATH);
    expect(parsed.bom).toBe(true);
    expect(parsed.value).toEqual({ a: 1 });
    // BOM only = blank.
    expect(parseSettingsBytes(Uint8Array.from([0xef, 0xbb, 0xbf]), PATH).state).toBe('blank');
  });

  it.each([
    ['comment', '{\n// c\n"a":1}', 'SETTINGS_COMMENTS_NOT_ALLOWED'],
    ['trailing comma', '{"a":1,}', 'SETTINGS_TRAILING_COMMA'],
    ['array root', '[1]', 'SETTINGS_ROOT_NOT_OBJECT'],
    ['string root', '"x"', 'SETTINGS_ROOT_NOT_OBJECT'],
    ['null root', 'null', 'SETTINGS_ROOT_NOT_OBJECT'],
    ['duplicate key', '{"a":1,"a":2}', 'SETTINGS_DUPLICATE_KEY'],
    ['garbage', 'not json', 'SETTINGS_INVALID_JSON'],
  ])('refuses %s, citing the path and not the content', (_name, text, code) => {
    try {
      parseSettingsBytes(enc(text), PATH);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(HooksInstallError);
      const typed = error as HooksInstallError;
      expect(typed.code).toBe(code);
      expect(typed.path).toBe(PATH);
      expect(typed.message).toContain(PATH);
      expect(typed.message).not.toContain('not json');
    }
  });

  it('refuses invalid UTF-8 and UTF-16', () => {
    for (const bytes of [
      Uint8Array.from([0x7b, 0xff, 0x7d]),
      Uint8Array.from([0xff, 0xfe, 0x7b, 0x00, 0x7d, 0x00]),
    ]) {
      expect(() => parseSettingsBytes(bytes, PATH)).toThrow(/UTF-8/);
    }
  });

  it('refuses a file larger than 8 MiB', () => {
    const big = new Uint8Array(8 * 1024 * 1024 + 1).fill(0x20);
    expect(() => parseSettingsBytes(big, PATH)).toThrow(/larger/);
  });
});

describe('style detection (SR-016)', () => {
  it('detects LF/CRLF, indentation and the final newline', () => {
    const lf2 = parseSettingsBytes(enc('{\n  "a": 1\n}\n'), PATH).style;
    expect(lf2).toEqual({ eol: '\n', indent: '  ', finalNewline: true, compact: false });
    const crlf4 = parseSettingsBytes(enc('{\r\n    "a": 1\r\n}'), PATH).style;
    expect(crlf4).toEqual({ eol: '\r\n', indent: '    ', finalNewline: false, compact: false });
    const tab = parseSettingsBytes(enc('{\n\t"a": 1\n}\n'), PATH).style;
    expect(tab.indent).toBe('\t');
    const one = parseSettingsBytes(enc('{"a":1}'), PATH).style;
    expect(one.compact).toBe(true);
    expect(parseSettingsBytes(enc('{}'), PATH).style.compact).toBe(false);
  });
});

describe('format-preserving rendering', () => {
  it('copies unchanged parts byte for byte: odd numbers, escapes, inline arrays, key spacing', () => {
    const text =
      '{\n  "n": 12345678901234567890,\n  "f": 1.50,\n  "e": 1E3,\n  "s": "caf\\u00e9 \\/ \\"q\\"",\n  "inline": [1,   2, 3],\n  "k": true\n}\n';
    const out = decode(install(enc(text)));
    for (const kept of [
      '12345678901234567890',
      '1.50',
      '1E3',
      '"caf\\u00e9 \\/ \\"q\\""',
      '[1,   2, 3]',
    ]) {
      expect(out).toContain(kept);
    }
    const back = decode(uninstall(enc(out)));
    expect(back).toBe(text);
  });

  it('writes new content with the detected layout (CRLF + 4 spaces)', () => {
    const text = '{\r\n    "model": "m"\r\n}\r\n';
    const out = decode(install(enc(text)));
    expect(out).toContain('\r\n        "SessionStart": [');
    expect(out.replace(/\r\n/g, '')).not.toContain('\n');
    expect(out.endsWith('}\r\n')).toBe(true);
  });

  it('writes tabs and keeps BOM and the missing final newline', () => {
    const text = '{\n\t"model": "m"\n}';
    const bytes = Uint8Array.from([0xef, 0xbb, 0xbf, ...enc(text)]);
    const out = install(bytes);
    expect([...out.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const decoded = decode(out);
    expect(decoded.endsWith('}')).toBe(true);
    expect(decoded).toContain('\n\t\t"SessionStart"');
    expect([...uninstall(out)]).toEqual([...bytes]);
  });

  it('writes one-line files without whitespace and returns them unchanged on uninstall', () => {
    const text = '{"model":"m"}';
    const out = decode(install(enc(text)));
    expect(out.includes('\n')).toBe(false);
    expect(out.startsWith('{"model":"m","hooks":{"SessionStart":[')).toBe(true);
    expect(decode(uninstall(enc(out)))).toBe(text);
  });

  it('creates a new file with LF, two spaces and a final newline', () => {
    const out = decode(install(null));
    expect(out.startsWith('{\n  "hooks": {\n    "SessionStart": [\n')).toBe(true);
    expect(out.endsWith('}\n')).toBe(true);
    expect(out.includes('\r')).toBe(false);
  });

  it('replaces whitespace-only content by a proper document', () => {
    const out = decode(install(enc('  \n\n')));
    expect(JSON.parse(out)).toHaveProperty('hooks');
    expect(out.startsWith('{')).toBe(true);
  });

  it('keeps leading and trailing whitespace around the root', () => {
    const text = '\n\n{\n  "a": 1\n}  \n\n';
    const out = decode(install(enc(text)));
    expect(out.startsWith('\n\n{')).toBe(true);
    expect(out.endsWith('}  \n\n')).toBe(true);
    expect(decode(uninstall(enc(out)))).toBe(text);
  });

  it('keeps the order of keys, including integer-like keys that JS objects would reorder', () => {
    const text = '{\n  "b": 1,\n  "10": 2,\n  "a": 3,\n  "2": 4\n}\n';
    const out = decode(install(enc(text)));
    expect(out.indexOf('"b"')).toBeLessThan(out.indexOf('"10"'));
    expect(out.indexOf('"10"')).toBeLessThan(out.indexOf('"a"'));
    expect(out.indexOf('"a"')).toBeLessThan(out.indexOf('"2"'));
    expect(decode(uninstall(enc(out)))).toBe(text);
  });

  it('keeps __proto__, constructor and prototype keys as plain data and pollutes nothing', () => {
    const text =
      '{\n  "__proto__": { "polluted": 1 },\n  "constructor": { "prototype": { "x": 1 } },\n  "prototype": 3\n}\n';
    const installed = install(enc(text));
    const back = uninstall(installed);
    expect(decode(back)).toBe(text);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).x).toBeUndefined();
    const parsed = parseSettingsBytes(installed, PATH).value;
    expect(Object.getPrototypeOf(parsed)).toBeNull();
    expect(Object.keys(parsed)).toEqual(['__proto__', 'constructor', 'prototype', 'hooks']);
  });

  it('rewrites a modified user event array without losing the user entries', () => {
    const text = JSON.stringify(
      { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'mine' }] }] } },
      null,
      2,
    );
    const installed = parseSettingsBytes(install(enc(text)), PATH);
    const stop = (installed.value.hooks as JsonObject).Stop as JsonObject[];
    expect(stop).toHaveLength(2);
    expect(stop[0]).toEqual({ hooks: [{ type: 'command', command: 'mine' }] });
  });
});

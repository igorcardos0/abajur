import { describe, expect, it } from 'vitest';

import {
  jsonEqual,
  JsonSyntaxError,
  nodeToValue,
  parseJson,
  stableStringify,
  type JsonObject,
} from './json.ts';

function codeOf(text: string): string {
  try {
    parseJson(text);
  } catch (error) {
    if (error instanceof JsonSyntaxError) return error.syntaxCode;
    throw error;
  }
  return 'OK';
}

describe('parseJson', () => {
  it('parses every JSON type and keeps positions', () => {
    const text = '  {"a": [1, -2.5e3, true, false, null, "x\\n\\u00e9"], "b": {}}  ';
    const node = parseJson(text);
    expect(node.kind).toBe('object');
    expect(text.slice(node.start, node.end)).toBe(text.trim());
    expect(nodeToValue(node)).toEqual({
      a: [1, -2500, true, false, null, 'x\né'],
      b: {},
    });
  });

  it('refuses comments, trailing commas and duplicate keys with a distinct reason', () => {
    expect(codeOf('{"a":1 // c\n}')).toBe('COMMENTS_NOT_ALLOWED');
    expect(codeOf('{/* c */"a":1}')).toBe('COMMENTS_NOT_ALLOWED');
    expect(codeOf('// c\n{}')).toBe('COMMENTS_NOT_ALLOWED');
    expect(codeOf('{"a":1,}')).toBe('TRAILING_COMMA');
    expect(codeOf('[1,2,]')).toBe('TRAILING_COMMA');
    expect(codeOf('{"a":1,"b":{"c":1,"c":2}}')).toBe('DUPLICATE_KEY');
  });

  it.each([
    ['single quotes', "{'a':1}"],
    ['unquoted key', '{a:1}'],
    ['leading zero', '[01]'],
    ['plus sign', '[+1]'],
    ['NaN', '[NaN]'],
    ['bare dot', '[.5]'],
    ['control character in string', '["a\tb"]'],
    ['bad escape', '["\\x41"]'],
    ['short unicode escape', '["\\u12"]'],
    ['unterminated string', '["abc'],
    ['two roots', '{} {}'],
    ['empty', ''],
    ['missing colon', '{"a" 1}'],
    ['missing comma', '[1 2]'],
  ])('refuses %s', (_name, text) => {
    expect(codeOf(text)).toBe('INVALID_JSON');
  });

  it('reports line and column (1-based) without echoing the content', () => {
    try {
      parseJson('{\n  "a": 1,\n  "a": 2\n}');
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(JsonSyntaxError);
      const syntax = error as JsonSyntaxError;
      expect(syntax.line).toBe(3);
      expect(syntax.column).toBe(3);
      expect(syntax.message).not.toContain('"a"');
    }
  });

  it('limits nesting depth instead of overflowing the stack', () => {
    expect(codeOf('['.repeat(5000) + ']'.repeat(5000))).toBe('TOO_DEEP');
    expect(codeOf('['.repeat(100) + ']'.repeat(100))).toBe('OK');
  });

  it('keeps __proto__, constructor and prototype as inert own data (SR-042)', () => {
    const text = '{"__proto__":{"polluted":1},"constructor":{"prototype":{"x":1}},"prototype":2}';
    const value = nodeToValue(parseJson(text)) as JsonObject;
    expect(Object.getPrototypeOf(value)).toBeNull();
    expect(Object.keys(value)).toEqual(['__proto__', 'constructor', 'prototype']);
    expect((value.__proto__ as JsonObject).polluted).toBe(1);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).x).toBeUndefined();
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
  });

  it('builds objects without a prototype at every level', () => {
    const value = nodeToValue(parseJson('{"a":{"b":{"c":1}}}')) as JsonObject;
    const inner = (value.a as JsonObject).b as JsonObject;
    expect(Object.getPrototypeOf(value)).toBeNull();
    expect(Object.getPrototypeOf(inner)).toBeNull();
  });
});

describe('jsonEqual / stableStringify', () => {
  it('ignores key order but not array order', () => {
    const a = nodeToValue(parseJson('{"x":1,"y":[1,2],"z":{"p":1,"q":2}}'));
    const b = nodeToValue(parseJson('{"z":{"q":2,"p":1},"y":[1,2],"x":1}'));
    const c = nodeToValue(parseJson('{"x":1,"y":[2,1],"z":{"p":1,"q":2}}'));
    expect(jsonEqual(a, b)).toBe(true);
    expect(jsonEqual(a, c)).toBe(false);
    expect(stableStringify(a)).toBe(stableStringify(b));
    expect(stableStringify(a)).not.toBe(stableStringify(c));
  });

  it('tells apart types that print alike', () => {
    expect(jsonEqual(1, '1')).toBe(false);
    expect(jsonEqual(null, 0)).toBe(false);
    expect(jsonEqual([], {})).toBe(false);
    expect(jsonEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false);
  });
});

/**
 * Small strict JSON parser that keeps source positions.
 *
 * Why not `JSON.parse`: the installer must (a) refuse duplicate keys, comments and trailing commas with a
 * precise reason, (b) keep the order of the keys and (c) rewrite only the parts of the file it changes, copying
 * the rest byte for byte (so numbers, escapes and the user's formatting survive). That needs the position of
 * every node.
 *
 * Values are built on prototype-less objects, so a `__proto__`, `constructor` or `prototype` key in the file is
 * an inert own property (SR-042) and nothing is ever deep-merged from untrusted input.
 */

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | JsonObject;
export interface JsonObject {
  [key: string]: JsonValue;
}

export interface PrimitiveNode {
  readonly kind: 'primitive';
  readonly start: number;
  readonly end: number;
  readonly value: JsonPrimitive;
}

export interface ArrayNode {
  readonly kind: 'array';
  readonly start: number;
  readonly end: number;
  readonly items: readonly JsonNode[];
}

export interface MemberNode {
  readonly key: string;
  readonly keyStart: number;
  readonly keyEnd: number;
  readonly value: JsonNode;
}

export interface ObjectNode {
  readonly kind: 'object';
  readonly start: number;
  readonly end: number;
  readonly members: readonly MemberNode[];
}

export type JsonNode = PrimitiveNode | ArrayNode | ObjectNode;

export type JsonSyntaxCode =
  'INVALID_JSON' | 'COMMENTS_NOT_ALLOWED' | 'TRAILING_COMMA' | 'DUPLICATE_KEY' | 'TOO_DEEP';

export class JsonSyntaxError extends Error {
  readonly syntaxCode: JsonSyntaxCode;
  readonly line: number;
  readonly column: number;

  constructor(syntaxCode: JsonSyntaxCode, line: number, column: number) {
    super(`${syntaxCode} at line ${String(line)}, column ${String(column)}`);
    this.name = 'JsonSyntaxError';
    this.syntaxCode = syntaxCode;
    this.line = line;
    this.column = column;
  }
}

const MAX_DEPTH = 128;

export function createObject(): JsonObject {
  return Object.create(null) as JsonObject;
}

export function isPlainObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Parses strict JSON text (no BOM). Throws {@link JsonSyntaxError}. */
export function parseJson(text: string): JsonNode {
  return new Parser(text).parseDocument();
}

class Parser {
  private pos = 0;
  private readonly text: string;

  constructor(text: string) {
    this.text = text;
  }

  parseDocument(): JsonNode {
    this.skipWhitespace();
    const node = this.parseValue(0);
    this.skipWhitespace();
    if (this.pos < this.text.length) {
      throw this.error(this.text[this.pos] === '/' ? 'COMMENTS_NOT_ALLOWED' : 'INVALID_JSON');
    }
    return node;
  }

  private error(code: JsonSyntaxCode, at: number = this.pos): JsonSyntaxError {
    let line = 1;
    let column = 1;
    for (let i = 0; i < at && i < this.text.length; i++) {
      if (this.text[i] === '\n') {
        line++;
        column = 1;
      } else {
        column++;
      }
    }
    return new JsonSyntaxError(code, line, column);
  }

  private skipWhitespace(): void {
    for (;;) {
      const ch = this.text[this.pos];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
        this.pos++;
      } else {
        return;
      }
    }
  }

  private parseValue(depth: number): JsonNode {
    if (depth > MAX_DEPTH) throw this.error('TOO_DEEP');
    const ch = this.text[this.pos];
    switch (ch) {
      case '{':
        return this.parseObject(depth);
      case '[':
        return this.parseArray(depth);
      case '"': {
        const start = this.pos;
        const value = this.parseString();
        return { kind: 'primitive', start, end: this.pos, value };
      }
      case 't':
        return this.parseLiteral('true', true);
      case 'f':
        return this.parseLiteral('false', false);
      case 'n':
        return this.parseLiteral('null', null);
      case '/':
        throw this.error('COMMENTS_NOT_ALLOWED');
      default:
        if (ch === '-' || (ch !== undefined && ch >= '0' && ch <= '9')) return this.parseNumber();
        throw this.error('INVALID_JSON');
    }
  }

  private parseLiteral(word: string, value: boolean | null): PrimitiveNode {
    const start = this.pos;
    if (this.text.startsWith(word, start)) {
      this.pos += word.length;
      return { kind: 'primitive', start, end: this.pos, value };
    }
    throw this.error('INVALID_JSON');
  }

  private parseNumber(): PrimitiveNode {
    const start = this.pos;
    const match = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
    match.lastIndex = start;
    const result = match.exec(this.text);
    if (result === null) throw this.error('INVALID_JSON');
    this.pos = start + result[0].length;
    return { kind: 'primitive', start, end: this.pos, value: Number(result[0]) };
  }

  private parseString(): string {
    // Opening quote at this.pos.
    this.pos++;
    let out = '';
    let chunkStart = this.pos;
    for (;;) {
      const ch = this.text[this.pos];
      if (ch === undefined) throw this.error('INVALID_JSON');
      if (ch === '"') {
        out += this.text.slice(chunkStart, this.pos);
        this.pos++;
        return out;
      }
      if (ch < ' ') throw this.error('INVALID_JSON');
      if (ch === '\\') {
        out += this.text.slice(chunkStart, this.pos);
        this.pos++;
        const esc = this.text[this.pos];
        switch (esc) {
          case '"':
          case '\\':
          case '/':
            out += esc;
            break;
          case 'b':
            out += '\b';
            break;
          case 'f':
            out += '\f';
            break;
          case 'n':
            out += '\n';
            break;
          case 'r':
            out += '\r';
            break;
          case 't':
            out += '\t';
            break;
          case 'u': {
            const hex = this.text.slice(this.pos + 1, this.pos + 5);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw this.error('INVALID_JSON');
            out += String.fromCharCode(parseInt(hex, 16));
            this.pos += 4;
            break;
          }
          default:
            throw this.error('INVALID_JSON');
        }
        this.pos++;
        chunkStart = this.pos;
      } else {
        this.pos++;
      }
    }
  }

  private parseArray(depth: number): ArrayNode {
    const start = this.pos;
    this.pos++;
    const items: JsonNode[] = [];
    this.skipWhitespace();
    if (this.text[this.pos] === ']') {
      this.pos++;
      return { kind: 'array', start, end: this.pos, items };
    }
    for (;;) {
      this.skipWhitespace();
      items.push(this.parseValue(depth + 1));
      this.skipWhitespace();
      const ch = this.text[this.pos];
      if (ch === ',') {
        this.pos++;
        this.skipWhitespace();
        if (this.text[this.pos] === ']') throw this.error('TRAILING_COMMA');
        continue;
      }
      if (ch === ']') {
        this.pos++;
        return { kind: 'array', start, end: this.pos, items };
      }
      throw this.error(ch === '/' ? 'COMMENTS_NOT_ALLOWED' : 'INVALID_JSON');
    }
  }

  private parseObject(depth: number): ObjectNode {
    const start = this.pos;
    this.pos++;
    const members: MemberNode[] = [];
    const seen = new Set<string>();
    this.skipWhitespace();
    if (this.text[this.pos] === '}') {
      this.pos++;
      return { kind: 'object', start, end: this.pos, members };
    }
    for (;;) {
      this.skipWhitespace();
      if (this.text[this.pos] !== '"') {
        throw this.error(this.text[this.pos] === '/' ? 'COMMENTS_NOT_ALLOWED' : 'INVALID_JSON');
      }
      const keyStart = this.pos;
      const key = this.parseString();
      const keyEnd = this.pos;
      if (seen.has(key)) throw this.error('DUPLICATE_KEY', keyStart);
      seen.add(key);
      this.skipWhitespace();
      if (this.text[this.pos] !== ':') {
        throw this.error(this.text[this.pos] === '/' ? 'COMMENTS_NOT_ALLOWED' : 'INVALID_JSON');
      }
      this.pos++;
      this.skipWhitespace();
      const value = this.parseValue(depth + 1);
      members.push({ key, keyStart, keyEnd, value });
      this.skipWhitespace();
      const ch = this.text[this.pos];
      if (ch === ',') {
        this.pos++;
        this.skipWhitespace();
        if (this.text[this.pos] === '}') throw this.error('TRAILING_COMMA');
        continue;
      }
      if (ch === '}') {
        this.pos++;
        return { kind: 'object', start, end: this.pos, members };
      }
      throw this.error(ch === '/' ? 'COMMENTS_NOT_ALLOWED' : 'INVALID_JSON');
    }
  }
}

/** Converts a node to a value (prototype-less objects). */
export function nodeToValue(node: JsonNode): JsonValue {
  switch (node.kind) {
    case 'primitive':
      return node.value;
    case 'array':
      return node.items.map((item) => nodeToValue(item));
    case 'object': {
      const out = createObject();
      for (const member of node.members) out[member.key] = nodeToValue(member.value);
      return out;
    }
  }
}

/** Deep equality of JSON values. Object key order is irrelevant; array order is not. */
export function jsonEqual(a: JsonValue, b: JsonValue): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => jsonEqual(item, b[index] as JsonValue));
  }
  if (Array.isArray(b)) return false;
  const keysA = Object.keys(a);
  if (keysA.length !== Object.keys(b).length) return false;
  return keysA.every(
    (key) =>
      Object.prototype.hasOwnProperty.call(b, key) &&
      jsonEqual(a[key] as JsonValue, b[key] as JsonValue),
  );
}

/** Deep clone into prototype-less objects. */
export function cloneJson(value: JsonValue): JsonValue {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) return value.map((item) => cloneJson(item));
  const out = createObject();
  for (const key of Object.keys(value)) out[key] = cloneJson(value[key] as JsonValue);
  return out;
}

/** JSON text with object keys sorted, so equal values give equal strings (used as comparison keys). */
export function stableStringify(value: JsonValue): string {
  if (typeof value !== 'object' || value === null) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key] as JsonValue)}`).join(',')}}`;
}

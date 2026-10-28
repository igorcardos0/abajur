import { errnoCode, HooksInstallError, type HooksErrorCode } from './errors.ts';
import { realFs, sha256Hex, type FsOps } from './fs-ops.ts';
import {
  createObject,
  isPlainObject,
  jsonEqual,
  JsonSyntaxError,
  nodeToValue,
  parseJson,
  type JsonNode,
  type JsonObject,
  type JsonValue,
  type ObjectNode,
} from './json.ts';

/**
 * Strict reading and format-preserving writing of `settings.json` (SR-015, SR-016).
 *
 * Reading refuses anything Claude Code itself refuses (comments, trailing commas, a root that is not an object,
 * invalid UTF-8) plus duplicate keys, whose meaning is ambiguous. Writing copies every unchanged part of the file
 * byte for byte and formats only what is new, using the indentation, line ending and final newline that were
 * detected in the file.
 */

const MAX_BYTES = 8 * 1024 * 1024;
const BOM = new Uint8Array([0xef, 0xbb, 0xbf]);

export interface TextStyle {
  readonly eol: '\n' | '\r\n';
  /** One indentation level (`'  '`, `'    '` or `'\t'`). */
  readonly indent: string;
  /** The text after the root object ends with a line break. */
  readonly finalNewline: boolean;
  /** One-line file: changed containers are written without whitespace. */
  readonly compact: boolean;
}

export const DEFAULT_STYLE: TextStyle = {
  eol: '\n',
  indent: '  ',
  finalNewline: true,
  compact: false,
};

export interface ParsedSettings {
  /** `missing` = no file; `blank` = 0 bytes or only whitespace; `content` = a JSON object. */
  readonly state: 'missing' | 'blank' | 'content';
  readonly bom: boolean;
  /** Decoded text without the BOM. */
  readonly text: string;
  readonly root: ObjectNode | null;
  readonly value: JsonObject;
  readonly style: TextStyle;
}

function fail(code: HooksErrorCode, path: string, reason: string): HooksInstallError {
  return new HooksInstallError(code, `settings file ${path}: ${reason}`, { path });
}

function hasBom(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
}

function detectStyle(text: string, root: ObjectNode): TextStyle {
  const body = text.slice(root.start, root.end);
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/\n/g) ?? []).length - crlf;
  const eol = crlf > 0 && crlf >= lf ? '\r\n' : '\n';
  const indentMatch = /\n([ \t]+)[^ \t\r\n]/.exec(body);
  let indent = DEFAULT_STYLE.indent;
  const found = indentMatch?.[1];
  if (found !== undefined) indent = found.startsWith('\t') ? '\t' : found;
  const finalNewline = text.slice(root.end).includes('\n');
  const compact = root.members.length > 0 && !body.includes('\n');
  return { eol, indent, finalNewline, compact };
}

/**
 * Parses the bytes of a settings file (`null` = the file does not exist). Pure.
 * Throws {@link HooksInstallError} citing `path` and, for syntax errors, the line and column.
 */
export function parseSettingsBytes(bytes: Uint8Array | null, path: string): ParsedSettings {
  if (bytes === null) {
    return {
      state: 'missing',
      bom: false,
      text: '',
      root: null,
      value: createObject(),
      style: DEFAULT_STYLE,
    };
  }
  if (bytes.length > MAX_BYTES) throw fail('SETTINGS_TOO_LARGE', path, 'file is larger than 8 MiB');
  const bom = hasBom(bytes);
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      bom ? bytes.subarray(3) : bytes,
    );
  } catch {
    throw fail('SETTINGS_NOT_UTF8', path, 'content is not valid UTF-8');
  }
  if (/^[ \t\r\n]*$/.test(text)) {
    return { state: 'blank', bom, text, root: null, value: createObject(), style: DEFAULT_STYLE };
  }

  let node: JsonNode;
  try {
    node = parseJson(text);
  } catch (error) {
    if (error instanceof JsonSyntaxError) {
      const where = `line ${String(error.line)}, column ${String(error.column)}`;
      switch (error.syntaxCode) {
        case 'COMMENTS_NOT_ALLOWED':
          throw fail(
            'SETTINGS_COMMENTS_NOT_ALLOWED',
            path,
            `comments are not valid JSON (${where})`,
          );
        case 'TRAILING_COMMA':
          throw fail('SETTINGS_TRAILING_COMMA', path, `trailing comma (${where})`);
        case 'DUPLICATE_KEY':
          throw fail('SETTINGS_DUPLICATE_KEY', path, `duplicate key (${where})`);
        default:
          throw fail('SETTINGS_INVALID_JSON', path, `invalid JSON (${where})`);
      }
    }
    throw error;
  }
  if (node.kind !== 'object')
    throw fail('SETTINGS_ROOT_NOT_OBJECT', path, 'the root is not a JSON object');
  return {
    state: 'content',
    bom,
    text,
    root: node,
    value: nodeToValue(node) as JsonObject,
    style: detectStyle(text, node),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Rendering

interface RenderContext {
  readonly text: string;
  readonly style: TextStyle;
}

function indentOf(ctx: RenderContext, depth: number): string {
  return ctx.style.compact ? '' : ctx.style.indent.repeat(depth);
}

function renderValue(
  value: JsonValue,
  orig: JsonNode | undefined,
  depth: number,
  ctx: RenderContext,
): string {
  // Unchanged branch: copy the original characters (keeps numbers, escapes and the user's layout).
  if (orig !== undefined && jsonEqual(nodeToValue(orig), value))
    return ctx.text.slice(orig.start, orig.end);
  if (Array.isArray(value))
    return renderArray(value, orig?.kind === 'array' ? orig.items : undefined, depth, ctx);
  if (isPlainObject(value))
    return renderObject(value, orig?.kind === 'object' ? orig : undefined, depth, ctx);
  return JSON.stringify(value);
}

function renderObject(
  value: JsonObject,
  orig: ObjectNode | undefined,
  depth: number,
  ctx: RenderContext,
): string {
  const originals = new Map((orig?.members ?? []).map((member) => [member.key, member] as const));
  const present = new Set(Object.keys(value));
  // Original order first (also for integer-like keys, which JS objects would reorder), then new keys.
  const keys = [...originals.keys()].filter((key) => present.has(key));
  for (const key of Object.keys(value)) if (!originals.has(key)) keys.push(key);
  if (keys.length === 0) return '{}';

  const nl = ctx.style.compact ? '' : ctx.style.eol;
  const colon = ctx.style.compact ? ':' : ': ';
  const lines = keys.map((key) => {
    const member = originals.get(key);
    const keyText =
      member === undefined ? JSON.stringify(key) : ctx.text.slice(member.keyStart, member.keyEnd);
    return `${indentOf(ctx, depth + 1)}${keyText}${colon}${renderValue(value[key] as JsonValue, member?.value, depth + 1, ctx)}`;
  });
  return `{${nl}${lines.join(`,${nl}`)}${nl}${indentOf(ctx, depth)}}`;
}

function renderArray(
  value: JsonValue[],
  origItems: readonly JsonNode[] | undefined,
  depth: number,
  ctx: RenderContext,
): string {
  if (value.length === 0) return '[]';
  if (
    origItems === undefined &&
    !ctx.style.compact &&
    value.every((v) => typeof v !== 'object' || v === null)
  ) {
    const inline = `[${value.map((v) => JSON.stringify(v)).join(', ')}]`;
    if (inline.length <= 80) return inline;
  }
  const used = new Set<number>();
  let cursor = 0;
  const parts = value.map((item, index) => {
    let match: JsonNode | undefined;
    if (origItems !== undefined) {
      // Prefer an identical original element (in order), so unchanged user entries are copied verbatim.
      for (let i = cursor; i < origItems.length; i++) {
        const candidate = origItems[i];
        if (candidate !== undefined && !used.has(i) && jsonEqual(nodeToValue(candidate), item)) {
          match = candidate;
          used.add(i);
          cursor = i + 1;
          break;
        }
      }
      const sameIndex = origItems[index];
      if (match === undefined && sameIndex !== undefined && !used.has(index)) match = sameIndex;
    }
    return `${indentOf(ctx, depth + 1)}${renderValue(item, match, depth + 1, ctx)}`;
  });
  const nl = ctx.style.compact ? '' : ctx.style.eol;
  return `[${nl}${parts.join(`,${nl}`)}${nl}${indentOf(ctx, depth)}]`;
}

/** Bytes of the file after replacing the root with `next`; everything outside the changed branches is copied. */
export function renderSettings(parsed: ParsedSettings, next: JsonObject): Uint8Array {
  let text: string;
  if (parsed.root === null) {
    const ctx: RenderContext = { text: '', style: DEFAULT_STYLE };
    text = renderValue(next, undefined, 0, ctx) + DEFAULT_STYLE.eol;
  } else {
    const ctx: RenderContext = { text: parsed.text, style: parsed.style };
    const rendered = renderValue(next, parsed.root, 0, ctx);
    text = parsed.text.slice(0, parsed.root.start) + rendered + parsed.text.slice(parsed.root.end);
  }
  const body = new TextEncoder().encode(text);
  if (!parsed.bom) return body;
  const out = new Uint8Array(BOM.length + body.length);
  out.set(BOM, 0);
  out.set(body, BOM.length);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Reading from disk

export interface SettingsSnapshot {
  readonly exists: boolean;
  readonly bytes: Uint8Array;
  readonly sha256: string;
  readonly mtimeMs: number;
}

/** Bytes, SHA-256 and mtime of the file (SR-018). A missing file is a valid snapshot with `exists: false`. */
export async function readSnapshot(path: string, fs: FsOps = realFs): Promise<SettingsSnapshot> {
  try {
    const info = await fs.stat(path);
    const bytes = await fs.readFile(path);
    return { exists: true, bytes, sha256: sha256Hex(bytes), mtimeMs: info.mtimeMs };
  } catch (error) {
    if (errnoCode(error) === 'ENOENT') {
      const bytes = new Uint8Array(0);
      return { exists: false, bytes, sha256: sha256Hex(bytes), mtimeMs: 0 };
    }
    throw new HooksInstallError(
      'SETTINGS_READ_FAILED',
      `settings file ${path}: could not be read`,
      {
        path,
        cause: error,
      },
    );
  }
}

export function parseSnapshot(snapshot: SettingsSnapshot, path: string): ParsedSettings {
  return parseSettingsBytes(snapshot.exists ? snapshot.bytes : null, path);
}

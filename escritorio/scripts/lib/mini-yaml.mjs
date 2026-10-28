// Minimal, fail-closed YAML subset parser used by scripts/verify-supply-chain.mjs.
//
// Why not a YAML library: the verification must not add a dependency (SR-147 would require a new
// ficha, and the parser itself would become supply-chain surface). This parser only understands
// the subset that pnpm writes and that `pnpm-workspace.yaml` uses:
//   - block mappings and block sequences (spaces only, compact "key:\n- item" allowed);
//   - single-line plain, single-quoted and double-quoted scalars;
//   - single-line flow sequences/mappings ([a, b], {k: v});
//   - comments, blank lines and multiple documents (---).
// Anything else (anchors, aliases, tags, merge keys, block scalars, multi-line scalars, complex keys,
// duplicate keys, directives, tabs in indentation, invisible or non-ASCII space characters anywhere,
// keys outside printable ASCII) throws YamlSubsetError. The caller turns that into
// a FAIL: a construct we cannot read with certainty must never be treated as a passing policy.

export class YamlSubsetError extends Error {
  /**
   * @param {string} message
   * @param {number} [line]
   */
  constructor(message, line) {
    super(line ? `linha ${line}: ${message}` : message);
    this.name = 'YamlSubsetError';
    this.line = line;
  }
}

const RESERVED_START = new Set(['&', '*', '!', '|', '>', '%', '@', '`', '?']);

/**
 * Rejects line breaks that this parser would split differently from pnpm. The parser splits on "\n"
 * (CRLF allowed); pnpm's YAML reader also treats a lone CR, U+0085, U+2028 and U+2029 as line
 * breaks. A key hidden behind one of them would be invisible to the gate, so the text fails closed.
 * @param {string} text
 * @throws {YamlSubsetError}
 */
export function assertNoLooseBreaks(text) {
  const re = new RegExp('\r(?!\n)|[' + String.fromCharCode(0x85, 0x2028, 0x2029) + ']', 'g');
  const m = re.exec(text);
  if (!m) return;
  const line = text.slice(0, m.index).split('\n').length;
  const code = m[0].codePointAt(0)?.toString(16).toUpperCase().padStart(4, '0');
  throw new YamlSubsetError(
    `quebra de linha isolada (U+${code}) não suportada: o pnpm a trata como fim de linha e este leitor não`,
    line,
  );
}

// Characters that JS and pnpm's YAML reader (Rust) treat differently, or that are invisible in an editor
// and in a diff: control and format characters (U+FEFF, U+200B..U+200F, bidi controls U+202A..U+202E and
// U+2066..U+2069...), every space other than U+0020 (U+00A0, U+2000..U+200A, U+3000...), private-use and
// unassigned code points, and the Hangul/Khmer fillers that render as blank. Tab, LF and CR are allowed
// (CR only as part of CRLF, see assertNoLooseBreaks). SEC-012.
const INVISIBLE_RE =
  /(?![\t\n\r ])[\p{Cc}\p{Cf}\p{Zs}\p{Co}\p{Cn}\u3164\u115F\u1160\uFFA0\u17B4\u17B5]/u;

/**
 * Rejects invisible or non-ASCII whitespace characters anywhere in the text (comments included: a bidi
 * control in a comment can make a real key look commented out). A single BOM at the very start is
 * allowed. JS's trim() removes these characters around a key, while pnpm keeps them as part of the key
 * and ignores the setting: the gate would read a policy that pnpm does not apply.
 * @param {string} text
 * @throws {YamlSubsetError}
 */
export function assertNoInvisibleChars(text) {
  const body = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const m = INVISIBLE_RE.exec(body);
  if (!m) return;
  const line = body.slice(0, m.index).split('\n').length;
  const code = m[0].codePointAt(0)?.toString(16).toUpperCase().padStart(4, '0');
  throw new YamlSubsetError(
    `caractere invisível ou espaço não ASCII (U+${code}) não suportado: o pnpm o lê como parte da chave/valor`,
    line,
  );
}

// YAML white space is only space and tab (String.prototype.trim also removes U+00A0, U+FEFF...).
/** @param {string} s */
const trimY = (s) => s.replace(/^[ \t]+|[ \t]+$/g, '');
/** @param {string} s */
const trimEndY = (s) => s.replace(/[ \t]+$/, '');
/** @param {string} s */
const trimStartY = (s) => s.replace(/^[ \t]+/, '');

/**
 * Parses every document of a YAML text. Empty documents are dropped.
 * @param {string} text
 * @returns {unknown[]}
 */
export function parseYamlDocuments(text) {
  assertNoLooseBreaks(text);
  assertNoInvisibleChars(text);
  const rawLines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  /** @type {{ indent: number, text: string, n: number }[][]} */
  const docs = [];
  /** @type {{ indent: number, text: string, n: number }[]} */
  let current = [];
  rawLines.forEach((raw, idx) => {
    const n = idx + 1;
    if (/^---([ \t]|$)/.test(raw)) {
      if (trimY(stripComment(raw.slice(3), n)) !== '') {
        throw new YamlSubsetError('conteúdo na mesma linha de "---" não suportado', n);
      }
      if (current.length > 0) docs.push(current);
      current = [];
      return;
    }
    if (/^\.\.\.([ \t]|$)/.test(raw)) {
      if (current.length > 0) docs.push(current);
      current = [];
      return;
    }
    if (raw.startsWith('%')) throw new YamlSubsetError('diretivas YAML não suportadas', n);
    const line = toLine(raw, n);
    if (line) current.push(line);
  });
  if (current.length > 0) docs.push(current);
  return docs.map((lines) => {
    const ctx = { lines, i: 0 };
    const value = parseBlock(ctx, lines[0].indent);
    if (ctx.i < lines.length) {
      throw new YamlSubsetError('indentação inconsistente', lines[ctx.i].n);
    }
    return value;
  });
}

/**
 * Parses a YAML text that must contain exactly one document.
 * @param {string} text
 * @returns {unknown}
 */
export function parseYaml(text) {
  const docs = parseYamlDocuments(text);
  if (docs.length !== 1) {
    throw new YamlSubsetError(`esperado 1 documento YAML, encontrados ${docs.length}`);
  }
  return docs[0];
}

/**
 * @param {string} raw
 * @param {number} n
 */
function toLine(raw, n) {
  const leading = /^[ \t]*/.exec(raw)?.[0] ?? '';
  const content = trimEndY(stripComment(raw.slice(leading.length), n));
  if (content === '') return null;
  if (leading.includes('\t')) throw new YamlSubsetError('tabulação na indentação', n);
  return { indent: leading.length, text: content, n };
}

/**
 * Removes a trailing comment. A quote only opens a quoted scalar at the start of a token, so an
 * apostrophe inside a plain scalar ("isn't") is not taken as a quote.
 * @param {string} s
 * @param {number} n
 */
function stripComment(s, n) {
  let quote = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote === "'") {
      if (c === "'") {
        if (s[i + 1] === "'") i++;
        else quote = '';
      }
      continue;
    }
    if (quote === '"') {
      if (c === '\\') i++;
      else if (c === '"') quote = '';
      continue;
    }
    if (c === '#' && (i === 0 || s[i - 1] === ' ' || s[i - 1] === '\t')) return s.slice(0, i);
    if ((c === "'" || c === '"') && opensQuote(s, i)) quote = c;
  }
  if (quote)
    throw new YamlSubsetError('escalar entre aspas sem fechamento (multilinha não suportado)', n);
  return s;
}

/**
 * @param {string} s
 * @param {number} i
 */
function opensQuote(s, i) {
  let j = i - 1;
  while (j >= 0 && (s[j] === ' ' || s[j] === '\t')) j--;
  if (j < 0) return true;
  if ('[{,'.includes(s[j])) return true;
  // After "key:" or "- " a quoted scalar may start (there must be whitespace before the quote).
  return j < i - 1 && (s[j] === ':' || s[j] === '-');
}

/** @param {string} t */
function isSeqItem(t) {
  return t === '-' || t.startsWith('- ');
}

/**
 * @param {{ lines: { indent: number, text: string, n: number }[], i: number }} ctx
 * @param {number} indent
 */
function parseBlock(ctx, indent) {
  const first = ctx.lines[ctx.i];
  return isSeqItem(first.text) ? parseSeq(ctx, indent) : parseMap(ctx, indent);
}

/**
 * @param {{ lines: { indent: number, text: string, n: number }[], i: number }} ctx
 * @param {number} indent
 */
function parseMap(ctx, indent) {
  /** @type {Record<string, unknown>} */
  const obj = Object.create(null);
  while (ctx.i < ctx.lines.length) {
    const line = ctx.lines[ctx.i];
    if (line.indent < indent) break;
    if (line.indent > indent) throw new YamlSubsetError('indentação inesperada', line.n);
    if (isSeqItem(line.text)) throw new YamlSubsetError('item de lista no meio de um mapa', line.n);
    const kv = splitKey(line.text, line.n);
    if (!kv) throw new YamlSubsetError('esperado "chave: valor"', line.n);
    addKey(obj, kv.key, line.n);
    ctx.i++;
    const next = ctx.lines[ctx.i];
    if (kv.rest === '') {
      if (next && next.indent > indent) obj[kv.key] = parseBlock(ctx, next.indent);
      else if (next && next.indent === indent && isSeqItem(next.text)) {
        obj[kv.key] = parseSeq(ctx, indent);
      } else obj[kv.key] = null;
    } else {
      obj[kv.key] = parseInline(kv.rest, line.n);
      if (next && next.indent > indent) {
        throw new YamlSubsetError('continuação multilinha não suportada', next.n);
      }
    }
  }
  return obj;
}

/**
 * @param {{ lines: { indent: number, text: string, n: number }[], i: number }} ctx
 * @param {number} indent
 */
function parseSeq(ctx, indent) {
  /** @type {unknown[]} */
  const arr = [];
  while (ctx.i < ctx.lines.length) {
    const line = ctx.lines[ctx.i];
    if (line.indent < indent) break;
    if (line.indent > indent) throw new YamlSubsetError('indentação inesperada', line.n);
    if (!isSeqItem(line.text)) break;
    const afterDash = line.text.slice(1);
    const rest = trimStartY(afterDash);
    if (rest === '') {
      ctx.i++;
      const next = ctx.lines[ctx.i];
      arr.push(next && next.indent > indent ? parseBlock(ctx, next.indent) : null);
      continue;
    }
    const innerIndent = indent + 1 + (afterDash.length - rest.length);
    if (isSeqItem(rest) || (!/^[[{]/.test(rest) && splitKey(rest, line.n))) {
      // "- key: value" or "- - item": the content is a nested block that starts on this line.
      ctx.lines[ctx.i] = { indent: innerIndent, text: rest, n: line.n };
      arr.push(parseBlock(ctx, innerIndent));
      continue;
    }
    arr.push(parseInline(rest, line.n));
    ctx.i++;
    const next = ctx.lines[ctx.i];
    if (next && next.indent > indent) {
      throw new YamlSubsetError('continuação multilinha não suportada', next.n);
    }
  }
  return arr;
}

/**
 * @param {Record<string, unknown>} obj
 * @param {string} key
 * @param {number} n
 */
function addKey(obj, key, n) {
  if (key === '<<') throw new YamlSubsetError('chave de merge "<<" não suportada', n);
  // Keys (plain or quoted, after escapes) are printable ASCII without spaces: pnpm settings, package
  // names and lockfile keys all are. A homoglyph or an escaped invisible character fails here (SEC-012).
  if (!/^[!-~]+$/.test(key)) {
    throw new YamlSubsetError(
      `chave ${JSON.stringify(key)} com caractere fora de ASCII imprimível (ou espaço) não suportada`,
      n,
    );
  }
  if (Object.hasOwn(obj, key)) throw new YamlSubsetError(`chave duplicada "${key}"`, n);
}

/**
 * Splits "key: rest". Returns null when the text is not a mapping entry.
 * @param {string} text
 * @param {number} n
 * @returns {{ key: string, rest: string } | null}
 */
function splitKey(text, n) {
  if (text[0] === "'" || text[0] === '"') {
    const { value, end } = readQuoted(text, 0, n);
    const after = text.slice(end);
    const m = /^[ \t]*:([ \t]|$)/.exec(after);
    if (!m) return null;
    return { key: value, rest: trimY(after.slice(m[0].length)) };
  }
  const m = /:([ \t]|$)/.exec(text);
  if (!m) return null;
  const key = trimY(text.slice(0, m.index));
  if (key === '' || RESERVED_START.has(key[0]) || key[0] === '[' || key[0] === '{') {
    if (key === '' || key[0] === '[' || key[0] === '{') return null;
    throw new YamlSubsetError(`chave com indicador YAML não suportado "${key}"`, n);
  }
  return { key, rest: trimY(text.slice(m.index + 1)) };
}

/**
 * @param {string} s
 * @param {number} n
 */
function parseInline(s, n) {
  if (s[0] === "'" || s[0] === '"') {
    const { value, end } = readQuoted(s, 0, n);
    if (trimY(s.slice(end)) !== '')
      throw new YamlSubsetError('texto depois do escalar entre aspas', n);
    return value;
  }
  if (s[0] === '[' || s[0] === '{') {
    const r = parseFlow(s, 0, n);
    if (trimY(s.slice(r.pos)) !== '')
      throw new YamlSubsetError('texto depois da coleção em linha', n);
    return r.value;
  }
  if (RESERVED_START.has(s[0])) {
    throw new YamlSubsetError(`indicador YAML não suportado "${s[0]}"`, n);
  }
  if (/:[ \t]/.test(s)) throw new YamlSubsetError('": " dentro de um escalar simples', n);
  return resolvePlain(s);
}

/**
 * YAML 1.2 core schema, restricted: only decimal integers without leading zeros become numbers.
 * Everything that some parser could read differently (0x.., 0o.., 0123, floats, yes/no) stays a
 * string, so a strict === check on it fails instead of passing.
 * @param {string} s
 */
function resolvePlain(s) {
  if (/^(true|True|TRUE)$/.test(s)) return true;
  if (/^(false|False|FALSE)$/.test(s)) return false;
  if (/^(null|Null|NULL|~)$/.test(s)) return null;
  if (/^[-+]?(0|[1-9][0-9]*)$/.test(s)) return Number(s);
  return s;
}

/**
 * @param {string} s
 * @param {number} start
 * @param {number} n
 */
function readQuoted(s, start, n) {
  const q = s[start];
  let out = '';
  for (let i = start + 1; i < s.length; i++) {
    const c = s[i];
    if (q === "'") {
      if (c === "'") {
        if (s[i + 1] === "'") {
          out += "'";
          i++;
          continue;
        }
        return { value: out, end: i + 1 };
      }
      out += c;
      continue;
    }
    if (c === '"') return { value: out, end: i + 1 };
    if (c !== '\\') {
      out += c;
      continue;
    }
    const e = s[++i];
    const simple = { '\\': '\\', '"': '"', '/': '/', n: '\n', t: '\t', r: '\r', 0: '\0' };
    if (e in simple) out += simple[/** @type {keyof typeof simple} */ (e)];
    else if (e === 'x' || e === 'u') {
      const len = e === 'x' ? 2 : 4;
      const hex = s.slice(i + 1, i + 1 + len);
      if (!new RegExp(`^[0-9a-fA-F]{${len}}$`).test(hex)) {
        throw new YamlSubsetError('escape hexadecimal inválido', n);
      }
      out += String.fromCharCode(parseInt(hex, 16));
      i += len;
    } else throw new YamlSubsetError(`escape "\\${e ?? ''}" não suportado`, n);
  }
  throw new YamlSubsetError('escalar entre aspas sem fechamento', n);
}

/**
 * @param {string} s
 * @param {number} pos
 * @param {number} n
 * @returns {{ value: unknown, pos: number }}
 */
function parseFlow(s, pos, n) {
  const skip = () => {
    while (pos < s.length && s[pos] === ' ') pos++;
  };
  /** @param {boolean} isKey */
  const scalar = (isKey) => {
    skip();
    if (s[pos] === "'" || s[pos] === '"') {
      const r = readQuoted(s, pos, n);
      pos = r.end;
      return r.value;
    }
    const startPos = pos;
    while (pos < s.length) {
      const c = s[pos];
      if (',[]{}'.includes(c)) break;
      if (c === ':' && (pos + 1 >= s.length || ' ,]}'.includes(s[pos + 1]))) {
        if (isKey) break;
        throw new YamlSubsetError('":" dentro de um valor de coleção em linha', n);
      }
      pos++;
    }
    const text = trimY(s.slice(startPos, pos));
    if (text !== '' && RESERVED_START.has(text[0])) {
      throw new YamlSubsetError(`indicador YAML não suportado "${text[0]}"`, n);
    }
    return isKey ? text : text === '' ? null : resolvePlain(text);
  };
  const node = () => {
    skip();
    if (s[pos] === '[' || s[pos] === '{') {
      const r = parseFlow(s, pos, n);
      pos = r.pos;
      return r.value;
    }
    return scalar(false);
  };
  const open = s[pos];
  const close = open === '[' ? ']' : '}';
  pos++;
  /** @type {unknown[] | Record<string, unknown>} */
  const out = open === '[' ? [] : Object.create(null);
  skip();
  if (s[pos] === close) return { value: out, pos: pos + 1 };
  for (;;) {
    if (Array.isArray(out)) {
      out.push(node());
    } else {
      const key = /** @type {string} */ (scalar(true));
      skip();
      if (key === '' || s[pos] !== ':')
        throw new YamlSubsetError('esperado "chave: valor" em {}', n);
      pos++;
      addKey(out, key, n);
      skip();
      out[key] = s[pos] === ',' || s[pos] === '}' ? null : node();
    }
    skip();
    if (s[pos] === ',') {
      pos++;
      skip();
      if (s[pos] === close) return { value: out, pos: pos + 1 };
      continue;
    }
    if (s[pos] === close) return { value: out, pos: pos + 1 };
    throw new YamlSubsetError(`coleção em linha mal formada (esperado "," ou "${close}")`, n);
  }
}

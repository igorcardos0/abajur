/**
 * Builds the bytes of a settings file from plain data in a chosen layout (indent, line ending, BOM, final newline).
 * The layout is the one `JSON.stringify(value, null, indent)` produces, so a file written this way is "canonical":
 * the installer must give it back byte for byte after install + uninstall.
 */

export interface Layout {
  /** `'  '`, `'    '`, `'\t'` or `''` (one line). */
  readonly indent: string;
  readonly eol: '\n' | '\r\n';
  readonly bom: boolean;
  readonly finalNewline: boolean;
}

export const LF2: Layout = { indent: '  ', eol: '\n', bom: false, finalNewline: true };
export const CRLF4: Layout = { indent: '    ', eol: '\r\n', bom: false, finalNewline: true };
export const BOM_TAB: Layout = { indent: '\t', eol: '\n', bom: true, finalNewline: false };

export function formatText(text: string, layout: Layout): Uint8Array {
  const body = layout.eol === '\n' ? text : text.replace(/\n/g, layout.eol);
  const full = body + (layout.finalNewline ? layout.eol : '');
  const encoded = new TextEncoder().encode(full);
  if (!layout.bom) return encoded;
  const out = new Uint8Array(3 + encoded.length);
  out.set([0xef, 0xbb, 0xbf], 0);
  out.set(encoded, 3);
  return out;
}

/** Bytes of `value` in `layout` (value is plain JSON data). */
export function formatJson(value: unknown, layout: Layout): Uint8Array {
  const text = JSON.stringify(value, null, layout.indent === '' ? undefined : layout.indent);
  return formatText(text, layout);
}

export function decode(bytes: Uint8Array): string {
  const bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  return new TextDecoder('utf-8').decode(bom ? bytes.subarray(3) : bytes);
}

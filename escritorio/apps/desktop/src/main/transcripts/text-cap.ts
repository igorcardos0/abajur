// Bounded, masked text for the renderer (SR-075): at most N UTF-8 bytes, cut on a code point boundary and never in
// the middle of a `[REDACTED:...]` (or `[IMAGEM_OMITIDA]`) marker, so a cut can never reveal part of a masked value.

export const DOCUMENT_READ_MAX_BYTES = 1024 * 1024;
export const DOCUMENT_RETURN_MAX_BYTES = 64 * 1024;

const MARKER_OPENERS = ['[REDACTED:', '[IMAGEM_OMITIDA'];

/** Cuts `text` to at most `maxBytes` UTF-8 bytes. `truncated` = something was dropped. */
export function capText(
  text: string,
  maxBytes: number = DOCUMENT_RETURN_MAX_BYTES,
): { text: string; truncated: boolean } {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return { text, truncated: false };
  let bytes = 0;
  let cut = 0;
  for (const ch of text) {
    const size = Buffer.byteLength(ch, 'utf8');
    if (bytes + size > maxBytes) break;
    bytes += size;
    cut += ch.length;
  }
  for (const opener of MARKER_OPENERS) {
    const open = text.lastIndexOf(opener, cut - 1);
    if (open === -1) continue;
    const close = text.indexOf(']', open);
    if (close === -1 || close >= cut) cut = Math.min(cut, open);
  }
  return { text: text.slice(0, cut), truncated: true };
}

/** UTF-8 decode with replacement; a multi-byte sequence cut at the end of a partial read is dropped, not replaced. */
export function decodeUtf8(bytes: Uint8Array, partial: boolean): string {
  let end = bytes.length;
  if (partial) {
    // Walk back over continuation bytes to the start of the last sequence and drop it if incomplete.
    let i = end - 1;
    let continuation = 0;
    while (i >= 0 && continuation < 3 && ((bytes[i] ?? 0) & 0xc0) === 0x80) {
      i -= 1;
      continuation += 1;
    }
    const lead = bytes[i] ?? 0;
    const need = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
    if (i >= 0 && need > continuation + 1) end = i;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, end));
}

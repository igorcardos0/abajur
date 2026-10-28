// The wall board of the scene (RF-11) shows up to three short lines of `docs/techlead/status.md`. The text is the project's
// own file and counts as untrusted: it is reduced to plain text here (no Markdown, no control or bidi characters) and the
// engine draws it with its pixel font, truncating with an ellipsis.
const MAX_LINES = 3;
const MAX_CHARS = 24;

/** C0/C1 controls, zero-width and bidi formatting characters. */
function isInvisible(codePoint: number): boolean {
  return (
    codePoint < 0x20 ||
    (codePoint >= 0x7f && codePoint <= 0x9f) ||
    (codePoint >= 0x200b && codePoint <= 0x200f) ||
    (codePoint >= 0x202a && codePoint <= 0x202e) ||
    (codePoint >= 0x2066 && codePoint <= 0x2069)
  );
}

function stripInvisible(text: string): string {
  let out = '';
  for (const char of text) {
    out += isInvisible(char.codePointAt(0) ?? 0) ? ' ' : char;
  }
  return out;
}

/** Plain text lines for `SceneState.board`: the first three non-empty lines, Markdown markers removed. */
export function boardLines(markdown: string): string[] {
  const lines: string[] = [];
  for (const raw of markdown.split(/\r?\n/)) {
    const plain = stripInvisible(raw)
      .replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s*)+/, '')
      .replace(/[`*_|~]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (plain === '') continue;
    lines.push(Array.from(plain).slice(0, MAX_CHARS).join(''));
    if (lines.length === MAX_LINES) break;
  }
  return lines;
}

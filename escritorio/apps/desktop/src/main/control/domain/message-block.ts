// SR-036: the user's text reaches the agent as ONE block with a fixed label, the message id and delimiters.
// Everything in the text that could fake that framing (the label, the delimiters, system-reminder tags, control and
// bidi/invisible characters) is removed or neutralised. Never truncates: the caller decides what to do with a big block.
// Pure: no I/O, no clock.
// Note: code points are written as \u{...} (with the `u` flag) on purpose, so no invisible character lives in this file.
import { MESSAGE_ID_PATTERN } from '@escritorio/contracts';

/**
 * Fixed label of the block (SR-036). C-14 (2026-10-28): the product is the Abajur; the code name "Escritório" no longer
 * reaches the agent nor the transcript. The old label is still neutralised in the user's text (`LABEL_SOURCE`), so a
 * team instruction that still names it can never be imitated either.
 */
export const MESSAGE_LABEL = 'Mensagem do usuário via Abajur';
export const MESSAGE_END_LABEL = 'Fim da mensagem';

/** Units are UTF-16 code units, as counted by `String.prototype.length` (the Claude Code cap is in these units too). */
export function utf16Length(s: string): number {
  return s.length;
}

/** True for the code points `sanitizeUserText` removes (everything except `\n` and `\t`). */
function isStrippedCodePoint(cp: number): boolean {
  return (
    // C0 controls except \t (0x09) and \n (0x0A); \r is turned into \n before this runs.
    (cp <= 0x1f && cp !== 0x09 && cp !== 0x0a) ||
    // DEL and C1 controls.
    (cp >= 0x7f && cp <= 0x9f) ||
    // Arabic letter mark, zero width (200B-200D) and LRM/RLM (200E-200F).
    cp === 0x061c ||
    (cp >= 0x200b && cp <= 0x200f) ||
    // Bidi embeddings/overrides and isolates.
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0x2066 && cp <= 0x2069) ||
    // Word joiner and BOM / zero width no-break space.
    cp === 0x2060 ||
    cp === 0xfeff ||
    // Unicode "tag" characters: invisible, used to smuggle instructions in plain sight.
    (cp >= 0xe0000 && cp <= 0xe007f)
  );
}

const LINE_BREAKS = /\r\n?|\u{2028}|\u{2029}/gu;

/**
 * Removes C0/C1 controls (except `\n` and `\t`), bidi controls and zero-width characters; turns `\r\n`, `\r`,
 * U+2028 and U+2029 into `\n`; replaces lone surrogates by U+FFFD so the text is always valid UTF-8/JSON.
 * Idempotent.
 */
export function sanitizeUserText(text: string): string {
  const unified = text.toWellFormed().replace(LINE_BREAKS, '\n');
  let out = '';
  for (const char of unified) {
    // `for..of` iterates by code point, so `codePointAt(0)` is always defined.
    if (!isStrippedCodePoint(char.codePointAt(0) ?? 0)) out += char;
  }
  return out;
}

// The label, tolerant to case, any whitespace between the words and accents typed as base letter + combining acute.
// Both the current label ("via Abajur") and the old one ("via Escritório", C-14) are neutralised.
const LABEL_SOURCE = String.raw`Mensagem\s+do\s+usu(?:á|a\u{301}?)rio\s+via\s+(?:Abajur|Escrit(?:ó|o\u{301}?)rio)`;
const END_SOURCE = String.raw`Fim\s+da\s+mensagem`;
/** `[` that opens our label or our end delimiter. */
const OPEN_DELIMITER = new RegExp(String.raw`\[(?=\s*(?:${LABEL_SOURCE}|${END_SOURCE}))`, 'giu');
/** The label itself, with or without bracket. */
const BARE_LABEL = new RegExp(LABEL_SOURCE, 'giu');
/** `<` that opens a (closing) system-reminder tag. */
const SYSTEM_REMINDER_OPEN = /<(?=\s*\/?\s*system-reminder)/giu;

/** Fullwidth left square bracket and fullwidth less-than sign. */
const FULLWIDTH_BRACKET = '\u{FF3B}';
const FULLWIDTH_LESS_THAN = '\u{FF1C}';
/** Visible marker inserted after the first word of a quoted label. */
const QUOTED_MARKER = '\u{2039}citado\u{203A}';

/**
 * Neutralisation rule (applied after `sanitizeUserText`, so invisible characters cannot be used to split a match):
 *  1. `[` before the label or before "Fim da mensagem" becomes the fullwidth bracket (U+FF3B): the delimiter
 *     can no longer be written by the user, but the text stays readable and keeps its length;
 *  2. every remaining occurrence of the label gets a visible marker after its first word
 *     ("Mensagem‹citado› do usuário via Abajur"), so the exact label only exists in the real header;
 *  3. `<` before `system-reminder` / `/system-reminder` becomes the fullwidth less-than (U+FF1C).
 * Idempotent: the output contains none of the patterns.
 */
export function neutralizeFraming(text: string): string {
  return text
    .replace(OPEN_DELIMITER, FULLWIDTH_BRACKET)
    .replace(BARE_LABEL, (match) => match.replace(/^\S+/u, (word) => word + QUOTED_MARKER))
    .replace(SYSTEM_REMINDER_OPEN, FULLWIDTH_LESS_THAN);
}

/**
 * Builds the single block that is delivered to the agent:
 * ```
 * [Mensagem do usuário via Abajur · id <messageId>]
 * <sanitised and neutralised text>
 * [Fim da mensagem <messageId>]
 * ```
 * Never truncates (the caller compares `utf16Length` with MAX_CONTEXT_UNITS). `messageId` is ours (UUIDv7); anything
 * outside the id alphabet is a programming error and throws without echoing the value.
 */
export function formatMessageBlock(messageId: string, userText: string): string {
  if (!MESSAGE_ID_PATTERN.test(messageId))
    throw new RangeError('formatMessageBlock: invalid message id');
  const body = neutralizeFraming(sanitizeUserText(userText));
  return `[${MESSAGE_LABEL} \u{B7} id ${messageId}]\n${body}\n[${MESSAGE_END_LABEL} ${messageId}]`;
}

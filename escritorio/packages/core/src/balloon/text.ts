/**
 * Text primitives of the balloon (docs/design/ux/baloes.md §5-§6): cleaning of untrusted text and truncation in
 * code points. Pure; every number and range comes from the dictionary.
 */
import type { BalloonDictionary } from './dictionary.ts';

const ESC = String.fromCharCode(0x1b);
/** ANSI: CSI ("ESC [ ... letter") and ESC + 1 character (baloes.md §6). Removed before the control ranges. */
const ANSI = new RegExp(`${ESC}\\[[0-9;?]*[ -/]*[@-~]|${ESC}[@-_]`, 'g');
const SPACE_CONTROLS = /[\t\v\f]/g;
const LINE_BREAKS = /\r\n|\r|\n/;
const ANY_BREAK = /[\t\n\v\f\r]/g;
const WHITESPACE = /\s+/g;

/** "U+0000-U+001F" list -> character class regex (global, unicode). */
function rangeRegex(ranges: readonly string[]): RegExp {
  const parts = ranges.map((range) => {
    const [from, to] = range.split('-').map((part) => `\\u{${part.replace('U+', '')}}`);
    return to === undefined ? (from ?? '') : `${from ?? ''}-${to}`;
  });
  return new RegExp(`[${parts.join('')}]`, 'gu');
}

export interface TextTools {
  /** Number of code points. */
  length: (text: string) => number;
  /** Cuts the end and appends the ellipsis so that the result has at most `budget` code points. */
  truncateEnd: (text: string, budget: number) => string;
  /** Cuts the start and prepends the ellipsis so that the result has at most `budget` code points. */
  truncateStart: (text: string, budget: number) => string;
  /** Section 6 cleaning: ANSI, invisible/bidi/control characters, whitespace. `null` when nothing is left. */
  clean: (raw: string | undefined) => string | null;
  /** Same as `clean`, but line breaks survive as "\n" (they separate commands, baloes.md §7). */
  cleanCommand: (raw: string | undefined) => string | null;
  /** True when the (already cleaned) text carries the redaction marker, in any letter case. */
  isRedacted: (text: string) => boolean;
  ellipsis: string;
}

export function createTextTools(dict: BalloonDictionary): TextTools {
  const strip = rangeRegex(dict.extraction.stripRanges);
  const marker = dict.extraction.redactedMarker.toLowerCase();
  const { ellipsis } = dict;

  const chars = (text: string): string[] => Array.from(text);
  const length = (text: string): number => chars(text).length;

  const truncateEnd = (text: string, budget: number): string => {
    const all = chars(text);
    if (all.length <= budget) return text;
    return `${all.slice(0, Math.max(0, budget - 1)).join('')}${ellipsis}`;
  };

  const truncateStart = (text: string, budget: number): string => {
    const all = chars(text);
    if (all.length <= budget) return text;
    return `${ellipsis}${all.slice(all.length - Math.max(0, budget - 1)).join('')}`;
  };

  const collapse = (text: string): string =>
    text.replace(strip, '').replace(WHITESPACE, ' ').trim();

  // Tabs and line breaks are control characters (C0), and the range removal would weld the words around them
  // ("pnpm<TAB>test" -> "pnpmtest"); they are turned into spaces first. Deviation from the letter of §6, recorded in
  // the report: the spec itself says that a line break separates commands (§7), which is impossible otherwise.
  const clean = (raw: string | undefined): string | null => {
    if (raw === undefined) return null;
    const text = collapse(raw.replace(ANSI, '').replace(ANY_BREAK, ' '));
    return text === '' ? null : text;
  };

  const cleanCommand = (raw: string | undefined): string | null => {
    if (raw === undefined) return null;
    const lines = raw
      .replace(ANSI, '')
      .split(LINE_BREAKS)
      .map((line) => collapse(line.replace(SPACE_CONTROLS, ' ')))
      .filter((line) => line !== '');
    return lines.length === 0 ? null : lines.join('\n');
  };

  const isRedacted = (text: string): boolean => text.toLowerCase().includes(marker);

  return { length, truncateEnd, truncateStart, clean, cleanCommand, isRedacted, ellipsis };
}

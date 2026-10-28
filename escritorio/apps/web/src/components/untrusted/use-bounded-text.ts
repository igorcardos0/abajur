'use client';

import { useMemo, useState } from 'react';

import { MAX_FIELD_BYTES, byteLength, truncateToBytes } from './sanitize';

const noop = (): void => undefined;

export interface BoundedText {
  readonly shown: string;
  readonly totalBytes: number;
  readonly shownBytes: number;
  readonly truncated: boolean;
  readonly showMore: () => void;
}

/**
 * Shows at most 64 KB of a field and pages in 64 KB more per "Mostrar mais" (SR-109). Cuts on a code point and,
 * when possible, on a line boundary so rows are not split.
 */
export function useBoundedText(text: string, pageBytes = MAX_FIELD_BYTES): BoundedText {
  const [pages, setPages] = useState(1);
  return useMemo(() => {
    const totalBytes = byteLength(text);
    const limit = pageBytes * pages;
    if (totalBytes <= limit) {
      return { shown: text, totalBytes, shownBytes: totalBytes, truncated: false, showMore: noop };
    }
    let shown = truncateToBytes(text, limit);
    const lastBreak = shown.lastIndexOf('\n');
    if (lastBreak > shown.length - 2048 && lastBreak > 0) shown = shown.slice(0, lastBreak);
    return {
      shown,
      totalBytes,
      shownBytes: byteLength(shown),
      truncated: true,
      showMore: () => {
        setPages((p) => p + 1);
      },
    };
  }, [text, pageBytes, pages]);
}

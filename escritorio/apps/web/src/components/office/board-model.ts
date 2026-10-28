// The wall board (RF-11) comes from `docs/techlead/status.md` as masked Markdown (`getSessionBoard`). The contract has no
// structured wave (lacuna L-02), so only two numbers are read from the text, with a strict pattern; everything else
// stays Markdown shown inside <UntrustedContent/>. Pure.
export interface Wave {
  readonly current: number;
  readonly total: number;
}

/** "Onda 2 de 4" / "Onda 2/4" near the start of the document. Numbers only; `null` when absent or implausible. */
export function parseWave(markdown: string): Wave | null {
  const head = markdown.slice(0, 4096);
  const match = /\bonda\s+(\d{1,3})\s*(?:de|\/)\s*(\d{1,3})\b/i.exec(head);
  if (!match) return null;
  const current = Number.parseInt(match[1] ?? '', 10);
  const total = Number.parseInt(match[2] ?? '', 10);
  if (
    !Number.isFinite(current) ||
    !Number.isFinite(total) ||
    current < 1 ||
    total < 1 ||
    current > total
  ) {
    return null;
  }
  return { current, total };
}

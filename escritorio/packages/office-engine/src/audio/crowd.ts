// Crowd rule of the keyboard (sons.md §3.1): only the N typing agents nearest to the camera center are audible,
// and the keyboard drops `attenuationDbPerDoubling` dB each time the number of audible sources doubles.

export interface Typist {
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

export interface CrowdSelection {
  /** Ids of the audible typists (nearest first). */
  readonly audible: ReadonlySet<string>;
  /** Gain change (≤ 0 dB) to apply to every key of the audible typists. */
  readonly attenuationDb: number;
}

/** Picks the `maxSources` typists nearest to `center` (ties: smaller id) and the shared attenuation. */
export function selectCrowd(
  typists: readonly Typist[],
  center: { readonly x: number; readonly y: number },
  maxSources: number,
  attenuationDbPerDoubling: number,
): CrowdSelection {
  const ranked = typists
    .map((t) => ({ id: t.id, d: (t.x - center.x) ** 2 + (t.y - center.y) ** 2 }))
    .sort((a, b) => a.d - b.d || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, Math.max(1, maxSources));
  const count = ranked.length;
  return {
    audible: new Set(ranked.map((r) => r.id)),
    // 1 source: 0 dB; 2: -3 dB; 4: -6 dB (`-3 * log2(n)` with the JSON's 3 dB per doubling).
    attenuationDb: count <= 1 ? 0 : -attenuationDbPerDoubling * Math.log2(count),
  };
}

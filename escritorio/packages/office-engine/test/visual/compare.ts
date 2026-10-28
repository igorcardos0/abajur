// Pixel comparison of the visual test (pure; unit tested in compare.test.ts).
//
// Metric: for every pixel, d = max over R, G, B of |actual − expected| (alpha is 255 on both sides).
//   - compared pixels: every pixel outside the mask
//   - within:          compared pixels with d ≤ tolerance (2: GPU 8-bit rounding of tint products, see README)
//   - maxDiff:         largest d among the compared pixels
// Pass: within / compared ≥ minMatch AND maxDiff ≤ maxDiffAllowed (both documented in the README).
// The mask only holds documented, explained differences (UI placed by the UX rules), never a loose tolerance.

export interface MaskRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly reason: string;
}

export interface CompareOptions {
  readonly tolerance: number;
  readonly mask?: readonly MaskRect[];
}

export interface CompareResult {
  readonly width: number;
  readonly height: number;
  readonly pixels: number;
  readonly masked: number;
  readonly compared: number;
  readonly exact: number;
  readonly within: number;
  readonly over: number;
  readonly maxDiff: number;
  readonly matchRatio: number;
  /** Histogram of d over the compared pixels (index = d, capped at 255). */
  readonly histogram: readonly number[];
  /** RGBA visualization: gray reference, yellow 0 < d ≤ tol, red d > tol, blue masked. */
  readonly diff: Uint8Array;
}

export function maskGrid(width: number, height: number, rects: readonly MaskRect[]): Uint8Array {
  const grid = new Uint8Array(width * height);
  for (const r of rects) {
    const x0 = Math.max(0, Math.floor(r.x));
    const y0 = Math.max(0, Math.floor(r.y));
    const x1 = Math.min(width, Math.ceil(r.x + r.width));
    const y1 = Math.min(height, Math.ceil(r.y + r.height));
    for (let y = y0; y < y1; y++) grid.fill(1, y * width + x0, y * width + Math.max(x0, x1));
  }
  return grid;
}

export function compareImages(
  actual: ArrayLike<number>,
  expected: ArrayLike<number>,
  width: number,
  height: number,
  opts: CompareOptions,
): CompareResult {
  const n = width * height;
  if (actual.length < n * 4 || expected.length < n * 4)
    throw new Error('compareImages: buffers smaller than width × height × 4');
  const mask = maskGrid(width, height, opts.mask ?? []);
  const diff = new Uint8Array(n * 4);
  const histogram = new Array<number>(256).fill(0);
  let masked = 0;
  let exact = 0;
  let within = 0;
  let over = 0;
  let maxDiff = 0;
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    const d = Math.max(
      Math.abs((actual[i] ?? 0) - (expected[i] ?? 0)),
      Math.abs((actual[i + 1] ?? 0) - (expected[i + 1] ?? 0)),
      Math.abs((actual[i + 2] ?? 0) - (expected[i + 2] ?? 0)),
    );
    const g = Math.round(
      ((expected[i] ?? 0) * 0.3 + (expected[i + 1] ?? 0) * 0.59 + (expected[i + 2] ?? 0) * 0.11) *
        0.5,
    );
    diff[i + 3] = 255;
    if (mask[p]) {
      masked++;
      diff[i] = Math.round(g * 0.5);
      diff[i + 1] = Math.round(g * 0.5);
      diff[i + 2] = 160;
      continue;
    }
    histogram[Math.min(255, d)] = (histogram[Math.min(255, d)] ?? 0) + 1;
    if (d > maxDiff) maxDiff = d;
    if (d === 0) {
      exact++;
      within++;
      diff[i] = g;
      diff[i + 1] = g;
      diff[i + 2] = g;
    } else if (d <= opts.tolerance) {
      within++;
      diff[i] = 255;
      diff[i + 1] = 220;
      diff[i + 2] = 0;
    } else {
      over++;
      diff[i] = 255;
      diff[i + 1] = 0;
      diff[i + 2] = 0;
    }
  }
  const compared = n - masked;
  return {
    width,
    height,
    pixels: n,
    masked,
    compared,
    exact,
    within,
    over,
    maxDiff,
    matchRatio: compared === 0 ? 1 : within / compared,
    histogram,
    diff,
  };
}

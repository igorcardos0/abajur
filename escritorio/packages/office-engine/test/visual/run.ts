// Deterministic visual test (script `test:visual`): renders the design previews' plan with the engine's renderer in
// a real Electron window (WebGL), reads the pixels back and compares them with
// docs/design/previews/pixel/scene-{night,day,dusk,dawn}.png (pngjs). Writes the renders, the diff images and a
// summary to test/visual/out/ (ignored). Exit code: 0 pass, 1 fail, 2 could not run.
//
//   node test/visual/run.ts            (after `pnpm build`; `pnpm test:visual` does both)

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { PNG } from 'pngjs';

import type { UiDebug } from '../../src/render/renderer.ts';
import { launchDemo, PACKAGE_DIR } from '../electron/launch.ts';
import { compareImages, type CompareResult, type MaskRect } from './compare.ts';

/** Per channel; GPU 8-bit rounding of the tint products (mul, gray(emissive)) can differ by 1 from Math.round. */
export const TOLERANCE = 2;
/** Every compared (unmasked) pixel must be within the tolerance. */
export const MIN_MATCH = 1;
export const MAX_DIFF_ALLOWED = TOLERANCE;

const REPO = path.resolve(PACKAGE_DIR, '..', '..');
const PREVIEWS = path.join(REPO, 'docs', 'design', 'previews', 'pixel');
const OUT = path.join(PACKAGE_DIR, 'test', 'visual', 'out');

interface Check {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

interface PageResult {
  readonly done: boolean;
  readonly error?: string;
  readonly width: number;
  readonly height: number;
  readonly bands: string[];
  readonly ui: Record<string, UiDebug>;
  readonly checks: Check[];
  readonly stats: Record<string, unknown>;
}

const sameRect = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  a.x === b.x && a.y === b.y;

function intersect(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const r = Math.min(a.x + a.width, b.x + b.width);
  const btm = Math.min(a.y + a.height, b.y + b.height);
  return r > x && btm > y ? { x, y, width: r - x, height: btm - y } : null;
}

/**
 * Documented mask (README, "Teste visual"): the scene UI is placed by the UX rules of the engine, the previews
 * just stack every overlay in seat order.
 *   1. Balloon moved or hidden by the collision rule (escritorio.md §7): its natural and its final rect.
 *   2. Draw order of the UI layers: the engine draws all badges, then the "Zzz", then the balloons by priority;
 *      the preview draws badge → balloon → "Zzz" per agent. Where a balloon or "Zzz" overlaps another agent's
 *      badge/balloon, only that intersection is masked.
 */
export function uiMask(ui: UiDebug): MaskRect[] {
  const out: MaskRect[] = [];
  for (const b of ui.balloons) {
    if (b.placed && sameRect(b.placed, b.natural)) continue;
    out.push({
      ...b.natural,
      reason: `balloon ${b.id}: ${b.placed ? 'raised' : 'hidden'} (collision rule)`,
    });
    if (b.placed) out.push({ ...b.placed, reason: `balloon ${b.id}: raised position` });
  }
  const tops = [
    ...ui.balloons.flatMap((b) =>
      b.placed ? [{ id: b.id, rect: b.placed, kind: 'balloon' }] : [],
    ),
    ...ui.zzz.map((z) => ({ ...z, kind: 'zzz' })),
  ];
  const others = [
    ...ui.badges.map((b) => ({ ...b, kind: 'badge' })),
    ...ui.balloons.flatMap((b) =>
      b.placed ? [{ id: b.id, rect: b.placed, kind: 'balloon' }] : [],
    ),
  ];
  for (const t of tops) {
    for (const o of others) {
      if (o.id === t.id) continue;
      if (t.kind === 'balloon' && o.kind === 'balloon') continue; // collision rule: they never overlap
      const r = intersect(t.rect, o.rect);
      if (r) out.push({ ...r, reason: `draw order: ${t.kind} ${t.id} over ${o.kind} ${o.id}` });
    }
  }
  return out;
}

function readPng(file: string): PNG {
  return PNG.sync.read(readFileSync(file));
}

function writePng(file: string, width: number, height: number, data: Uint8Array): void {
  const png = new PNG({ width, height });
  png.data = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  writeFileSync(file, PNG.sync.write(png, { colorType: 6 }));
}

async function main(): Promise<number> {
  mkdirSync(OUT, { recursive: true });
  const { app, page } = await launchDemo('visual', {
    width: 1000,
    height: 640,
    // Hidden by default (_regras-paralelo.md §4.1); ESCRITORIO_TEST_SHOW=1 shows it for debugging.
    hidden: process.env.ESCRITORIO_TEST_SHOW !== '1',
  });
  try {
    await page.waitForFunction(() => window.__visual?.done === true, undefined, {
      timeout: 180_000,
    });
    const res = await page.evaluate((): PageResult | null => {
      const v = window.__visual;
      if (!v) return null;
      return {
        done: v.done,
        ...(v.error !== undefined ? { error: v.error } : {}),
        width: v.width,
        height: v.height,
        bands: v.bands,
        ui: v.ui,
        checks: v.checks,
        stats: v.stats,
      };
    });
    if (!res) throw new Error('window.__visual missing');
    if (res.error !== undefined) throw new Error(`visual page failed: ${res.error}`);

    const summary: {
      tolerance: number;
      minMatch: number;
      maxDiffAllowed: number;
      bands: Record<
        string,
        Omit<CompareResult, 'diff' | 'histogram'> & {
          histogram: Record<string, number>;
          mask: MaskRect[];
          pass: boolean;
        }
      >;
      checks: Check[];
      stats: Record<string, unknown>;
    } = {
      tolerance: TOLERANCE,
      minMatch: MIN_MATCH,
      maxDiffAllowed: MAX_DIFF_ALLOWED,
      bands: {},
      checks: res.checks,
      stats: res.stats,
    };
    let pass = res.checks.every((c) => c.ok);
    for (const band of res.bands) {
      const b64 = await page.evaluate((name) => window.__visual?.shot(name) ?? '', band);
      const actual = Buffer.from(b64, 'base64');
      const ref = readPng(path.join(PREVIEWS, `scene-${band}.png`));
      if (ref.width !== res.width || ref.height !== res.height)
        throw new Error(
          `scene-${band}.png is ${String(ref.width)}×${String(ref.height)}, render is ${String(res.width)}×${String(res.height)}`,
        );
      const ui = res.ui[band] ?? { balloons: [], badges: [], zzz: [] };
      const mask = uiMask(ui);
      const cmp = compareImages(actual, ref.data, res.width, res.height, {
        tolerance: TOLERANCE,
        mask,
      });
      const ok = cmp.matchRatio >= MIN_MATCH && cmp.maxDiff <= MAX_DIFF_ALLOWED;
      pass &&= ok;
      writePng(
        path.join(OUT, `scene-${band}-actual.png`),
        res.width,
        res.height,
        new Uint8Array(actual),
      );
      writePng(path.join(OUT, `scene-${band}-diff.png`), res.width, res.height, cmp.diff);
      const { diff: _d, histogram, ...rest } = cmp;
      const hist: Record<string, number> = {};
      histogram.forEach((v, d) => {
        if (v > 0) hist[String(d)] = v;
      });
      summary.bands[band] = { ...rest, histogram: hist, mask, pass: ok };
      console.warn(
        `${band.padEnd(6)} ${ok ? 'PASS' : 'FAIL'}  match ${(cmp.matchRatio * 100).toFixed(4)} %  ` +
          `exact ${String(cmp.exact)}/${String(cmp.compared)}  over ${String(cmp.over)}  max d ${String(cmp.maxDiff)}  ` +
          `masked ${String(cmp.masked)} px (${String(mask.length)} rects)`,
      );
    }
    for (const c of res.checks) console.warn(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}  (${c.detail})`);
    writeFileSync(path.join(OUT, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
    console.warn(
      `visual test ${pass ? 'PASSED' : 'FAILED'} · images in ${path.relative(PACKAGE_DIR, OUT)}`,
    );
    return pass ? 0 : 1;
  } finally {
    await app.close();
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(error);
    process.exitCode = 2;
  },
);

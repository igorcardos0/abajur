// RNF-04 meter (script `perf:fps`): opens demo/dist/bench.html in a 1920 × 1080 Electron window
// (force-device-scale-factor=1, no renderer backgrounding, visible window; same hardening as the QA harness),
// waits for window.__bench.done and writes test/perf/out/fps-<date>.json with the machine (CPU/GPU).
//
//   node test/perf/run-fps.ts [--duration=20000] [--warmup=3000]      (after `pnpm build`)
//
// Limits (RNF-04): fps p50 ≥ 55, fps p5 ≥ 45, CPU per frame p95 ≤ 16 ms, 33 agents, 1920 × 1080.
// Exit code: 0 limits met, 1 violated, 2 the measurement could not be made.

import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import type { BenchResult } from '../../demo/bench.ts';
import { launchDemo, PACKAGE_DIR } from '../electron/launch.ts';

export const RNF04 = {
  fpsP50: 55,
  fpsP5: 45,
  cpuP95Ms: 16,
  agents: 33,
  width: 1920,
  height: 1080,
} as const;

const OUT = path.join(PACKAGE_DIR, 'test', 'perf', 'out');
const SOFTWARE = /swiftshader|llvmpipe|software|basic render/i;

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      duration: { type: 'string', default: '20000' },
      warmup: { type: 'string', default: '3000' },
    },
  });
  const duration = Number(values.duration);
  const warmup = Number(values.warmup);
  const { app, page } = await launchDemo('bench', {
    width: RNF04.width,
    height: RNF04.height,
    query: { duration: String(duration), warmup: String(warmup), zoom: '2', lighting: 'night' },
  });
  try {
    await page.waitForFunction(() => window.__bench?.done === true, undefined, {
      timeout: warmup + duration + 90_000,
    });
    const bench = await page.evaluate(() => window.__bench ?? null);
    if (!bench?.result) throw new Error(`bench failed: ${bench?.error ?? 'no result'}`);
    const r: BenchResult = bench.result;
    const main = await app.evaluate(async ({ app: e, screen, BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      const display = win ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay();
      const gpu: unknown = await e.getGPUInfo('complete');
      return {
        gpu,
        feature: e.getGPUFeatureStatus(),
        display: {
          width: display.size.width,
          height: display.size.height,
          scaleFactor: display.scaleFactor,
          refreshHz: display.displayFrequency,
        },
        versions: { electron: process.versions.electron, chromium: process.versions.chrome },
      };
    });
    const gpuInfo = (main.gpu ?? {}) as {
      gpuDevice?: { deviceString?: string; active?: boolean; driverVersion?: string }[];
    };
    const devices = (gpuInfo.gpuDevice ?? []).map((d) => ({
      name: d.deviceString ?? 'unknown',
      active: d.active === true,
      driver: d.driverVersion ?? '',
    }));
    const cpus = os.cpus();
    const hardware = r.webglRenderer !== null && !SOFTWARE.test(r.webglRenderer);
    const verdict = {
      fpsP50: { value: r.fps.p50, limit: RNF04.fpsP50, ok: r.fps.p50 >= RNF04.fpsP50 },
      fpsP5: { value: r.fps.p5, limit: RNF04.fpsP5, ok: r.fps.p5 >= RNF04.fpsP5 },
      cpuP95Ms: { value: r.cpuMs.p95, limit: RNF04.cpuP95Ms, ok: r.cpuMs.p95 <= RNF04.cpuP95Ms },
      agents: { value: r.agents, limit: RNF04.agents, ok: r.agents >= RNF04.agents },
      viewport: {
        value: r.viewport.physical,
        limit: [RNF04.width, RNF04.height],
        ok: r.viewport.physical[0] === RNF04.width && r.viewport.physical[1] === RNF04.height,
      },
      texturesStable: {
        value: [r.textures.start, r.textures.end],
        ok: r.textures.end <= r.textures.start + 16,
      },
      hardwareGpu: { value: r.webglRenderer, ok: hardware },
    };
    const pass = Object.values(verdict).every((v) => v.ok);
    const report = {
      schema: 1,
      capturedAt: new Date().toISOString(),
      command: `node test/perf/run-fps.ts --duration=${String(duration)} --warmup=${String(warmup)}`,
      definitions: {
        interval: 'time between consecutive requestAnimationFrame callbacks of the bench page (ms)',
        fps: '1000 / interval; fps p50 = 1000 / interval p50; fps p5 = 1000 / interval p95',
        cpu: 'CPU time of an engine frame: sim.step + audio + sim.frame + renderer.draw (PixiJS submit)',
        percentiles: 'nearest rank on the sorted sample',
      },
      machine: {
        os: `${os.platform()} ${os.release()} ${os.arch()}`,
        cpu: cpus[0]?.model.trim() ?? 'unknown',
        logicalCores: cpus.length,
        memoryGiB: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
        gpu: devices,
        webglRenderer: r.webglRenderer,
        gpuFeatures: main.feature,
        display: main.display,
        versions: { node: process.versions.node, ...main.versions },
      },
      result: r,
      rnf04: { pass, ...verdict },
    };
    mkdirSync(OUT, { recursive: true });
    const stamp = report.capturedAt.replace(/[:.]/g, '-');
    const file = path.join(OUT, `fps-${stamp}.json`);
    writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
    await page.screenshot({ path: path.join(OUT, `bench-${stamp}.png`) });
    console.warn(
      `RNF-04 ${pass ? 'PASS' : 'FAIL'} · fps p50 ${r.fps.p50.toFixed(1)} · fps p5 ${r.fps.p5.toFixed(1)} · ` +
        `interval p95 ${r.intervalMs.p95.toFixed(2)} ms · CPU p50 ${r.cpuMs.p50.toFixed(2)} ms · CPU p95 ${r.cpuMs.p95.toFixed(2)} ms · ` +
        `${String(r.agents)} agents · walking ${r.walking.mean.toFixed(1)} (${String(r.walking.min)}–${String(r.walking.max)}) · ` +
        `textures ${String(r.textures.start)}→${String(r.textures.end)} · ${String(r.drawCalls)} draw calls · ${r.webglRenderer ?? 'no GL'}`,
    );
    console.warn(`written ${path.relative(PACKAGE_DIR, file)}`);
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

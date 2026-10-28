// Facts about the machine and the Chromium instance that produced a measurement. A frame rate means nothing
// without them: without a real GPU the result does not prove M6 (README, "Limitations").
import os from 'node:os';

import type { ElectronApplication, Page } from 'playwright-core';

export interface GpuDevice {
  readonly name: string;
  readonly vendorId: number;
  readonly driverVersion: string;
  /** The adapter Chromium is actually using. */
  readonly active: boolean;
}

export interface EnvironmentInfo {
  readonly capturedAt: string;
  readonly os: { readonly platform: string; readonly release: string; readonly arch: string };
  readonly cpu: { readonly model: string; readonly logicalCores: number };
  readonly memoryGiB: number;
  readonly versions: {
    readonly node: string;
    readonly electron: string;
    readonly chromium: string;
  };
  readonly display: {
    readonly width: number;
    readonly height: number;
    readonly scaleFactor: number;
    /** Refresh rate in Hz (0 when the OS does not report it). */
    readonly refreshHz: number;
  };
  readonly onBatteryPower: boolean;
  readonly gpu: {
    readonly devices: readonly GpuDevice[];
    /** Name of the adapter in use, if Chromium reports one. */
    readonly activeDevice: string | undefined;
    /** `app.getGPUFeatureStatus()`: gpu_compositing, 2d_canvas, webgl, rasterization... */
    readonly featureStatus: Readonly<Record<string, string>>;
    /** GL implementation (e.g. "(gl=egl-angle,angle=d3d11)"). */
    readonly glImplementation: string | undefined;
    /** UNMASKED_RENDERER_WEBGL of a throw-away canvas; undefined if WebGL is unavailable. */
    readonly webglRenderer: string | undefined;
    /**
     * True when compositing and 2D canvas are GPU accelerated and the WebGL renderer is not a software
     * rasteriser (SwiftShader, llvmpipe, "Basic Render Driver"). Only then does a result count for M6.
     */
    readonly hardwareAccelerated: boolean;
  };
}

const SOFTWARE_RENDERER = /swiftshader|llvmpipe|software|basic render|microsoft basic/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function toDevices(value: unknown): GpuDevice[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord).map((device) => ({
    name: str(device.deviceString, 'unknown'),
    vendorId: num(device.vendorId),
    driverVersion: str(device.driverVersion),
    active: device.active === true,
  }));
}

function toStatus(value: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  if (isRecord(value)) {
    for (const [key, status] of Object.entries(value)) result[key] = str(status);
  }
  return result;
}

/** Collects the environment through the Electron main process and the page. Needs an open window. */
export async function collectEnvironment(
  app: ElectronApplication,
  page: Page,
): Promise<EnvironmentInfo> {
  const main = await app.evaluate(
    async ({ app: electronApp, screen, BrowserWindow, powerMonitor }) => {
      const win = BrowserWindow.getAllWindows()[0];
      const display =
        win === undefined ? screen.getPrimaryDisplay() : screen.getDisplayMatching(win.getBounds());
      // 'complete' also marks which adapter is active; 'basic' reports every adapter as inactive.
      const gpuInfo: unknown = await electronApp.getGPUInfo('complete');
      return {
        display: {
          width: display.size.width,
          height: display.size.height,
          scaleFactor: display.scaleFactor,
          refreshHz: display.displayFrequency,
        },
        onBatteryPower: powerMonitor.isOnBatteryPower(),
        gpuInfo,
        featureStatus: electronApp.getGPUFeatureStatus(),
        versions: { electron: process.versions.electron, chromium: process.versions.chrome },
      };
    },
  );

  const webglRenderer = await page.evaluate((): string | undefined => {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl');
    if (gl === null) return undefined;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer: unknown =
      info === null ? gl.getParameter(gl.RENDERER) : gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
    return typeof renderer === 'string' ? renderer : undefined;
  });

  const gpuInfo = isRecord(main.gpuInfo) ? main.gpuInfo : {};
  const devices = toDevices(gpuInfo.gpuDevice);
  const aux = isRecord(gpuInfo.auxAttributes) ? gpuInfo.auxAttributes : {};
  const featureStatus = toStatus(main.featureStatus);
  const accelerated = (key: string): boolean => (featureStatus[key] ?? '').startsWith('enabled');
  const cpus = os.cpus();

  return {
    capturedAt: new Date().toISOString(),
    os: { platform: os.platform(), release: os.release(), arch: os.arch() },
    cpu: { model: cpus[0]?.model.trim() ?? 'unknown', logicalCores: cpus.length },
    memoryGiB: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
    versions: { node: process.versions.node, ...main.versions },
    display: main.display,
    onBatteryPower: main.onBatteryPower,
    gpu: {
      devices,
      activeDevice: devices.find((device) => device.active)?.name,
      featureStatus,
      glImplementation:
        typeof aux.glImplementationParts === 'string' ? aux.glImplementationParts : undefined,
      webglRenderer,
      hardwareAccelerated:
        accelerated('gpu_compositing') &&
        accelerated('2d_canvas') &&
        webglRenderer !== undefined &&
        !SOFTWARE_RENDERER.test(webglRenderer),
    },
  };
}

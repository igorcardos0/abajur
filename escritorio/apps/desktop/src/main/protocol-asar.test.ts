// SEC-030 / SR-135 (task O4-IN-02.1): packaged, the static export lives INSIDE app.asar (`resolveRendererRoot`), so the
// `app://` handler must read it through Electron's asar support of `node:fs/promises` (`stat`, `realpath` for the
// containment check, `readFile`). This builds a real asar with @electron/asar and runs the REAL handler inside
// Electron as Node (no window). Skipped only when the Electron binary was never downloaded.
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createPackage } from '@electron/asar';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { electronBinaryInstalled } from '../../scripts/lib/db-probe.ts';
import { electronExecutable } from '../../scripts/lib/electron.ts';
import { resolveRendererRoot } from './paths.ts';

const DESKTOP_DIR = path.resolve(import.meta.dirname, '..', '..');
const installed = electronBinaryInstalled();

describe.skipIf(!installed)('app:// handler serving from inside an asar (Electron 45)', () => {
  let tmp: string;
  let report: {
    electron: string | null;
    results: Record<string, { status: number; type: string | null; body: string }>;
  };

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(tmpdir(), 'esc-asar-'));
    const app = path.join(tmp, 'app');
    await mkdir(path.join(app, 'renderer', 'sub', 'page'), { recursive: true });
    await mkdir(path.join(app, 'renderer', '_next'), { recursive: true });
    await writeFile(path.join(app, 'package.json'), '{"name":"probe","main":"x.js"}');
    await writeFile(path.join(app, 'renderer', 'index.html'), '<html>home</html>');
    await writeFile(path.join(app, 'renderer', '404.html'), '<html>not found</html>');
    await writeFile(path.join(app, 'renderer', 'sub', 'page', 'index.html'), '<html>page</html>');
    await writeFile(path.join(app, 'renderer', '_next', 'a.js'), 'console.log(1)');
    await writeFile(path.join(app, 'secret.txt'), 'outside the renderer');
    const asar = path.join(tmp, 'resources', 'app.asar');
    await mkdir(path.dirname(asar), { recursive: true });
    await createPackage(app, asar);
    await rm(app, { recursive: true, force: true });
    const rootDir = resolveRendererRoot({
      isPackaged: true,
      appPath: asar,
      resourcesPath: path.dirname(asar),
    });
    const result = spawnSync(
      electronExecutable(),
      [
        path.join(DESKTOP_DIR, 'scripts', 'protocol-asar-probe.mjs'),
        path.join(DESKTOP_DIR, 'src', 'main', 'protocol-handler.ts'),
        rootDir,
      ],
      {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 60_000,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      },
    );
    expect(result.status, result.stderr).toBe(0);
    report = JSON.parse(result.stdout.trim().split('\n').at(-1) ?? '{}') as typeof report;
  }, 90_000);

  afterAll(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  it('runs in Electron (not the Node of Vitest)', () => {
    expect(report.electron).toMatch(/^45\./);
  });

  it('serves documents and assets from the asar', () => {
    expect(report.results['/']).toMatchObject({ status: 200, body: '<html>home</html>' });
    expect(report.results['/']?.type).toMatch(/^text\/html/);
    expect(report.results['/sub/page/']).toMatchObject({ status: 200, body: '<html>page</html>' });
    expect(report.results['/_next/a.js']).toMatchObject({ status: 200, body: 'console.log(1)' });
  });

  it('a missing file gets the 404 page of the export; nothing outside renderer/ is reachable', () => {
    expect(report.results['/missing']).toMatchObject({
      status: 404,
      body: '<html>not found</html>',
    });
    expect(report.results['/%2e%2e/secret.txt']?.status).not.toBe(200);
    expect(report.results['/%2e%2e/secret.txt']?.body).not.toContain('outside the renderer');
  });
});

// Logic tests of the packaged-app helpers (run with `pnpm --filter @escritorio/e2e test:real`). Nothing is launched.
import assert from 'node:assert/strict';
import net from 'node:net';
import { test } from 'node:test';

import {
  defaultPackagedExe,
  EXPECTED_FUSES,
  findPackagedExe,
  fuseViolations,
  PACKAGED_EXE_VARIABLE,
  parseFuses,
  portAccepts,
  REFUSED_SWITCHES,
} from './packaged.ts';

const GOOD = `Analyzing app: C:\\x\\Abajur.exe
Fuse Version: v1
  RunAsNode is Disabled
  EnableCookieEncryption is Enabled
  EnableNodeOptionsEnvironmentVariable is Disabled
  EnableNodeCliInspectArguments is Disabled
  EnableEmbeddedAsarIntegrityValidation is Enabled
  OnlyLoadAppFromAsar is Enabled
  LoadBrowserProcessSpecificV8Snapshot is Disabled
  GrantFileProtocolExtraPrivileges is Disabled
  WasmTrapHandlers is Enabled
`;

void test('SR-134: the fuse list of the release build parses and has no violation', () => {
  const fuses = parseFuses(GOOD);
  assert.equal(Object.keys(fuses).length, 9);
  assert.deepEqual(fuseViolations(fuses), []);
});

void test('SR-134/SR-086: an inspector fuse left ON, or a missing fuse, is a violation', () => {
  const bad = parseFuses(
    GOOD.replace(
      'EnableNodeCliInspectArguments is Disabled',
      'EnableNodeCliInspectArguments is Enabled',
    ),
  );
  assert.deepEqual(fuseViolations(bad), [
    'EnableNodeCliInspectArguments: want Disabled, got Enabled',
  ]);
  const missing = parseFuses(GOOD.replace('  RunAsNode is Disabled\n', ''));
  assert.deepEqual(fuseViolations(missing), ['RunAsNode: want Disabled, got absent']);
  assert.equal(Object.keys(EXPECTED_FUSES).length, 9);
});

void test('the executable lookup: env first, default place, never the TEST flavour, never builds', () => {
  const root = 'C:\\repo';
  const def = defaultPackagedExe(root);
  assert.ok(def.endsWith('Abajur.exe') && def.includes('win-unpacked'));
  assert.equal(findPackagedExe(root, {}, () => true).exe, def);
  const missing = findPackagedExe(root, {}, () => false);
  assert.equal(missing.exe, null);
  assert.match(missing.reason ?? '', /pnpm dist/u);
  const custom = findPackagedExe(
    root,
    { [PACKAGED_EXE_VARIABLE]: 'D:\\x\\Abajur.exe' },
    (f) => f === 'D:\\x\\Abajur.exe',
  );
  assert.equal(custom.exe, 'D:\\x\\Abajur.exe');
  const test_ = findPackagedExe(
    root,
    { [PACKAGED_EXE_VARIABLE]: 'D:\\x\\Abajur Teste.exe' },
    () => true,
  );
  assert.equal(test_.exe, null);
  assert.match(test_.reason ?? '', /TEST flavour/u);
});

void test('SR-086: the refused list has the inspect family of SEC-053 and the sandbox-weakening switches', () => {
  const args = REFUSED_SWITCHES.map((s) => s.arg.split('=')[0]);
  for (const name of [
    '--inspect-brk',
    '--inspect-brk-node',
    '--inspect',
    '--inspect-wait',
    '--remote-debugging-port',
    '--remote-debugging-pipe',
    '--js-flags',
    '--no-sandbox',
    '--disable-web-security',
  ]) {
    assert.ok(args.includes(name), name);
  }
});

void test('portAccepts sees an open port and a closed one', async () => {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address !== null && typeof address === 'object');
  const port = address.port;
  assert.equal(await portAccepts(port), true);
  await new Promise<void>((resolve) =>
    server.close(() => {
      resolve();
    }),
  );
  assert.equal(await portAccepts(port), false);
});

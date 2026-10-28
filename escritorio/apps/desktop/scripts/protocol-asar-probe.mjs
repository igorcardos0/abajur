// Probe of src/main/protocol-asar.test.ts (task O4-IN-02.1): runs INSIDE Electron as Node (ELECTRON_RUN_AS_NODE=1),
// where Electron's asar support patches `node:fs`, and serves requests with the real protocol handler from a folder
// inside an asar archive. Prints one JSON line. Never opens a window.
// Usage: electron.exe scripts/protocol-asar-probe.mjs <protocol-handler.ts> <rootDir inside the asar>
import { pathToFileURL } from 'node:url';

const [handlerFile, rootDir] = process.argv.slice(2);
const { createAppProtocolHandler } = await import(pathToFileURL(handlerFile).href);
const handler = createAppProtocolHandler({
  rootDir,
  cspManifest: { version: 1, documents: {} },
  onStaleManifest: () => undefined,
});
const results = {};
for (const pathname of ['/', '/sub/page/', '/_next/a.js', '/missing', '/%2e%2e/secret.txt']) {
  const response = await handler(new Request(`app://escritorio${pathname}`));
  results[pathname] = {
    status: response.status,
    type: response.headers.get('content-type'),
    body: await response.text(),
  };
}
process.stdout.write(
  `${JSON.stringify({ electron: process.versions.electron ?? null, results })}\n`,
);

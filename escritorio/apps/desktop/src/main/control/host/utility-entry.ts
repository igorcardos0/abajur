// Entry of the control utilityProcess (bundled to dist/main/control-server.mjs; see docs/techlead/pedidos/O2-BE-03b.md).
// The main posts `init` on the parentPort together with one MessagePortMain; every command, response, event and
// status then travels on that port. No `electron` import: in the utility process only `process.parentPort` is needed.
import type { MessagePortMain, ParentPort } from 'electron';

import { startControlHost, type HostChannel } from './control-host.ts';
import { EXIT_INIT_INVALID } from './port-protocol.ts';

function portChannel(port: MessagePortMain): HostChannel {
  return {
    post(message) {
      port.postMessage(message);
    },
    onMessage(listener) {
      port.on('message', (event) => {
        listener(event.data);
      });
      port.start();
    },
    onClose(listener) {
      port.on('close', listener);
    },
  };
}

const parentPort = (process as { parentPort?: ParentPort }).parentPort;
if (parentPort === undefined) {
  // Not inside a utilityProcess: nothing to serve.
  process.exitCode = EXIT_INIT_INVALID;
} else {
  parentPort.once('message', (event) => {
    const port = event.ports[0];
    if (port === undefined) {
      process.exit(EXIT_INIT_INVALID);
      return;
    }
    startControlHost(event.data, {
      channel: portChannel(port),
      exit: (code) => {
        process.exit(code);
      },
    });
  });
}

// Child-process harness of the integration tests: the real control host (same code as the utilityProcess entry) over
// the Node IPC channel. Spawned by node-transport.ts with `serialization: 'advanced'` (structured clone, like a
// MessagePort) and windowsHide. Runs under plain Node (type stripping).
import { startControlHost } from '../host/control-host.ts';

process.once('message', (init: unknown) => {
  startControlHost(init, {
    channel: {
      post(message) {
        process.send?.(message);
      },
      onMessage(listener) {
        process.on('message', listener);
      },
      onClose(listener) {
        process.on('disconnect', listener);
      },
    },
    exit: (code) => {
      process.exit(code);
    },
  });
});

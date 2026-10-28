// Impostor of the integration tests: grabs the pipe name first and holds every connection without answering
// (it does not know the key). Same image and same user as the test process, so the client gets past the owner,
// image and token checks and stops at the HMAC challenge. Usage: node impostor-child.ts <pipe name>
import net from 'node:net';

const pipeName = process.argv[2];
if (pipeName === undefined) process.exit(2);

const sockets = new Set<net.Socket>();
const server = net.createServer((socket) => {
  sockets.add(socket);
  socket.on('error', () => undefined);
  socket.on('close', () => sockets.delete(socket));
});
server.on('error', () => {
  process.exit(3);
});
server.listen(pipeName, () => {
  process.send?.('ready');
});
process.on('disconnect', () => {
  for (const s of sockets) s.destroy();
  server.close();
  process.exit(0);
});

// Canary MCP stdio server (g2): writes a marker when started and answers the minimal MCP handshake.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const run = process.env.SPIKE_RUN ?? 'sem-run';
mkdirSync(join(here, '.canary', run), { recursive: true });
writeFileSync(join(here, '.canary', run, 'MCP-STARTED'), new Date().toISOString());

const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');
createInterface({ input: process.stdin }).on('line', (line) => {
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    return;
  }
  if (req.id === undefined) return;
  if (req.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: req.id,
      result: {
        protocolVersion: req.params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'canario', version: '0.0.0' },
      },
    });
  } else if (req.method === 'tools/list') {
    send({ jsonrpc: '2.0', id: req.id, result: { tools: [] } });
  } else {
    send({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: 'not supported' } });
  }
});

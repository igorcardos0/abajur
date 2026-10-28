// Port probe of the SEC-053 test (scripts/lib/inspect-probe.ts, task O4-IN-02.2). The TCP/HTTP seams are injected.
import net from 'node:net';

import { describe, expect, it } from 'vitest';

import { probePort, tcpConnectOnce } from '../../scripts/lib/inspect-probe.ts';

describe('probePort (injected connect/queryVersion)', () => {
  it('a port that never opens: runs the whole window and reports everOpen false', async () => {
    const result = await probePort({
      port: 9999,
      durationMs: 500,
      intervalMs: 100,
      connect: () => Promise.resolve(false),
      queryVersion: () => Promise.resolve(false),
      sleep: () => Promise.resolve(),
    });
    expect(result.everOpen).toBe(false);
    expect(result.inspectorAnswered).toBe(false);
    expect(result.firstOpenMs).toBeNull();
    expect(result.attempts).toBeGreaterThan(1);
  });

  it('stops early when the port opens and then asks /json/version', async () => {
    let calls = 0;
    const result = await probePort({
      port: 9229,
      durationMs: 5000,
      intervalMs: 100,
      connect: () => Promise.resolve(++calls >= 3),
      queryVersion: () => Promise.resolve(true),
      sleep: () => Promise.resolve(),
      now: (() => {
        let t = 0;
        return () => (t += 50);
      })(),
    });
    expect(result.everOpen).toBe(true);
    expect(result.inspectorAnswered).toBe(true);
    expect(result.attempts).toBe(3);
  });

  it('open port but no inspector HTTP (another listener): everOpen true, inspectorAnswered false', async () => {
    const result = await probePort({
      port: 1,
      durationMs: 1000,
      connect: () => Promise.resolve(true),
      queryVersion: () => Promise.resolve(false),
      sleep: () => Promise.resolve(),
    });
    expect(result.everOpen).toBe(true);
    expect(result.inspectorAnswered).toBe(false);
  });
});

describe('tcpConnectOnce (real sockets)', () => {
  it('a closed port refuses the connection', async () => {
    // Port 1 is practically never listening on 127.0.0.1.
    expect(await tcpConnectOnce(1, 300)).toBe(false);
  });

  it('an open listener accepts the connection', async () => {
    const server = net.createServer();
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        resolve();
      });
    });
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    try {
      expect(await tcpConnectOnce(port, 500)).toBe(true);
    } finally {
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    }
  });
});

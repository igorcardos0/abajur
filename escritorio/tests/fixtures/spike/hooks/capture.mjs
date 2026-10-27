// Spike-only capture hook: stores the exact stdin bytes received from Claude Code, one file per event.
// Output goes to payloads/hooks/raw (git-ignored). Writes nothing to stdout; always exits 0.
// A sidecar .meta file records the process context (cwd, CLAUDE_PROJECT_DIR, argv, names of CLAUDE_* env vars).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const rawDir = process.env.SPIKE_RAW_DIR || join(here, '..', 'payloads', 'hooks', 'raw');

const chunks = [];
process.stdin.on('data', (c) => chunks.push(c));
process.stdin.on('end', () => {
  try {
    const buf = Buffer.concat(chunks);
    let event = 'unknown';
    let agent = 'main';
    try {
      const obj = JSON.parse(buf.toString('utf8'));
      event = String(obj.hook_event_name || 'unknown');
      if (obj.agent_type) agent = String(obj.agent_type).replace(/[^A-Za-z0-9_-]/g, '_');
    } catch {
      // keep defaults
    }
    mkdirSync(rawDir, { recursive: true });
    const run = (process.env.SPIKE_RUN || 'norun').replace(/[^A-Za-z0-9_-]/g, '_');
    const base = `${run}-${Date.now()}-${process.pid}-${event}-${agent}`;
    writeFileSync(join(rawDir, `${base}.stdin`), buf);
    const meta = {
      cwd: process.cwd(),
      CLAUDE_PROJECT_DIR: process.env.CLAUDE_PROJECT_DIR ?? null,
      argv: process.argv.slice(1),
      execPath: process.execPath,
      ppid: process.ppid,
      claudeEnvNames: Object.keys(process.env)
        .filter((k) => k.startsWith('CLAUDE'))
        .sort(),
      bytes: buf.length,
    };
    writeFileSync(join(rawDir, `${base}.meta`), JSON.stringify(meta, null, 2));
  } catch {
    // never fail the session
  }
  process.exit(0);
});

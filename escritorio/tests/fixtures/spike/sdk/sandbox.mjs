// Activates the sandbox project config (hooks + allow + MCP) only for the duration of a run.
// The repository only keeps the inactive *.spike.json templates (briefing: no active hook may stay in the repo).
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SANDBOX_DIR } from './lib.mjs';

const SETTINGS = join(SANDBOX_DIR, '.claude', 'settings.json');
const SETTINGS_LOCAL = join(SANDBOX_DIR, '.claude', 'settings.local.json');
const MCP = join(SANDBOX_DIR, '.mcp.json');

function render(templatePath) {
  const node = process.execPath.replaceAll('\\', '/');
  const sandbox = SANDBOX_DIR.replaceAll('\\', '/');
  const parsed = JSON.parse(readFileSync(templatePath, 'utf8'));
  delete parsed.$comment;
  return JSON.stringify(parsed, null, 2)
    .replaceAll('__NODE__', node)
    .replaceAll('__SANDBOX__', sandbox);
}

export function deactivate() {
  for (const file of [SETTINGS, MCP]) rmSync(file, { force: true });
}

/** Writes settings.json / .mcp.json from the templates. Returns the cleanup function. */
export function activate({ hooks = true, mcp = true } = {}) {
  deactivate();
  if (hooks) writeFileSync(SETTINGS, render(join(SANDBOX_DIR, '.claude', 'settings.spike.json')));
  if (mcp) writeFileSync(MCP, render(join(SANDBOX_DIR, '.mcp.spike.json')));
  process.once('exit', deactivate);
  return deactivate;
}

export function canaryFiles(run) {
  const dir = join(SANDBOX_DIR, '.canary', run);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).sort();
}

export function readCanary(run, file) {
  return JSON.parse(readFileSync(join(SANDBOX_DIR, '.canary', run, file), 'utf8'));
}

export function resetCanary(run) {
  rmSync(join(SANDBOX_DIR, '.canary', run), { recursive: true, force: true });
}

export const SANDBOX_FILES = { SETTINGS, SETTINGS_LOCAL, MCP };

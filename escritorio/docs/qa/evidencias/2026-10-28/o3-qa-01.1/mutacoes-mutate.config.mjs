// QA mutation harness (O3-QA-01.1): applies ONE textual mutation to ONE product file IN MEMORY while Vitest transforms it.
// The repository is never written. Inputs by env: MUT_PKG (absolute package root), MUT_FILE (path suffix, forward slashes),
// MUT_FROM / MUT_TO (exact text; MUT_FROM must occur exactly once), MUT_PROJECT_CONFIG (optional: package vitest config).
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const { MUT_PKG, MUT_FILE, MUT_FROM, MUT_TO } = process.env;
if (!MUT_PKG || !MUT_FILE || MUT_FROM === undefined || MUT_TO === undefined) throw new Error('MUT_* env missing');

let base = {};
const cfgPath = `${MUT_PKG}/vitest.config.ts`;
if (existsSync(cfgPath)) base = (await import(pathToFileURL(cfgPath).href)).default;

let applied = 0;
const plugin = {
  name: 'qa-mutation',
  enforce: 'pre',
  transform(code, id) {
    const p = id.split('?')[0].replaceAll('\\', '/');
    if (!p.endsWith(MUT_FILE)) return null;
    const first = code.indexOf(MUT_FROM);
    if (first === -1) throw new Error(`[mut] anchor not found in ${MUT_FILE}`);
    if (code.indexOf(MUT_FROM, first + 1) !== -1) throw new Error(`[mut] anchor is not unique in ${MUT_FILE}`);
    applied += 1;
    process.stderr.write(`[mut] applied in ${MUT_FILE}: ${JSON.stringify(MUT_FROM)} -> ${JSON.stringify(MUT_TO)}\n`);
    return { code: code.slice(0, first) + MUT_TO + code.slice(first + MUT_FROM.length), map: null };
  },
};

export default {
  ...base,
  root: MUT_PKG,
  plugins: [...(base.plugins ?? []), plugin],
  // The on-disk module cache (node_modules/.vitest-cache) is keyed WITHOUT the plugin: a mutated transform would be reused by the
  // next mutation and could leak into other runs. Off for every mutation run (found and cleaned during O3-QA-01.1).
  test: { ...(base.test ?? {}), coverage: { enabled: false }, fsModuleCache: false },
};

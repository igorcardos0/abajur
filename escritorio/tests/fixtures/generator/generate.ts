/**
 * Synthetic team runs -> normalized event fixtures (JSONL) + expected aggregates.
 *
 *   node tests/fixtures/generator/generate.ts [--scenario <name> | --all] [--seed N] [--scale N] [--out <dir>]
 *
 * Defaults: --all, each scenario's default seed, scale 1, out = tests/fixtures/events. A non-default seed or a scale
 * above 1 writes to tests/fixtures/generator/out/ (git-ignored) unless --out is given, so the versioned fixtures
 * only change when the generator or a scenario changes.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatJson } from './json-format.ts';
import { generate } from './run.ts';
import { SCENARIOS, scenarioByName } from './scenarios/index.ts';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const VERSIONED_OUT = resolve(HERE, '..', 'events');
const SCRATCH_OUT = resolve(HERE, 'out');

interface Args {
  scenario: string | undefined;
  seed: number | undefined;
  scale: number;
  out: string | undefined;
}

function parseArgs(argv: readonly string[]): Args {
  const args: Args = { scenario: undefined, seed: undefined, scale: 1, out: undefined };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag === '--all') continue;
    if (value === undefined) throw new Error(`missing value for ${flag ?? ''}`);
    if (flag === '--scenario') args.scenario = value;
    else if (flag === '--seed') args.seed = Number(value);
    else if (flag === '--scale') args.scale = Number(value);
    else if (flag === '--out') args.out = resolve(value);
    else throw new Error(`unknown flag ${flag ?? ''}`);
    i += 1;
  }
  if (args.seed !== undefined && (!Number.isInteger(args.seed) || args.seed < 0))
    throw new Error('--seed must be a non-negative integer');
  if (!Number.isInteger(args.scale) || args.scale < 1)
    throw new Error('--scale must be an integer >= 1');
  return args;
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const selected = args.scenario === undefined ? SCENARIOS : [scenarioByName(args.scenario)];
  for (const scenario of selected) {
    if (!scenario)
      throw new Error(
        `unknown scenario ${args.scenario ?? ''}; known: ${SCENARIOS.map((s) => s.name).join(', ')}`,
      );
    const seed = args.seed ?? scenario.defaultSeed;
    const scratch = args.scale > 1 || seed !== scenario.defaultSeed;
    const out = args.out ?? (scratch ? SCRATCH_OUT : VERSIONED_OUT);
    mkdirSync(out, { recursive: true });
    const result = generate(scenario, seed, args.scale);
    const name = result.expected.fixture;
    const jsonlPath = join(out, `${name}.jsonl`);
    writeFileSync(jsonlPath, result.jsonl, 'utf8');
    writeFileSync(join(out, `${name}.expected.json`), formatJson(result.expected), 'utf8');
    const sha = createHash('sha256').update(result.jsonl, 'utf8').digest('hex');
    const bytes = Buffer.byteLength(result.jsonl, 'utf8');
    process.stdout.write(
      `${name}: ${String(result.events.length)} eventos, ${String(bytes)} bytes, sha256 ${sha} -> ${jsonlPath}\n`,
    );
  }
}

main();

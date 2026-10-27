// Copies @escritorio/brand-assets/palette/palette.json into tokens.json (primitive.color), keeping it an exact copy.
// Run after `pnpm --filter @escritorio/brand-assets palette`, then `pnpm --filter @escritorio/design-tokens build`.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { format, resolveConfig } from 'prettier';
import { TOKENS_FILE } from './lib/build-outputs.ts';

const require = createRequire(import.meta.url);
const palettePath = require.resolve('@escritorio/brand-assets/palette/palette.json');
const palette: unknown = JSON.parse(readFileSync(palettePath, 'utf8'));
const tokens = JSON.parse(readFileSync(TOKENS_FILE, 'utf8')) as {
  primitive: Record<string, unknown>;
};
tokens.primitive.color = palette;
const options = (await resolveConfig(TOKENS_FILE)) ?? {};
writeFileSync(
  TOKENS_FILE,
  await format(JSON.stringify(tokens), { ...options, filepath: TOKENS_FILE }),
);
console.warn(`primitive.color synced from ${palettePath}`);

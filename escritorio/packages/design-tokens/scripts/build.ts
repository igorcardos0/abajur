// Builds every output of @escritorio/design-tokens (Style Dictionary) and writes them:
//   generated/css/tokens.css, generated/css/shadcn.css, generated/tailwind/theme.css, generated/ts/tokens.ts,
//   generated/json/tokens.flat.json and docs/design/contraste.md.
// The freshness test (src/freshness.test.ts) fails when these files differ from a fresh build.
// Files whose content did not change are not rewritten: `turbo run test build` runs both tasks in parallel, and a
// rewrite of an identical file could be read half-written by the freshness test.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { buildOutputs, REPO_DIR } from './lib/build-outputs.ts';

const outputs = await buildOutputs();
for (const [relativePath, content] of Object.entries(outputs)) {
  const absolute = join(REPO_DIR, relativePath);
  if (existsSync(absolute) && readFileSync(absolute, 'utf8') === content) {
    console.warn(`unchanged ${relativePath}`);
    continue;
  }
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, content);
  console.warn(`wrote ${relativePath}`);
}

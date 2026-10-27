// Regenerates only docs/design/contraste.md (the full `build` also writes it).
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildOutputs, OUTPUT_FILES, REPO_DIR } from './lib/build-outputs.ts';

const outputs = await buildOutputs();
const report = outputs[OUTPUT_FILES.contrastDoc];
if (report === undefined) throw new Error('contrast report missing');
writeFileSync(join(REPO_DIR, OUTPUT_FILES.contrastDoc), report);
console.warn(`wrote ${OUTPUT_FILES.contrastDoc}`);

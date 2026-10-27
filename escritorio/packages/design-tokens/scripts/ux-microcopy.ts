// Regenerates docs/design/ux/microcopy.md from the "Microcopy" tables of the UX specs.
import { writeFileSync } from 'node:fs';
import { allMicrocopy, buildMicrocopyDoc, MICROCOPY_FILE } from './lib/ux-docs.ts';

const entries = allMicrocopy();
writeFileSync(MICROCOPY_FILE, buildMicrocopyDoc(entries));
console.warn(`wrote docs/design/ux/microcopy.md (${String(entries.length)} keys)`);

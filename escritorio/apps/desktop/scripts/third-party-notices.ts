// Writes apps/desktop/build/THIRD-PARTY-NOTICES.txt (task O4-IN-02.1; details in scripts/lib/third-party-notices.ts).
// Usage: node scripts/third-party-notices.ts [--check]   (--check: exit 1 when the file is not current)
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import { log } from './lib/log.ts';
import {
  checkNoticesCurrent,
  generateNotices,
  NOTICES_RELATIVE_PATH,
} from './lib/third-party-notices.ts';

const DESKTOP_DIR = path.resolve(import.meta.dirname, '..');
const file = path.join(DESKTOP_DIR, NOTICES_RELATIVE_PATH);

if (process.argv.includes('--check')) {
  const result = await checkNoticesCurrent(DESKTOP_DIR);
  if (result.ok) log(`${NOTICES_RELATIVE_PATH} is current`);
  else {
    console.error(
      `${NOTICES_RELATIVE_PATH} is not current: ${result.reason}. Run: node scripts/third-party-notices.ts`,
    );
    process.exitCode = 1;
  }
} else {
  const text = await generateNotices(DESKTOP_DIR);
  await writeFile(file, text);
  log(
    `${NOTICES_RELATIVE_PATH}: ${String(text.split('\n').length)} lines, ${String(Buffer.byteLength(text))} bytes`,
  );
}

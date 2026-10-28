/* eslint-disable no-console -- command line tool: the console is its output */
// Reversal plan of the real validation: puts the settings.json back from a DATED backup made by the app.
//
//   pnpm --filter @escritorio/e2e real:restore                       # dry-run by default: says what it would do
//   pnpm --filter @escritorio/e2e real:restore --apply               # restores the backup that matches the snapshot
//   pnpm --filter @escritorio/e2e real:restore --apply --backup <settings-AAAA-MM-DDTHH-mm-ss-SSSZ.json>
//
// This is the ONLY script of the folder that writes the user's settings.json, and it never runs without --apply. Before
// overwriting, the current file is copied next to the backups as settings-before-restore-<stamp>.json, so the restore is
// itself undoable. The write is atomic (temp file in the same folder, then rename) and verified by SHA-256.
import {
  copyFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import type { PreSnapshot } from './pre-check.ts';
import {
  cliArgs,
  COMMON_OPTIONS,
  ensureDir,
  fileFacts,
  locationsFromValues,
  readJson,
  Report,
  sha256,
} from './lib.ts';

const BACKUP_NAME = /^settings-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.json$/u;

function main(): number {
  const { values } = parseArgs({
    args: cliArgs(),
    options: { ...COMMON_OPTIONS, apply: { type: 'boolean' }, backup: { type: 'string' } },
  });
  if (values.help === true) {
    console.log(
      'Usage: real:restore [--apply] [--backup <file name or path>]   (dry-run unless --apply)',
    );
    return 0;
  }
  const apply = values.apply === true && values['dry-run'] !== true;
  const where = locationsFromValues(values);
  const report = new Report('Restore settings.json from a dated backup', !apply);

  const prePath = path.join(where.stateDir, 'pre.json');
  const pre = existsSync(prePath) ? (readJson(prePath) as unknown as PreSnapshot) : null;
  const names = existsSync(where.backupsDir)
    ? readdirSync(where.backupsDir)
        .filter((name) => BACKUP_NAME.test(name))
        .sort()
    : [];
  console.log(`backups in ${where.backupsDir}:`);
  for (const name of names) {
    const facts = fileFacts(path.join(where.backupsDir, name));
    const mark = pre?.sha256 === facts.sha256 ? '  <- same bytes as before the install' : '';
    console.log(`  ${name}  ${String(facts.bytes)} bytes${mark}`);
  }

  // Which backup: the one named, else the newest whose bytes equal the snapshot taken by real:pre.
  let chosen: string | undefined;
  if (values.backup !== undefined) {
    chosen = path.isAbsolute(values.backup)
      ? values.backup
      : path.join(where.backupsDir, values.backup);
  } else if (pre?.sha256 != null) {
    const match = names
      .filter((name) => fileFacts(path.join(where.backupsDir, name)).sha256 === pre.sha256)
      .at(-1);
    chosen = match === undefined ? undefined : path.join(where.backupsDir, match);
  }
  if (chosen === undefined || !existsSync(chosen)) {
    report.add(
      'R1',
      'a backup to restore',
      'FAIL',
      'none matches the snapshot; name one with --backup <file> from the list above',
    );
    return report.finish();
  }
  if (
    !BACKUP_NAME.test(path.basename(chosen)) ||
    path.dirname(path.resolve(chosen)).toLowerCase() !==
      path.resolve(where.backupsDir).toLowerCase()
  ) {
    report.add('R1', 'the backup is a dated backup inside the app backups folder', 'FAIL', chosen);
    return report.finish();
  }
  const bytes = readFileSync(chosen);
  try {
    JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/u, ''));
  } catch {
    report.add('R1', 'the backup is valid JSON', 'FAIL', chosen);
    return report.finish();
  }
  const digest = sha256(bytes);
  report.add('R1', 'backup chosen', 'PASS', `${path.basename(chosen)} sha256 ${digest}`);
  report.add(
    'R2',
    'backup equals the snapshot from before the install',
    pre?.sha256 == null ? 'WARN' : pre.sha256 === digest ? 'PASS' : 'WARN',
    pre?.sha256 == null
      ? 'no snapshot to compare'
      : pre.sha256 === digest
        ? ''
        : 'it is a different version than the one real:pre saw (a later backup?)',
  );

  const current = fileFacts(where.settingsPath);
  console.log(
    `\nsettings.json now: ${current.exists ? `sha256 ${current.sha256 ?? ''}` : 'absent'}`,
  );
  if (!apply) {
    console.log(
      `(dry-run) would copy the current file to ${path.join(where.backupsDir, 'settings-before-restore-<stamp>.json')}`,
    );
    console.log(
      `(dry-run) and replace ${where.settingsPath} with ${path.basename(chosen)} (atomic). Add --apply to do it.`,
    );
    return report.finish();
  }

  ensureDir(where.backupsDir);
  if (current.exists) {
    const safety = path.join(
      where.backupsDir,
      `settings-before-restore-${new Date().toISOString().replace(/[:.]/gu, '-')}.json`,
    );
    copyFileSync(where.settingsPath, safety);
    report.add(
      'R3',
      'current file saved before overwriting',
      fileFacts(safety).sha256 === current.sha256 ? 'PASS' : 'FAIL',
      safety,
    );
    if (report.failed) return report.finish();
  }
  const temp = `${where.settingsPath}.restore-${String(process.pid)}.tmp`;
  writeFileSync(temp, bytes);
  renameSync(temp, where.settingsPath);
  const after = fileFacts(where.settingsPath);
  report.add(
    'R4',
    'settings.json restored and verified',
    after.sha256 === digest ? 'PASS' : 'FAIL',
    `sha256 ${after.sha256 ?? ''}`,
  );
  report.save(where.evidenceDir, 'restore');
  return report.finish();
}

process.exitCode = main();

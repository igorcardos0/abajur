/* eslint-disable no-console -- command line tool: the console is its output */
// Step 7 of the real validation: after "Uninstall hooks" in the app and, then, the uninstall of the app itself.
//
//   pnpm --filter @escritorio/e2e real:post-uninstall -- --dry-run
//   pnpm --filter @escritorio/e2e real:post-uninstall [--hooks-only] [--expect-data kept|removed]
//
// Main check: the settings.json is the one from BEFORE the install, except for our entries. Byte-identical is the best
// result; "equal after removing ours from both sides" (different formatting or key order) passes with a note; anything
// else fails and lists the JSON key paths that differ (never the values: they may be secrets).
// --hooks-only: the app is still installed (only the hooks were removed): skips the checks of the app folder and data.
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import type { PreSnapshot } from './pre-check.ts';
import {
  cliArgs,
  appProcesses,
  canonicalJson,
  collectOurs,
  COMMON_OPTIONS,
  diffPaths,
  fileFacts,
  listProcesses,
  locationsFromValues,
  readJson,
  Report,
  stripOurs,
  type JsonValue,
} from './lib.ts';

const HELP = `Usage: real:post-uninstall [--dry-run] [--hooks-only] [--expect-data kept|removed]
  --hooks-only            only the hooks were uninstalled; the app stays installed
  --expect-data <kept|removed>   what you chose in the uninstaller for the user data (default kept)
Exit: 0 settings.json restored | 1 something failed`;

async function main(): Promise<number> {
  const { values } = parseArgs({
    args: cliArgs(),
    options: {
      ...COMMON_OPTIONS,
      'hooks-only': { type: 'boolean' },
      'expect-data': { type: 'string' },
    },
  });
  if (values.help === true) {
    console.log(HELP);
    return 0;
  }
  const dryRun = values['dry-run'] === true;
  const hooksOnly = values['hooks-only'] === true;
  const expectData = values['expect-data'] ?? 'kept';
  if (expectData !== 'kept' && expectData !== 'removed') {
    console.log(HELP);
    return 2;
  }
  const where = locationsFromValues(values);
  const report = new Report('Post-uninstall check', dryRun);
  const prePath = path.join(where.stateDir, 'pre.json');
  const preSettingsPath = path.join(where.stateDir, 'settings.pre.json');
  console.log(`settings.json : ${where.settingsPath}`);
  console.log(`baseline      : ${preSettingsPath}\n`);
  if (dryRun) {
    console.log(
      '(dry-run) would compare settings.json with the baseline (bytes, then without our entries), look for leftovers',
    );
    console.log(
      '(dry-run) (processes, app folder, data folder) and check that the spool stopped growing. Nothing is written.',
    );
    report.save(where.evidenceDir, 'post-uninstall');
    return 0;
  }

  if (!existsSync(prePath)) {
    report.add(
      'U0',
      'baseline from real:pre',
      'FAIL',
      `${prePath} not found: without it the restore cannot be proven`,
    );
    report.save(where.evidenceDir, 'post-uninstall');
    return report.finish();
  }
  const pre = readJson(prePath) as unknown as PreSnapshot;
  const now = fileFacts(where.settingsPath);

  // U1/U2: settings.json.
  if (!now.exists) {
    report.add(
      'U1',
      'settings.json absent after the uninstall',
      pre.existed ? 'FAIL' : 'PASS',
      pre.existed
        ? 'it existed before the install: the uninstall deleted the user file'
        : 'it did not exist before either',
    );
  } else {
    const current = readJson(where.settingsPath);
    const left = collectOurs(current);
    report.add(
      'U1',
      'no hook of ours left in settings.json',
      left.length === 0 ? 'PASS' : 'FAIL',
      `${String(left.length)} left${left.length > 0 ? `: ${[...new Set(left.map((entry) => entry.event))].join(', ')}` : ''}`,
    );
    if (!pre.existed) {
      const stripped = stripOurs(current);
      const empty = canonicalJson(stripped) === '{}';
      report.add(
        'U2',
        'settings.json holds nothing but what we created',
        empty ? 'PASS' : 'FAIL',
        empty
          ? 'left empty/with no content of the user (the file did not exist before)'
          : 'it has content that is not ours and was not there before',
      );
    } else if (now.sha256 === pre.sha256) {
      report.add(
        'U2',
        'settings.json identical to the one before the install',
        'PASS',
        `sha256 ${now.sha256 ?? ''} (byte for byte)`,
      );
    } else if (!existsSync(preSettingsPath)) {
      report.add(
        'U2',
        'settings.json identical to the one before the install',
        'FAIL',
        `bytes differ and ${preSettingsPath} is gone, so the difference cannot be classified`,
      );
    } else {
      const before = stripOurs(readJson(preSettingsPath));
      const after = stripOurs(current);
      const paths = diffPaths(before, after);
      if (paths.length === 0) {
        report.add(
          'U2',
          'settings.json equal to the one before the install, except our entries',
          'WARN',
          'bytes differ (formatting or key order) but the content is the same once ours are removed from both',
        );
      } else {
        report.add(
          'U2',
          'settings.json equal to the one before the install, except our entries',
          'FAIL',
          `differs at: ${paths.slice(0, 20).join(', ')}${paths.length > 20 ? `, +${String(paths.length - 20)} more` : ''}`,
        );
      }
    }
  }

  // U3: a backup of the uninstall exists and the original backup is kept.
  const backups = existsSync(where.backupsDir)
    ? readdirSync(where.backupsDir).filter((name) => /^settings-.*\.json$/u.test(name))
    : [];
  const created = backups.filter((name) => !pre.backupFilesBefore.includes(name));
  report.add(
    'U3',
    'dated backups kept (install + uninstall)',
    hooksOnly || expectData === 'kept' ? (created.length >= 1 ? 'PASS' : 'FAIL') : 'INFO',
    `${String(created.length)} new backup(s): ${created.join(', ')}`,
  );
  report.facts.newBackups = created;

  // U4: the spool stopped growing (no hook still running from a cached config).
  const spoolSize = (): number => {
    if (!existsSync(where.spoolDir)) return 0;
    let total = 0;
    for (const day of readdirSync(where.spoolDir)) {
      const dayDir = path.join(where.spoolDir, day);
      if (!statSync(dayDir).isDirectory()) continue;
      for (const name of readdirSync(dayDir)) total += statSync(path.join(dayDir, name)).size;
    }
    return total;
  };
  const sizeBefore = spoolSize();
  await new Promise((resolve) => setTimeout(resolve, 3000));
  report.add(
    'U4',
    'spool stopped growing',
    spoolSize() === sizeBefore ? 'PASS' : 'WARN',
    'a Claude Code session that is still open keeps its old hooks until it is restarted: close it',
  );

  if (!hooksOnly) {
    const running = appProcesses(listProcesses(), where.appDir);
    report.add(
      'U5',
      'no process of the app left',
      running.length === 0 ? 'PASS' : 'FAIL',
      running.map((item) => `${item.name}(${String(item.pid)})`).join(', '),
    );
    report.add(
      'U6',
      'app folder removed',
      where.appDir === null ? 'PASS' : 'FAIL',
      where.appDir ?? '',
    );
    const dataExists = existsSync(where.dataDir);
    const dbBackups = dataExists
      ? readdirSync(where.dataDir).filter((name) => name.startsWith('escritorio.db'))
      : [];
    if (expectData === 'removed') {
      report.add(
        'U7',
        'user data removed (db, backups of the db, spool, logs)',
        !dataExists || dbBackups.length === 0 ? 'PASS' : 'FAIL',
        dataExists ? `left: ${dbBackups.join(', ')}` : '',
      );
      report.add(
        'U8',
        'dated settings backups removed with the data',
        !existsSync(where.backupsDir) ? 'PASS' : 'WARN',
        'if you want the reversal plan to stay possible, keep backups\\ and delete the rest by hand',
      );
    } else {
      report.add(
        'U7',
        'user data kept as chosen in the uninstaller',
        dataExists ? 'PASS' : 'FAIL',
        where.dataDir,
      );
    }
  }
  report.facts.settingsNow = fileFacts(where.settingsPath) as unknown as JsonValue;
  report.save(where.evidenceDir, 'post-uninstall');
  return report.finish();
}

process.exitCode = await main();

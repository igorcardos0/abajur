/* eslint-disable no-console -- command line tool: the console is its output */
// Step 0 of the real validation: prerequisites, and the snapshot of the settings.json BEFORE the app installs the hooks.
//
//   pnpm --filter @escritorio/e2e real:pre -- --dry-run     # reads and prints; writes nothing
//   pnpm --filter @escritorio/e2e real:pre                  # same, and stores the snapshot for the later steps
//
// Checks: Claude Code installed; no Electron / Escritório process running; settings.json hash (and that it parses);
// no hook of ours there yet; the folder of the dated backups. The snapshot (a copy of settings.json plus pre.json with the
// hashes) goes to the state folder under %LOCALAPPDATA%\Temp, NOT into the repository: settings.json may hold secrets.
import { copyFileSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import {
  cliArgs,
  appProcesses,
  canonicalJson,
  collectOurs,
  COMMON_OPTIONS,
  ensureDir,
  fileFacts,
  listProcesses,
  locationsFromValues,
  readJson,
  Report,
  runShell,
  sha256,
  stripOurs,
  type JsonValue,
} from './lib.ts';

const HELP = `Usage: real:pre [--dry-run] [--claude-dir <dir>] [--data-dir <dir>] [--app-dir <dir>] [--state-dir <dir>] [--evidence-dir <dir>]
Exit: 0 ready to install | 1 a prerequisite failed`;

export interface PreSnapshot {
  readonly takenAt: string;
  readonly settingsPath: string;
  readonly existed: boolean;
  readonly sha256: string | null;
  readonly bytes: number | null;
  /** Hash of the settings without our entries (empty containers dropped): the comparison key for the later steps. */
  readonly strippedSha256: string | null;
  readonly ourEntriesBefore: number;
  readonly backupFilesBefore: readonly string[];
}

function main(): number {
  const { values } = parseArgs({ args: cliArgs(), options: COMMON_OPTIONS });
  if (values.help === true) {
    console.log(HELP);
    return 0;
  }
  const dryRun = values['dry-run'] === true;
  const where = locationsFromValues(values);
  const report = new Report('Pre-install check', dryRun);
  console.log(`settings.json : ${where.settingsPath}`);
  console.log(`data folder   : ${where.dataDir}`);
  console.log(`app folder    : ${where.appDir ?? '(not installed yet)'}`);
  console.log(`state folder  : ${where.stateDir}\n`);

  // 1. Claude Code installed.
  const version = runShell('claude --version');
  if (version.ok) {
    report.add(
      'P1',
      'Claude Code installed',
      'PASS',
      version.stdout.trim().split(/\r?\n/u)[0] ?? '',
    );
    report.facts.claudeVersion = version.stdout.trim();
  } else {
    report.add(
      'P1',
      'Claude Code installed',
      'FAIL',
      '`claude --version` failed: install Claude Code or fix PATH before the real session',
    );
  }

  // 2. No Electron / Escritorio process open (a dev app or a leftover would hold the pipe and the spool).
  const processes = listProcesses();
  if (processes.length === 0) {
    report.add('P2', 'no Electron / Escritório process open', 'WARN', 'could not list processes');
  } else {
    const running = appProcesses(processes, where.appDir);
    report.add(
      'P2',
      'no Electron / Escritório process open',
      running.length === 0 ? 'PASS' : 'FAIL',
      running.length === 0
        ? ''
        : `${String(running.length)} open: ${[...new Set(running.map((item) => item.name))].join(', ')} (close them; \`pnpm electron:lock status\` tells who holds the lock)`,
    );
  }

  // 3. settings.json: exists, parses, hash.
  const facts = fileFacts(where.settingsPath);
  let settings: JsonValue | null = null;
  let ours = 0;
  if (!facts.exists) {
    report.add(
      'P3',
      'settings.json',
      'WARN',
      'does not exist yet: the install will create it and the uninstall must leave no file with our entries',
    );
  } else {
    try {
      settings = readJson(where.settingsPath);
      ours = collectOurs(settings).length;
      report.add(
        'P3',
        'settings.json readable',
        'PASS',
        `sha256 ${facts.sha256 ?? ''}, ${String(facts.bytes)} bytes`,
      );
    } catch {
      report.add(
        'P3',
        'settings.json readable',
        'FAIL',
        'it is not valid JSON; fix it before installing hooks',
      );
    }
  }
  report.add(
    'P4',
    'no hook of ours installed yet',
    ours === 0 ? 'PASS' : 'WARN',
    ours === 0
      ? ''
      : `${String(ours)} entries of ours already there (a previous install?): the baseline of the uninstall check will include them as "ours" and strip them`,
  );

  // 4. Backups folder.
  const backupsBefore = existsSync(where.backupsDir)
    ? readdirSync(where.backupsDir).filter((name) => /^settings-.*\.json$/u.test(name))
    : [];
  report.add(
    'P5',
    'dated backups already present',
    'INFO',
    `${String(backupsBefore.length)} file(s)`,
  );

  // 5. Evidence and snapshot destinations.
  const snapshot: PreSnapshot = {
    takenAt: new Date().toISOString(),
    settingsPath: where.settingsPath,
    existed: facts.exists,
    sha256: facts.sha256,
    bytes: facts.bytes,
    strippedSha256: settings === null ? null : sha256(canonicalJson(stripOurs(settings))),
    ourEntriesBefore: ours,
    backupFilesBefore: backupsBefore,
  };
  report.facts.snapshot = snapshot as unknown as JsonValue;

  if (dryRun) {
    console.log(
      `\n(dry-run) would copy settings.json to ${path.join(where.stateDir, 'settings.pre.json')}`,
    );
    console.log(`(dry-run) would write ${path.join(where.stateDir, 'pre.json')}`);
  } else if (!report.failed) {
    ensureDir(where.stateDir);
    if (facts.exists)
      copyFileSync(where.settingsPath, path.join(where.stateDir, 'settings.pre.json'));
    writeFileSync(
      path.join(where.stateDir, 'pre.json'),
      `${JSON.stringify(snapshot, null, 2)}\n`,
      'utf8',
    );
    console.log(
      `\nsnapshot stored in ${where.stateDir} (outside the repository; keep it until the uninstall check passes)`,
    );
  } else {
    console.log('\nsnapshot NOT stored: fix the failures above and run again');
  }
  report.save(where.evidenceDir, 'pre-check');
  return report.finish();
}

process.exitCode = main();

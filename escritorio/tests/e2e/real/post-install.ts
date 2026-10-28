/* eslint-disable no-console -- command line tool: the console is its output */
// Step 2 of the real validation: after the app installed the hooks (Settings > Hooks > Install).
//
//   pnpm --filter @escritorio/e2e real:post-install -- --dry-run
//   pnpm --filter @escritorio/e2e real:post-install                       # checks the install
//   pnpm --filter @escritorio/e2e real:post-install --watch 120          # also waits up to 120 s for the spool to grow
//   pnpm --filter @escritorio/e2e real:post-install --expect-spool       # no spool line = failure (use after the session started)
//
// Checks: the 13 observed events carry our hook; the control hook is on PreToolUse; everything that was not ours is
// unchanged; the dated backup holds the exact bytes of the settings.json from before; the hook folder's manifest.json
// matches the executables (SHA-256 and size); the spool is being written, with well-formed lines and no secret in them.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import type { PreSnapshot } from './pre-check.ts';
import {
  cliArgs,
  canonicalJson,
  collectOurs,
  COMMON_OPTIONS,
  fileFacts,
  isObject,
  locationsFromValues,
  readJson,
  Report,
  sha256,
  sleep,
  stripOurs,
  type JsonValue,
  type Locations,
} from './lib.ts';

const HELP = `Usage: real:post-install [--dry-run] [--watch <seconds>] [--expect-spool] [--control|--no-control]
  --watch <s>      wait up to <s> seconds for new spool lines (open or use a Claude Code session meanwhile)
  --expect-spool   no spool line is a failure (default: a warning)
  --no-control     the install did not enable the pause/stop hook: do not require it on PreToolUse
Exit: 0 all good | 1 something failed`;

/** The 13 events the installer registers (packages/hooks/src/hooks-block.ts, OBSERVED_EVENTS). */
export const EXPECTED_EVENTS = [
  'SessionStart',
  'SessionEnd',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'SubagentStart',
  'SubagentStop',
  'Notification',
  'Stop',
  'PermissionRequest',
  'PreCompact',
  'PostCompact',
] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
// Shapes of well-known credentials: if one reaches the spool the redaction failed. Only the COUNT is reported.
const SECRET_SHAPES = [
  /sk-ant-[A-Za-z0-9_-]{20,}/u,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/u,
  /\bAKIA[0-9A-Z]{16}\b/u,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/u,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/u,
];

export interface SpoolScan {
  readonly files: number;
  readonly lines: number;
  readonly malformed: number;
  readonly secretHits: number;
}

function jsonlFiles(spoolDir: string): string[] {
  if (!existsSync(spoolDir)) return [];
  const out: string[] = [];
  for (const day of readdirSync(spoolDir)) {
    const dayDir = path.join(spoolDir, day);
    if (!statSync(dayDir).isDirectory()) continue;
    for (const name of readdirSync(dayDir)) {
      if (name.endsWith('.jsonl')) out.push(path.join(dayDir, name));
    }
  }
  return out;
}

/** Counts spool lines and validates the envelope (structure only; the payload is never printed). */
export function scanSpool(spoolDir: string): SpoolScan {
  const files = jsonlFiles(spoolDir);
  let lines = 0;
  let malformed = 0;
  let secretHits = 0;
  for (const file of files) {
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/u)) {
      if (line.trim() === '') continue;
      lines += 1;
      if (SECRET_SHAPES.some((shape) => shape.test(line))) secretHits += 1;
      try {
        const parsed = JSON.parse(line) as unknown;
        const ok =
          isObject(parsed) &&
          typeof parsed.schema_version === 'number' &&
          typeof parsed.event_id === 'string' &&
          UUID.test(parsed.event_id) &&
          typeof parsed.spool_ts === 'string' &&
          parsed.source === 'hook';
        if (!ok) malformed += 1;
      } catch {
        malformed += 1;
      }
    }
  }
  return { files: files.length, lines, malformed, secretHits };
}

function checkHooks(report: Report, settings: JsonValue, controlExpected: boolean): string | null {
  const ours = collectOurs(settings);
  const observed = new Set(
    ours.filter((entry) => entry.kind === 'observe').map((entry) => entry.event),
  );
  const missing = EXPECTED_EVENTS.filter((event) => !observed.has(event));
  report.add(
    'I1',
    `observation hook on the ${String(EXPECTED_EVENTS.length)} events`,
    missing.length === 0 ? 'PASS' : 'FAIL',
    missing.length === 0
      ? `${String(ours.length)} entries of ours`
      : `missing: ${missing.join(', ')}`,
  );
  const control = ours.filter((entry) => entry.kind === 'ctl');
  if (controlExpected) {
    report.add(
      'I2',
      'control hook (pause/stop) only on PreToolUse',
      control.length === 1 && control[0]?.event === 'PreToolUse' ? 'PASS' : 'FAIL',
      `${String(control.length)} control entries: ${control.map((entry) => entry.event).join(', ')}`,
    );
  } else {
    report.add(
      'I2',
      'control hook not requested',
      control.length === 0 ? 'PASS' : 'FAIL',
      `${String(control.length)} found`,
    );
  }
  const dirs = new Set(ours.map((entry) => path.dirname(entry.command).toLowerCase()));
  report.add(
    'I3',
    'all entries point to the same executable folder',
    dirs.size === 1 ? 'PASS' : 'FAIL',
    [...dirs].join(' | '),
  );
  return dirs.size === 1 ? path.dirname(ours[0]?.command ?? '') : null;
}

function checkManifest(report: Report, binDir: string, where: Locations): void {
  const manifestPath = path.join(binDir, 'manifest.json');
  if (!existsSync(manifestPath)) {
    report.add('I6', 'manifest.json in the hook folder', 'FAIL', manifestPath);
    return;
  }
  const manifest = readJson(manifestPath);
  const files = isObject(manifest) && isObject(manifest.files) ? manifest.files : null;
  if (files === null) {
    report.add('I6', 'manifest.json is well formed', 'FAIL', 'no "files" object');
    return;
  }
  const problems: string[] = [];
  for (const required of ['escritorio-hook.exe', 'escritorio-hook-ctl.exe']) {
    if (!(required in files)) problems.push(`${required} not listed`);
  }
  for (const [name, entry] of Object.entries(files)) {
    if (name !== path.basename(name)) {
      problems.push(`${name}: invalid name`);
      continue;
    }
    const facts = fileFacts(path.join(binDir, name));
    const expected = isObject(entry) ? entry : {};
    if (!facts.exists) problems.push(`${name}: file missing`);
    else if (facts.sha256 !== expected.sha256) problems.push(`${name}: sha256 differs`);
    else if (facts.bytes !== expected.bytes) problems.push(`${name}: size differs`);
  }
  report.add(
    'I6',
    'manifest.json matches the executables (sha256 + size)',
    problems.length === 0 ? 'PASS' : 'FAIL',
    problems.length === 0 ? `${String(Object.keys(files).length)} files` : problems.join('; '),
  );
  report.add(
    'I7',
    'hooks run from the installed app folder',
    where.appDir !== null && binDir.toLowerCase().startsWith(where.appDir.toLowerCase())
      ? 'PASS'
      : 'WARN',
    `hook folder ${binDir}; app folder ${where.appDir ?? '(not found)'}`,
  );
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    args: cliArgs(),
    options: {
      ...COMMON_OPTIONS,
      watch: { type: 'string' },
      'expect-spool': { type: 'boolean' },
      'no-control': { type: 'boolean' },
    },
  });
  if (values.help === true) {
    console.log(HELP);
    return 0;
  }
  const dryRun = values['dry-run'] === true;
  const where = locationsFromValues(values);
  const report = new Report('Post-install check', dryRun);
  console.log(`settings.json : ${where.settingsPath}`);
  console.log(`spool         : ${where.spoolDir}`);
  console.log(`snapshot      : ${path.join(where.stateDir, 'pre.json')}\n`);
  if (dryRun) {
    console.log(
      '(dry-run) would check: hooks on 13 events, control hook, unchanged non-ours content, dated backup = old bytes,',
    );
    console.log(
      '(dry-run) manifest.json vs executables, spool lines (structure and secret shapes). Nothing is written.',
    );
    report.save(where.evidenceDir, 'post-install');
    return 0;
  }

  const prePath = path.join(where.stateDir, 'pre.json');
  const pre = existsSync(prePath) ? (readJson(prePath) as unknown as PreSnapshot) : null;
  if (pre === null)
    report.add(
      'I0',
      'snapshot from real:pre',
      'WARN',
      `${prePath} not found: the backup and "unchanged" checks are skipped`,
    );

  if (!existsSync(where.settingsPath)) {
    report.add('I1', 'settings.json exists after the install', 'FAIL', where.settingsPath);
    report.save(where.evidenceDir, 'post-install');
    return report.finish();
  }
  const settings = readJson(where.settingsPath);
  const binDir = checkHooks(report, settings, values['no-control'] !== true);

  if (pre !== null) {
    const facts = fileFacts(where.settingsPath);
    report.add(
      'I4',
      'settings.json changed by the install',
      facts.sha256 !== pre.sha256 ? 'PASS' : 'FAIL',
      `sha256 ${facts.sha256 ?? ''}`,
    );
    const same = pre.strippedSha256 === sha256(canonicalJson(stripOurs(settings)));
    report.add(
      'I5',
      'everything that was not ours is unchanged',
      pre.strippedSha256 === null || same ? 'PASS' : 'FAIL',
      same
        ? ''
        : 'the settings without our entries differ from the snapshot: run `real:post-uninstall` to see the key paths',
    );
    const backups = existsSync(where.backupsDir)
      ? readdirSync(where.backupsDir).filter((name) => /^settings-.*\.json$/u.test(name))
      : [];
    const added = backups.filter((name) => !pre.backupFilesBefore.includes(name)).sort();
    const newest = added.at(-1);
    if (!pre.existed) {
      report.add(
        'I8',
        'dated backup',
        'INFO',
        'settings.json did not exist before: nothing to back up',
      );
    } else if (newest === undefined) {
      report.add(
        'I8',
        'dated backup of settings.json created',
        'FAIL',
        `no new settings-*.json in ${where.backupsDir}`,
      );
    } else {
      const backupFacts = fileFacts(path.join(where.backupsDir, newest));
      report.add(
        'I8',
        'dated backup holds the exact bytes from before the install',
        backupFacts.sha256 === pre.sha256 ? 'PASS' : 'FAIL',
        `${newest} (use it in the reversal plan)`,
      );
      report.facts.backupFile = path.join(where.backupsDir, newest);
    }
  }

  if (binDir !== null) checkManifest(report, binDir, where);

  // Spool: structure now, growth during --watch.
  const before = scanSpool(where.spoolDir);
  const watchSeconds = values.watch === undefined ? 0 : Number(values.watch);
  let after = before;
  if (watchSeconds > 0) {
    console.log(
      `\nwatching the spool for up to ${String(watchSeconds)} s (use Claude Code now)...`,
    );
    const deadline = Date.now() + watchSeconds * 1000;
    while (Date.now() < deadline && after.lines <= before.lines) {
      await sleep(1000);
      after = scanSpool(where.spoolDir);
    }
  }
  report.facts.spool = { before: { ...before }, after: { ...after } };
  const grew = after.lines > before.lines;
  const hasLines = after.lines > 0;
  report.add(
    'I9',
    'spool is being written',
    hasLines && (watchSeconds === 0 || grew)
      ? 'PASS'
      : values['expect-spool'] === true || watchSeconds > 0
        ? 'FAIL'
        : 'WARN',
    `${String(after.lines)} lines in ${String(after.files)} files${watchSeconds > 0 ? `, +${String(after.lines - before.lines)} while watching` : ''}`,
  );
  report.add(
    'I10',
    'spool lines well formed',
    after.malformed === 0 ? 'PASS' : 'FAIL',
    `${String(after.malformed)} malformed of ${String(after.lines)}`,
  );
  report.add(
    'I11',
    'no credential shape in the spool',
    after.secretHits === 0 ? 'PASS' : 'FAIL',
    `${String(after.secretHits)} line(s) match a known credential format (redaction failed; do NOT paste them anywhere)`,
  );

  report.save(where.evidenceDir, 'post-install');
  return report.finish();
}

process.exitCode = await main();

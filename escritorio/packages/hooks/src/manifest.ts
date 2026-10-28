import { join } from 'node:path';

import { atomicWriteFile } from './atomic-write.ts';
import { errnoCode, HooksInstallError } from './errors.ts';
import { realFs, sha256Hex, type FsOps } from './fs-ops.ts';
import { CTL_EXE, OBSERVE_EXE } from './hooks-block.ts';
import { HOOK_CONFIG_FILE } from './hook-config.ts';
import { isPlainObject, nodeToValue, parseJson, type JsonNode } from './json.ts';
import { assertAbsolutePath, hasControlChar } from './paths.ts';

/**
 * Integrity manifest of the hook binaries (REC-05, SR-008, HK-09).
 *
 * `<binDir>\manifest.json` is produced by the build (`scripts/make-manifest.mjs`) and lists the SHA-256 and size of
 * `escritorio-hook.exe`, `escritorio-hook-ctl.exe` and, when present, `escritorio-hook.json`. The installer refuses to
 * register hooks when the manifest is missing or any file differs, and the app re-verifies it on open ("Verificar
 * hooks"). The configuration holds per-machine paths, so the build cannot hash it: `install` writes it and then
 * records it with {@link updateManifestEntry}, which changes only that entry.
 */

export const MANIFEST_FILE = 'manifest.json';
export const MANIFEST_REQUIRED_FILES = [OBSERVE_EXE, CTL_EXE] as const;
export const MANIFEST_OPTIONAL_FILES = [HOOK_CONFIG_FILE] as const;

export interface ManifestFileEntry {
  readonly sha256: string;
  readonly bytes: number;
}

export interface Manifest {
  readonly schema_version: 1;
  readonly version: string;
  readonly created_at: string;
  readonly files: Readonly<Record<string, ManifestFileEntry>>;
}

export type ManifestMismatchReason =
  | 'manifest_missing'
  | 'manifest_invalid'
  | 'file_missing'
  | 'hash_mismatch'
  | 'size_mismatch'
  | 'not_listed'
  | 'invalid_name';

export interface ManifestMismatch {
  readonly file: string;
  readonly reason: ManifestMismatchReason;
  readonly expected?: string;
  readonly actual?: string;
}

export interface ManifestVerification {
  readonly ok: boolean;
  readonly mismatches: ManifestMismatch[];
  /** Version and creation time recorded in the manifest, when it could be read. */
  readonly manifest: { readonly version: string; readonly created_at: string } | null;
}

export interface CreateManifestOptions {
  readonly binDir: string;
  /** Product version recorded in the manifest (e.g. the app version). */
  readonly version: string;
  readonly now?: () => Date;
  readonly fs?: FsOps;
}

async function readIfExists(path: string, fs: FsOps): Promise<Uint8Array | null> {
  try {
    return await fs.readFile(path);
  } catch (error) {
    if (errnoCode(error) === 'ENOENT') return null;
    throw error;
  }
}

export async function createManifest(options: CreateManifestOptions): Promise<Manifest> {
  assertAbsolutePath('binDir', options.binDir);
  if (
    options.version.length === 0 ||
    options.version.length > 64 ||
    hasControlChar(options.version)
  ) {
    throw new HooksInstallError('INVALID_ARGUMENT', 'version must be 1-64 printable characters');
  }
  const fs = options.fs ?? realFs;
  const now = options.now ?? (() => new Date());
  const files: Record<string, ManifestFileEntry> = {};
  for (const name of [...MANIFEST_REQUIRED_FILES, ...MANIFEST_OPTIONAL_FILES]) {
    const path = join(options.binDir, name);
    let bytes: Uint8Array | null;
    try {
      bytes = await readIfExists(path, fs);
    } catch (error) {
      throw new HooksInstallError(
        'MANIFEST_CREATE_FAILED',
        'could not read a file for the manifest',
        {
          path,
          cause: error,
        },
      );
    }
    if (bytes === null) {
      if ((MANIFEST_REQUIRED_FILES as readonly string[]).includes(name)) {
        throw new HooksInstallError('MANIFEST_CREATE_FAILED', `required file ${name} is missing`, {
          path,
        });
      }
      continue;
    }
    files[name] = { sha256: sha256Hex(bytes), bytes: bytes.length };
  }
  const manifest: Manifest = {
    schema_version: 1,
    version: options.version,
    created_at: now().toISOString(),
    files,
  };
  const path = join(options.binDir, MANIFEST_FILE);
  await atomicWriteFile(path, new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`), {
    fs,
    errorCode: 'MANIFEST_CREATE_FAILED',
  });
  return manifest;
}

const SAFE_NAME = /^[A-Za-z0-9._-]+$/;

function parseManifest(bytes: Uint8Array): Manifest | null {
  let value;
  try {
    value = nodeToValue(parseJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
  } catch {
    return null;
  }
  if (!isPlainObject(value)) return null;
  const { schema_version: schema, version, created_at: createdAt, files } = value;
  if (
    schema !== 1 ||
    typeof version !== 'string' ||
    typeof createdAt !== 'string' ||
    !isPlainObject(files)
  ) {
    return null;
  }
  const out: Record<string, ManifestFileEntry> = {};
  for (const name of Object.keys(files)) {
    const entry = files[name];
    if (!isPlainObject(entry)) return null;
    const { sha256, bytes: size } = entry;
    if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) return null;
    if (typeof size !== 'number' || !Number.isInteger(size) || size < 0) return null;
    out[name] = { sha256, bytes: size };
  }
  return { schema_version: 1, version, created_at: createdAt, files: out };
}

export interface VerifyManifestOptions {
  readonly binDir: string;
  /**
   * Entries whose content is not compared (they are still parsed and their names still checked). Only names of
   * {@link MANIFEST_OPTIONAL_FILES} are allowed: `install` uses it for `escritorio-hook.json`, which it is about to
   * rewrite; the binaries can never be skipped.
   */
  readonly ignore?: readonly string[];
  readonly fs?: FsOps;
}

/** Recomputes the hashes and reports every divergence. Never throws for a divergence, only reports it. */
export async function verifyManifest(
  options: VerifyManifestOptions,
): Promise<ManifestVerification> {
  assertAbsolutePath('binDir', options.binDir);
  const ignore = new Set(options.ignore ?? []);
  for (const name of ignore) {
    if (!(MANIFEST_OPTIONAL_FILES as readonly string[]).includes(name)) {
      throw new HooksInstallError(
        'INVALID_ARGUMENT',
        `only optional manifest entries can be ignored, not ${name}`,
      );
    }
  }
  const fs = options.fs ?? realFs;
  const manifestPath = join(options.binDir, MANIFEST_FILE);
  let raw: Uint8Array | null;
  try {
    raw = await readIfExists(manifestPath, fs);
  } catch {
    return {
      ok: false,
      manifest: null,
      mismatches: [{ file: MANIFEST_FILE, reason: 'manifest_invalid' }],
    };
  }
  if (raw === null) {
    return {
      ok: false,
      manifest: null,
      mismatches: [{ file: MANIFEST_FILE, reason: 'manifest_missing' }],
    };
  }
  const manifest = parseManifest(raw);
  if (manifest === null) {
    return {
      ok: false,
      manifest: null,
      mismatches: [{ file: MANIFEST_FILE, reason: 'manifest_invalid' }],
    };
  }

  const mismatches: ManifestMismatch[] = [];
  for (const required of MANIFEST_REQUIRED_FILES) {
    if (!Object.prototype.hasOwnProperty.call(manifest.files, required)) {
      mismatches.push({ file: required, reason: 'not_listed' });
    }
  }
  for (const [name, expected] of Object.entries(manifest.files)) {
    if (!SAFE_NAME.test(name) || name === '.' || name === '..') {
      mismatches.push({ file: name, reason: 'invalid_name' });
      continue;
    }
    if (ignore.has(name)) continue;
    let bytes: Uint8Array | null;
    try {
      bytes = await readIfExists(join(options.binDir, name), fs);
    } catch {
      bytes = null;
    }
    if (bytes === null) {
      mismatches.push({ file: name, reason: 'file_missing', expected: expected.sha256 });
      continue;
    }
    const actual = sha256Hex(bytes);
    if (actual !== expected.sha256) {
      mismatches.push({ file: name, reason: 'hash_mismatch', expected: expected.sha256, actual });
    } else if (bytes.length !== expected.bytes) {
      mismatches.push({
        file: name,
        reason: 'size_mismatch',
        expected: String(expected.bytes),
        actual: String(bytes.length),
      });
    }
  }
  return {
    ok: mismatches.length === 0,
    mismatches,
    manifest: { version: manifest.version, created_at: manifest.created_at },
  };
}

/** Throws a typed error when the manifest is missing, invalid or does not match the files on disk. */
export function assertManifestOk(verification: ManifestVerification, binDir: string): void {
  if (verification.ok) return;
  const first = verification.mismatches[0];
  const names = verification.mismatches.map((m) => `${m.file} (${m.reason})`).join(', ');
  if (first?.reason === 'manifest_missing') {
    throw new HooksInstallError(
      'MANIFEST_MISSING',
      'the integrity manifest of the hook binaries is missing',
      {
        path: join(binDir, MANIFEST_FILE),
      },
    );
  }
  if (first?.reason === 'manifest_invalid') {
    throw new HooksInstallError(
      'MANIFEST_INVALID',
      'the integrity manifest of the hook binaries is invalid',
      {
        path: join(binDir, MANIFEST_FILE),
      },
    );
  }
  throw new HooksInstallError(
    'MANIFEST_VERIFICATION_FAILED',
    `the hook binaries do not match the integrity manifest: ${names}`,
    { path: binDir },
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Updating the entry of a per-machine file

export type ManifestUpdatableFile = (typeof MANIFEST_OPTIONAL_FILES)[number];

export interface UpdateManifestEntryOptions {
  readonly binDir: string;
  /** Only an optional entry (`escritorio-hook.json`): the entries of the binaries come from the build. */
  readonly file: ManifestUpdatableFile;
  readonly fs?: FsOps;
}

export interface UpdateManifestEntryResult {
  /** `false` when the manifest already held exactly this entry (nothing was written). */
  readonly changed: boolean;
  readonly entry: ManifestFileEntry;
}

const UTF8_BOM = [0xef, 0xbb, 0xbf] as const;

function hasBom(bytes: Uint8Array): boolean {
  return bytes[0] === UTF8_BOM[0] && bytes[1] === UTF8_BOM[1] && bytes[2] === UTF8_BOM[2];
}

interface Span {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

function applySpans(text: string, spans: readonly Span[]): string {
  let out = text;
  for (const span of [...spans].sort((a, b) => b.start - a.start)) {
    out = out.slice(0, span.start) + span.text + out.slice(span.end);
  }
  return out;
}

/** The `sha256` and `bytes` value nodes of an entry object that holds exactly those two keys, else `null`. */
function entryValueNodes(node: JsonNode): { sha256: JsonNode; bytes: JsonNode } | null {
  if (node.kind !== 'object' || node.members.length !== 2) return null;
  const sha256 = node.members.find((m) => m.key === 'sha256')?.value;
  const bytes = node.members.find((m) => m.key === 'bytes')?.value;
  return sha256 === undefined || bytes === undefined ? null : { sha256, bytes };
}

/**
 * New manifest text with `files[file]` set to `entry`, every other byte kept. An existing entry gets only its two
 * values replaced; a new one copies the layout of the last entry (or is written compactly when there is none).
 */
function spliceEntry(text: string, file: string, entry: ManifestFileEntry): string {
  const root = parseJson(text);
  const filesNode =
    root.kind === 'object' ? root.members.find((m) => m.key === 'files')?.value : undefined;
  if (filesNode?.kind !== 'object') throw new Error('manifest without a files object');
  const sha = JSON.stringify(entry.sha256);
  const size = String(entry.bytes);

  const existing = filesNode.members.find((m) => m.key === file);
  if (existing !== undefined) {
    const values = entryValueNodes(existing.value);
    if (values !== null) {
      return applySpans(text, [
        { start: values.sha256.start, end: values.sha256.end, text: sha },
        { start: values.bytes.start, end: values.bytes.end, text: size },
      ]);
    }
    return applySpans(text, [
      { start: existing.value.start, end: existing.value.end, text: JSON.stringify(entry) },
    ]);
  }

  const members = filesNode.members;
  const last = members[members.length - 1];
  if (last === undefined) {
    return applySpans(text, [
      {
        start: filesNode.start,
        end: filesNode.end,
        text: JSON.stringify({ [file]: entry }),
      },
    ]);
  }
  const previous = members[members.length - 2];
  const separator =
    previous === undefined
      ? `,${text.slice(filesNode.start + 1, last.keyStart)}`
      : text.slice(previous.value.end, last.keyStart);
  let member: string;
  const values = entryValueNodes(last.value);
  if (values === null) {
    member = `${JSON.stringify(file)}: ${JSON.stringify(entry)}`;
  } else {
    const base = last.keyStart;
    member = applySpans(text.slice(base, last.value.end), [
      { start: 0, end: last.keyEnd - base, text: JSON.stringify(file) },
      { start: values.sha256.start - base, end: values.sha256.end - base, text: sha },
      { start: values.bytes.start - base, end: values.bytes.end - base, text: size },
    ]);
  }
  return applySpans(text, [
    { start: last.value.end, end: last.value.end, text: separator + member },
  ]);
}

/** `after` is `before` with `files[file]` set to `entry` and nothing else changed (key order included). */
function onlyEntryChanged(
  before: Manifest,
  after: Manifest | null,
  file: string,
  entry: ManifestFileEntry,
): boolean {
  if (after === null) return false;
  if (after.version !== before.version || after.created_at !== before.created_at) return false;
  const others = (m: Manifest): string =>
    JSON.stringify(Object.entries(m.files).filter(([name]) => name !== file));
  if (others(after) !== others(before)) return false;
  const written = after.files[file];
  return written?.sha256 === entry.sha256 && written.bytes === entry.bytes;
}

/**
 * Rewrites `<binDir>\manifest.json` atomically with `files[file]` set to the SHA-256 and size of the file as it is
 * now on disk. Nothing else changes: `version`, `created_at` and every other entry stay byte for byte (the result
 * is parsed again and compared before it is written). A missing or invalid manifest is an error and nothing is
 * written, so this never creates a manifest that the build did not produce.
 */
export async function updateManifestEntry(
  options: UpdateManifestEntryOptions,
): Promise<UpdateManifestEntryResult> {
  assertAbsolutePath('binDir', options.binDir);
  if (!(MANIFEST_OPTIONAL_FILES as readonly string[]).includes(options.file)) {
    throw new HooksInstallError(
      'INVALID_ARGUMENT',
      `only optional manifest entries can be updated, not ${options.file}`,
    );
  }
  const fs = options.fs ?? realFs;
  const manifestPath = join(options.binDir, MANIFEST_FILE);
  const filePath = join(options.binDir, options.file);

  let raw: Uint8Array | null;
  try {
    raw = await readIfExists(manifestPath, fs);
  } catch (error) {
    throw new HooksInstallError('MANIFEST_UPDATE_FAILED', 'could not read the manifest', {
      path: manifestPath,
      cause: error,
    });
  }
  if (raw === null) {
    throw new HooksInstallError(
      'MANIFEST_MISSING',
      'the integrity manifest of the hook binaries is missing',
      { path: manifestPath },
    );
  }
  const manifest = parseManifest(raw);
  if (manifest === null) {
    throw new HooksInstallError(
      'MANIFEST_INVALID',
      'the integrity manifest of the hook binaries is invalid',
      { path: manifestPath },
    );
  }

  let content: Uint8Array;
  try {
    content = await fs.readFile(filePath);
  } catch (error) {
    throw new HooksInstallError(
      'MANIFEST_UPDATE_FAILED',
      `could not read ${options.file} to record it in the manifest`,
      { path: filePath, cause: error },
    );
  }
  const entry: ManifestFileEntry = { sha256: sha256Hex(content), bytes: content.length };
  const current = manifest.files[options.file];
  if (current?.sha256 === entry.sha256 && current.bytes === entry.bytes) {
    return { changed: false, entry };
  }

  const bom = hasBom(raw);
  const body = bom ? raw.subarray(UTF8_BOM.length) : raw;
  let nextBytes: Uint8Array;
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body);
    const encoded = new TextEncoder().encode(spliceEntry(text, options.file, entry));
    nextBytes = bom ? Uint8Array.from([...UTF8_BOM, ...encoded]) : encoded;
  } catch (error) {
    throw new HooksInstallError('MANIFEST_UPDATE_FAILED', 'could not edit the manifest', {
      path: manifestPath,
      cause: error,
    });
  }

  // Self-check: the only difference is the entry we set.
  if (!onlyEntryChanged(manifest, parseManifest(nextBytes), options.file, entry)) {
    throw new HooksInstallError(
      'MANIFEST_UPDATE_FAILED',
      'the edited manifest did not check out; nothing was written',
      { path: manifestPath },
    );
  }

  await atomicWriteFile(manifestPath, nextBytes, { fs, errorCode: 'MANIFEST_UPDATE_FAILED' });
  return { changed: true, entry };
}

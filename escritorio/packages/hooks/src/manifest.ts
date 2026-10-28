import { join } from 'node:path';

import { atomicWriteFile } from './atomic-write.ts';
import { errnoCode, HooksInstallError } from './errors.ts';
import { realFs, sha256Hex, type FsOps } from './fs-ops.ts';
import { CTL_EXE, OBSERVE_EXE } from './hooks-block.ts';
import { HOOK_CONFIG_FILE } from './hook-config.ts';
import { isPlainObject, nodeToValue, parseJson } from './json.ts';
import { assertAbsolutePath, hasControlChar } from './paths.ts';

/**
 * Integrity manifest of the hook binaries (REC-05, SR-008, HK-09).
 *
 * `<binDir>\manifest.json` is produced by the build (`scripts/make-manifest.mjs`) and lists the SHA-256 and size of
 * `escritorio-hook.exe`, `escritorio-hook-ctl.exe` and, when present, `escritorio-hook.json`. The installer refuses to
 * register hooks when the manifest is missing or any file differs, and the app re-verifies it on open ("Verificar
 * hooks"). Create it after `writeHookConfig`, so the configuration is covered too.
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

/** Recomputes the hashes and reports every divergence. Never throws for a divergence, only reports it. */
export async function verifyManifest(options: {
  readonly binDir: string;
  readonly fs?: FsOps;
}): Promise<ManifestVerification> {
  assertAbsolutePath('binDir', options.binDir);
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

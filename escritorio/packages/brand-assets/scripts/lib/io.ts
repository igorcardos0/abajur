// File helpers for the build scripts: package-relative paths and Prettier-formatted JSON output
// (so `prettier --check packages/brand-assets` stays green after every regeneration).

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as prettier from 'prettier';

/** Absolute path of packages/brand-assets. */
export const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** Absolute path of the repository root. */
export const REPO_DIR = resolve(PACKAGE_DIR, '..', '..');

export function pkgPath(...parts: string[]): string {
  return resolve(PACKAGE_DIR, ...parts);
}

export function repoPath(...parts: string[]): string {
  return resolve(REPO_DIR, ...parts);
}

export function ensureDir(file: string): void {
  mkdirSync(dirname(file), { recursive: true });
}

export async function writeJson(file: string, data: unknown): Promise<void> {
  const options = (await prettier.resolveConfig(file)) ?? {};
  const text = await prettier.format(JSON.stringify(data), { ...options, filepath: file });
  ensureDir(file);
  writeFileSync(file, text);
}

export function writeBinary(file: string, data: Uint8Array): void {
  ensureDir(file);
  writeFileSync(file, data);
}

export function writeText(file: string, text: string): void {
  ensureDir(file);
  writeFileSync(file, text);
}

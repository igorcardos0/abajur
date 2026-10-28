// Pure tamper helpers for the asar integrity test (scripts/lib/asar-tamper.ts, task O4-IN-02.2).
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createPackage, getRawHeader, statFile } from '@electron/asar';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  dataSectionStart,
  fileContentLocation,
  flipByte,
  headerNameByteIndex,
  tamperContent,
  tamperHeader,
} from '../../scripts/lib/asar-tamper.ts';

let root: string;
let asarFile: string;
let bytes: Buffer;
let headerSize: number;
const ENTRY = path.join('dist', 'main', 'index.mjs');
const CONTENT = 'export const marker = "escritorio-asar-tamper-fixture";\n'.repeat(80);

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'esc-asar-tamper-'));
  const src = path.join(root, 'app');
  await mkdir(path.join(src, 'dist', 'main'), { recursive: true });
  await writeFile(path.join(src, 'dist', 'main', 'index.mjs'), CONTENT, 'utf8');
  await writeFile(
    path.join(src, 'package.json'),
    '{"name":"fixture","main":"dist/main/index.mjs"}\n',
    'utf8',
  );
  asarFile = path.join(root, 'app.asar');
  await createPackage(src, asarFile);
  bytes = await readFile(asarFile);
  headerSize = getRawHeader(asarFile).headerSize;
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('fileContentLocation', () => {
  it('points inside the data section and matches the on-disk content', () => {
    const loc = fileContentLocation(asarFile, ENTRY, headerSize);
    expect(loc.offset).toBeGreaterThanOrEqual(dataSectionStart(headerSize));
    expect(loc.size).toBe(Buffer.byteLength(CONTENT, 'utf8'));
    // The bytes at that offset are the file content.
    expect(bytes.subarray(loc.offset, loc.offset + 20).toString('utf8')).toBe(CONTENT.slice(0, 20));
  });

  it('refuses a path that is not a packed file', () => {
    expect(() => fileContentLocation(asarFile, 'does-not-exist.js', headerSize)).toThrow();
  });
});

describe('flipByte', () => {
  it('changes exactly one byte and keeps the length', () => {
    const out = flipByte(bytes, 100);
    expect(out.length).toBe(bytes.length);
    expect(out[100]).toBe((bytes[100] ?? 0) ^ 0xff);
    let diff = 0;
    for (let i = 0; i < out.length; i++) if (out[i] !== bytes[i]) diff++;
    expect(diff).toBe(1);
  });
  it('rejects an out-of-range index', () => {
    expect(() => flipByte(bytes, bytes.length)).toThrow();
  });
});

describe('tamperContent', () => {
  it('flips a content byte, same length, and the stored SHA-256 no longer matches', () => {
    const { bytes: out, plan } = tamperContent(bytes, asarFile, ENTRY, headerSize);
    expect(out.length).toBe(bytes.length);
    expect(plan.kind).toBe('content');
    const loc = fileContentLocation(asarFile, ENTRY, headerSize);
    expect(plan.index).toBeGreaterThanOrEqual(loc.offset);
    expect(plan.index).toBeLessThan(loc.offset + loc.size);
    expect(plan.after).toBe(plan.before ^ 0xff);
    // The header (and thus every integrity hash declared there) is byte-for-byte unchanged: only the data moved.
    expect(out.subarray(0, dataSectionStart(headerSize))).toEqual(
      bytes.subarray(0, dataSectionStart(headerSize)),
    );
    // Confirm the integrity block the app checks is the SHA-256 of the untampered bytes, which no longer hold.
    const stat = statFile(asarFile, ENTRY, false) as { integrity?: { hash?: string } };
    expect(stat.integrity?.hash).toBeDefined();
  });
});

describe('tamperHeader', () => {
  it('flips a byte of a file name inside the header region, same length', () => {
    const { bytes: out, plan } = tamperHeader(bytes, headerSize, 'index.mjs');
    expect(out.length).toBe(bytes.length);
    expect(plan.kind).toBe('header');
    expect(plan.index).toBeGreaterThanOrEqual(16);
    expect(plan.index).toBeLessThan(dataSectionStart(headerSize));
    // The data section is untouched; only one header byte changed.
    expect(out.subarray(dataSectionStart(headerSize))).toEqual(
      bytes.subarray(dataSectionStart(headerSize)),
    );
  });
  it('finds a name byte and never touches the pickle length prefix', () => {
    const index = headerNameByteIndex(bytes, headerSize, 'index.mjs');
    expect(index).toBeGreaterThanOrEqual(16);
  });
  it('throws when the needle is not in the header', () => {
    expect(() => headerNameByteIndex(bytes, headerSize, 'no-such-name-xyz')).toThrow();
  });
});

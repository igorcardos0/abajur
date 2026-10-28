// Pure helpers to tamper with an app.asar for the integrity test (task O4-IN-02.2, item 4). Two kinds of tampering,
// each keeping the file size exactly (so only the bytes change, never the layout):
//   content: flip one byte inside the DATA of a packed file (e.g. dist/main/index.mjs) -> its SHA-256 no longer
//            matches the integrity block in the header, so EnableEmbeddedAsarIntegrityValidation rejects it.
//   header:  flip one byte of a file NAME inside the JSON header -> the header hash stored in the exe resource
//            INTEGRITY/ELECTRONASAR no longer matches, so the app refuses to load the asar.
// Nothing here runs Electron; the orchestration (copy win-unpacked, swap the asar, launch, restore) lives in the smoke.
// Tested by src/main/asar-tamper.test.ts against a real asar built in a temporary folder.
import { statFile } from '@electron/asar';

/** Where the data section of an asar begins: the 8-byte pickle prefix plus the header (see @electron/asar). */
export function dataSectionStart(headerSize: number): number {
  return 8 + headerSize;
}

/** Absolute byte offset of the content of `entry` inside the asar (and its size). `entry` uses the OS separator. */
export function fileContentLocation(
  asarFile: string,
  entry: string,
  headerSize: number,
): { offset: number; size: number } {
  const info = statFile(asarFile, entry, false) as {
    offset?: string;
    size?: number;
    files?: unknown;
  };
  if (info.offset === undefined || info.size === undefined) {
    throw new Error(`${entry} is not a packed file in this asar`);
  }
  return { offset: dataSectionStart(headerSize) + Number(info.offset), size: info.size };
}

/** Returns a copy of `buffer` with the byte at `index` changed (XOR 0xff); throws if out of range. */
export function flipByte(buffer: Buffer, index: number): Buffer {
  if (index < 0 || index >= buffer.length)
    throw new Error(`byte index ${String(index)} out of range`);
  const copy = Buffer.from(buffer);
  copy[index] = (copy[index] ?? 0) ^ 0xff;
  return copy;
}

/**
 * The index of a byte of a file NAME inside the header JSON region, to corrupt the header without changing its length.
 * Searches the header bytes [16, 8+headerSize) for `needle` (a file-name substring that is in the header) and returns
 * the index of its first byte. The first 16 bytes (the two pickle length prefixes) are never touched.
 */
export function headerNameByteIndex(buffer: Buffer, headerSize: number, needle: string): number {
  const regionEnd = dataSectionStart(headerSize);
  const from = 16;
  const index = buffer.indexOf(Buffer.from(needle, 'utf8'), from);
  if (index < 0 || index + needle.length > regionEnd) {
    throw new Error(`"${needle}" not found inside the asar header region`);
  }
  return index;
}

export interface TamperPlan {
  readonly kind: 'content' | 'header';
  /** Absolute byte index that was changed. */
  readonly index: number;
  readonly before: number;
  readonly after: number;
}

/** A copy of the asar with one content byte of `entry` flipped, same length. */
export function tamperContent(
  buffer: Buffer,
  asarFile: string,
  entry: string,
  headerSize: number,
): { bytes: Buffer; plan: TamperPlan } {
  const { offset, size } = fileContentLocation(asarFile, entry, headerSize);
  // The middle of the file, so a tiny file still gets a real content byte (never the length prefix).
  const index = offset + Math.floor(size / 2);
  const before = buffer[index] ?? 0;
  const bytes = flipByte(buffer, index);
  return { bytes, plan: { kind: 'content', index, before, after: bytes[index] ?? 0 } };
}

/** A copy of the asar with one header-name byte flipped, same length. */
export function tamperHeader(
  buffer: Buffer,
  headerSize: number,
  needle: string,
): { bytes: Buffer; plan: TamperPlan } {
  const index = headerNameByteIndex(buffer, headerSize, needle);
  const before = buffer[index] ?? 0;
  const bytes = flipByte(buffer, index);
  return { bytes, plan: { kind: 'header', index, before, after: bytes[index] ?? 0 } };
}

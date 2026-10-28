// Streaming line reader of an append-only file (the spool, the transcripts). It never loads a whole file: it reads a
// bounded chunk from the byte after the last complete line, splits at `\n`, keeps the partial last line for the next
// read and, for a line longer than the cap, keeps only its first and last bytes (enough to salvage metadata) and skips
// to the next `\n` without holding the line in memory (SR-041).
import fs from 'node:fs';

import { MAX_LINE_BYTES, OVERSIZE_SCAN_BYTES } from './constants.ts';

export interface LineUnit {
  /** Byte offset of the first byte of the line. */
  readonly start: number;
  /** Byte offset just after its `\n` (what the checkpoint stores once the line is committed). */
  readonly end: number;
  /** UTF-8 text without the line break; `null` for an oversized line. */
  readonly text: string | null;
  /** First and last bytes of an oversized line (decoded leniently), with its real length. */
  readonly oversize: {
    readonly head: string;
    readonly tail: string;
    readonly bytes: number;
  } | null;
}

interface Oversize {
  head: Buffer;
  tail: Buffer;
  bytes: number;
}

/** Read position of one file. `offset` = first byte not yet handed out as a complete line. */
export class TailCursor {
  offset: number;
  private carry: Buffer[] = [];
  private carryBytes = 0;
  private over: Oversize | null = null;
  private readonly maxLine: number;
  private readonly scanBytes: number;

  constructor(offset: number, options: { maxLineBytes?: number; scanBytes?: number } = {}) {
    this.offset = offset;
    this.maxLine = options.maxLineBytes ?? MAX_LINE_BYTES;
    this.scanBytes = options.scanBytes ?? OVERSIZE_SCAN_BYTES;
  }

  /** Bytes already read past `offset` (a partial line or the skipped part of an oversized one). */
  get pendingBytes(): number {
    return this.over === null ? this.carryBytes : this.over.bytes;
  }

  /** Next byte to read from the file. */
  get readPosition(): number {
    return this.offset + this.pendingBytes;
  }

  /** Forgets the partial line (the file was replaced or the position reset). */
  reset(offset: number): void {
    this.offset = offset;
    this.carry = [];
    this.carryBytes = 0;
    this.over = null;
  }

  private keepTail(segment: Buffer): void {
    const over = this.over;
    if (over === null) return;
    if (segment.length >= this.scanBytes) {
      over.tail = Buffer.from(segment.subarray(segment.length - this.scanBytes));
    } else {
      const joined = Buffer.concat([over.tail, segment]);
      over.tail = Buffer.from(joined.subarray(Math.max(0, joined.length - this.scanBytes)));
    }
  }

  private startOversize(extra: Buffer): void {
    const all = this.carry.length === 0 ? extra : Buffer.concat([...this.carry, extra]);
    const total = this.carryBytes + extra.length;
    this.over = {
      head: Buffer.from(all.subarray(0, this.scanBytes)),
      tail: Buffer.from(all.subarray(Math.max(0, all.length - this.scanBytes))),
      bytes: total,
    };
    this.carry = [];
    this.carryBytes = 0;
  }

  /**
   * Feeds bytes read at {@link readPosition}. Complete lines are appended to `out` until `maxUnits` lines are there;
   * returns how many bytes of `chunk` were consumed (the rest must be read again later).
   */
  feed(chunk: Buffer, out: LineUnit[], maxUnits: number): number {
    let i = 0;
    while (i < chunk.length) {
      if (out.length >= maxUnits) return i;
      const nl = chunk.indexOf(10, i);
      if (nl === -1) break;
      const segment = chunk.subarray(i, nl);
      const end = this.readPosition + segment.length + 1;
      if (this.over !== null) {
        this.over.bytes += segment.length;
        this.keepTail(segment);
        out.push(this.oversizeUnit(end));
      } else if (this.carryBytes + segment.length > this.maxLine) {
        this.startOversize(segment);
        out.push(this.oversizeUnit(end));
      } else {
        const bytes = this.carry.length === 0 ? segment : Buffer.concat([...this.carry, segment]);
        let text = bytes.toString('utf8');
        if (text.endsWith('\r')) text = text.slice(0, -1);
        out.push({ start: this.offset, end, text, oversize: null });
      }
      this.offset = end;
      this.carry = [];
      this.carryBytes = 0;
      this.over = null;
      i = nl + 1;
    }
    const rest = chunk.subarray(i);
    if (rest.length > 0) {
      if (this.over !== null) {
        this.over.bytes += rest.length;
        this.keepTail(rest);
      } else if (this.carryBytes + rest.length > this.maxLine) {
        this.startOversize(rest);
      } else {
        this.carry.push(Buffer.from(rest));
        this.carryBytes += rest.length;
      }
    }
    return chunk.length;
  }

  private oversizeUnit(end: number): LineUnit {
    const over = this.over ?? { head: Buffer.alloc(0), tail: Buffer.alloc(0), bytes: 0 };
    return {
      start: this.offset,
      end,
      text: null,
      oversize: {
        head: over.head.toString('utf8'),
        tail: over.tail.toString('utf8'),
        bytes: over.bytes,
      },
    };
  }
}

/** Reads up to `maxBytes` of `file` at the cursor and feeds them. Returns the bytes read (0 = nothing new). */
export function readInto(
  file: string,
  cursor: TailCursor,
  size: number,
  maxBytes: number,
  out: LineUnit[],
  maxUnits: number,
): number {
  const position = cursor.readPosition;
  if (position >= size) return 0;
  const length = Math.min(maxBytes, size - position);
  const buffer = Buffer.allocUnsafe(length);
  const fd = fs.openSync(file, 'r');
  let read: number;
  try {
    read = fs.readSync(fd, buffer, 0, length, position);
  } finally {
    fs.closeSync(fd);
  }
  if (read <= 0) return 0;
  return cursor.feed(buffer.subarray(0, read), out, maxUnits);
}

/** The byte just before `offset` is `\n` (a checkpoint always points just after a line break). */
export function isLineBoundary(file: string, offset: number): boolean {
  if (offset === 0) return true;
  const one = Buffer.alloc(1);
  const fd = fs.openSync(file, 'r');
  try {
    return fs.readSync(fd, one, 0, 1, offset - 1) === 1 && one[0] === 10;
  } finally {
    fs.closeSync(fd);
  }
}

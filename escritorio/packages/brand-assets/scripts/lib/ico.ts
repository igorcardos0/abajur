// Windows .ico writer and reader (ICONDIR + ICONDIRENTRY; entries as 32-bit BMP/DIB or PNG).
// Reference: "Icons" in the Win32 documentation (ICONDIR, ICONDIRENTRY, BITMAPINFOHEADER with doubled height
// for the XOR + AND masks). PNG entries are valid since Windows Vista and are used for the large sizes.

import { PNG } from 'pngjs';
import type { Raster } from './pixel.ts';

export type IcoFormat = 'bmp' | 'png';

export interface IcoImage {
  readonly raster: Raster;
  readonly format: IcoFormat;
}

function bmpEntry(r: Raster): Buffer {
  const { width: w, height: h } = r;
  const maskStride = Math.ceil(w / 32) * 4;
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(w, 4);
  header.writeInt32LE(h * 2, 8); // XOR bitmap + AND mask
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(0, 16); // BI_RGB
  header.writeUInt32LE(w * h * 4 + maskStride * h, 20);
  const pixels = Buffer.alloc(w * h * 4);
  const mask = Buffer.alloc(maskStride * h);
  for (let y = 0; y < h; y++) {
    const row = h - 1 - y; // bottom-up
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const o = (row * w + x) * 4;
      const a = r.data[i + 3] ?? 0;
      pixels[o] = r.data[i + 2] ?? 0;
      pixels[o + 1] = r.data[i + 1] ?? 0;
      pixels[o + 2] = r.data[i] ?? 0;
      pixels[o + 3] = a;
      if (a === 0) {
        const byte = row * maskStride + (x >> 3);
        mask[byte] = (mask[byte] ?? 0) | (0x80 >> (x & 7));
      }
    }
  }
  return Buffer.concat([header, pixels, mask]);
}

export function encodeIco(images: readonly IcoImage[]): Buffer {
  const payloads = images.map((img) =>
    img.format === 'png' ? img.raster.toPng() : bmpEntry(img.raster),
  );
  const dir = Buffer.alloc(6 + 16 * images.length);
  dir.writeUInt16LE(0, 0);
  dir.writeUInt16LE(1, 2); // 1 = icon
  dir.writeUInt16LE(images.length, 4);
  let offset = dir.length;
  images.forEach((img, i) => {
    const e = 6 + i * 16;
    const { width, height } = img.raster;
    if (width > 256 || height > 256) throw new Error('ico entries are at most 256×256');
    dir.writeUInt8(width === 256 ? 0 : width, e);
    dir.writeUInt8(height === 256 ? 0 : height, e + 1);
    dir.writeUInt8(0, e + 2); // no palette
    dir.writeUInt8(0, e + 3);
    dir.writeUInt16LE(1, e + 4); // planes
    dir.writeUInt16LE(32, e + 6); // bits per pixel
    dir.writeUInt32LE(payloads[i]?.length ?? 0, e + 8);
    dir.writeUInt32LE(offset, e + 12);
    offset += payloads[i]?.length ?? 0;
  });
  return Buffer.concat([dir, ...payloads]);
}

export interface IcoEntryInfo {
  readonly index: number;
  /** Size declared in the directory entry. */
  readonly width: number;
  readonly height: number;
  readonly bpp: number;
  readonly format: IcoFormat;
  /** Size read from the embedded image itself (PNG IHDR or BMP header). */
  readonly imageWidth: number;
  readonly imageHeight: number;
  readonly bytes: number;
  readonly offset: number;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function parseIco(buf: Buffer): IcoEntryInfo[] {
  if (buf.length < 6 || buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) {
    throw new Error('not an .ico file (bad ICONDIR header)');
  }
  const count = buf.readUInt16LE(4);
  const out: IcoEntryInfo[] = [];
  for (let i = 0; i < count; i++) {
    const e = 6 + i * 16;
    const width = buf.readUInt8(e) || 256;
    const height = buf.readUInt8(e + 1) || 256;
    const bpp = buf.readUInt16LE(e + 6);
    const bytes = buf.readUInt32LE(e + 8);
    const offset = buf.readUInt32LE(e + 12);
    if (offset + bytes > buf.length) throw new Error(`entry ${String(i)} points outside the file`);
    const data = buf.subarray(offset, offset + bytes);
    let format: IcoFormat;
    let imageWidth: number;
    let imageHeight: number;
    if (data.subarray(0, 8).equals(PNG_SIGNATURE)) {
      format = 'png';
      const png = PNG.sync.read(Buffer.from(data));
      imageWidth = png.width;
      imageHeight = png.height;
    } else {
      format = 'bmp';
      if (data.readUInt32LE(0) !== 40)
        throw new Error(`entry ${String(i)} has an unknown DIB header`);
      imageWidth = data.readInt32LE(4);
      imageHeight = data.readInt32LE(8) / 2;
    }
    out.push({ index: i, width, height, bpp, format, imageWidth, imageHeight, bytes, offset });
  }
  return out;
}

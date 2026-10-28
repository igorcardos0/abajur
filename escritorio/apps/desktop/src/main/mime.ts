// Content-Type by file extension for the files of the static export. Pure module.
// This table is also the ALLOWLIST of what `app://` serves (SEC-026 / SR-083): any other extension (an `.exe`, `.db`,
// a file without extension such as `.env`) is refused before the disk is touched. Source maps are not served: a
// release export has none (SR-136).
import path from 'node:path';

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  // RSC payload of the App Router (`index.txt`, `__next.*.txt`).
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.webmanifest': 'application/manifest+json',
};

/** Fallback for unknown extensions. With `X-Content-Type-Options: nosniff` it is never executed as script. */
export const DEFAULT_CONTENT_TYPE = 'application/octet-stream';

/** True when `app://` may serve a file with this name (its extension is in the table above). */
export function isServedExtension(filePath: string): boolean {
  return Object.hasOwn(CONTENT_TYPES, path.extname(filePath).toLowerCase());
}

export function contentTypeFor(filePath: string): string {
  return CONTENT_TYPES[path.extname(filePath).toLowerCase()] ?? DEFAULT_CONTENT_TYPE;
}

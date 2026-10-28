// SEAM: owner sub A. Copies the brand assets the renderer serves as files from @escritorio/brand-assets into
// public/brand/ before dev and build (a static export has no module system for raw SVG/PNG). public/brand/ is
// git-ignored. Idempotent: files whose bytes did not change are left alone. Fails loudly when the package is missing.
//
// What is copied (and why):
//   app-icon-{16,24,32,48}.png (flat)    title bar symbol (app-icon-24.png, image-rendering: pixelated), window icons
//   logos/{symbol,logo-horizontal}.svg   logo for empty states and the about area
//   icons/status-*.svg, area-*.svg, sprite.svg   the 17 status/area icons as files (the React <BrandIcon/> draws them
//                                        inline from the package data; the files serve <img> uses and the sprite)
// CSP check (apps/desktop/src/main/csp.ts): `img-src 'self' data: blob:` covers every file here; fonts come from
// `font-src 'self'` through the CSS import in globals.css. Nothing remote is needed, so no CSP request is raised.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pkg = join(here, '..', '..', '..', 'packages', 'brand-assets');
const out = join(here, '..', 'public', 'brand');

/** Files to copy: [source folder inside the package, file name matcher, destination sub folder]. */
const RULES = [
  ['app-icon', (name) => /^app-icon-(16|24|32|48)\.png$/.test(name), ''],
  ['logos', (name) => name === 'symbol.svg' || name === 'logo-horizontal.svg', 'logos'],
  ['icons', (name) => name.endsWith('.svg'), 'icons'],
];

if (!existsSync(pkg)) {
  console.error(`sync-brand-assets: package not found at ${pkg}`);
  process.exit(1);
}

let copied = 0;
let unchanged = 0;
for (const [folder, matches, target] of RULES) {
  const from = join(pkg, folder);
  if (!existsSync(from)) {
    console.error(`sync-brand-assets: missing folder ${from}`);
    process.exit(1);
  }
  const files = readdirSync(from).filter(matches);
  if (files.length === 0) {
    console.error(`sync-brand-assets: nothing to copy from ${from}`);
    process.exit(1);
  }
  const to = join(out, target);
  mkdirSync(to, { recursive: true });
  for (const name of files) {
    const source = join(from, name);
    const destination = join(to, name);
    if (existsSync(destination) && readFileSync(source).equals(readFileSync(destination))) {
      unchanged += 1;
      continue;
    }
    copyFileSync(source, destination);
    copied += 1;
  }
}

process.stdout.write(
  `sync-brand-assets: ${String(copied)} copied, ${String(unchanged)} unchanged -> public/brand/
`,
);

// THIRD-PARTY-NOTICES.txt of the installer (task O4-IN-02.1): the licenses of the third-party packages that ship in it.
// `node scripts/third-party-notices.ts` writes apps/desktop/build/THIRD-PARTY-NOTICES.txt; the packager refuses a file
// that is not what this module generates now (`checkNoticesCurrent`), so a version bump cannot ship stale notices.
//
// What ships, and so what is listed:
//   - the runtime node_modules of the app (scripts/lib/package-app.ts RUNTIME_MODULES), not their dependencies
//     (better-sqlite3's only dependency, node-addon-api, is a build-time header library and is not shipped);
//   - what tsdown bundles into dist/ from node_modules (BUNDLED_PACKAGES of tsdown.config.ts: zod, drizzle-orm), with
//     their production dependencies;
//   - what the static export bundles (apps/web dependencies and those of the internal packages it uses, plus the
//     @fontsource fonts copied by @escritorio/brand-assets), with their production dependencies;
//   - Electron itself (Chromium's own notices ship as LICENSES.chromium.html next to the executable).
// The output is deterministic (sorted, no dates). The Claude Agent SDK is proprietary: its LICENSE.md is quoted as is.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';

import { RUNTIME_MODULES } from './package-app.ts';

export const NOTICES_RELATIVE_PATH = path.join('build', 'THIRD-PARTY-NOTICES.txt');

interface Root {
  /** Package name. */
  readonly name: string;
  /** Folder (relative to the repository root) whose node_modules resolves it. */
  readonly from: string;
  /** Follow its `dependencies`. */
  readonly walk: boolean;
}

interface PackageEntry {
  readonly name: string;
  readonly version: string;
  readonly license: string;
  readonly repository: string;
  readonly licenseText: string;
}

const LICENSE_FILE = /^(licen[cs]e|copying|notice)([-.][\w.-]*)?$/i;

function repositoryOf(manifest: Record<string, unknown>): string {
  const repo = manifest.repository;
  if (typeof repo === 'string') return repo;
  if (
    typeof repo === 'object' &&
    repo !== null &&
    typeof (repo as { url?: unknown }).url === 'string'
  ) {
    return (repo as { url: string }).url;
  }
  return typeof manifest.homepage === 'string' ? manifest.homepage : '';
}

function licenseOf(manifest: Record<string, unknown>): string {
  const license = manifest.license;
  if (typeof license === 'string') return license;
  if (
    typeof license === 'object' &&
    license !== null &&
    typeof (license as { type?: unknown }).type === 'string'
  ) {
    return (license as { type: string }).type;
  }
  return 'UNKNOWN';
}

/** Real folder of `name` as Node resolves it from `fromDir` (walking up the node_modules folders). */
async function findPackageDir(fromDir: string, name: string): Promise<string | undefined> {
  let dir = fromDir;
  for (;;) {
    const candidate = path.join(dir, 'node_modules', ...name.split('/'));
    if (existsSync(path.join(candidate, 'package.json'))) return realpath(candidate);
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

async function readEntry(dir: string): Promise<{ entry: PackageEntry; dependencies: string[] }> {
  const manifest = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  const files = (await readdir(dir, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && LICENSE_FILE.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  const texts: string[] = [];
  for (const file of files) {
    texts.push((await readFile(path.join(dir, file), 'utf8')).replace(/\r\n?/g, '\n').trim());
  }
  const name = String(manifest.name);
  const license = licenseOf(manifest);
  return {
    entry: {
      name,
      version: String(manifest.version),
      license,
      repository: repositoryOf(manifest),
      licenseText:
        texts.length > 0
          ? texts.join('\n\n')
          : `(the package has no license file; its package.json declares the license "${license}")`,
    },
    dependencies: Object.keys((manifest.dependencies as Record<string, string> | undefined) ?? {}),
  };
}

/** The packages that ship, resolved from the installed workspace. */
export async function collectShippedPackages(repoRoot: string): Promise<PackageEntry[]> {
  const web = JSON.parse(
    await readFile(path.join(repoRoot, 'apps', 'web', 'package.json'), 'utf8'),
  ) as {
    dependencies?: Record<string, string>;
  };
  const roots: Root[] = [
    { name: 'electron', from: 'apps/desktop', walk: false },
    ...RUNTIME_MODULES.filter((spec) => spec.from === 'desktop').map((spec) => ({
      name: spec.name,
      from: 'apps/desktop',
      walk: false,
    })),
    { name: 'zod', from: 'apps/desktop', walk: true },
    { name: 'drizzle-orm', from: 'packages/db', walk: true },
    ...Object.entries(web.dependencies ?? {})
      .filter(([, spec]) => !spec.startsWith('workspace:'))
      .map(([name]) => ({ name, from: 'apps/web', walk: true })),
    { name: 'pixi.js', from: 'packages/office-engine', walk: true },
    { name: '@fontsource/ibm-plex-sans', from: 'packages/brand-assets', walk: false },
    { name: '@fontsource/jetbrains-mono', from: 'packages/brand-assets', walk: false },
  ];
  const found = new Map<string, PackageEntry>();
  const visited = new Set<string>();
  const visit = async (dir: string, walk: boolean): Promise<void> => {
    if (visited.has(dir)) return;
    visited.add(dir);
    const { entry, dependencies } = await readEntry(dir);
    found.set(`${entry.name}@${entry.version}`, entry);
    if (!walk) return;
    for (const dependency of dependencies) {
      const child = await findPackageDir(dir, dependency);
      if (child === undefined)
        throw new Error(`${entry.name}: dependency ${dependency} is not installed`);
      await visit(child, true);
    }
  };
  for (const root of roots) {
    const dir = await findPackageDir(path.join(repoRoot, ...root.from.split('/')), root.name);
    if (dir === undefined) throw new Error(`${root.name} is not installed (from ${root.from})`);
    await visit(dir, root.walk);
  }
  // The Windows executable of the SDK (a sibling in the pnpm store, see RUNTIME_MODULES).
  const sdk = await findPackageDir(
    path.join(repoRoot, 'apps', 'desktop'),
    '@anthropic-ai/claude-agent-sdk',
  );
  if (sdk !== undefined) {
    const win = path.join(
      path.dirname(path.dirname(sdk)),
      '@anthropic-ai',
      'claude-agent-sdk-win32-x64',
    );
    if (existsSync(path.join(win, 'package.json'))) await visit(await realpath(win), false);
  }
  return [...found.values()].sort((a, b) =>
    a.name === b.name ? a.version.localeCompare(b.version) : a.name.localeCompare(b.name),
  );
}

/** The text of THIRD-PARTY-NOTICES.txt for `packages` (license texts grouped when identical). */
export function renderNotices(packages: readonly PackageEntry[]): string {
  const lines: string[] = [
    'Abajur - avisos de terceiros (THIRD-PARTY NOTICES)',
    '==================================================',
    '',
    'O Abajur inclui software de terceiros, listado abaixo com a licença de cada pacote. Este arquivo é gerado por',
    'apps/desktop/scripts/third-party-notices.ts a partir dos pacotes instalados; o instalador não é gerado se ele',
    'estiver desatualizado.',
    '',
    'Electron inclui o Chromium e outros componentes: os avisos deles estão em LICENSES.chromium.html, na pasta de',
    'instalação. O better-sqlite3 embute o SQLite, que é de domínio público (https://sqlite.org/copyright.html).',
    '',
    'O Claude Agent SDK (@anthropic-ai/claude-agent-sdk e @anthropic-ai/claude-agent-sdk-win32-x64, com o claude.exe)',
    'NÃO é software de código aberto: é propriedade da Anthropic PBC, e o uso está sujeito aos termos legais da',
    'Anthropic (https://code.claude.com/docs/en/legal-and-compliance). O texto do LICENSE.md do pacote está reproduzido',
    'abaixo, sem alterações.',
    '',
    `Pacotes (${String(packages.length)}):`,
    '',
  ];
  for (const entry of packages) {
    lines.push(
      `  ${entry.name}@${entry.version}  ${entry.license}${entry.repository === '' ? '' : `  ${entry.repository}`}`,
    );
  }
  const groups = new Map<string, { text: string; names: string[] }>();
  for (const entry of packages) {
    const key = createHash('sha256').update(entry.licenseText).digest('hex');
    const group = groups.get(key) ?? { text: entry.licenseText, names: [] };
    group.names.push(`${entry.name}@${entry.version}`);
    groups.set(key, group);
  }
  for (const group of [...groups.values()].sort((a, b) =>
    (a.names[0] ?? '').localeCompare(b.names[0] ?? ''),
  )) {
    lines.push('', '-'.repeat(118), '', `Aplica-se a: ${group.names.join(', ')}`, '', group.text);
  }
  return `${lines.join('\n')}\n`;
}

export async function generateNotices(desktopDir: string): Promise<string> {
  return renderNotices(await collectShippedPackages(path.resolve(desktopDir, '..', '..')));
}

export async function checkNoticesCurrent(
  desktopDir: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const file = path.join(desktopDir, NOTICES_RELATIVE_PATH);
  let current: string;
  try {
    current = await readFile(file, 'utf8');
  } catch {
    return { ok: false, reason: 'the file does not exist' };
  }
  const expected = await generateNotices(desktopDir);
  return current.replace(/\r\n/g, '\n') === expected
    ? { ok: true }
    : { ok: false, reason: 'the installed packages changed since it was generated' };
}

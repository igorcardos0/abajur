// Source rules for the screens of sub A (docs/techlead/tarefas/O1-FE-01b.1): nothing hard-coded outside the theme, no
// text outside `t()`, and none of the unsafe DOM/JS escape hatches of the renderer (docs/design/ux/README.md section 8).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// Vitest runs with the package (apps/web) as the working directory.
const SRC = join(process.cwd(), 'src');

/** Folders and files owned by sub A (the briefing's scope). */
const OWNED = [
  'app/layout.tsx',
  'app/page.tsx',
  'app/not-found.tsx',
  'app/error.tsx',
  'app/historico',
  'app/sessao',
  'app/replay',
  'components/ui',
  'components/shell',
  'components/feedback',
  'components/agent',
  'components/untrusted',
  'components/building',
  'components/office',
  'components/replay',
  'components/team-chat',
  'lib/prefs',
  'lib/format',
  'lib/shortcuts',
];

function walk(path: string, out: string[]): void {
  const stat = statSync(path);
  if (stat.isDirectory()) {
    for (const name of readdirSync(path)) walk(join(path, name), out);
  } else if (/\.(ts|tsx)$/.test(path)) {
    out.push(path);
  }
}

function sources(): { path: string; rel: string; text: string; test: boolean }[] {
  const files: string[] = [];
  for (const entry of OWNED) walk(join(SRC, entry), files);
  return files.map((path) => ({
    path,
    rel: relative(SRC, path).replaceAll('\\', '/'),
    text: readFileSync(path, 'utf8'),
    test: /\.test\.tsx?$/.test(path) || path.endsWith('test-support.tsx'),
  }));
}

const production = () => sources().filter((file) => !file.test);

describe('theme only', () => {
  it('has no hex colours, rgb()/hsl() or arbitrary colour classes in production code', () => {
    const offenders: string[] = [];
    for (const file of production()) {
      // portrait-paths turns kit pixels into SVG fills at runtime ("#" + hex digits built from numbers).
      const text = file.text.replaceAll(/`#\$\{[^`]*`/g, '');
      if (/#[0-9a-fA-F]{3,8}\b/.test(text)) offenders.push(`${file.rel}: hex colour`);
      if (/\b(?:rgb|hsl|oklch)a?\(/.test(text)) offenders.push(`${file.rel}: colour function`);
      if (/\b(?:bg|text|border|fill|stroke|ring|outline)-\[(?:#|rgb|hsl|oklch)/.test(text)) {
        offenders.push(`${file.rel}: arbitrary colour class`);
      }
      if (
        /\b(?:bg|text|border)-(?:black|white|slate|gray|zinc|neutral|red|green|blue)(?:-\d+)?\b/.test(
          text,
        )
      ) {
        offenders.push(`${file.rel}: palette utility`);
      }
      if (/\bdark:/.test(text))
        offenders.push(`${file.rel}: dark: variant (dark is the only theme)`);
    }
    expect(offenders).toEqual([]);
  });

  it('has no pixel values for sizes or spacing in classes (only tokens and the scale)', () => {
    const offenders: string[] = [];
    for (const file of production()) {
      for (const match of file.text.matchAll(
        /\b(?:w|h|p|m|gap|top|left|right|bottom|size|min-w|min-h|max-w|max-h)-\[(\d+(?:\.\d+)?px)\]/g,
      )) {
        offenders.push(`${file.rel}: ${match[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('renderer safety', () => {
  it('uses none of dangerouslySetInnerHTML, innerHTML, eval, new Function, document.write', () => {
    const offenders: string[] = [];
    for (const file of production()) {
      for (const pattern of [
        /dangerouslySetInnerHTML/,
        /\.innerHTML\b/,
        /\beval\(/,
        /new Function\(/,
        /document\.write\(/,
      ]) {
        if (pattern.test(file.text)) offenders.push(`${file.rel}: ${pattern.source}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('touches no Node API, SDK or window.require in the renderer', () => {
    const offenders: string[] = [];
    for (const file of production()) {
      if (
        /from 'node:|from "node:|require\(|window\.require|process\.(?:env|versions)|@anthropic-ai/.test(
          file.text,
        )
      ) {
        offenders.push(file.rel);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('keeps localStorage/sessionStorage inside the preferences module (UI prefs only, SR-113)', () => {
    const offenders = production()
      .filter((file) => /\b(?:localStorage|sessionStorage|indexedDB)\b/.test(file.text))
      .map((file) => file.rel)
      .filter((rel) => rel !== 'lib/prefs/index.ts');
    expect(offenders).toEqual([]);
  });

  it('has no inline style set from untrusted text', () => {
    // style={{ ... }} may only carry numbers computed by the app (percentages of the timeline); never a string field.
    const offenders: string[] = [];
    for (const file of production()) {
      for (const match of file.text.matchAll(/style=\{\{([^}]*)\}\}/g)) {
        const body = match[1] ?? '';
        if (!/(?:left|width|transform):\s*`/.test(body) && body.trim() !== '')
          offenders.push(`${file.rel}: ${body.trim()}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('text only through t()', () => {
  const LETTERS = /[A-Za-zÀ-ÿ]/;
  const ATTRIBUTES = new Set(['aria-label', 'title', 'alt', 'placeholder']);

  it('has no literal words in JSX text or in accessible-name attributes', () => {
    const offenders: string[] = [];
    for (const file of production().filter((f) => f.path.endsWith('.tsx'))) {
      const source = ts.createSourceFile(
        file.path,
        file.text,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
      );
      const visit = (node: ts.Node) => {
        if (ts.isJsxText(node) && LETTERS.test(node.text)) {
          offenders.push(`${file.rel}: "${node.text.trim().slice(0, 40)}"`);
        }
        if (
          ts.isJsxAttribute(node) &&
          ATTRIBUTES.has(node.name.getText()) &&
          node.initializer &&
          ts.isStringLiteral(node.initializer) &&
          LETTERS.test(node.initializer.text)
        ) {
          offenders.push(`${file.rel}: ${node.name.getText()}="${node.initializer.text}"`);
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    expect(offenders).toEqual([]);
  });

  it('uses only keys that exist in the microcopy or in the app texts (texts.*.ts)', async () => {
    const { MESSAGES } = await import('@/lib/i18n/messages.generated');
    // The read-only sentence (`ipc.readonly.*`) is shared with the agent panel and the console: any app text is allowed.
    const { APP_MESSAGES } = await import('@/lib/i18n/app-messages');
    const known = new Set([...Object.keys(MESSAGES), ...Object.keys(APP_MESSAGES)]);
    const offenders: string[] = [];
    for (const file of production()) {
      for (const match of file.text.matchAll(/\bt\(\s*'([a-z0-9.-]+)'/g)) {
        const key = match[1] ?? '';
        if (!known.has(key)) offenders.push(`${file.rel}: ${key}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('the shell texts (O2-FE-02)', () => {
  /** Every production file of src/ (all fronts): a shell key may be used by any of them. */
  function allProduction(): { rel: string; text: string }[] {
    const files: string[] = [];
    walk(SRC, files);
    return files
      .filter((path) => !/\.test\.tsx?$/.test(path) && !path.endsWith('test-support.tsx'))
      .map((path) => ({
        rel: relative(SRC, path).replaceAll('\\', '/'),
        text: readFileSync(path, 'utf8'),
      }))
      .filter((file) => file.rel !== 'lib/i18n/texts.shell.ts');
  }

  it('uses every key of SHELL_TEXTS somewhere in src/ (a key nobody reads is deleted)', async () => {
    const { SHELL_TEXTS } = await import('@/lib/i18n/texts.shell');
    const sources = allProduction();
    const unused = Object.keys(SHELL_TEXTS).filter(
      (key) => !sources.some((file) => file.text.includes(`'${key}'`)),
    );
    expect(unused).toEqual([]);
  });

  it('has no key that is already in the generated microcopy', async () => {
    const { MESSAGES } = await import('@/lib/i18n/messages.generated');
    const { SHELL_TEXTS } = await import('@/lib/i18n/texts.shell');
    expect(Object.keys(SHELL_TEXTS).filter((key) => key in MESSAGES)).toEqual([]);
  });

  it('left no alias of the old pending texts behind', () => {
    const offenders = allProduction()
      .filter((file) => /lib\/format\/pending-texts|\btp\(/.test(file.text))
      .map((file) => file.rel);
    expect(offenders).toEqual([]);
  });

  it('opens no window from the renderer (links go through openExternal of the preload)', () => {
    const offenders = production()
      .filter((file) => /\bwindow\.open\(/.test(file.text))
      .map((file) => file.rel);
    expect(offenders).toEqual([]);
  });
});

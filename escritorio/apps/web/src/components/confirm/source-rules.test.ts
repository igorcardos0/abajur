// Source rules for the screens of sub C (docs/techlead/tarefas/O1-FE-01b.3): nothing hard-coded outside the theme, no text
// outside `t()`, no unsafe DOM/JS escape hatch, no mention of the bypass mode of the SDK anywhere. Same rules as
// `src/components/shell/source-rules.test.ts` (sub A), applied to the folders of this front.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// Vitest runs with the package (apps/web) as the working directory.
const SRC = join(process.cwd(), 'src');

const OWNED = [
  'components/agent-panel',
  'components/console',
  'components/new-project',
  'components/settings',
  'components/confirm',
  'app/novo-projeto',
  'app/configuracoes',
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
    test: /\.test\.tsx?$/.test(path) || /(?:test-support|test-harness)\.tsx$/.test(path),
  }));
}

const production = () => sources().filter((file) => !file.test);

describe('theme only', () => {
  it('has no hex colours, rgb()/hsl() or arbitrary colour classes in production code', () => {
    const offenders: string[] = [];
    for (const file of production()) {
      if (/#[0-9a-fA-F]{3,8}\b/.test(file.text)) offenders.push(`${file.rel}: hex colour`);
      if (/\b(?:rgb|hsl|oklch)a?\(/.test(file.text)) offenders.push(`${file.rel}: colour function`);
      if (/\b(?:bg|text|border|fill|stroke|ring|outline)-\[(?:#|rgb|hsl|oklch)/.test(file.text)) {
        offenders.push(`${file.rel}: arbitrary colour class`);
      }
      if (
        /\b(?:bg|text|border)-(?:black|white|slate|gray|zinc|neutral|red|green|blue)(?:-\d+)?\b/.test(
          file.text,
        )
      ) {
        offenders.push(`${file.rel}: palette utility`);
      }
      if (/\bdark:/.test(file.text)) offenders.push(`${file.rel}: dark: variant`);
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

  it('keeps every browser storage inside the preferences module (UI prefs only, SR-113)', () => {
    const offenders = production()
      .filter((file) => /\b(?:localStorage|sessionStorage|indexedDB)\b/.test(file.text))
      .map((file) => file.rel);
    expect(offenders).toEqual([]);
  });

  it('has no inline style set from a string', () => {
    const offenders: string[] = [];
    for (const file of production()) {
      for (const match of file.text.matchAll(/style=\{\{([^}]*)\}\}/g)) {
        const body = match[1] ?? '';
        if (!/(?:left|width|transform):\s*`/.test(body) && body.trim() !== '') {
          offenders.push(`${file.rel}: ${body.trim()}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('never names the bypass mode of the SDK anywhere (REC-10: the mode does not exist in the app)', () => {
    const word = ['bypass', 'Permissions'].join('');
    const offenders = sources()
      .filter((file) => file.text.includes(word))
      .map((file) => file.rel);
    expect(offenders).toEqual([]);
  });

  it('writes nothing to the console (the API key and the texts of the user must not reach a log)', () => {
    const offenders = production()
      .filter((file) => /console\.(?:log|info|debug|warn|error)\(/.test(file.text))
      .map((file) => file.rel);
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

  it('uses only keys that exist in the microcopy or in the app texts', async () => {
    const { MESSAGES } = await import('@/lib/i18n/messages.generated');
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

  it('every key of CONTROL_TEXTS is used by this front, and none is already in the microcopy or in another front file', async () => {
    const { MESSAGES } = await import('@/lib/i18n/messages.generated');
    const { CONTROL_TEXTS } = await import('@/lib/i18n/texts.control');
    const { SHELL_TEXTS } = await import('@/lib/i18n/texts.shell');
    const { DATA_TEXTS } = await import('@/lib/i18n/texts.data');
    const all = sources()
      .map((file) => file.text)
      .join('\n');
    const keys = Object.keys(CONTROL_TEXTS);
    // `errors.*` keys are read by `problemText()` (lib/format/problem.ts), which builds the key from the code.
    const unused = keys.filter((key) => !key.startsWith('errors.') && !all.includes(`'${key}'`));
    const inMicrocopy = keys.filter((key) => key in MESSAGES);
    const inOtherFronts = keys.filter((key) => key in SHELL_TEXTS || key in DATA_TEXTS);
    expect({ unused, inMicrocopy, inOtherFronts }).toEqual({
      unused: [],
      inMicrocopy: [],
      inOtherFronts: [],
    });
  });
});

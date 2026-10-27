import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { collectInlineHashes, decodeCharacterReferences, sha256Source } from './inline-hashes.ts';

function hash(text: string): string {
  return `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;
}

describe('sha256Source', () => {
  it('matches the CSP hash format (base64 SHA-256 of the UTF-8 text)', () => {
    // Known value: SHA-256("alert('Hello, world.');") from the CSP Level 3 specification example.
    expect(sha256Source("alert('Hello, world.');")).toBe(
      "'sha256-qznLcsROx4GACP2dm0UCKCzCG+HiZ1guq6ZZDob/Tng='",
    );
  });
});

describe('collectInlineHashes', () => {
  it('hashes inline scripts (Next RSC payload) and skips external ones', () => {
    const html = [
      '<script src="/_next/static/chunks/a.js" async=""></script>',
      '<script>(self.__next_f=self.__next_f||[]).push([0])</script>',
      '<script id="_R_">self.__next_f.push([1,"é"])</script>',
      '<SCRIPT type="module">import("/x.js")</SCRIPT >',
      '<script></script>',
    ].join('');
    expect(collectInlineHashes(html).scripts).toEqual([
      hash('(self.__next_f=self.__next_f||[]).push([0])'),
      hash('self.__next_f.push([1,"é"])'),
      hash('import("/x.js")'),
    ]);
  });

  it('normalizes CRLF to LF before hashing, as the HTML parser does', () => {
    expect(collectInlineHashes('<script>a();\r\nb();\rc();</script>').scripts).toEqual([
      hash('a();\nb();\nc();'),
    ]);
  });

  it('hashes <style> elements and decoded style attributes, ignoring text inside scripts', () => {
    const html = [
      '<style>body{color:red}</style>',
      '<div style="font-family:system-ui,&quot;Segoe UI&quot;"></div>',
      "<span data-x='1' style='display:inline-block'></span>",
      '<script>const s = \' style="evil"\';</script>',
      '<p data-style="not-an-attribute"></p>',
    ].join('');
    const result = collectInlineHashes(html);
    expect(result.styles).toEqual([hash('body{color:red}')]);
    expect(result.styleAttributes).toEqual([
      hash('font-family:system-ui,"Segoe UI"'),
      hash('display:inline-block'),
    ]);
  });

  it('deduplicates identical hashes', () => {
    const html =
      '<p style="margin:0"></p><p style="margin:0"></p><script>x()</script><script>x()</script>';
    const result = collectInlineHashes(html);
    expect(result.styleAttributes).toHaveLength(1);
    expect(result.scripts).toHaveLength(1);
  });

  it('returns empty lists for a document without inline code', () => {
    expect(collectInlineHashes('<html><body><h1>Escritório</h1></body></html>')).toEqual({
      scripts: [],
      styles: [],
      styleAttributes: [],
    });
  });
});

describe('decodeCharacterReferences', () => {
  it('decodes the references React emits and keeps unknown ones', () => {
    expect(
      decodeCharacterReferences('&quot;a&quot; &amp; &#x27;b&#39; &lt;&gt; &#233; &unknown;'),
    ).toBe('"a" & \'b\' <> é &unknown;');
  });
});

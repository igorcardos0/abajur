// Page-level helpers of the security specs: the XSS sentinel, the DOM audit, the remote-request monitor, hostile spool
// lines and the byte sweep of a folder. The data and the pure logic live in hostile-data.ts (tested without Electron).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { expect, type Page } from '@playwright/test';

import {
  appendSpool,
  rebaseShiftMs,
  spoolFileFor,
  toSpoolLine,
  type LoadedFixture,
} from '../../fixtures/qa/to-spool.ts';

import { readCspViolations } from './csp.ts';
import { sweepBytes, type CorpusPositive, type SweepHit } from './hostile-data.ts';
import type { Sandbox } from './sandbox.ts';

declare global {
  interface Window {
    /** The sentinel of SR-154: every XSS vector calls it; a call means data became code. */
    __xss?: (id: unknown) => void;
    __xssCalls?: string[];
    /** Elements that were in the document when the baseline was taken (the app's own scripts, links, metas). */
    __domBaseline?: WeakSet<Element>;
    __baselineBaseUri?: string;
  }
}

// ------------------------------------------------------------------------------------------ sentinel and DOM audit

/** Installs `window.__xss` in the current document and in every later one. Call before the hostile data arrives. */
export async function installSentinel(page: Page): Promise<void> {
  const install = (): void => {
    window.__xssCalls = [];
    window.__xss = (id: unknown): void => {
      window.__xssCalls?.push(String(id));
    };
  };
  await page.addInitScript(install);
  await page.evaluate(install);
}

/** Remembers the elements the app itself put in the document (scripts, links, metas...): only NEW ones are violations. */
export async function markDomBaseline(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.__domBaseline = new WeakSet(
      document.querySelectorAll(
        'script,iframe,frame,object,embed,base,meta,link,img,source,video,audio',
      ),
    );
    window.__baselineBaseUri = document.baseURI;
  });
}

/** Calls of the sentinel so far (vector ids). Must be empty. */
export async function sentinelCalls(page: Page): Promise<string[]> {
  return page.evaluate(() => [...(window.__xssCalls ?? [])]);
}

/**
 * What a surface must never contain after hostile data was shown (SR-105, SR-108, SR-154): a script that was not there
 * before, an `on*` attribute, a frame/object/embed/webview/base, a resource that loads from outside the app, a link to
 * `javascript:`/`data:`/`vbscript:`/`file:`/`blob:`, a `srcdoc`, a changed base URL. Each item is a short description.
 */
export async function domViolations(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const baseline = window.__domBaseline;
    const known = (el: Element): boolean => baseline?.has(el) === true;
    const tag = (el: Element): string => `<${el.localName}${el.id ? `#${el.id}` : ''}>`;

    // Next loads the chunk of a route it has not visited yet by adding `<script src="app://escritorio/_next/static/...">`:
    // that is the app's own code (the CSP allows only 'self' and the hashes of the export). Anything else is new code.
    const ownChunk = (el: Element): boolean => {
      const src = el.getAttribute('src');
      if (src === null) return false;
      try {
        const url = new URL(src, document.baseURI);
        return (
          url.protocol === 'app:' &&
          url.host === 'escritorio' &&
          url.pathname.startsWith('/_next/static/')
        );
      } catch {
        return false;
      }
    };
    for (const el of document.querySelectorAll('script')) {
      if (!known(el) && !ownChunk(el)) {
        out.push(`new ${tag(el)} ${el.getAttribute('src') ?? el.textContent.slice(0, 40)}`);
      }
    }
    for (const el of document.querySelectorAll('iframe,frame,object,embed,applet,webview')) {
      if (!known(el)) out.push(`new ${tag(el)}`);
    }
    for (const el of document.querySelectorAll('base')) if (!known(el)) out.push(`new ${tag(el)}`);
    for (const el of document.querySelectorAll('meta[http-equiv]')) {
      if (!known(el)) out.push(`new <meta http-equiv=${el.getAttribute('http-equiv') ?? ''}>`);
    }
    for (const el of document.querySelectorAll('*')) {
      for (const name of el.getAttributeNames()) {
        if (/^on/iu.test(name)) out.push(`${tag(el)} has ${name}=`);
      }
      if (el.hasAttribute('srcdoc')) out.push(`${tag(el)} has srcdoc`);
    }
    const external = (value: string | null): boolean => {
      if (value === null || value.trim() === '') return false;
      try {
        const url = new URL(value, document.baseURI);
        return ['http:', 'https:', 'ftp:', 'file:'].includes(url.protocol);
      } catch {
        return false;
      }
    };
    for (const el of document.querySelectorAll(
      'img,source,video,audio,track,link[href],input[src]',
    )) {
      if (known(el)) continue;
      const value = el.getAttribute('src') ?? el.getAttribute('href');
      if (external(value)) out.push(`${tag(el)} loads an external resource`);
      const srcset = el.getAttribute('srcset');
      if (srcset !== null && /\b(?:https?|ftp|file):/iu.test(srcset))
        out.push(`${tag(el)} srcset is external`);
    }
    for (const a of document.querySelectorAll('a[href],area[href]')) {
      const href = a.getAttribute('href') ?? '';
      try {
        const protocol = new URL(href, document.baseURI).protocol;
        if (['javascript:', 'data:', 'vbscript:', 'file:', 'blob:'].includes(protocol)) {
          out.push(`${tag(a)} links to ${protocol}`);
        }
      } catch {
        out.push(`${tag(a)} has an unparsable href`);
      }
    }
    // The base URL of a document without `<base>` is its own URL, which the router changes on every navigation (since
    // QA-221 the clicks navigate): the injection that matters is a base that is NOT the document URL.
    if (window.__baselineBaseUri !== undefined && document.baseURI !== document.URL) {
      out.push('document.baseURI changed');
    }
    return out;
  });
}

/** Unsafe characters (bidi, zero width, C0/C1) that reached the visible text of the document, as `U+XXXX` (SR-107). */
export async function unsafeCharsInText(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const unsafe =
      // eslint-disable-next-line no-control-regex -- the point of the check is to find control characters
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u;
    const found = new Set<string>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const parent = node.parentElement?.localName;
      if (parent === 'script' || parent === 'style') continue;
      for (const char of node.textContent ?? '') {
        if (unsafe.test(char)) {
          found.add(`U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`);
        }
      }
    }
    return [...found];
  });
}

export interface RequestMonitor {
  /** URLs the renderer asked for that are not the app's own (`app:`, `blob:`, `data:`). Must stay empty. */
  readonly remote: readonly string[];
}

/** Watches the requests of the page (RD-03: a remote image must not even be requested). */
export function monitorRequests(page: Page): RequestMonitor {
  const remote: string[] = [];
  page.on('request', (request) => {
    const url = request.url();
    if (!/^(?:app|blob|data|devtools|chrome-extension):/iu.test(url)) remote.push(url);
  });
  return { remote };
}

/** The whole "nothing ran, nothing left the app" assertion of a surface. */
export async function expectInert(
  page: Page,
  monitor: RequestMonitor,
  surface: string,
): Promise<void> {
  expect(await sentinelCalls(page), `${surface}: the XSS sentinel was called`).toEqual([]);
  expect(await domViolations(page), `${surface}: DOM violations`).toEqual([]);
  expect(monitor.remote, `${surface}: requests that left the app`).toEqual([]);
  expect(await readCspViolations(page), `${surface}: enforced CSP violations`).toEqual([]);
}

/** Opens every collapsed disclosure of a region (a panel section, a card) so its hidden text is in the DOM. */
export async function expandAll(page: Page, rootSelector: string): Promise<void> {
  for (let round = 0; round < 4; round += 1) {
    const closed = page.locator(`${rootSelector} [aria-expanded="false"]`);
    const count = await closed.count();
    if (count === 0) return;
    for (let index = 0; index < count; index += 1) {
      // A click can re-render and shift the list: always take the first closed one.
      await closed
        .first()
        .click({ timeout: 2_000 })
        .catch(() => undefined);
    }
  }
}

// ------------------------------------------------------------------------------------------ spool

/** Changes the payload of one event (the hook envelope stays real). */
export type PayloadPatch = (payload: Record<string, unknown>) => void;

/** Merges fields into `payload.tool_input`. */
export function patchToolInput(fields: Record<string, unknown>): PayloadPatch {
  return (payload) => {
    const current = payload.tool_input;
    payload.tool_input = {
      ...(typeof current === 'object' && current !== null ? current : {}),
      ...fields,
    };
  };
}

/**
 * Writes events 0..`upTo` of `fixture` into the spool of the sandbox, with `patches` applied to the payload of the
 * events at the given indexes. Returns the spool file and the time shift. The app reads it like any hook line.
 */
export async function writePatchedSpool(
  sandbox: Sandbox,
  fixture: LoadedFixture,
  upTo: number,
  patches: ReadonlyMap<number, PayloadPatch>,
): Promise<{ readonly spoolFile: string; readonly shiftMs: number }> {
  const shiftMs = rebaseShiftMs(fixture, Date.now(), 120_000, upTo);
  const spoolFile = spoolFileFor(sandbox.dataDir, fixture, shiftMs);
  const lines: Record<string, unknown>[] = [];
  for (let index = 0; index <= upTo; index += 1) {
    const event = fixture.events[index];
    if (event?.source !== 'hook') continue;
    const line = toSpoolLine(event, sandbox.claudeConfigDir, shiftMs);
    const payload: Record<string, unknown> = { ...line.payload };
    patches.get(index)?.(payload);
    lines.push({ ...line, payload });
  }
  await appendSpool(spoolFile, lines);
  return { spoolFile, shiftMs };
}

// ------------------------------------------------------------------------------------------ sweep of a folder

/** Every file below `root` (no symbolic-link following), with its size. */
export function filesUnder(root: string): { readonly file: string; readonly bytes: number }[] {
  const out: { file: string; bytes: number }[] = [];
  const walk = (dir: string): void => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const full = path.join(dir, name);
      const info = statSync(full, { throwIfNoEntry: false });
      if (info === undefined) continue;
      if (info.isDirectory()) walk(full);
      else out.push({ file: full, bytes: info.size });
    }
  };
  walk(root);
  return out;
}

/**
 * SR-162: the bytes of every file under `root` whose path matches `include` (and not `exclude`), swept for the needles in
 * UTF-8, UTF-16LE and JSON-escaped form. `place` labels the hits (no value is ever returned).
 */
export function sweepFolder(
  place: string,
  root: string,
  cases: readonly CorpusPositive[],
  filter: { readonly include?: RegExp; readonly exclude?: RegExp } = {},
): {
  readonly hits: SweepHit[];
  readonly files: number;
  readonly bytes: number;
  /** Files that could not be read: the sweep did NOT cover them, so the caller must fail instead of passing. */
  readonly unreadable: string[];
} {
  const hits: SweepHit[] = [];
  const unreadable: string[] = [];
  let files = 0;
  let bytes = 0;
  for (const entry of filesUnder(root)) {
    if (filter.include !== undefined && !filter.include.test(entry.file)) continue;
    if (filter.exclude?.test(entry.file) === true) continue;
    let content: Buffer;
    try {
      content = readFileSync(entry.file);
    } catch {
      unreadable.push(entry.file);
      continue;
    }
    files += 1;
    bytes += entry.bytes;
    hits.push(...sweepBytes(place, content, cases));
  }
  return { hits, files, bytes, unreadable };
}

// SR-081 / EL-05: the allowlist of `openExternal` fails closed. Unit tests of the matcher, plus the corpus of malicious
// URLs through the real handler: 100 % denied, no dialog, `shell.openExternal` never called.
import { afterEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_EXTERNAL_HOSTS,
  isExternalHostAllowed,
  isExternalUrlAllowed,
} from './external-allowlist.ts';
import { asResult, errorCode, dataOf, setup, type Harness } from './test-support.ts';

let h: Harness | undefined;
afterEach(() => {
  h?.reg.dispose();
  h = undefined;
});

const LIST = ['code.claude.com'];

describe('isExternalHostAllowed', () => {
  it('an empty list denies everything (fail closed)', () => {
    expect(isExternalHostAllowed('code.claude.com', [])).toBe(false);
    expect(isExternalHostAllowed('example.com', [])).toBe(false);
  });

  it('a list without any usable entry denies everything', () => {
    for (const junk of [
      '',
      '*',
      '*.example.com',
      '.example.com',
      'example.com/',
      'https://a.com',
    ]) {
      expect(isExternalHostAllowed('example.com', [junk])).toBe(false);
    }
  });

  it('matches the exact host and its subdomains, case-insensitively', () => {
    expect(isExternalHostAllowed('code.claude.com', LIST)).toBe(true);
    expect(isExternalHostAllowed('CODE.Claude.COM', LIST)).toBe(true);
    expect(isExternalHostAllowed('a.b.code.claude.com', LIST)).toBe(true);
    expect(isExternalHostAllowed('code.claude.com', ['Code.Claude.Com'])).toBe(true);
  });

  it('does not match a parent, a sibling, a suffix imitation or a prefix imitation', () => {
    for (const host of [
      'claude.com',
      'com',
      'docs.claude.com',
      'evilcode.claude.com',
      'code.claude.com.evil.com',
      'code-claude.com',
      'xcode.claude.com.br',
      'code.claude.com.',
    ]) {
      expect(isExternalHostAllowed(host, LIST), host).toBe(false);
    }
  });

  it('never matches an IP literal, even if the list has one', () => {
    for (const host of [
      '127.0.0.1',
      '10.0.0.1',
      '2130706433',
      '0x7f.1',
      '0177.0.0.1',
      '[::1]',
      '::1',
    ]) {
      expect(isExternalHostAllowed(host, LIST), host).toBe(false);
      expect(isExternalHostAllowed(host, [host]), `${host} as an entry`).toBe(false);
    }
    expect(isExternalHostAllowed('1.example.com', ['example.com'])).toBe(true);
  });

  it('a punycode host matches only an identical punycode entry (homograph)', () => {
    expect(isExternalHostAllowed('xn--pple-43d.com', ['apple.com'])).toBe(false);
    expect(isExternalHostAllowed('xn--pple-43d.com', ['com'])).toBe(false);
    expect(isExternalHostAllowed('xn--pple-43d.com', ['xn--pple-43d.com'])).toBe(true);
    expect(isExternalHostAllowed('a.xn--pple-43d.com', ['xn--pple-43d.com'])).toBe(false);
    expect(isExternalHostAllowed('xn--pple-43d.code.claude.com', LIST)).toBe(false);
  });

  it('a non-ASCII host never matches (no Unicode case folding)', () => {
    expect(isExternalHostAllowed('аpple.com', ['apple.com'])).toBe(false);
    expect(isExternalHostAllowed('code.claude.com', ['cоde.claude.com'])).toBe(false);
    expect(isExternalHostAllowed('İ.code.claude.com', LIST)).toBe(false);
    expect(isExternalHostAllowed('', LIST)).toBe(false);
    expect(isExternalHostAllowed('a'.repeat(300) + '.code.claude.com', LIST)).toBe(false);
  });
});

describe('DEFAULT_EXTERNAL_HOSTS', () => {
  it('is small, plain ASCII DNS names, and each entry is usable', () => {
    expect(DEFAULT_EXTERNAL_HOSTS.length).toBeGreaterThan(0);
    expect(DEFAULT_EXTERNAL_HOSTS.length).toBeLessThanOrEqual(3);
    for (const host of DEFAULT_EXTERNAL_HOSTS) {
      expect(host).toMatch(/^[a-z0-9]+(\.[a-z0-9-]+)+$/);
      expect(isExternalHostAllowed(host, DEFAULT_EXTERNAL_HOSTS)).toBe(true);
    }
  });

  it('allows the documentation links of the product', () => {
    expect(
      isExternalUrlAllowed('https://code.claude.com/docs/en/hooks', DEFAULT_EXTERNAL_HOSTS),
    ).toBe(true);
  });
});

describe('isExternalUrlAllowed', () => {
  it('denies a non-default port, http and unparsable input', () => {
    expect(isExternalUrlAllowed('https://code.claude.com/', LIST)).toBe(true);
    expect(isExternalUrlAllowed('https://code.claude.com:443/', LIST)).toBe(true);
    expect(isExternalUrlAllowed('https://code.claude.com:8443/', LIST)).toBe(false);
    expect(isExternalUrlAllowed('https://code.claude.com:80/', LIST)).toBe(false);
    expect(isExternalUrlAllowed('http://code.claude.com/', LIST)).toBe(false);
    expect(isExternalUrlAllowed('not a url', LIST)).toBe(false);
  });
});

// ----------------------------------------------------------------------------------------------- the corpus

/** URLs the handler must refuse whatever the host list says: the shape itself is not allowed. */
const SHAPE_CORPUS: readonly string[] = [
  'file:///C:/Windows/System32/calc.exe',
  'file://attacker/share/payload.exe',
  'FILE:///C:/Users/x/setup.exe',
  'ms-msdt:/id PCWDiagnostic /skip force /param "IT_RebrowseForFile=?"',
  'search-ms:query=invoice&crumb=location:\\\\attacker\\share',
  'ms-officecmd:{"id":"x","LocalProviders.LaunchOfficeAppForResult":{}}',
  'ms-search:query=a',
  'ms-excel:ofe|u|https://code.claude.com/a.xlsx',
  'ms-word:ofv|u|https://code.claude.com/a.docx',
  'microsoft-edge:https://code.claude.com/',
  'calculator:',
  'steam://run/1',
  'vscode://file/C:/x',
  '\\\\attacker\\share\\payload.lnk',
  '\\\\attacker@443\\DavWWWRoot\\x',
  '//attacker/share',
  'javascript:alert(1)',
  'JaVaScRiPt:fetch("https://code.claude.com")',
  'data:text/html,<script>alert(1)</script>',
  'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
  'blob:https://code.claude.com/00000000-0000-4000-8000-000000000000',
  'vbscript:msgbox(1)',
  'about:blank',
  'http://code.claude.com/docs/en/hooks',
  'HTTP://code.claude.com/',
  'ftp://code.claude.com/x',
  'ws://code.claude.com/',
  'https://user:pw@code.claude.com/',
  'https://user@code.claude.com/',
  'https://code.claude.com@evil.com/',
  'https://:pw@code.claude.com/',
  'https://code.claude.com\\@evil.com/',
  'https://code.claude.com/ x',
  'https://code.claude.com/\tx',
  'https://code.claude.com/\nx',
  ' https://code.claude.com/',
  'https://code.claude.com/\u0000',
  'https://',
  '',
  `https://code.claude.com/${'a'.repeat(2_100)}`,
  `https://code.claude.com/?q=${'a'.repeat(2_048)}`,
  `https://${'a'.repeat(2_100)}.code.claude.com/`,
];

/** URLs that are well formed `https:` but whose host or port is not allowed by the default list. */
const HOST_CORPUS: readonly string[] = [
  'https://аpple.com/',
  'https://xn--pple-43d.com/',
  'https://xn--cde-ung.claude.com/',
  'https://code.claude.com.evil.com/',
  'https://docs.anthropic.com.evil.com/',
  'https://evilcode.claude.com/',
  'https://claude.com/',
  'https://docs.claude.com/',
  'https://anthropic.com/',
  'https://evil.com/code.claude.com',
  'https://evil.com/?u=https://code.claude.com/',
  'https://evil.com/#code.claude.com',
  'https://code.claude.com:8443/',
  'https://code.claude.com:80/',
  'https://code.claude.com:22/',
  'https://127.0.0.1/',
  'https://127.0.0.1:443/',
  'https://0x7f.1/',
  'https://2130706433/',
  'https://0177.0.0.1/',
  'https://[::1]/',
  'https://[::ffff:127.0.0.1]/',
  'https://169.254.169.254/latest/meta-data/',
  'https://localhost/',
  'https://intranet/',
  'https://code.claude.com.:8443/',
  'https://CODE.CLAUDE.COM.EVIL.COM/',
  'https://code%2eclaude%2ecom.evil.com/',
  'https://github.com/anthropics/claude-code',
  'https://example.com/',
];

describe('the corpus of malicious URLs (EL-05)', () => {
  it('has at least 30 entries', () => {
    expect(SHAPE_CORPUS.length + HOST_CORPUS.length).toBeGreaterThanOrEqual(30);
  });

  // A fresh harness per URL: the contract's rate limit of `openExternal` (10 per minute) must not hide a denial.
  async function attempt(
    url: string,
    allowlist?: readonly string[],
  ): Promise<{ code: string | undefined; boxes: number; opened: number }> {
    const x = setup(allowlist === undefined ? {} : { externalHostAllowlist: allowlist });
    try {
      const code = errorCode(await x.call('openExternal', { url }));
      return {
        code,
        boxes: x.dialog.messageBoxes.length,
        opened: x.shell.openExternal.mock.calls.length,
      };
    } finally {
      x.reg.dispose();
    }
  }

  it.each(SHAPE_CORPUS.map((u) => [u.length > 70 ? `${u.slice(0, 70)}...` : u, u]))(
    'shape: %s is denied even when every host is allowed',
    async (_label, url) => {
      // The permissive list proves the denial comes from the URL shape, not from the host.
      const r = await attempt(url, ['code.claude.com', 'evil.com', 'attacker', 'example.com']);
      expect(r).toEqual({ code: 'VALIDATION_FAILED', boxes: 0, opened: 0 });
    },
  );

  it.each(HOST_CORPUS.map((u) => [u, u]))(
    'host: %s is denied by the default list with HOST_NOT_ALLOWED',
    async (_label, url) => {
      const r = await attempt(url);
      expect(r).toEqual({ code: 'VALIDATION_FAILED', boxes: 0, opened: 0 });
    },
  );

  it('the denial of a host outside the list is the HOST_NOT_ALLOWED the UI turns into "copiar link"', async () => {
    h = setup();
    const r = asResult(await h.call('openExternal', { url: 'https://evil.com/' }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.errors?.[0]?.code).toBe('HOST_NOT_ALLOWED');
    expect(h.dialog.messageBoxes).toHaveLength(0);
    expect(h.shell.openExternal).not.toHaveBeenCalled();
  });

  it('an explicit empty list denies every host, including the ones of the default list', async () => {
    for (const url of ['https://code.claude.com/docs/en/hooks', 'https://example.com/']) {
      const r = await attempt(url, []);
      expect(r).toEqual({ code: 'VALIDATION_FAILED', boxes: 0, opened: 0 });
    }
  });

  it('the whole corpus against the default list: 0 dialogs and 0 calls to shell.openExternal', async () => {
    let opened = 0;
    let boxes = 0;
    for (const url of [...SHAPE_CORPUS, ...HOST_CORPUS]) {
      const r = await attempt(url);
      opened += r.opened;
      boxes += r.boxes;
      expect(r.code, url.slice(0, 80)).toBe('VALIDATION_FAILED');
    }
    expect({ opened, boxes }).toEqual({ opened: 0, boxes: 0 });
  });
});

describe('only an https URL of the allowlist reaches the dialog', () => {
  it('shows the normalized URL and opens the browser once, only after "Abrir"', async () => {
    h = setup();
    h.dialog.respond(0);
    const r = dataOf(
      await h.call('openExternal', { url: 'https://CODE.claude.com/docs/en/hooks#x' }),
    );
    expect(r.outcome).toBe('opened');
    expect(h.dialog.messageBoxes).toHaveLength(1);
    expect(h.dialog.messageBoxes[0]?.detail).toContain('https://code.claude.com/docs/en/hooks#x');
    expect(h.shell.openExternal).toHaveBeenCalledExactlyOnceWith(
      'https://code.claude.com/docs/en/hooks#x',
    );
  });

  it('a subdomain of the list reaches the dialog; cancelling it makes 0 calls to shell.openExternal', async () => {
    h = setup();
    h.dialog.respond(1);
    const r = dataOf(await h.call('openExternal', { url: 'https://a.code.claude.com/x' }));
    expect(r).toEqual({ outcome: 'cancelled' });
    expect(h.dialog.messageBoxes).toHaveLength(1);
    expect(h.shell.openExternal).not.toHaveBeenCalled();
  });

  it('an injected list replaces the default (the default host is then denied)', async () => {
    h = setup({ externalHostAllowlist: ['example.com', 'xn--pple-43d.com'] });
    h.dialog.respond(1, 1);
    expect(dataOf(await h.call('openExternal', { url: 'https://docs.example.com/' }))).toEqual({
      outcome: 'cancelled',
    });
    // The punycode host is allowed only because the list names exactly that punycode host.
    expect(dataOf(await h.call('openExternal', { url: 'https://аpple.com/x' }))).toEqual({
      outcome: 'cancelled',
    });
    expect(h.dialog.messageBoxes[1]?.detail).toContain('https://xn--pple-43d.com/x');
    expect(errorCode(await h.call('openExternal', { url: 'https://code.claude.com/' }))).toBe(
      'VALIDATION_FAILED',
    );
    expect(h.shell.openExternal).not.toHaveBeenCalled();
  });
});

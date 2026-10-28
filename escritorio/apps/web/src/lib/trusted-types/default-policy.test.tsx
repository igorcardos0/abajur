// SR-120: the `default` Trusted Types policy is an allowlist in front of the DOM sinks. The inline script is run here as text,
// against a fake `window` with a fake `trustedTypes`, exactly as the browser runs it.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { DefaultPolicyScript } from './default-policy-script';
import { DEFAULT_POLICY_SOURCE } from './default-policy-source';

interface Rules {
  createScriptURL?: (input: string) => string;
  createHTML?: (input: string) => string;
  createScript?: (input: string) => string;
}

/** Runs the inline script the way the browser does: the whole text, with `window` bound to the given host object. */
function runPolicy(host: object): void {
  // The point of the test is to run the exact text that the browser runs as an inline script, so `Function` is the tool.
  // eslint-disable-next-line @typescript-eslint/no-implied-eval, @typescript-eslint/no-unsafe-call
  new Function('window', `return ${DEFAULT_POLICY_SOURCE}`)(host);
}

function install(
  origin = 'app://escritorio',
  href = `${origin}/historico/`,
): { policies: Map<string, Rules>; hostWithoutTrustedTypes: () => void } {
  const policies = new Map<string, Rules>();
  const trustedTypes = {
    createPolicy(name: string, rules: Rules) {
      if (policies.has(name)) throw new TypeError(`Policy "${name}" already exists`);
      policies.set(name, rules);
      return rules;
    },
  };
  const fakeWindow = { trustedTypes, location: { href } };
  runPolicy(fakeWindow);
  return {
    policies,
    hostWithoutTrustedTypes: () => {
      runPolicy({ location: { href } });
    },
  };
}

describe('default Trusted Types policy', () => {
  it('registers a policy named "default" and nothing else', () => {
    const { policies } = install();
    expect([...policies.keys()]).toEqual(['default']);
  });

  it('lets the chunks of the app load (script.src) and nothing else', () => {
    const rules = install().policies.get('default');
    const allow = rules?.createScriptURL;
    expect(allow?.('/_next/static/chunks/abc.js')).toBe('app://escritorio/_next/static/chunks/abc.js');
    expect(allow?.('app://escritorio/_next/static/chunks/abc.js?dpl=1')).toBe(
      'app://escritorio/_next/static/chunks/abc.js?dpl=1',
    );
    expect(allow?.('../_next/static/chunks/abc.js')).toBe('app://escritorio/_next/static/chunks/abc.js');
    for (const hostile of [
      'https://evil.example/_next/static/x.js',
      '//evil.example/_next/static/x.js',
      'app://outro/_next/static/x.js',
      'https://app/_next/static/x.js',
      'app://user:pass@escritorio/_next/static/x.js',
      'javascript:alert(1)',
      'data:text/javascript,alert(1)',
      'blob:app://escritorio/5c2e0a52-0000-4000-8000-000000000000',
      '/evil.js',
      '/_next/staticx/a.js',
      '/other/_next/static/a.js',
      '/_next/static/../../evil.js',
    ]) {
      expect(() => allow?.(hostile), hostile).toThrow(TypeError);
    }
  });

  it('accepts text for innerHTML and refuses anything with markup', () => {
    const allow = install().policies.get('default')?.createHTML;
    // What Radix Select injects: the CSS text of a <style>.
    const css =
      '[data-radix-select-viewport]{scrollbar-width:none;-ms-overflow-style:none;-webkit-overflow-scrolling:touch;}[data-radix-select-viewport]::-webkit-scrollbar{display:none}';
    expect(allow?.(css)).toBe(css);
    expect(allow?.('')).toBe('');
    expect(allow?.('texto simples &amp; entidade')).toBe('texto simples &amp; entidade');
    for (const hostile of [
      '<img src=x onerror=alert(1)>',
      '<script>alert(1)</script>',
      'texto <b>negrito</b>',
      '</style><script>alert(1)</script>',
      '<!--',
    ]) {
      expect(() => allow?.(hostile), hostile).toThrow(TypeError);
    }
  });

  it('has no createScript: eval, new Function and string timers stay refused', () => {
    const rules = install().policies.get('default');
    expect(rules?.createScript).toBeUndefined();
  });

  it('follows the origin of the page (dev server)', () => {
    const allow = install('http://127.0.0.1:3417', 'http://127.0.0.1:3417/').policies.get('default')?.createScriptURL;
    expect(allow?.('/_next/static/chunks/a.js')).toBe('http://127.0.0.1:3417/_next/static/chunks/a.js');
    expect(() => allow?.('http://127.0.0.1:9999/_next/static/chunks/a.js')).toThrow(TypeError);
  });

  it('does nothing where Trusted Types do not exist, and survives an existing "default"', () => {
    expect(() => {
      install().hostWithoutTrustedTypes();
    }).not.toThrow();
    // A second run on the same host: the browser throws on a duplicate name; the script swallows it.
    const policies = new Map<string, Rules>([['default', {}]]);
    const fakeWindow = {
      trustedTypes: {
        createPolicy(name: string) {
          if (policies.has(name)) throw new TypeError('duplicate');
          return {};
        },
      },
      location: { href: 'app://escritorio/' },
    };
    expect(() => {
      runPolicy(fakeWindow);
    }).not.toThrow();
  });

  it('is rendered as one inline script with the whole source and nothing from outside', () => {
    const html = renderToStaticMarkup(<DefaultPolicyScript />);
    expect(html.startsWith('<script>')).toBe(true);
    expect(html.endsWith('</script>')).toBe(true);
    expect(html).toContain("tt.createPolicy('default'");
    // No third-party text and no way to close the tag early.
    expect(DEFAULT_POLICY_SOURCE.toLowerCase()).not.toContain('</script');
    expect(html.match(/<script/g)).toHaveLength(1);
  });
});

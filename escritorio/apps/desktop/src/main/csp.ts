// Single place that builds the Content-Security-Policy of the renderer. Pure module.
//
// Production (`app://escritorio`): no 'unsafe-eval' and no 'unsafe-inline' anywhere. The inline scripts and
// styles of each HTML document are allowed by hash (see inline-hashes.ts).
// Development (`next dev`): relaxed only where `next dev` needs it (eval + inline for React Refresh/HMR,
// inline styles injected by the dev runtime, WebSocket to the dev server), restricted to the dev origin.
import type { InlineHashes } from './inline-hashes.ts';

type Directives = readonly (readonly [name: string, sources: readonly string[]])[];

const NONE = "'none'";
const SELF = "'self'";

/** Trusted Types enforced by the production CSP: sinks need a TrustedType, and only the `default` policy may exist. */
const TRUSTED_TYPES_ENFORCED: Directives = [
  ['require-trusted-types-for', ["'script'"]],
  ['trusted-types', ['default']],
];

function serialize(directives: Directives): string {
  return directives.map(([name, sources]) => [name, ...sources].join(' ')).join('; ');
}

/**
 * Fetch directives of the resources the renderer loads. Production (SEC-027, O3-CORR ciclo 1, threat model §4.12):
 * fonts are `.woff2` files (`next/font`, no `data:`), no `<audio>`/`<video>` (the sound is WebAudio, ADR-006), no
 * `new Worker`, no web manifest: measured with 0 violations on the 8 screens of the real app (docs/frontend/
 * trusted-types.md §3, pedido P-1 of lead-frontend). Development keeps the wider set (`next dev` was not measured).
 */
function resourceDirectives(mode: 'production' | 'development'): Directives {
  if (mode === 'production') {
    return [
      ['img-src', [SELF, 'data:', 'blob:']],
      ['font-src', [SELF]],
      ['media-src', [NONE]],
      ['worker-src', [NONE]],
      ['manifest-src', [NONE]],
    ];
  }
  return [
    ['img-src', [SELF, 'data:', 'blob:']],
    ['font-src', [SELF, 'data:']],
    ['media-src', [SELF, 'blob:']],
    ['worker-src', [SELF, 'blob:']],
    ['manifest-src', [SELF]],
  ];
}

/** Directives shared by both modes: plugins/frames/forms/base off. */
function lockedDirectives(): Directives {
  return [
    ['object-src', [NONE]],
    ['base-uri', [NONE]],
    ['form-action', [NONE]],
    ['frame-src', [NONE]],
    ['frame-ancestors', [NONE]],
    // No inline event handlers (onclick="...") in either mode.
    ['script-src-attr', [NONE]],
  ];
}

const NO_HASHES: InlineHashes = { scripts: [], styles: [], styleAttributes: [] };

/**
 * CSP of production. Without hashes it is the policy of every non-HTML response (scripts, workers, JSON).
 * `style-src-attr` is only emitted when the document has `style="..."` attributes, and then only with
 * `'unsafe-hashes'` plus their exact hashes (CSP Level 3); otherwise inline style attributes stay blocked.
 */
export function buildProductionCsp(hashes: InlineHashes = NO_HASHES): string {
  const styleAttr: Directives =
    hashes.styleAttributes.length > 0
      ? [['style-src-attr', ["'unsafe-hashes'", ...hashes.styleAttributes]]]
      : [];
  return serialize([
    // SEC-027: every fetch directive the app uses is listed, so the fallback allows nothing.
    ['default-src', [NONE]],
    ['script-src', [SELF, ...hashes.scripts]],
    ['style-src', [SELF, ...hashes.styles]],
    ...styleAttr,
    ['connect-src', [SELF]],
    ...resourceDirectives('production'),
    ...lockedDirectives(),
    // SR-120 / REC-16 (pedido P-1 of lead-frontend): Trusted Types ENFORCED in production. Only the `default` policy
    // (apps/web/src/lib/trusted-types/, inline in the <head>) may exist: the browser routes the strings Next.js and
    // Radix give to the sinks through it; measured with 0 violations on the 8 screens (docs/frontend/trusted-types.md).
    ...TRUSTED_TYPES_ENFORCED,
  ]);
}

/** CSP of development, for a renderer served by `next dev` at `devOrigin` (e.g. `http://127.0.0.1:3417`). */
export function buildDevelopmentCsp(devOrigin: string): string {
  const origin = new URL(devOrigin);
  if (origin.protocol !== 'http:')
    throw new Error(`Unexpected dev origin protocol: ${origin.protocol}`);
  const webSocket = `ws://${origin.host}`;
  return serialize([
    ['default-src', [SELF]],
    ['script-src', [SELF, "'unsafe-eval'", "'unsafe-inline'"]],
    ['style-src', [SELF, "'unsafe-inline'"]],
    ['connect-src', [SELF, webSocket]],
    ...resourceDirectives('development'),
    ...lockedDirectives(),
  ]);
}

/**
 * Trusted Types in report-only (ADR-009 REC-16), sent as `Content-Security-Policy-Report-Only` in both modes. In
 * development (`next dev` uses eval) it is the only Trusted Types rule; in production the enforced CSP carries
 * {@link TRUSTED_TYPES_ENFORCED} too (O3-CORR ciclo 1), and this header stays for the console reports.
 */
export const TRUSTED_TYPES_REPORT_ONLY = "require-trusted-types-for 'script'";

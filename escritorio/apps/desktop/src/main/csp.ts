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

function serialize(directives: Directives): string {
  return directives.map(([name, sources]) => [name, ...sources].join(' ')).join('; ');
}

/** Directives shared by both modes: everything else is same-origin only, plugins/frames/forms/base off. */
function lockedDirectives(): Directives {
  return [
    ['img-src', [SELF, 'data:', 'blob:']],
    ['font-src', [SELF, 'data:']],
    ['media-src', [SELF, 'blob:']],
    ['worker-src', [SELF, 'blob:']],
    ['manifest-src', [SELF]],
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
    ['default-src', [SELF]],
    ['script-src', [SELF, ...hashes.scripts]],
    ['style-src', [SELF, ...hashes.styles]],
    ...styleAttr,
    ['connect-src', [SELF]],
    ...lockedDirectives(),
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
    ...lockedDirectives(),
  ]);
}

/**
 * Trusted Types in report-only (ADR-009 REC-16), sent as `Content-Security-Policy-Report-Only` in both modes:
 * string-to-DOM sinks (innerHTML, script.src...) are reported in the console, nothing is blocked yet.
 */
export const TRUSTED_TYPES_REPORT_ONLY = "require-trusted-types-for 'script'";

import { DEFAULT_POLICY_SOURCE } from './default-policy-source';

/**
 * The inline script that registers the `default` Trusted Types policy (see ./default-policy-source.ts). Render it as the FIRST
 * child of `<head>` in the root layout. It is the only `dangerouslySetInnerHTML` of the app, and the string is a constant of
 * this repository: nothing from the outside reaches it. It lives apart from `app/layout.tsx` because the source rules of the
 * layout forbid that API on purpose.
 */
export function DefaultPolicyScript() {
  return <script dangerouslySetInnerHTML={{ __html: DEFAULT_POLICY_SOURCE }} />;
}

// Trusted Types: the `default` policy of the window (SR-120, EL-12; docs/frontend/trusted-types.md).
//
// With `require-trusted-types-for 'script'` the browser refuses a plain string in the DOM sinks (`script.src`, `innerHTML`, ...)
// and only a policy named `default` converts it for the code that does not know about Trusted Types (Next's chunk loader,
// Radix). This policy is the allowlist that sits in front of those sinks:
//   - createScriptURL: only a same-origin URL under `/_next/static/` (the chunks of this app). Anything else throws. An
//     accepted URL is returned EXACTLY as the caller gave it, never rewritten: the Turbopack runtime finds the chunk that
//     just ran by `document.currentScript.getAttribute('src')` minus the `/_next/` prefix, so an absolute `app://...` here
//     leaves the chunk unregistered and every client-side navigation waiting forever, with no error (QA-221).
//   - createHTML: only text WITHOUT markup (no `<`): it can only become text nodes (or the CSS text of a `<style>`, which is how
//     Radix Select injects its scrollbar rule), never an element. Anything with a `<` throws.
//   - no createScript: `eval`, `new Function` and `setTimeout("code")` stay refused (the CSP refuses them as well).
// Measured on the real app (hidden window, every screen): without it 6 to 31 sinks per screen are reported (chunk loading and
// the Radix Select style); with it, none.
//
// The policy has to exist before the first chunk is loaded, so it is an inline script at the very top of `<head>`
// (`<DefaultPolicyScript/>`); the CSP allows it by hash like every other inline script of the export. The source is a string so
// the test can run the SAME text against a fake `trustedTypes`. ES5 on purpose: nothing here may depend on a bundler helper.
export const DEFAULT_POLICY_SOURCE = `(function (w) {
  var tt = w.trustedTypes;
  if (!tt || typeof tt.createPolicy !== 'function') return;
  function isChunkUrl(text) {
    var page, url, base;
    base = w.document && w.document.baseURI ? w.document.baseURI : w.location.href;
    try {
      page = new URL(w.location.href);
      url = new URL(text, base);
    } catch (e) { return false; }
    if (url.protocol !== page.protocol || url.host !== page.host) return false;
    if (url.username !== '' || url.password !== '') return false;
    return url.pathname.indexOf('/_next/static/') === 0;
  }
  try {
    tt.createPolicy('default', {
      createScriptURL: function (input) {
        var text = String(input);
        if (!isChunkUrl(text)) throw new TypeError('Trusted Types: script URL outside /_next/static/ of this app');
        return text;
      },
      createHTML: function (input) {
        var html = String(input);
        if (html.indexOf('<') !== -1) throw new TypeError('Trusted Types: markup is not allowed in innerHTML');
        return html;
      }
    });
  } catch (e) {
    /* a policy named default already exists, or the CSP does not allow the name */
  }
})(window);`;

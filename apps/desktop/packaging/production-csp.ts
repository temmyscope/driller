/**
 * W-092: the production renderer page's Content Security Policy, without
 * the `'unsafe-inline'` styles only Vite's dev server needs (it injects CSS
 * as <style> tags; a build extracts CSS to files). React and React Flow set
 * styles through the DOM's style object, which the policy does not govern;
 * the e2e runner fails any journey whose page reports a violation.
 *
 * Applied by `vite.renderer.config.ts` to builds only.
 */
const CSP_META = /(<meta\s+http-equiv="Content-Security-Policy"\s+content=")([^"]*)(")/i;

export function withoutInlineStyles(html: string): string {
  const match = CSP_META.exec(html);
  if (match === null) {
    throw new Error('withoutInlineStyles: the renderer page has no Content-Security-Policy meta tag.');
  }
  const directives = match[2]!.split(';').map((directive) => directive.trim()).filter(Boolean);
  const rewritten = directives.map((directive) => {
    if (!directive.includes("'unsafe-inline'")) return directive;
    if (!directive.startsWith('style-src')) {
      throw new Error(`withoutInlineStyles: unsafe-inline outside style-src (${directive}); refusing to build.`);
    }
    return directive.replace(/\s*'unsafe-inline'/g, '');
  });
  return html.replace(CSP_META, `$1${rewritten.join('; ')}$3`);
}

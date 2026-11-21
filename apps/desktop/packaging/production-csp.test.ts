/**
 * W-092: the renderer's Content Security Policy allows inline styles only
 * because Vite's dev server injects CSS as <style> tags. A production build
 * extracts CSS to files and needs no inline styles, so the built page drops
 * `'unsafe-inline'`.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { withoutInlineStyles } from './production-csp';

const page = (policy: string) =>
  `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />\n    <title>driller</title>\n</head>`;

describe('W-092: the production page’s style policy', () => {
  it('drops unsafe-inline from style-src, leaving the rest of the policy as it was', () => {
    assert.equal(
      withoutInlineStyles(page("default-src 'self'; style-src 'self' 'unsafe-inline'")),
      page("default-src 'self'; style-src 'self'"),
    );
  });

  it('a page whose policy is already strict is left alone', () => {
    const strict = page("default-src 'self'; style-src 'self'");
    assert.equal(withoutInlineStyles(strict), strict);
  });

  it('a page with no policy at all fails the build, rather than shipping without one', () => {
    assert.throws(() => withoutInlineStyles('<head><title>driller</title></head>'), /no Content-Security-Policy/);
  });

  it('unsafe-inline anywhere but style-src (a script policy) fails the build rather than being silently kept', () => {
    assert.throws(
      () => withoutInlineStyles(page("default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self'")),
      /unsafe-inline outside style-src/,
    );
  });
});

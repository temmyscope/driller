/**
 * W-047 (founder decision 2026-11-13): "Open in editor" with JetBrains
 * chosen opens the file in the JetBrains IDE that is actually installed.
 * It always used to dispatch `idea://`, so a WebStorm- or PyCharm-only user
 * got "Editor not found". `handlerFor` stands in for Electron's
 * `app.getApplicationNameForProtocol`: a registered scheme names its app, an
 * unregistered one is ''.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { coerceJetBrainsProduct, installedJetBrainsProducts, jetbrainsOpenUrl } from './jetbrains-editor';

/** A machine with exactly these apps registered for their schemes. */
function machineWith(handlers: Record<string, string>): (url: string) => string {
  return (url) => handlers[url] ?? '';
}

const FILE = '/Users/me/project/src/server.ts';

describe('W-047: the JetBrains IDE that opens a file', () => {
  it('a WebStorm-only machine opens the file in WebStorm, at its line', () => {
    const installed = installedJetBrainsProducts(machineWith({ 'webstorm://': 'WebStorm' }));
    assert.deepEqual(installed, [{ scheme: 'webstorm', name: 'WebStorm' }]);
    assert.equal(jetbrainsOpenUrl(installed, FILE, 42), `webstorm://open?file=${FILE}&line=42`);
  });

  it('a PyCharm-only machine opens it in PyCharm', () => {
    const installed = installedJetBrainsProducts(machineWith({ 'pycharm://': 'PyCharm' }));
    assert.equal(jetbrainsOpenUrl(installed, FILE, 1), `pycharm://open?file=${FILE}&line=1`);
  });

  it('with IntelliJ IDEA installed among others, IDEA is used, as before', () => {
    const installed = installedJetBrainsProducts(
      machineWith({ 'goland://': 'GoLand', 'idea://': 'IntelliJ IDEA', 'webstorm://': 'WebStorm' }),
    );
    assert.deepEqual(
      installed.map((product) => product.scheme),
      ['idea', 'webstorm', 'goland'],
      'every installed product is found, IDEA first',
    );
    assert.equal(jetbrainsOpenUrl(installed, FILE, 7), `idea://open?file=${FILE}&line=7`);
  });

  it('a chosen product that is installed wins over the default order', () => {
    const installed = installedJetBrainsProducts(machineWith({ 'idea://': 'IntelliJ IDEA', 'rider://': 'Rider' }));
    assert.equal(jetbrainsOpenUrl(installed, FILE, 3, 'rider'), `rider://open?file=${FILE}&line=3`);
  });

  it('a chosen product no longer installed falls back to one that is', () => {
    const installed = installedJetBrainsProducts(machineWith({ 'clion://': 'CLion' }));
    assert.equal(jetbrainsOpenUrl(installed, FILE, 3, 'rider'), `clion://open?file=${FILE}&line=3`);
  });

  it('when no JetBrains scheme can be found, idea:// is still tried — never worse than before', () => {
    const installed = installedJetBrainsProducts(machineWith({ 'vscode://': 'Visual Studio Code' }));
    assert.deepEqual(installed, []);
    assert.equal(jetbrainsOpenUrl(installed, FILE, 9), `idea://open?file=${FILE}&line=9`);
  });

  it('a lookup that throws counts as not installed', () => {
    const installed = installedJetBrainsProducts((url) => {
      if (url === 'idea://') {
        throw new Error('no handler database');
      }
      return url === 'phpstorm://' ? 'PhpStorm' : '';
    });
    assert.deepEqual(installed, [{ scheme: 'phpstorm', name: 'PhpStorm' }]);
  });
});

describe('W-047: a saved JetBrains choice', () => {
  it('keeps a known JetBrains scheme', () => {
    assert.equal(coerceJetBrainsProduct('webstorm'), 'webstorm');
  });

  it('never lets anything else through to become the scheme of an opened URL', () => {
    for (const value of ['javascript', 'file', 'WEBSTORM', 'webstorm://', '', null, undefined, 42, { scheme: 'idea' }]) {
      assert.equal(coerceJetBrainsProduct(value), null, `rejects ${JSON.stringify(value)}`);
    }
  });
});

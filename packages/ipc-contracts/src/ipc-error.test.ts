/**
 * W-129: an error thrown in an `ipcMain.handle` reaches the renderer as
 * "Error invoking remote method '<channel>': Error: <message>", and every
 * notice built from `error.message` showed that wrapper to the user. Only
 * Settings stripped it. `withoutIpcErrorPrefix` strips it once, at the preload
 * boundary every call crosses (`preload/index.ts`'s `invoke`).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { stripIpcErrorPrefix, withoutIpcErrorPrefix } from './index';

const failing = (error: unknown) => () => Promise.reject(error);

describe('W-129: an IPC failure reads as its cause', () => {
  it('a handler’s error: the cause only, still an Error', async () => {
    const call = withoutIpcErrorPrefix(failing(new Error("Error invoking remote method 'settings:setActiveBackend': Error: The backend setting could not be saved.")));
    await assert.rejects(call(), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, 'The backend setting could not be saved.');
      return true;
    });
  });

  it('a typed inner error loses its name prefix too', async () => {
    const call = withoutIpcErrorPrefix(failing(new Error("Error invoking remote method 'diffScope:compute': TypeError: x is not a function")));
    await assert.rejects(call(), { message: 'x is not a function' });
  });

  it('an error with no wrapper is left exactly as it was', async () => {
    const original = new Error('Graph Service is not running.');
    await assert.rejects(withoutIpcErrorPrefix(failing(original))(), (error: unknown) => error === original);
  });

  it('a success passes through, with its arguments', async () => {
    const call = withoutIpcErrorPrefix(async (a: number, b: number) => a + b);
    assert.equal(await call(2, 3), 5);
  });

  it('the strip itself, as Settings used it', () => {
    assert.equal(stripIpcErrorPrefix("Error invoking remote method 'x': Error: boom"), 'boom');
    assert.equal(stripIpcErrorPrefix('plain'), 'plain');
  });
});

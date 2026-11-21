/**
 * P2-6: removing the cloud key deletes the stored entry (never blanks it),
 * turns `hasCloudKey` false, and reports nothing removed when no key is
 * stored.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { CloudBackend } from '@driller/ipc-contracts';

import { backendConfigFrom, CLOUD_KEY_MAX_CHARS, isInsecureLinuxKeystore, removeCloudKey, storeCloudKey, type CloudKeyStore, type KeyCrypto } from './cloud-key-store';

/** A store over a plain record, like electron-store's JSON file. */
function fakeStore(initial: { activeBackend: CloudBackend; cloudKeyCiphertextBase64?: string }): {
  store: CloudKeyStore;
  data: Record<string, unknown>;
} {
  const data: Record<string, unknown> = { ...initial };
  return {
    data,
    store: {
      getActiveBackend: () => data.activeBackend as CloudBackend,
      getCloudKeyCiphertextBase64: () => data.cloudKeyCiphertextBase64 as string | undefined,
      deleteCloudKeyCiphertextBase64: () => {
        delete data.cloudKeyCiphertextBase64;
      },
    },
  };
}

describe('removeCloudKey', () => {
  it('deletes the stored entry rather than blanking it', () => {
    const { store, data } = fakeStore({ activeBackend: 'cloud', cloudKeyCiphertextBase64: 'Y2lwaGVy' });
    assert.equal(removeCloudKey(store), true);
    assert.equal('cloudKeyCiphertextBase64' in data, false);
  });

  it('turns hasCloudKey false and leaves the active backend alone', () => {
    const { store } = fakeStore({ activeBackend: 'cloud', cloudKeyCiphertextBase64: 'Y2lwaGVy' });
    assert.equal(backendConfigFrom(store, false).hasCloudKey, true);
    removeCloudKey(store);
    assert.deepEqual(backendConfigFrom(store, false), {
      activeBackend: 'cloud',
      hasCloudKey: false,
      isLinuxInsecureBackend: false,
    });
  });

  it('reports nothing removed when no key is stored', () => {
    const { store, data } = fakeStore({ activeBackend: 'local' });
    assert.equal(removeCloudKey(store), false);
    assert.deepEqual(data, { activeBackend: 'local' });
  });

  it('propagates a store write failure', () => {
    const { store } = fakeStore({ activeBackend: 'local', cloudKeyCiphertextBase64: 'Y2lwaGVy' });
    store.deleteCloudKeyCiphertextBase64 = () => {
      throw new Error('EACCES');
    };
    assert.throws(() => removeCloudKey(store), /EACCES/);
  });
});

describe('backendConfigFrom: a machine that cannot encrypt a key (W-048)', () => {
  it('tells Settings before any key is typed', () => {
    const { store } = fakeStore({ activeBackend: 'cloud' });
    assert.equal(backendConfigFrom(store, false, false).keyStorageUnavailable, true);
  });

  it('says nothing about it where encryption works', () => {
    const { store } = fakeStore({ activeBackend: 'cloud' });
    assert.equal('keyStorageUnavailable' in backendConfigFrom(store, false, true), false);
  });
});

/**
 * W-122: storing a key on Linux without a secure OS keystore needs the
 * user's acknowledgment first (AD-4: never a silent insecure store), and a
 * failure to store it never puts the key in a log.
 */

/** A keystore that records what reached it. */
function keystore(overrides: Partial<KeyCrypto> = {}) {
  const saved: string[] = [];
  const logged: unknown[][] = [];
  const encrypted: string[] = [];
  const crypto: KeyCrypto = {
    encryptionAvailable: () => true,
    encrypt: (key) => {
      encrypted.push(key);
      return Buffer.from(`cipher(${key.length})`);
    },
    ...overrides,
  };
  return {
    crypto,
    save: (ciphertext: string) => saved.push(ciphertext),
    log: (...args: unknown[]) => logged.push(args),
    saved,
    logged,
    encrypted,
  };
}

describe('W-122: which Linux keystores count as secure', () => {
  it('GNOME libsecret and KWallet are secure', () => {
    for (const backend of ['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6']) {
      assert.equal(isInsecureLinuxKeystore('linux', backend), false, backend);
    }
  });

  it('basic_text, an unknown name, or no answer at all is insecure: only known-good names pass', () => {
    for (const backend of ['basic_text', 'unknown', 'some_future_backend', undefined]) {
      assert.equal(isInsecureLinuxKeystore('linux', backend), true, String(backend));
    }
  });

  it('macOS and Windows have no such gate', () => {
    assert.equal(isInsecureLinuxKeystore('darwin', undefined), false);
    assert.equal(isInsecureLinuxKeystore('win32', 'basic_text'), false);
  });
});

describe('W-122: storing a key', () => {
  const KEY = 'sk-ant-test-0123456789';

  it('on an insecure Linux keystore, the first attempt asks first, and nothing is encrypted or saved', () => {
    const k = keystore();
    const result = storeCloudKey(KEY, { insecureKeystore: true, acknowledged: false }, k.crypto, k.save, k.log);
    assert.equal(result.status, 'warning');
    assert.deepEqual(k.encrypted, []);
    assert.deepEqual(k.saved, []);
  });

  it('acknowledged, it is stored', () => {
    const k = keystore();
    assert.deepEqual(storeCloudKey(KEY, { insecureKeystore: true, acknowledged: true }, k.crypto, k.save, k.log), { status: 'ok' });
    assert.equal(k.saved.length, 1);
  });

  it('on a secure keystore it is stored at once, and only its ciphertext is saved', () => {
    const k = keystore();
    assert.deepEqual(storeCloudKey(KEY, { insecureKeystore: false, acknowledged: false }, k.crypto, k.save, k.log), { status: 'ok' });
    assert.equal(k.saved.length, 1);
    assert.ok(!k.saved[0]!.includes(KEY));
  });

  it('a machine with no encryption at all refuses, saving nothing', () => {
    const k = keystore({ encryptionAvailable: () => false });
    assert.equal(storeCloudKey(KEY, { insecureKeystore: false, acknowledged: false }, k.crypto, k.save, k.log).status, 'error');
    assert.deepEqual(k.saved, []);
  });

  it('a blank key is refused before anything is touched', () => {
    const k = keystore();
    assert.deepEqual(storeCloudKey('   ', { insecureKeystore: false, acknowledged: false }, k.crypto, k.save, k.log), {
      status: 'error',
      message: 'API key cannot be empty.',
    });
    assert.deepEqual(k.encrypted, []);
  });

  it('when encryption fails, the log carries neither the key nor the error object — even if the error quotes the key', () => {
    const k = keystore({
      encrypt: (key) => {
        throw new Error(`keychain rejected item "${key}"`);
      },
    });
    const result = storeCloudKey(KEY, { insecureKeystore: false, acknowledged: false }, k.crypto, k.save, k.log);
    assert.deepEqual(result, { status: 'error', message: 'Failed to store the API key securely.' });
    assert.equal(k.logged.length, 1);
    for (const value of k.logged[0]!) {
      assert.equal(typeof value, 'string', 'only strings are logged, never the error object');
      assert.ok(!(value as string).includes(KEY), `the key leaked into the log: ${String(value)}`);
    }
    assert.match(String(k.logged[0]![1]), /keychain rejected item/);
  });
});

describe('W-053: what counts as an API key', () => {
  it('a key longer than any real one (a whole pasted file, say) is refused before anything is stored', () => {
    const k = keystore();
    const result = storeCloudKey('sk-ant-' + 'x'.repeat(CLOUD_KEY_MAX_CHARS), { insecureKeystore: false, acknowledged: false }, k.crypto, k.save, k.log);
    assert.deepEqual(result, { status: 'error', message: `That doesn’t look like an API key: it is longer than ${CLOUD_KEY_MAX_CHARS} characters.` });
    assert.deepEqual(k.encrypted, []);
  });

  it('a key with spaces or line breaks inside (two things pasted together) is refused', () => {
    const k = keystore();
    for (const key of ['sk-ant-abc def', 'sk-ant-abc\nsk-ant-def']) {
      assert.deepEqual(storeCloudKey(key, { insecureKeystore: false, acknowledged: false }, k.crypto, k.save, k.log), {
        status: 'error',
        message: 'That doesn’t look like an API key: it has spaces or line breaks inside it.',
      });
    }
    assert.deepEqual(k.encrypted, []);
  });

  it('spaces around a pasted key are dropped, and the key itself is stored', () => {
    const k = keystore();
    assert.deepEqual(storeCloudKey('  sk-ant-real-key \n', { insecureKeystore: false, acknowledged: false }, k.crypto, k.save, k.log), { status: 'ok' });
    assert.deepEqual(k.encrypted, ['sk-ant-real-key']);
  });
});

describe('W-057: a settings store that could not be opened', () => {
  it('a store kept in memory only says so in the config, so Settings can tell the user a saved key will not survive quitting', () => {
    const { store } = fakeStore({ activeBackend: 'cloud', cloudKeyCiphertextBase64: 'abc' });
    assert.equal(backendConfigFrom({ ...store, sessionOnly: true }, false).settingsSessionOnly, true);
    assert.equal('settingsSessionOnly' in backendConfigFrom(store, false), false, 'a real settings file says nothing');
  });
});

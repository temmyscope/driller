/**
 * P2-6: the cloud-key store logic behind `backend-settings.ts`, free of
 * Electron imports so it can run under `npm test` with an injected store.
 * `backend-settings.ts` stays the thin wrapper that owns the real
 * `electron-store` instance and the `safeStorage` checks.
 */

import type { BackendConfig, CloudBackend } from '@driller/ipc-contracts';

/** The store operations the key logic needs. */
export interface CloudKeyStore {
  getActiveBackend(): CloudBackend;
  getCloudKeyCiphertextBase64(): string | undefined;
  /** Deletes the stored ciphertext entry outright (never an empty-string overwrite). */
  deleteCloudKeyCiphertextBase64(): void;
  /** W-057: true when the settings file could not be opened and this store lives in memory only. */
  sessionOnly?: boolean;
}

/**
 * The current backend config as Settings sees it. Never includes the key.
 * `encryptionAvailable` is `safeStorage.isEncryptionAvailable()`; when it is
 * false, `keyStorageUnavailable` tells Settings no key can be saved (W-048).
 */
export function backendConfigFrom(
  store: CloudKeyStore,
  isLinuxInsecureBackend: boolean,
  encryptionAvailable = true,
): BackendConfig {
  return {
    activeBackend: store.getActiveBackend(),
    hasCloudKey: Boolean(store.getCloudKeyCiphertextBase64()),
    isLinuxInsecureBackend,
    ...(encryptionAvailable ? {} : { keyStorageUnavailable: true as const }),
    ...(store.sessionOnly === true ? { settingsSessionOnly: true as const } : {}),
  };
}

/**
 * Deletes the stored ciphertext. Returns whether anything was removed, so
 * the caller relays a key change only when one happened. A store write
 * failure propagates.
 */
export function removeCloudKey(store: CloudKeyStore): boolean {
  if (store.getCloudKeyCiphertextBase64() === undefined) {
    return false;
  }
  store.deleteCloudKeyCiphertextBase64();
  return true;
}

/**
 * W-122: `safeStorage.getSelectedStorageBackend()` values known to mean a
 * real, secure OS keystore on Linux. An ALLOWLIST (review finding, High): an
 * absent API, `'unknown'` or a backend Electron adds later counts as
 * insecure, so driller warns exactly when it least knows the key is safe.
 */
const LINUX_SECURE_STORAGE_BACKENDS: ReadonlySet<string> = new Set(['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6']);

/** Whether storing a key here needs the user's acknowledgment first: Linux, without a known-secure keystore. */
export function isInsecureLinuxKeystore(platform: NodeJS.Platform, selectedBackend: string | undefined): boolean {
  return platform === 'linux' && (typeof selectedBackend !== 'string' || !LINUX_SECURE_STORAGE_BACKENDS.has(selectedBackend));
}

/** The `safeStorage` operations storing a key needs. */
export interface KeyCrypto {
  encryptionAvailable(): boolean;
  encrypt(plaintext: string): Buffer;
}

export type StoreCloudKeyResult = { status: 'ok' } | { status: 'warning'; message: string } | { status: 'error'; message: string };

/** W-053: the longest key accepted. Anthropic keys are about 100 characters; anything near this is a mis-paste. */
export const CLOUD_KEY_MAX_CHARS = 512;

export const INSECURE_KEYSTORE_WARNING =
  'This machine has no secure OS keystore available, so the key would be stored with weaker protection than usual. Store it anyway?';

/**
 * Encrypts `key` and saves only its ciphertext. On an insecure keystore,
 * nothing is encrypted or saved until `acknowledged` (AD-4: never a silent
 * insecure store). `key` is held only for this call: never returned, never
 * logged — a failure logs its message as a string with any copy of the key
 * redacted, never the error object.
 */
export function storeCloudKey(
  key: string,
  { insecureKeystore, acknowledged }: { insecureKeystore: boolean; acknowledged: boolean },
  crypto: KeyCrypto,
  save: (ciphertextBase64: string) => void,
  log: (...args: string[]) => void = console.error,
): StoreCloudKeyResult {
  if (typeof key !== 'string' || key.trim().length === 0) {
    return { status: 'error', message: 'API key cannot be empty.' };
  }
  // W-053: a key is one token of bounded length; what is pasted around it is dropped.
  key = key.trim();
  if (key.length > CLOUD_KEY_MAX_CHARS) {
    return { status: 'error', message: `That doesn’t look like an API key: it is longer than ${CLOUD_KEY_MAX_CHARS} characters.` };
  }
  if (/\s/.test(key)) {
    return { status: 'error', message: 'That doesn’t look like an API key: it has spaces or line breaks inside it.' };
  }
  try {
    if (!crypto.encryptionAvailable()) {
      return { status: 'error', message: 'Secure key storage is not available on this machine.' };
    }
    if (insecureKeystore && !acknowledged) {
      return { status: 'warning', message: INSECURE_KEYSTORE_WARNING };
    }
    save(crypto.encrypt(key).toString('base64'));
    return { status: 'ok' };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    log('Failed to store cloud API key.', message.split(key).join('[redacted]'));
    return { status: 'error', message: 'Failed to store the API key securely.' };
  }
}

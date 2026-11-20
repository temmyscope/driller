/**
 * W-146 (founder, 2026-11-20): Windows releases ship unsigned until a
 * certificate is added; then they are signed with no change to the build.
 * The release workflow writes the certificate from a secret and names it in
 * the environment; without one, the Squirrel maker gets no signing options.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { windowsSigningFromEnv } from './windows-signing';

describe('W-146: Windows signing comes from the environment, when it is there', () => {
  it('with no certificate, the installer is built unsigned', () => {
    assert.deepEqual(windowsSigningFromEnv({}), {});
  });

  it('with a certificate and its password, the installer is signed with them', () => {
    assert.deepEqual(
      windowsSigningFromEnv({ WINDOWS_CERTIFICATE_FILE: 'C:\\certs\\driller.pfx', WINDOWS_CERTIFICATE_PASSWORD: 'secret' }),
      { certificateFile: 'C:\\certs\\driller.pfx', certificatePassword: 'secret' },
    );
  });

  it('a certificate without its password is a broken setup, said plainly rather than built unsigned', () => {
    assert.throws(() => windowsSigningFromEnv({ WINDOWS_CERTIFICATE_FILE: 'C:\\certs\\driller.pfx' }), /WINDOWS_CERTIFICATE_PASSWORD/);
  });

  it('blank values count as absent', () => {
    assert.deepEqual(windowsSigningFromEnv({ WINDOWS_CERTIFICATE_FILE: '', WINDOWS_CERTIFICATE_PASSWORD: '' }), {});
  });
});

/**
 * W-146: the Squirrel maker's signing options, from the environment the
 * release workflow sets when a certificate secret exists. No certificate:
 * no options, and the installer is built unsigned (founder, 2026-11-20).
 */
export interface WindowsSigning {
  certificateFile?: string;
  certificatePassword?: string;
}

export function windowsSigningFromEnv(env: Readonly<Record<string, string | undefined>>): WindowsSigning {
  const certificateFile = env.WINDOWS_CERTIFICATE_FILE?.trim() || undefined;
  const certificatePassword = env.WINDOWS_CERTIFICATE_PASSWORD || undefined;
  if (certificateFile === undefined) {
    return {};
  }
  if (certificatePassword === undefined) {
    throw new Error('WINDOWS_CERTIFICATE_FILE is set but WINDOWS_CERTIFICATE_PASSWORD is not: set both to sign, or neither to build unsigned.');
  }
  return { certificateFile, certificatePassword };
}

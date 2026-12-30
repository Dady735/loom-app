// Server-only helpers for a short-lived Google provider-token handoff.
export const GOOGLE_DRIVE_HANDOFF_COOKIE = 'shipmentflow.googleDriveHandoff';

export function googleDriveHandoffOptions(secure, maxAge = 300) {
  return {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge
  };
}

export function encodeGoogleDriveHandoff(value) {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

export function decodeGoogleDriveHandoff(value) {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

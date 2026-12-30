const DRIVE_TOKEN_KEY = 'shipmentflow.drive.accessToken';
const DRIVE_EXPIRY_KEY = 'shipmentflow.drive.expiresAt';

export function saveDriveSession(token, expiresIn) {
  if (typeof window === 'undefined') return;
  try {
    const lifetime = Math.max(60, Number(expiresIn) || 3600);
    window.sessionStorage.setItem(DRIVE_TOKEN_KEY, token);
    window.sessionStorage.setItem(DRIVE_EXPIRY_KEY, String(Date.now() + (lifetime - 60) * 1000));
  } catch {
    // The in-memory connection still works if browser storage is unavailable.
  }
}

export function readDriveSession() {
  if (typeof window === 'undefined') return null;
  try {
    const token = window.sessionStorage.getItem(DRIVE_TOKEN_KEY);
    const expiresAt = Number(window.sessionStorage.getItem(DRIVE_EXPIRY_KEY));
    if (!token || !expiresAt || expiresAt <= Date.now()) {
      clearDriveSession();
      return null;
    }
    return token;
  } catch {
    return null;
  }
}

export function clearDriveSession() {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(DRIVE_TOKEN_KEY);
    window.sessionStorage.removeItem(DRIVE_EXPIRY_KEY);
  } catch {
    // Storage can be unavailable in hardened browser contexts.
  }
}

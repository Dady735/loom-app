const DRIVE_TOKEN_KEY = 'shipmentflow.drive.accessToken';
const DRIVE_EXPIRY_KEY = 'shipmentflow.drive.expiresAt';
const DRIVE_OWNER_KEY = 'shipmentflow.drive.ownerEmail';

function normalizeOwnerEmail(value) {
  return String(value || '').trim().toLowerCase();
}

export function saveDriveSession(token, expiresIn, ownerEmail = '') {
  if (typeof window === 'undefined') return;
  if (!token) {
    clearDriveSession();
    return;
  }
  try {
    const lifetime = Math.max(60, Number(expiresIn) || 3600);
    window.sessionStorage.setItem(DRIVE_TOKEN_KEY, token);
    window.sessionStorage.setItem(DRIVE_EXPIRY_KEY, String(Date.now() + (lifetime - 60) * 1000));
    // The OAuth token is short-lived and tab-scoped. Binding it to the
    // ShipmentFlow account prevents a stale token surviving an account switch.
    window.sessionStorage.setItem(DRIVE_OWNER_KEY, normalizeOwnerEmail(ownerEmail));
  } catch {
    // The in-memory connection still works if browser storage is unavailable.
  }
}

export function readDriveSession(ownerEmail) {
  if (typeof window === 'undefined') return null;
  try {
    const token = window.sessionStorage.getItem(DRIVE_TOKEN_KEY);
    const expiresAt = Number(window.sessionStorage.getItem(DRIVE_EXPIRY_KEY));
    const storedOwner = normalizeOwnerEmail(window.sessionStorage.getItem(DRIVE_OWNER_KEY));
    const ownerChanged = ownerEmail !== undefined && storedOwner !== normalizeOwnerEmail(ownerEmail);
    if (!token || !expiresAt || expiresAt <= Date.now() || ownerChanged) {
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
    window.sessionStorage.removeItem(DRIVE_OWNER_KEY);
  } catch {
    // Storage can be unavailable in hardened browser contexts.
  }
}

export async function clearDriveHandoff() {
  if (typeof window === 'undefined') return;
  try {
    await fetch('/api/auth/google-drive-session', { method: 'DELETE', cache: 'no-store' });
  } catch {
    // Local credentials are already cleared; a later login can replace the
    // server handoff if this best-effort request cannot complete.
  }
}

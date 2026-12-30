// Unlocked credentials live only in this browser tab's memory. They are never
// written to sessionStorage, localStorage, a cookie, or a central database.
// ownerEmail binds the in-memory object to the authenticated account.
const GLOBAL_KEY = '__shipmentflowUnlockedConnection';

export function setUnlockedConnection(connection, ownerEmail = '') {
  if (typeof window === 'undefined') return;
  window[GLOBAL_KEY] = connection ? {
    storeUrl: connection.storeUrl,
    accessToken: connection.accessToken,
    postexToken: connection.postexToken || '',
    rocketClientId: connection.rocketClientId || '',
    rocketToken: connection.rocketToken || '',
    apiVersion: /^\d{4}-\d{2}$/.test(String(connection.apiVersion || '')) ? String(connection.apiVersion) : '2026-10',
    shopifyApiUrl: connection.shopifyApiUrl || connection.SHOPIFY_API_URL || '',
    shopifyClientId: connection.shopifyClientId || connection.SHOPIFY_CLIENT_ID || '',
    shopifyClientSecret: connection.shopifyClientSecret || connection.SHOPIFY_CLIENT_SECRET || '',
    shopifyOauthUrl: connection.shopifyOauthUrl || connection.SHOPIFY_OAUTH_URL || '',
    ownerEmail: String(ownerEmail || '').trim().toLowerCase()
  } : null;
}

export function getUnlockedConnection() {
  if (typeof window === 'undefined') return null;
  return window[GLOBAL_KEY] || null;
}

export function clearUnlockedConnection() {
  setUnlockedConnection(null);
}

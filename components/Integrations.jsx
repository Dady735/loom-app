'use client';

import { useEffect, useRef, useState } from 'react';
import { ensureDriveFolder, readDriveJson, saveDriveJson } from '@/lib/drive';
import { decryptConnection, encryptConnection } from '@/lib/crypto';
import { normalizeShopifyStore } from '@/lib/shopify';

let googleLoader;

const DRIVE_TOKEN_KEY = 'shipmentflow.drive.accessToken';
const DRIVE_EXPIRY_KEY = 'shipmentflow.drive.expiresAt';

function saveDriveSession(token, expiresIn) {
  if (typeof window === 'undefined') return;
  try {
    const lifetime = Math.max(60, Number(expiresIn) || 3600);
    window.sessionStorage.setItem(DRIVE_TOKEN_KEY, token);
    window.sessionStorage.setItem(DRIVE_EXPIRY_KEY, String(Date.now() + (lifetime - 60) * 1000));
  } catch {
    // The in-memory connection still works if browser storage is unavailable.
  }
}

function readDriveSession() {
  if (typeof window === 'undefined') return null;
  try {
    const token = window.sessionStorage.getItem(DRIVE_TOKEN_KEY);
    const expiresAt = Number(window.sessionStorage.getItem(DRIVE_EXPIRY_KEY));
    if (!token || !expiresAt || expiresAt <= Date.now()) {
      window.sessionStorage.removeItem(DRIVE_TOKEN_KEY);
      window.sessionStorage.removeItem(DRIVE_EXPIRY_KEY);
      return null;
    }
    return token;
  } catch {
    return null;
  }
}

function loadGoogleIdentity() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (!googleLoader) {
    googleLoader = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = resolve;
      script.onerror = () => reject(new Error('Could not load Google Identity Services.'));
      document.head.appendChild(script);
    });
  }
  return googleLoader;
}

async function apiRequest(path, body) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store'
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'The request failed. Please try again.');
  return data;
}

export default function Integrations() {
  const [googleToken, setGoogleToken] = useState('');
  const [driveMessage, setDriveMessage] = useState('Not connected. Drive API calls happen directly from your browser.');
  const [storeUrl, setStoreUrl] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [connection, setConnection] = useState(null);
  const [orders, setOrders] = useState([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const unlocked = useRef(null);

  useEffect(() => {
    const storedToken = readDriveSession();
    if (storedToken) {
      setGoogleToken(storedToken);
      setDriveMessage('Connected. Your private ShipmentFlow Drive folder is ready.');
    }
  }, []);

  async function connectDrive() {
    setBusy('drive'); setError(''); setMessage('');
    try {
      if (!process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID) throw new Error('Google Drive client ID is not configured in Vercel.');
      await loadGoogleIdentity();
      const session = await new Promise((resolve, reject) => {
        const client = window.google.accounts.oauth2.initTokenClient({
          client_id: process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID,
          scope: 'https://www.googleapis.com/auth/drive.file',
          callback: response => {
            if (response.error || !response.access_token) {
              reject(new Error('Google Drive authorization was cancelled.'));
              return;
            }
            resolve({ token: response.access_token, expiresIn: response.expires_in });
          },
          error_callback: () => reject(new Error('Google Drive authorization failed.'))
        });
        client.requestAccessToken();
      });
      await ensureDriveFolder(session.token);
      setGoogleToken(session.token);
      saveDriveSession(session.token, session.expiresIn);
      setDriveMessage('Connected. Your private ShipmentFlow Drive folder is ready.');
      setMessage('Google Drive connected. You can now save an encrypted Shopify connection.');
    } catch (driveError) {
      setError(driveError.message || 'Could not connect Google Drive.');
    } finally { setBusy(''); }
  }

  async function saveConnection(event) {
    event.preventDefault(); setBusy('save'); setError(''); setMessage('');
    try {
      if (!googleToken) throw new Error('Connect Google Drive first.');
      const hostname = normalizeShopifyStore(storeUrl);
      const token = accessToken.trim();
      if (token.length < 10) throw new Error('Enter a valid Shopify Admin API access token.');
      if (passphrase.length < 12) throw new Error('Use a security passphrase with at least 12 characters.');
      const test = await apiRequest('/api/shopify/test', { storeUrl: hostname, accessToken: token });
      const encrypted = await encryptConnection({ storeUrl: hostname, accessToken: token }, passphrase);
      await saveDriveJson(googleToken, encrypted);
      unlocked.current = null;
      setConnection({ storeUrl: hostname, shopName: test.shop?.name });
      setAccessToken(''); setPassphrase('');
      setMessage(`Encrypted connection saved to your Drive${test.shop?.name ? ` for ${test.shop.name}` : ''}.`);
    } catch (saveError) {
      setError(saveError.message || 'Could not save the Shopify connection.');
    } finally { setBusy(''); }
  }

  async function unlockSaved() {
    if (!googleToken) throw new Error('Connect Google Drive first.');
    if (!passphrase) throw new Error('Enter your security passphrase first.');
    const payload = await readDriveJson(googleToken);
    if (!payload) throw new Error('No saved Shopify connection was found in your Drive.');
    const decrypted = await decryptConnection(payload, passphrase);
    const hostname = normalizeShopifyStore(decrypted.storeUrl);
    unlocked.current = { storeUrl: hostname, accessToken: decrypted.accessToken };
    setConnection({ storeUrl: hostname });
    setStoreUrl(hostname);
    setPassphrase('');
    return unlocked.current;
  }

  async function loadConnection() {
    setBusy('load'); setError(''); setMessage('');
    try {
      await unlockSaved();
      setMessage('Connection unlocked for this tab. You can sync orders now.');
    } catch (loadError) {
      setError(loadError.message || 'Could not unlock the saved connection.');
    } finally { setBusy(''); }
  }

  async function syncOrders() {
    setBusy('sync'); setError(''); setMessage('');
    try {
      const current = unlocked.current || await unlockSaved();
      const data = await apiRequest('/api/shopify/sync', current);
      setOrders(data.orders);
      setMessage(`Synced ${data.orders.length} orders. Order data was not saved by ShipmentFlow.`);
    } catch (syncError) {
      setError(syncError.message || 'Could not sync Shopify orders.');
    } finally { setBusy(''); }
  }

  function clearTab() {
    unlocked.current = null; setConnection(null); setOrders([]);
    setAccessToken(''); setPassphrase(''); setMessage('Cleared this tab. The encrypted Drive file was not deleted.');
  }

  return <div className="sf-integrations">
    <section className="sf-panel">
      <div className="sf-panel-head"><div><h2>Google Drive</h2><p>Your app data stays in your own Drive folder.</p></div><button className="sf-button sf-button-secondary" type="button" onClick={connectDrive} disabled={Boolean(busy)}>{googleToken ? 'Reconnect Drive' : 'Connect Google Drive'}</button></div>
      <p className="sf-muted">{driveMessage}</p>
    </section>
    <section className="sf-panel">
      <h2>Shopify connection</h2>
      <p className="sf-notice">Shopify Admin API calls use a zero-storage Vercel route. The app does not save or log your token; the Drive copy is encrypted with your passphrase.</p>
      <form className="sf-form" onSubmit={saveConnection}>
        <label>Shopify store<input required value={storeUrl} onChange={event => setStoreUrl(event.target.value)} placeholder="your-store.myshopify.com" autoComplete="off" /></label>
        <label>Admin API access token<input required type="password" value={accessToken} onChange={event => setAccessToken(event.target.value)} autoComplete="off" placeholder="Paste your token" /></label>
        <label>Security passphrase<input required type="password" minLength={12} value={passphrase} onChange={event => setPassphrase(event.target.value)} autoComplete="new-password" placeholder="At least 12 characters" /></label>
        <p className="sf-muted">Remember this passphrase. It is required to decrypt the saved connection on another device.</p>
        <div className="sf-button-row"><button className="sf-button" type="submit" disabled={Boolean(busy)}>{busy === 'save' ? 'Saving…' : 'Encrypt & save to Drive'}</button><button className="sf-button sf-button-secondary" type="button" onClick={loadConnection} disabled={Boolean(busy)}>Load saved connection</button><button className="sf-button sf-button-secondary" type="button" onClick={syncOrders} disabled={Boolean(busy)}>Sync 10 orders</button><button className="sf-button sf-button-ghost" type="button" onClick={clearTab}>Clear this tab</button></div>
      </form>
      {connection && <p className="sf-success">Saved store: <strong>{connection.storeUrl}</strong>{connection.shopName ? ` · ${connection.shopName}` : ''}</p>}
      {message && <p className="sf-success" role="status">{message}</p>}
      {error && <p className="sf-error" role="alert">{error}</p>}
      {orders.length > 0 && <div className="sf-orders"><h3>Recent orders</h3><div className="sf-table-wrap"><table><thead><tr><th>Order</th><th>Created</th><th>Payment</th><th>Fulfillment</th><th>Total</th></tr></thead><tbody>{orders.map(order => <tr key={order.id}><td>{order.name || order.id}</td><td>{order.created_at ? new Date(order.created_at).toLocaleDateString() : '—'}</td><td>{order.financial_status || '—'}</td><td>{order.fulfillment_status || 'unfulfilled'}</td><td>{order.total_price} {order.currency}</td></tr>)}</tbody></table></div></div>}
    </section>
  </div>;
}

'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ensureDriveFolder, readDriveJson, saveDriveJson } from '@/lib/drive';
import { decryptConnection, encryptConnection } from '@/lib/crypto';
import { normalizeShopifyStore } from '@/lib/shopify';
import { readDriveSession, saveDriveSession } from '@/lib/drive-session';
import { clearUnlockedConnection, getUnlockedConnection, setUnlockedConnection } from '@/lib/browser-connection';

let googleLoader;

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

function DriveIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m8 3-5 9 4 7h10l4-7-5-9H8Z" /><path d="M3 12h18M8 3l4 9 4-9M8 19l4-7 4 7" /></svg>;
}

function ShopifyIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 8h12l1 13H5L6 8Z" /><path d="M9 9V6a3 3 0 0 1 6 0v3M9 13h6" /></svg>;
}

export default function Integrations({ email = '' }) {
  const router = useRouter();
  const [googleToken, setGoogleToken] = useState('');
  const [driveMessage, setDriveMessage] = useState('Not connected. Drive API calls happen directly from your browser.');
  const [hasSavedConnection, setHasSavedConnection] = useState(false);
  const [storeUrl, setStoreUrl] = useState('');
  const [apiVersion, setApiVersion] = useState('2026-10');
  const [accessToken, setAccessToken] = useState('');
  const [postexToken, setPostexToken] = useState('');
  const [rocketClientId, setRocketClientId] = useState('');
  const [rocketToken, setRocketToken] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [showAccessToken, setShowAccessToken] = useState(false);
  const [showPostexToken, setShowPostexToken] = useState(false);
  const [showRocketToken, setShowRocketToken] = useState(false);
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [connection, setConnection] = useState(null);
  const [orders, setOrders] = useState([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const unlocked = useRef(null);
  const accountEmail = String(email || '').trim().toLowerCase();

  useEffect(() => {
    let active = true;
    // A Settings tab can be reused after an account switch. Never retain the
    // previous account's decrypted connection or Drive token in this component.
    const existing = getUnlockedConnection();
    if (!existing || existing.ownerEmail !== accountEmail) {
      clearUnlockedConnection();
      unlocked.current = null;
    } else {
      unlocked.current = existing;
    }
    window.__shipmentflowDriveToken = '';
    setGoogleToken('');
    setConnection(null);
    setOrders([]);
    setHasSavedConnection(false);
    setStoreUrl('');
    setApiVersion('2026-10');
    if (existing?.ownerEmail === accountEmail) setApiVersion(existing.apiVersion || '2026-10');
    setAccessToken('');
    setPostexToken('');
    setRocketClientId('');
    setRocketToken('');
    setPassphrase('');

    async function detectSavedConnection(token) {
      try {
        const saved = await readDriveJson(token);
        if (active) setHasSavedConnection(Boolean(saved));
      } catch {
        // A missing or unreadable file should not hide the Drive connection state.
      }
    }

    async function restoreDrive() {
      const storedToken = readDriveSession(accountEmail);
      if (storedToken) {
        if (active) {
          setGoogleToken(storedToken);
          window.__shipmentflowDriveToken = storedToken;
          setDriveMessage('Connected. Your private ShipmentFlow Drive folder is ready.');
        }
        await detectSavedConnection(storedToken);
        return;
      }

      try {
        const response = await fetch('/api/auth/google-drive-session', { cache: 'no-store' });
        if (!response.ok) {
          if (active) setDriveMessage('Drive authorization is needed. Use Connect Drive.');
          return;
        }
        const data = await response.json();
        if (!data.token || !active) {
          if (active) setDriveMessage('Drive authorization is needed. Use Connect Drive.');
          return;
        }
        await ensureDriveFolder(data.token);
        if (!active) return;
        setGoogleToken(data.token);
        window.__shipmentflowDriveToken = data.token;
        saveDriveSession(data.token, data.expiresIn, accountEmail);
        setDriveMessage('Connected. Your private ShipmentFlow Drive folder is ready.');
        await detectSavedConnection(data.token);
      } catch {
        if (active) setDriveMessage('Drive authorization is needed. Use Connect Drive.');
      }
    }

    restoreDrive();
    return () => { active = false; };
  }, [accountEmail]);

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
      // A newly authorized Drive can contain a different connection. Require
      // an explicit unlock instead of reusing credentials from the old Drive.
      unlocked.current = null;
      clearUnlockedConnection();
      setConnection(null);
      setOrders([]);
      setGoogleToken(session.token);
      window.__shipmentflowDriveToken = session.token;
      saveDriveSession(session.token, session.expiresIn, accountEmail);
      setDriveMessage('Connected. Your private ShipmentFlow Drive folder is ready.');
      setMessage('Google Drive connected. You can now save an encrypted Shopify connection.');
      try {
        const saved = await readDriveJson(session.token);
        setHasSavedConnection(Boolean(saved));
        if (saved) {
          router.push('/dashboard');
          router.refresh();
        }
      } catch {
        // The folder is connected even if an old connection file cannot be read.
      }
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
      const selectedVersion = apiVersion.trim();
      if (!/^\d{4}-\d{2}$/.test(selectedVersion)) throw new Error('Use a Shopify API version in YYYY-MM format.');
      const globalConnection = getUnlockedConnection();
      if (globalConnection && globalConnection.ownerEmail !== accountEmail) clearUnlockedConnection();
      const existing = unlocked.current?.ownerEmail === accountEmail
        ? unlocked.current
        : getUnlockedConnection()?.ownerEmail === accountEmail ? getUnlockedConnection() : null;
      unlocked.current = existing;
      const test = await apiRequest('/api/shopify/test', { storeUrl: hostname, accessToken: token, apiVersion: selectedVersion });
      const connectionToSave = {
        storeUrl: hostname,
        accessToken: token,
        postexToken: postexToken.trim() || existing?.postexToken || '',
        rocketClientId: rocketClientId.trim() || existing?.rocketClientId || '',
        rocketToken: rocketToken.trim() || existing?.rocketToken || '',
        apiVersion: selectedVersion
      };
      const encrypted = await encryptConnection(connectionToSave, passphrase);
      await saveDriveJson(googleToken, encrypted);
      // Keep unlocked credentials in memory only so sync works immediately after saving.
      unlocked.current = connectionToSave;
      setUnlockedConnection(connectionToSave, accountEmail);
      setHasSavedConnection(true);
      setConnection({ storeUrl: hostname, shopName: test.shop?.name });
      setAccessToken(''); setPostexToken(''); setRocketClientId(''); setRocketToken(''); setPassphrase('');
      setMessage(`Encrypted connection saved to your Drive${test.shop?.name ? ` for ${test.shop.name}` : ''}.`);
      router.push('/dashboard');
      router.refresh();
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
    unlocked.current = {
      storeUrl: hostname,
      accessToken: decrypted.accessToken,
      postexToken: decrypted.postexToken || '',
      rocketClientId: decrypted.rocketClientId || '',
      rocketToken: decrypted.rocketToken || '',
      apiVersion: /^\d{4}-\d{2}$/.test(String(decrypted.apiVersion || '')) ? decrypted.apiVersion : '2026-10'
    };
    setApiVersion(unlocked.current.apiVersion);
    setUnlockedConnection(unlocked.current, accountEmail);
    setConnection({ storeUrl: hostname });
    setStoreUrl(hostname);
    setPostexToken(decrypted.postexToken || '');
    setRocketClientId(decrypted.rocketClientId || '');
    setRocketToken(decrypted.rocketToken || '');
    setHasSavedConnection(true);
    setPassphrase('');
    return unlocked.current;
  }

  async function loadConnection() {
    setBusy('load'); setError(''); setMessage('');
    try {
      await unlockSaved();
      setMessage('Connection unlocked for this tab. You can sync orders now.');
      router.push('/dashboard');
      router.refresh();
    } catch (loadError) {
      setError(loadError?.message || 'Could not unlock the saved connection. Check the passphrase and try again.');
    } finally { setBusy(''); }
  }

  async function syncOrders() {
    setBusy('sync'); setError(''); setMessage('');
    try {
      const globalConnection = getUnlockedConnection();
      if (globalConnection && globalConnection.ownerEmail !== accountEmail) {
        clearUnlockedConnection();
        unlocked.current = null;
      }
      let current = unlocked.current?.ownerEmail === accountEmail
        ? unlocked.current
        : getUnlockedConnection()?.ownerEmail === accountEmail ? getUnlockedConnection() : null;
      unlocked.current = current;
      if (!current) current = await unlockSaved();
      const data = await apiRequest('/api/shopify/sync', current);
      setOrders(data.orders);
      setMessage(`Synced ${data.orders.length} orders. Order data was not saved by ShipmentFlow.`);
    } catch (syncError) {
      setError(syncError?.message || 'Could not sync Shopify orders. Unlock the saved connection and try again.');
    } finally { setBusy(''); }
  }

  function clearTab() {
    unlocked.current = null; clearUnlockedConnection(); setConnection(null); setOrders([]);
    setStoreUrl(''); setApiVersion('2026-10');
    setAccessToken(''); setPostexToken(''); setRocketClientId(''); setRocketToken(''); setPassphrase(''); setMessage('Cleared this tab. The encrypted Drive file was not deleted.');
  }

  return <div className="mw-settings-list">
    <section className="mw-settings-section" aria-labelledby="drive-settings-title">
      <div className="mw-settings-head">
        <span className="mw-settings-icon"><DriveIcon /></span>
        <div><h2 id="drive-settings-title">Google Drive</h2><p>Your app data stays in your own Drive folder.</p></div>
        <span className={`mw-status-badge ${googleToken ? 'connected' : ''}`}>{googleToken ? 'Connected' : 'Not connected'}</span>
      </div>
      <div className="mw-settings-body">
        <p className="mw-muted">{driveMessage}</p>
        <div className="mw-button-row"><button className="mw-button mw-button-primary" type="button" onClick={connectDrive} disabled={Boolean(busy)}>{busy === 'drive' ? 'Connecting…' : googleToken ? 'Reconnect Drive' : 'Connect Google Drive'}</button></div>
        <p className="mw-fine-print">Google sign-in also requests Drive access. Your Google password and OAuth client secret are never entered here.</p>
      </div>
    </section>

    <section className="mw-settings-section" aria-labelledby="shopify-settings-title">
      <div className="mw-settings-head">
        <span className="mw-settings-icon mw-settings-icon-shopify"><ShopifyIcon /></span>
        <div><h2 id="shopify-settings-title">Shopify store</h2><p>Add your own store and Admin API access token.</p></div>
        <span className={`mw-status-badge ${connection ? 'connected' : hasSavedConnection ? 'saved' : ''}`}>{connection ? 'Connected' : hasSavedConnection ? 'Saved in Drive' : 'Not connected'}</span>
      </div>
      <div className="mw-settings-body">
        <p className="mw-muted">Connect using your own Shopify custom app. The token is tested before it is encrypted and saved to your Drive.</p>
        <form className="mw-form" onSubmit={saveConnection}>
          <label>Shopify store<input name="shopifyStore" required value={storeUrl} onChange={event => setStoreUrl(event.target.value)} placeholder="your-store.myshopify.com" autoComplete="off" /></label>
          <label>Shopify API version<input name="shopifyApiVersion" required value={apiVersion} onChange={event => setApiVersion(event.target.value)} placeholder="2026-10" pattern="\d{4}-\d{2}" maxLength={7} autoComplete="off" /></label>
          <label>Admin API access token
            <div className="mw-password-field"><input name="shopifyToken" required type={showAccessToken ? 'text' : 'password'} value={accessToken} onChange={event => setAccessToken(event.target.value)} autoComplete="off" placeholder="Paste your Admin API access token" /><button className="mw-password-toggle" type="button" onClick={() => setShowAccessToken(value => !value)} aria-label={showAccessToken ? 'Hide Shopify token' : 'Show Shopify token'}>{showAccessToken ? 'Hide' : 'Show'}</button></div>
          </label>
          <details className="mw-help" open={Boolean(postexToken || rocketClientId || rocketToken)}>
            <summary>Courier API credentials (PostEx required for live tracking; Rocket optional)</summary>
            <div className="mw-form">
              <label>PostEx API token
                <div className="mw-password-field"><input name="postexToken" type={showPostexToken ? 'text' : 'password'} value={postexToken} onChange={event => setPostexToken(event.target.value)} autoComplete="off" placeholder="Paste your PostEx integration token" /><button className="mw-password-toggle" type="button" onClick={() => setShowPostexToken(value => !value)} aria-label={showPostexToken ? 'Hide PostEx token' : 'Show PostEx token'}>{showPostexToken ? 'Hide' : 'Show'}</button></div>
              </label>
              <label>Rocket client ID <input name="rocketClientId" value={rocketClientId} onChange={event => setRocketClientId(event.target.value)} autoComplete="off" placeholder="Optional Rocket client ID" /></label>
              <label>Rocket API token
                <div className="mw-password-field"><input name="rocketToken" type={showRocketToken ? 'text' : 'password'} value={rocketToken} onChange={event => setRocketToken(event.target.value)} autoComplete="off" placeholder="Optional Rocket API token" /><button className="mw-password-toggle" type="button" onClick={() => setShowRocketToken(value => !value)} aria-label={showRocketToken ? 'Hide Rocket token' : 'Show Rocket token'}>{showRocketToken ? 'Hide' : 'Show'}</button></div>
              </label>
              <p className="mw-fine-print">Ye bhi usi security passphrase se encrypted hokar sirf aapke Drive mein save honge.</p>
            </div>
          </details>
          <label>Security passphrase
            <div className="mw-password-field"><input name="connectionPassphrase" required type={showPassphrase ? 'text' : 'password'} minLength={12} value={passphrase} onChange={event => setPassphrase(event.target.value)} autoComplete="off" placeholder="At least 12 characters" /><button className="mw-password-toggle" type="button" onClick={() => setShowPassphrase(value => !value)} aria-label={showPassphrase ? 'Hide security passphrase' : 'Show security passphrase'}>{showPassphrase ? 'Hide' : 'Show'}</button></div>
          </label>
          <p className="mw-fine-print">{hasSavedConnection ? 'Saved connection found. Enter the exact passphrase used when saving it. If you forgot it, paste a new Admin API token and choose a new passphrase to replace the saved connection.' : 'Remember this passphrase. It is required to decrypt the saved connection on another device. Do not paste a Shopify client secret here.'}</p>
          <div className="mw-button-row"><button className="mw-button mw-button-primary" type="submit" disabled={Boolean(busy)}>{busy === 'save' ? 'Saving…' : 'Encrypt & save to Drive'}</button><button className="mw-button mw-button-secondary" type="button" onClick={loadConnection} disabled={Boolean(busy)}>Unlock saved connection</button><button className="mw-button mw-button-secondary" type="button" onClick={syncOrders} disabled={Boolean(busy)}>Sync 10 orders</button><button className="mw-button mw-button-ghost" type="button" onClick={clearTab}>Clear this tab</button></div>
        </form>
        <details className="mw-help"><summary>Where do I find the Admin API token?</summary><ol><li>Open your Shopify admin and create a custom app under <b>Apps and sales channels → Develop apps</b>.</li><li>Allow the order read permissions needed by ShipmentFlow, install the app, and copy its <b>Admin API access token</b>.</li><li>Paste the store domain and token above. Your token is never written to the repository or a central database.</li></ol></details>
        {connection && <p className="mw-success">Saved store: <strong>{connection.storeUrl}</strong>{connection.shopName ? ` · ${connection.shopName}` : ''}</p>}
        {message && <p className="mw-success" role="status">{message}</p>}
        {error && <p className="mw-error" role="alert">{error}</p>}
        {orders.length > 0 && <div className="mw-orders"><h3>Recent orders</h3><div className="mw-table-wrap"><table><thead><tr><th>Order</th><th>Created</th><th>Payment</th><th>Fulfillment</th><th>Total</th></tr></thead><tbody>{orders.map(order => <tr key={order.id}><td>{order.name || order.id}</td><td>{order.created_at ? new Date(order.created_at).toLocaleDateString() : '—'}</td><td>{order.financial_status || '—'}</td><td>{order.fulfillment_status || 'unfulfilled'}</td><td>{order.total_price} {order.currency}</td></tr>)}</tbody></table></div></div>}
      </div>
    </section>
  </div>;
}

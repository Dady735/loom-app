'use client';

// Settings — Shopify section (frontend form).
// Lets the signed-in user add their Shopify API values in the browser:
//   SHOPIFY_API_URL, SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET, SHOPIFY_OAUTH_URL
// API/OAuth URLs auto-fill from the store domain + API version and stay editable.
// The secret is encrypted with the user's security passphrase (PBKDF2/AES-GCM)
// and saved ONLY in the user's own Drive (shopify-connection.json) — never in
// plain text, localStorage, or a central database. This is the same encrypted
// connection file the held Phase 2 sync code uses.

import { useEffect, useMemo, useState } from 'react';
import { loadDriveJsonFile, saveDriveJsonFile } from '@/lib/drive';
import { decryptConnection, encryptConnection } from '@/lib/crypto';
import { normalizeShopifyStore } from '@/lib/shopify';
import { readDriveSession } from '@/lib/drive-session';
import {
  clearUnlockedConnection,
  getUnlockedConnection,
  setUnlockedConnection
} from '@/lib/browser-connection';
import { CONNECTION_FILE_NAME } from '@/lib/features';

const DEFAULT_API_VERSION = '2025-01';
const VERSION_PATTERN = /^\d{4}-\d{2}$/;

function deriveApiUrl(store, version) {
  if (!store || !VERSION_PATTERN.test(version || '')) return '';
  return `https://${store}/admin/api/${version}`;
}

function deriveOauthUrl(store) {
  if (!store) return '';
  return `https://${store}/admin/oauth/access_token`;
}

function isHttpsUrl(value) {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

function ShopifyBagIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 8h12l1 13H5L6 8Z" /><path d="M9 9V6a3 3 0 0 1 6 0v3M9 13h6" />
    </svg>
  );
}

export default function ShopifySettings({ email = '', driveConnected = false }) {
  const accountEmail = String(email || '').trim().toLowerCase();

  const [storeInput, setStoreInput] = useState('');
  const [apiVersion, setApiVersion] = useState(DEFAULT_API_VERSION);
  const [apiUrl, setApiUrl] = useState('');
  const [oauthUrl, setOauthUrl] = useState('');
  const [autoApiUrl, setAutoApiUrl] = useState(true);
  const [autoOauthUrl, setAutoOauthUrl] = useState(true);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [showPassphrase, setShowPassphrase] = useState(false);

  const [savedInDrive, setSavedInDrive] = useState(false);
  const [loadedInTab, setLoadedInTab] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const derivedStore = useMemo(() => {
    try {
      return storeInput.trim() ? normalizeShopifyStore(storeInput) : '';
    } catch {
      return '';
    }
  }, [storeInput]);

  useEffect(() => {
    if (autoApiUrl) setApiUrl(deriveApiUrl(derivedStore, apiVersion));
  }, [autoApiUrl, derivedStore, apiVersion]);

  useEffect(() => {
    if (autoOauthUrl) setOauthUrl(deriveOauthUrl(derivedStore));
  }, [autoOauthUrl, derivedStore]);

  function driveToken() {
    const stored = readDriveSession(accountEmail);
    if (stored) return stored;
    return typeof window !== 'undefined' ? (window.__shipmentflowDriveToken || '') : '';
  }

  function unlockedForAccount() {
    const unlocked = getUnlockedConnection();
    return unlocked && unlocked.ownerEmail === accountEmail ? unlocked : null;
  }

  function applySettingsData(data) {
    if (!data || typeof data !== 'object') return;
    if (data.storeUrl) setStoreInput(data.storeUrl);
    if (VERSION_PATTERN.test(String(data.apiVersion || ''))) setApiVersion(String(data.apiVersion));

    const savedApiUrl = data.SHOPIFY_API_URL || data.shopifyApiUrl || '';
    const savedOauthUrl = data.SHOPIFY_OAUTH_URL || data.shopifyOauthUrl || '';
    if (savedApiUrl) { setApiUrl(savedApiUrl); setAutoApiUrl(false); }
    if (savedOauthUrl) { setOauthUrl(savedOauthUrl); setAutoOauthUrl(false); }

    setClientId(data.SHOPIFY_CLIENT_ID || data.shopifyClientId || '');
    setClientSecret(data.SHOPIFY_CLIENT_SECRET || data.shopifyClientSecret || '');
  }

  useEffect(() => {
    if (!driveConnected) return;
    let active = true;
    async function checkSaved() {
      const token = driveToken();
      if (token) {
        try {
          const loaded = await loadDriveJsonFile(token, CONNECTION_FILE_NAME);
          if (active && loaded.value) setSavedInDrive(true);
        } catch {
          // Presence check only — saving/loading below reports real errors.
        }
      }
      const unlocked = unlockedForAccount();
      if (active && unlocked) {
        applySettingsData(unlocked);
        setLoadedInTab(true);
        setSavedInDrive(true);
      }
    }
    checkSaved();
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [driveConnected, accountEmail]);

  function validateHttpsField(value, label) {
    if (!isHttpsUrl(value)) throw new Error(`${label} must be a valid https:// URL.`);
    return value.replace(/\/+$/, '');
  }

  async function saveSettings(event) {
    event.preventDefault();
    setBusy('save'); setError(''); setMessage('');
    try {
      const token = driveToken();
      if (!driveConnected || !token) throw new Error('Connect Google Drive first (section above), then save these settings.');

      const hostname = normalizeShopifyStore(storeInput);
      const version = apiVersion.trim();
      if (!VERSION_PATTERN.test(version)) throw new Error('API version must be in YYYY-MM format, for example 2025-01.');

      const finalApiUrl = validateHttpsField(apiUrl.trim(), 'SHOPIFY_API_URL');
      const finalOauthUrl = validateHttpsField(oauthUrl.trim(), 'SHOPIFY_OAUTH_URL');

      const finalClientId = clientId.trim();
      if (!finalClientId || /\s/.test(finalClientId)) throw new Error('Enter your SHOPIFY_CLIENT_ID (no spaces).');

      const finalClientSecret = clientSecret.trim();
      if (!finalClientSecret || /\s/.test(finalClientSecret)) throw new Error('Enter your SHOPIFY_CLIENT_SECRET (no spaces).');
      if (finalClientSecret.length < 8) throw new Error('SHOPIFY_CLIENT_SECRET looks too short. Paste the full secret from your Shopify app.');

      const existing = unlockedForAccount();
      const plain = {
        storeUrl: hostname,
        apiVersion: version,
        SHOPIFY_API_URL: finalApiUrl,
        SHOPIFY_CLIENT_ID: finalClientId,
        SHOPIFY_CLIENT_SECRET: finalClientSecret,
        SHOPIFY_OAUTH_URL: finalOauthUrl,
        shopifyApiUrl: finalApiUrl,
        shopifyClientId: finalClientId,
        shopifyClientSecret: finalClientSecret,
        shopifyOauthUrl: finalOauthUrl,
        // Preserved from the held Phase 2 connection when already unlocked.
        accessToken: existing?.accessToken || '',
        postexToken: existing?.postexToken || '',
        rocketClientId: existing?.rocketClientId || '',
        rocketToken: existing?.rocketToken || ''
      };

      const encrypted = await encryptConnection(plain, passphrase);
      await saveDriveJsonFile(token, CONNECTION_FILE_NAME, encrypted);

      setUnlockedConnection(plain, accountEmail);
      setSavedInDrive(true);
      setLoadedInTab(true);
      setClientSecret('');
      setPassphrase('');
      setMessage('Shopify settings saved encrypted in your Drive (shopify-connection.json). The secret was cleared from this screen.');
    } catch (saveError) {
      setError(saveError.message || 'Shopify settings could not be saved.');
    } finally {
      setBusy('');
    }
  }

  async function loadSettings() {
    setBusy('load'); setError(''); setMessage('');
    try {
      const token = driveToken();
      if (!driveConnected || !token) throw new Error('Connect Google Drive first (section above), then load the saved settings.');
      if (!passphrase) throw new Error('Enter your security passphrase first.');

      const loaded = await loadDriveJsonFile(token, CONNECTION_FILE_NAME);
      if (!loaded.value) throw new Error('No saved Shopify settings found in your Drive yet. Add the values above and save first.');

      const decrypted = await decryptConnection(loaded.value, passphrase);
      applySettingsData(decrypted);
      setUnlockedConnection(decrypted, accountEmail);
      setSavedInDrive(true);
      setLoadedInTab(true);
      setPassphrase('');
      setMessage('Saved Shopify settings loaded from your Drive for this tab.');
    } catch (loadError) {
      setError(loadError.message || 'Saved Shopify settings could not be loaded.');
    } finally {
      setBusy('');
    }
  }

  function clearTab() {
    clearUnlockedConnection();
    setStoreInput('');
    setApiVersion(DEFAULT_API_VERSION);
    setApiUrl('');
    setOauthUrl('');
    setAutoApiUrl(true);
    setAutoOauthUrl(true);
    setClientId('');
    setClientSecret('');
    setPassphrase('');
    setLoadedInTab(false);
    setError('');
    setMessage('Cleared this tab. The encrypted file in your Drive was not deleted.');
  }

  const badge = loadedInTab
    ? <span className="mw-status-badge connected">Saved in Drive</span>
    : savedInDrive
      ? <span className="mw-status-badge saved">Saved in Drive</span>
      : <span className="mw-status-badge">Not saved</span>;

  return (
    <section className="p1-card p1-card-wide" id="shopify-settings" aria-labelledby="p1-shopify-settings-title">
      <div className="p1-card-head">
        <span className="mw-settings-icon mw-settings-icon-shopify"><ShopifyBagIcon /></span>
        <div>
          <h2 id="p1-shopify-settings-title">Settings — Shopify</h2>
          <p>Add your Shopify API URL, Client ID, Client Secret and OAuth URL here. URLs auto-fill from your store, and the secret is saved encrypted in your Drive only.</p>
        </div>
        {badge}
      </div>

      {!driveConnected && (
        <p className="mw-notice" role="status">Connect Google Drive in the section above first — these settings are saved encrypted in your own Drive.</p>
      )}

      <form className="mw-form p1-form" onSubmit={saveSettings}>
        <div className="p1-settings-fields">
          <label>
            Shopify store domain
            <input
              name="storeUrl"
              value={storeInput}
              onChange={event => setStoreInput(event.target.value)}
              placeholder="example.myshopify.com"
              autoComplete="off"
              inputMode="url"
            />
            <span className="p1-field-hint">Your *.myshopify.com store. API &amp; OAuth URLs below auto-fill from this.</span>
          </label>
          <label>
            API version
            <input
              name="apiVersion"
              value={apiVersion}
              onChange={event => setApiVersion(event.target.value)}
              placeholder="2025-01"
              pattern="\d{4}-\d{2}"
              maxLength={7}
              autoComplete="off"
            />
            <span className="p1-field-hint">Used to build SHOPIFY_API_URL, e.g. 2025-01.</span>
          </label>
          <label>
            SHOPIFY_API_URL
            <input
              name="SHOPIFY_API_URL"
              value={apiUrl}
              onChange={event => { setApiUrl(event.target.value); setAutoApiUrl(false); }}
              placeholder="https://example.myshopify.com/admin/api/2025-01"
              autoComplete="off"
              inputMode="url"
            />
            <span className="p1-field-hint">
              {autoApiUrl ? 'Auto-filled from store + version. Type here to override.' : 'Manually edited.'}
              {!autoApiUrl && <> <button className="p1-link-button" type="button" onClick={() => setAutoApiUrl(true)}>Reset to auto</button></>}
            </span>
          </label>
          <label>
            SHOPIFY_OAUTH_URL
            <input
              name="SHOPIFY_OAUTH_URL"
              value={oauthUrl}
              onChange={event => { setOauthUrl(event.target.value); setAutoOauthUrl(false); }}
              placeholder="https://example.myshopify.com/admin/oauth/access_token"
              autoComplete="off"
              inputMode="url"
            />
            <span className="p1-field-hint">
              {autoOauthUrl ? 'Auto-filled from store. Type here to override.' : 'Manually edited.'}
              {!autoOauthUrl && <> <button className="p1-link-button" type="button" onClick={() => setAutoOauthUrl(true)}>Reset to auto</button></>}
            </span>
          </label>
          <label>
            SHOPIFY_CLIENT_ID
            <input
              name="SHOPIFY_CLIENT_ID"
              value={clientId}
              onChange={event => setClientId(event.target.value)}
              placeholder="Paste your Shopify Client ID"
              autoComplete="off"
            />
          </label>
          <label>
            SHOPIFY_CLIENT_SECRET
            <div className="mw-password-field">
              <input
                name="SHOPIFY_CLIENT_SECRET"
                type={showSecret ? 'text' : 'password'}
                value={clientSecret}
                onChange={event => setClientSecret(event.target.value)}
                placeholder="Paste your Shopify Client Secret"
                autoComplete="off"
              />
              <button className="mw-password-toggle" type="button" onClick={() => setShowSecret(value => !value)} aria-label={showSecret ? 'Hide client secret' : 'Show client secret'}>
                {showSecret ? 'Hide' : 'Show'}
              </button>
            </div>
            <span className="p1-field-hint">Encrypted before saving — never stored in plain text.</span>
          </label>
        </div>

        <label>
          Security passphrase
          <div className="mw-password-field">
            <input
              name="shopifyPassphrase"
              type={showPassphrase ? 'text' : 'password'}
              value={passphrase}
              onChange={event => setPassphrase(event.target.value)}
              placeholder="At least 12 characters — needed to save and to load later"
              autoComplete="off"
              minLength={12}
            />
            <button className="mw-password-toggle" type="button" onClick={() => setShowPassphrase(value => !value)} aria-label={showPassphrase ? 'Hide passphrase' : 'Show passphrase'}>
              {showPassphrase ? 'Hide' : 'Show'}
            </button>
          </div>
        </label>

        {error && <p className="mw-error" role="alert">{error}</p>}
        {message && <p className="mw-success" role="status">{message}</p>}

        <p className="mw-fine-print">
          Saved only in your Drive as {CONNECTION_FILE_NAME}, encrypted with this passphrase (PBKDF2 + AES-GCM).
          The client secret is never written to localStorage, a central database, or Vercel environment variables from here.
          Remember the passphrase — you will need the exact same one to load these settings on another device.
        </p>

        <div className="mw-button-row">
          <button className="mw-button mw-button-primary" type="submit" disabled={Boolean(busy) || !driveConnected}>
            {busy === 'save' ? 'Saving encrypted…' : 'Save encrypted to Drive'}
          </button>
          <button className="mw-button mw-button-secondary" type="button" onClick={loadSettings} disabled={Boolean(busy) || !driveConnected}>
            {busy === 'load' ? 'Loading…' : 'Load saved settings'}
          </button>
          <button className="mw-button mw-button-ghost" type="button" onClick={clearTab} disabled={Boolean(busy)}>Clear this tab</button>
        </div>
      </form>
    </section>
  );
}

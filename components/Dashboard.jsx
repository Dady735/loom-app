// HELD (Phase 2): legacy operations dashboard frame.
// Not routed in Phase 1 — app/dashboard/page.jsx renders DriveWorkspace.
// Kept intact so Phase 2 can re-enable it (see lib/features.js).
'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ensureDriveFolder, readDriveJson } from '@/lib/drive';
import { decryptConnection } from '@/lib/crypto';
import { normalizeShopifyStore } from '@/lib/shopify';
import { readDriveSession, saveDriveSession } from '@/lib/drive-session';
import { clearUnlockedConnection, getUnlockedConnection, setUnlockedConnection } from '@/lib/browser-connection';

export default function Dashboard({ email }) {
  const [ready, setReady] = useState(false);
  const [driveToken, setDriveToken] = useState('');
  const [savedConnection, setSavedConnection] = useState(false);
  const [needsUnlock, setNeedsUnlock] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const iframeRef = useRef(null);
  const accountEmail = String(email || '').trim().toLowerCase();

  useEffect(() => {
    let active = true;
    const existing = getUnlockedConnection();
    if (existing && existing.ownerEmail !== accountEmail) clearUnlockedConnection();
    // Hide the previous account's frame immediately while the new account's
    // Drive session is being resolved.
    setReady(false);
    setDriveToken('');
    setSavedConnection(false);
    setNeedsUnlock(false);
    setPassphrase('');
    setBusy(false);
    setNotice('');
    if (typeof window !== 'undefined') window.__shipmentflowDriveToken = '';
    async function bootstrap() {
      setError('');
      let token = readDriveSession(accountEmail);
      if (!token) {
        try {
          const response = await fetch('/api/auth/google-drive-session', { cache: 'no-store' });
          if (response.ok) {
            const data = await response.json();
            if (data.token) {
              token = data.token;
              saveDriveSession(token, data.expiresIn, accountEmail);
            }
          }
        } catch {
          // The dashboard remains visible; Settings can reconnect Drive.
        }
      }
      if (!active) return;
      if (token) {
        if (typeof window !== 'undefined') window.__shipmentflowDriveToken = token;
        setDriveToken(token);
        try {
          await ensureDriveFolder(token);
          const saved = await readDriveJson(token);
          if (!active) return;
          setSavedConnection(Boolean(saved));
          const hasUnlockedConnection = Boolean(getUnlockedConnection());
          if (saved && !hasUnlockedConnection) {
            setNeedsUnlock(true);
            setNotice('Saved connection found. Unlock it with your security passphrase.');
          } else {
            setNeedsUnlock(false);
            setNotice(saved ? '' : 'Connect Drive and Shopify in Settings to load your live orders.');
          }
        } catch (driveError) {
          if (!active) return;
          setSavedConnection(true);
          setNeedsUnlock(true);
          setError(driveError.message || 'Your Drive connection could not be read. Reconnect Drive in Settings.');
        }
      } else {
        // A missing/expired Drive session must not reuse the previous
        // account's token or decrypted connection in the legacy iframe.
        clearUnlockedConnection();
        if (typeof window !== 'undefined') window.__shipmentflowDriveToken = '';
        setDriveToken('');
        setSavedConnection(false);
        setNeedsUnlock(false);
        setNotice('Connect Google Drive in Settings to enable your private dashboard data.');
      }
      if (active) setReady(true);
    }
    bootstrap();
    return () => { active = false; };
  }, [accountEmail]);

  useEffect(() => {
    const frame = iframeRef.current;
    if (!frame || !ready || needsUnlock) return;
    const deliver = () => {
      try {
        const unlocked = getUnlockedConnection();
        if (unlocked && unlocked.ownerEmail !== accountEmail) clearUnlockedConnection();
        frame.contentWindow.__shipmentflowUnlockedConnection = getUnlockedConnection();
        frame.contentWindow.__shipmentflowDriveToken = driveToken || window.__shipmentflowDriveToken || '';
        frame.contentWindow.__shipmentflowAccountEmail = accountEmail;
      } catch {
        // The legacy client also reads the same-origin parent/session values.
      }
    };
    frame.addEventListener('load', deliver);
    deliver();
    return () => frame.removeEventListener('load', deliver);
  }, [ready, needsUnlock, driveToken, accountEmail]);

  async function unlock(event) {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      if (!driveToken) throw new Error('Connect Google Drive first.');
      const saved = await readDriveJson(driveToken);
      if (!saved) throw new Error('No saved connection was found in your Drive.');
      const decrypted = await decryptConnection(saved, passphrase);
      const connection = {
        ...decrypted,
        storeUrl: normalizeShopifyStore(decrypted.storeUrl),
        postexToken: decrypted.postexToken || '',
        rocketClientId: decrypted.rocketClientId || '',
        rocketToken: decrypted.rocketToken || ''
      };
      setUnlockedConnection(connection, accountEmail);
      setPassphrase('');
      setNeedsUnlock(false);
      setNotice('');
    } catch (unlockError) {
      setError(unlockError.message || 'Could not unlock the saved connection.');
    } finally { setBusy(false); }
  }

  if (!ready) {
    return <main className="legacy-gate"><div className="legacy-gate-card"><p className="legacy-gate-eyebrow">SHIPMENTFLOW</p><h1>Opening your operations dashboard…</h1><p>Loading your private workspace.</p></div></main>;
  }

  if (needsUnlock) {
    return <main className="legacy-gate"><div className="legacy-gate-card">
      <p className="legacy-gate-eyebrow">PRIVATE CONNECTION</p>
      <h1>Unlock your dashboard</h1>
      <p>Enter the security passphrase used when you saved your Shopify and courier credentials in your Drive.</p>
      <form className="legacy-gate-form" onSubmit={unlock}>
        <label>Security passphrase<input type="password" required minLength={12} value={passphrase} onChange={event => setPassphrase(event.target.value)} autoComplete="current-password" placeholder="At least 12 characters" /></label>
        {error && <p className="legacy-gate-error" role="alert">{error}</p>}
        <button className="legacy-gate-button" type="submit" disabled={busy}>{busy ? 'Unlocking…' : 'Unlock & open dashboard'}</button>
      </form>
      <div className="legacy-gate-links"><Link href="/dashboard/settings">Open connection settings</Link><span>·</span><span>{email || 'Your private workspace'}</span></div>
    </div></main>;
  }

  return <div className="legacy-dashboard-shell">
    {notice && <div className="legacy-connection-notice"><span>{notice}</span><Link href="/dashboard/settings" target="_top">Open Settings →</Link><button type="button" aria-label="Dismiss connection notice" onClick={() => setNotice('')}>×</button></div>}
    <iframe
      ref={iframeRef}
      className="legacy-dashboard-frame"
      src="/legacy-dashboard.html"
      title="ShipmentFlow operations dashboard"
      referrerPolicy="no-referrer"
      allow="clipboard-read; clipboard-write"
    />
  </div>;
}

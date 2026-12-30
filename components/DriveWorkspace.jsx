'use client';

// Phase 1 dashboard: account + Google Drive only.
// All workspace data is stored as a JSON file in the signed-in user's own
// Google Drive folder ("ShipmentFlow/workspace.json"). There is no central
// ShipmentFlow database in this phase. Every other module is on hold
// (see lib/features.js) and is only shown as a disabled "On hold" card.

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import {
  ensureDriveFolderInfo,
  listDriveFolderFiles,
  loadDriveJsonFile,
  saveDriveJsonFile
} from '@/lib/drive';
import { clearDriveHandoff, clearDriveSession, readDriveSession, saveDriveSession } from '@/lib/drive-session';
import { clearUnlockedConnection } from '@/lib/browser-connection';
import { DRIVE_FOLDER_NAME, HELD_FEATURES, WORKSPACE_FILE_NAME } from '@/lib/features';
import ShopifySettings from '@/components/ShopifySettings';

let googleLoader;

function loadGoogleIdentity() {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (!googleLoader) {
    googleLoader = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = resolve;
      script.onerror = () => reject(new Error('Could not load Google Identity Services. Check your connection and try again.'));
      document.head.appendChild(script);
    });
  }
  return googleLoader;
}

function DriveIcon() {
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m8 3-5 9 4 7h10l4-7-5-9H8Z" /><path d="M3 12h18M8 3l4 9 4-9M8 19l4-7 4 7" /></svg>;
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function formatSize(bytes) {
  if (!bytes) return '—';
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export default function DriveWorkspace({ user }) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const email = String(user?.email || '').trim().toLowerCase();
  const displayName = String(user?.displayName || '').trim();
  const firstName = displayName.split(' ')[0] || 'there';
  const providerLabel = user?.provider === 'google' ? 'Google' : 'Email & password';
  const googleConfigured = Boolean(process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID);

  const [driveStatus, setDriveStatus] = useState('checking'); // checking | connected | not-connected | expired
  const [folder, setFolder] = useState(null);
  const [workspaceFile, setWorkspaceFile] = useState(null);
  const [savedData, setSavedData] = useState(null);
  const [files, setFiles] = useState([]);
  const [filesLoaded, setFilesLoaded] = useState(false);

  const [draftName, setDraftName] = useState(displayName);
  const [draftWorkspace, setDraftWorkspace] = useState('');
  const [draftNotes, setDraftNotes] = useState('');

  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  function defaultWorkspace() {
    const now = new Date().toISOString();
    return {
      app: 'ShipmentFlow',
      kind: 'workspace',
      version: 1,
      phase: 'phase-1-auth-drive',
      ownerEmail: email,
      profile: { displayName: draftName || displayName || '', workspaceName: '' },
      notes: '',
      createdAt: now,
      updatedAt: now
    };
  }

  function applyWorkspaceData(value) {
    const base = defaultWorkspace();
    const merged = {
      ...base,
      ...(value && typeof value === 'object' ? value : {}),
      profile: { ...base.profile, ...(value?.profile || {}) }
    };
    if (!merged.createdAt) merged.createdAt = base.createdAt;
    setSavedData(merged);
    setDraftName(merged.profile.displayName || '');
    setDraftWorkspace(merged.profile.workspaceName || '');
    setDraftNotes(merged.notes || '');
    return merged;
  }

  async function refreshFileList(token) {
    try {
      const result = await listDriveFolderFiles(token);
      setFiles(result.files || []);
      setFilesLoaded(true);
      return result;
    } catch {
      setFiles([]);
      setFilesLoaded(true);
      return null;
    }
  }

  async function loadDrive(token, { createIfMissing = true } = {}) {
    setBusy('load'); setError('');
    try {
      const folderInfo = await ensureDriveFolderInfo(token);
      setFolder(folderInfo);
      const loaded = await loadDriveJsonFile(token, WORKSPACE_FILE_NAME);
      let data;
      let fileMeta = loaded.file;

      if (!loaded.value && createIfMissing) {
        const initial = defaultWorkspace();
        const saved = await saveDriveJsonFile(token, WORKSPACE_FILE_NAME, initial);
        data = initial;
        fileMeta = saved.file;
      } else {
        data = applyWorkspaceData(loaded.value || defaultWorkspace());
      }
      if (loaded.value) applyWorkspaceData(data);
      setWorkspaceFile(fileMeta);
      setDriveStatus('connected');
      setMessage('');
      await refreshFileList(token);
      return true;
    } catch (driveError) {
      const text = driveError.message || '';
      if (/expired|revoked|401|403/i.test(text)) {
        setDriveStatus('expired');
        setError('Your Google Drive session has expired. Please reconnect Google Drive.');
      } else {
        setDriveStatus('not-connected');
        setError(text || 'Google Drive could not be loaded. Please try connecting again.');
      }
      return false;
    } finally {
      setBusy('');
    }
  }

  useEffect(() => {
    let active = true;
    async function init() {
      let token = readDriveSession(email);
      if (!token) {
        try {
          const response = await fetch('/api/auth/google-drive-session', { cache: 'no-store' });
          if (response.ok) {
            const data = await response.json();
            if (data.token) {
              token = data.token;
              saveDriveSession(token, data.expiresIn, email);
            }
          }
        } catch {
          // No handoff available — the user can connect Drive manually.
        }
      }
      if (!active) return;
      if (token) {
        if (typeof window !== 'undefined') window.__shipmentflowDriveToken = token;
        await loadDrive(token);
      } else {
        setDriveStatus('not-connected');
      }
    }
    init();
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [email]);

  async function connectDrive() {
    setBusy('connect'); setError(''); setMessage('');
    try {
      if (!googleConfigured) throw new Error('Google client ID is not configured in Vercel (NEXT_PUBLIC_GOOGLE_CLIENT_ID).');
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
          error_callback: () => reject(new Error('Google Drive authorization failed. Please try again.'))
        });
        client.requestAccessToken();
      });
      saveDriveSession(session.token, session.expiresIn, email);
      if (typeof window !== 'undefined') window.__shipmentflowDriveToken = session.token;
      const ok = await loadDrive(session.token);
      if (ok) setMessage(`Google Drive connected. Your "${DRIVE_FOLDER_NAME}" folder is ready in your Drive.`);
    } catch (connectError) {
      setError(connectError.message || 'Could not connect Google Drive.');
    } finally {
      setBusy('');
    }
  }

  async function disconnectDrive() {
    clearDriveSession();
    clearUnlockedConnection();
    if (typeof window !== 'undefined') window.__shipmentflowDriveToken = '';
    await clearDriveHandoff();
    setDriveStatus('not-connected');
    setFolder(null);
    setWorkspaceFile(null);
    setSavedData(null);
    setFiles([]);
    setFilesLoaded(false);
    setError('');
    setMessage('Google Drive disconnected in this tab. Files in your Drive were not deleted — you can remove them from Drive itself if you want.');
  }

  async function saveToDrive(event) {
    event.preventDefault();
    const token = readDriveSession(email) || (typeof window !== 'undefined' ? window.__shipmentflowDriveToken : '');
    if (!token) { setError('Connect Google Drive first.'); return; }
    setBusy('save'); setError(''); setMessage('');
    try {
      const now = new Date().toISOString();
      const nextData = {
        ...(savedData || defaultWorkspace()),
        ownerEmail: email,
        profile: {
          displayName: draftName.trim(),
          workspaceName: draftWorkspace.trim()
        },
        notes: draftNotes,
        updatedAt: now
      };
      const saved = await saveDriveJsonFile(token, WORKSPACE_FILE_NAME, nextData);
      setSavedData(nextData);
      setWorkspaceFile(saved.file);
      setFolder(saved.folder);
      setMessage(`Saved to your Google Drive (${WORKSPACE_FILE_NAME}) at ${formatDateTime(now)}.`);
      await refreshFileList(token);
    } catch (saveError) {
      setError(saveError.message || 'Your data could not be saved to Google Drive.');
    } finally {
      setBusy('');
    }
  }

  async function refreshFromDrive() {
    const token = readDriveSession(email) || (typeof window !== 'undefined' ? window.__shipmentflowDriveToken : '');
    if (!token) { setError('Connect Google Drive first.'); return; }
    setBusy('refresh'); setError(''); setMessage('');
    try {
      const loaded = await loadDriveJsonFile(token, WORKSPACE_FILE_NAME);
      if (!loaded.value) {
        setMessage('No workspace file found in your Drive yet. Save once to create it.');
        return;
      }
      applyWorkspaceData(loaded.value);
      setWorkspaceFile(loaded.file);
      setFolder(loaded.folder);
      setMessage('Latest data loaded from your Google Drive.');
      await refreshFileList(token);
    } catch (refreshError) {
      setError(refreshError.message || 'Your data could not be loaded from Google Drive.');
    } finally {
      setBusy('');
    }
  }

  async function logout() {
    clearDriveSession();
    clearUnlockedConnection();
    if (typeof window !== 'undefined') window.__shipmentflowDriveToken = '';
    await clearDriveHandoff();
    if (supabase) await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  }

  const connected = driveStatus === 'connected';
  const initials = (displayName || email || 'S').split(' ').slice(0, 2).map(part => part[0]).join('').toUpperCase() || 'S';

  return (
    <div className="p1-shell">
      <header className="p1-topbar">
        <div className="p1-brand">
          <span className="mw-brand-mark p1-brand-mark">S</span>
          <span>ShipmentFlow</span>
          <span className="p1-phase-badge">Phase 1</span>
        </div>
        <div className="p1-topbar-user">
          <span className="p1-user-chip" title={email}>
            {user?.avatarUrl
              ? <img className="p1-avatar" src={user.avatarUrl} alt="" width="32" height="32" referrerPolicy="no-referrer" />
              : <span className="p1-avatar p1-avatar-fallback" aria-hidden="true">{initials}</span>}
            <span className="p1-user-chip-text">{displayName || email}</span>
          </span>
          <button className="mw-button mw-button-secondary" type="button" onClick={logout}>Log out</button>
        </div>
      </header>

      <main className="p1-main">
        <section className="p1-hero">
          <p className="mw-eyebrow">Account + Google Drive</p>
          <h1>Welcome{firstName && firstName !== 'there' ? `, ${firstName}` : ''}.</h1>
          <p>
            Phase 1 is live: sign up, log in with Google, and your data is saved only in
            your own Google Drive folder. Every operations feature is on hold for now.
          </p>
        </section>

        {error && <p className="mw-error p1-alert" role="alert">{error}</p>}
        {message && <p className="mw-success p1-alert" role="status">{message}</p>}

        <div className="p1-grid">
          <section className="p1-card" aria-labelledby="p1-account-title">
            <div className="p1-card-head">
              <h2 id="p1-account-title">Your account</h2>
              <span className="mw-status-badge connected">Logged in</span>
            </div>
            <div className="p1-account-row">
              {user?.avatarUrl
                ? <img className="p1-avatar p1-avatar-lg" src={user.avatarUrl} alt="" width="52" height="52" referrerPolicy="no-referrer" />
                : <span className="p1-avatar p1-avatar-lg p1-avatar-fallback" aria-hidden="true">{initials}</span>}
              <div>
                <b>{displayName || 'ShipmentFlow user'}</b>
                <span>{email}</span>
              </div>
            </div>
            <dl className="p1-facts">
              <div><dt>Login method</dt><dd>{providerLabel}</dd></div>
              <div><dt>Member since</dt><dd>{formatDate(user?.createdAt)}</dd></div>
              <div><dt>Data storage</dt><dd>Your Google Drive only</dd></div>
            </dl>
          </section>

          <section className="p1-card" aria-labelledby="p1-drive-title">
            <div className="p1-card-head">
              <span className="mw-settings-icon"><DriveIcon /></span>
              <div>
                <h2 id="p1-drive-title">Google Drive</h2>
                <p>Your app data stays in your own Drive.</p>
              </div>
              <span className={`mw-status-badge ${connected ? 'connected' : ''}`}>
                {driveStatus === 'checking' ? 'Checking…' : connected ? 'Connected' : driveStatus === 'expired' ? 'Expired' : 'Not connected'}
              </span>
            </div>

            {driveStatus === 'checking' && <p className="mw-muted">Checking your Drive connection…</p>}

            {connected && (
              <div className="p1-drive-links">
                <p className="mw-muted">
                  Folder: <b>{DRIVE_FOLDER_NAME}</b>
                  {folder?.webViewLink && <> · <a href={folder.webViewLink} target="_blank" rel="noreferrer">Open in Drive ↗</a></>}
                </p>
                <p className="mw-muted">
                  Data file: <b>{WORKSPACE_FILE_NAME}</b>
                  {workspaceFile?.webViewLink && <> · <a href={workspaceFile.webViewLink} target="_blank" rel="noreferrer">Open file ↗</a></>}
                  {workspaceFile?.modifiedTime && <> · Last saved {formatDateTime(workspaceFile.modifiedTime)}</>}
                </p>
                <p className="mw-fine-print">
                  ShipmentFlow has no central database in Phase 1. Everything below is read from
                  and written to this file in your Drive — delete it there any time to erase your data.
                </p>
              </div>
            )}

            {!connected && driveStatus !== 'checking' && (
              <p className="mw-muted">
                Connect your Google Drive to create your <b>{DRIVE_FOLDER_NAME}</b> folder and save your
                data as <b>{WORKSPACE_FILE_NAME}</b> inside it. We only request access to files this app creates (drive.file).
              </p>
            )}

            <div className="mw-button-row">
              <button className="mw-button mw-button-primary" type="button" onClick={connectDrive} disabled={Boolean(busy) || !googleConfigured}>
                {busy === 'connect' ? 'Connecting…' : connected ? 'Reconnect Drive' : 'Connect Google Drive'}
              </button>
              {connected && (
                <button className="mw-button mw-button-ghost" type="button" onClick={disconnectDrive} disabled={Boolean(busy)}>Disconnect</button>
              )}
            </div>
            {!googleConfigured && <p className="mw-fine-print">Google Drive client ID is not configured yet (NEXT_PUBLIC_GOOGLE_CLIENT_ID in Vercel).</p>}
          </section>
        </div>

        <section className="p1-card p1-card-wide" aria-labelledby="p1-data-title">
          <div className="p1-card-head">
            <div>
              <h2 id="p1-data-title">Your data — saved in your Drive</h2>
              <p>Edit anything below and save. It is written only to <b>{WORKSPACE_FILE_NAME}</b> in your <b>{DRIVE_FOLDER_NAME}</b> Drive folder.</p>
            </div>
            <span className={`mw-status-badge ${connected ? 'connected' : ''}`}>{connected ? 'Drive ready' : 'Drive needed'}</span>
          </div>

          {!connected ? (
            <p className="mw-muted">
              {driveStatus === 'checking'
                ? 'Checking your Drive connection…'
                : 'Connect Google Drive above first. After that, this section saves and loads your data directly from your Drive.'}
            </p>
          ) : (
            <>
              <form className="mw-form p1-form" onSubmit={saveToDrive}>
                <label>Display name<input name="displayName" value={draftName} onChange={event => setDraftName(event.target.value)} autoComplete="name" placeholder="Your name" /></label>
                <label>Workspace name<input name="workspaceName" value={draftWorkspace} onChange={event => setDraftWorkspace(event.target.value)} placeholder="e.g. My Store" /></label>
                <label>Notes<textarea name="notes" value={draftNotes} onChange={event => setDraftNotes(event.target.value)} rows="4" placeholder="Write a note — it will be saved only in your Drive file." /></label>
                <div className="mw-button-row">
                  <button className="mw-button mw-button-primary" type="submit" disabled={Boolean(busy)}>{busy === 'save' ? 'Saving to Drive…' : `Save to Drive (${WORKSPACE_FILE_NAME})`}</button>
                  <button className="mw-button mw-button-secondary" type="button" onClick={refreshFromDrive} disabled={Boolean(busy)}>{busy === 'refresh' ? 'Loading…' : 'Refresh from Drive'}</button>
                </div>
              </form>

              <div className="p1-data-meta">
                <div>
                  <h3>Files in your {DRIVE_FOLDER_NAME} folder</h3>
                  {filesLoaded && files.length === 0 && <p className="mw-muted">No files listed yet.</p>}
                  <ul className="p1-file-list">
                    {files.map(file => (
                      <li key={file.id}>
                        <span className="p1-file-name">
                          {file.webViewLink ? <a href={file.webViewLink} target="_blank" rel="noreferrer">{file.name} ↗</a> : file.name}
                        </span>
                        <span className="mw-muted">{formatSize(file.size)} · {formatDateTime(file.modifiedTime)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h3>Saved file content</h3>
                  <pre className="p1-json">{savedData ? JSON.stringify(savedData, null, 2) : 'Nothing saved yet.'}</pre>
                </div>
              </div>
            </>
          )}
        </section>

        <section className="p1-card p1-card-wide" aria-labelledby="p1-hold-title">
          <div className="p1-card-head">
            <div>
              <h2 id="p1-hold-title">On hold — Phase 2</h2>
              <p>Ye features abhi band hain. Inka code repository mein safe hai; Phase 1 ke baad ek-ek karke enable honge.</p>
            </div>
            <span className="mw-status-badge saved">Paused</span>
          </div>
          <div className="p1-held-grid">
            {HELD_FEATURES.map(feature => (
              <article className="p1-held-card" key={feature.id} aria-disabled="true">
                <span className="p1-held-badge">On hold</span>
                <h3>{feature.name}</h3>
                <p>{feature.description}</p>
              </article>
            ))}
          </div>
        </section>

        <p className="mw-fine-print p1-footer-note">
          Security: your Google password never touches this app. Drive access uses Google&apos;s official
          consent screen with the limited drive.file scope, and tokens stay in this tab only.
        </p>
      </main>
    </div>
  );
}

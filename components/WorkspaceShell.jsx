'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { clearDriveSession } from '@/lib/drive-session';

function NavIcon({ name }) {
  if (name === 'settings') {
    return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.9 4.9l2.2 2.2M16.9 16.9l2.2 2.2M2 12h3M19 12h3M4.9 19.1l2.2-2.2M16.9 7.1l2.2-2.2" /></svg>;
  }
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="2" /><rect x="14" y="3" width="7" height="7" rx="2" /><rect x="3" y="14" width="7" height="7" rx="2" /><rect x="14" y="14" width="7" height="7" rx="2" /></svg>;
}

export default function WorkspaceShell({ email, title, eyebrow, active = 'dashboard', children }) {
  const router = useRouter();
  const initial = email?.[0]?.toUpperCase() || 'S';

  async function logout() {
    clearDriveSession();
    try {
      await fetch('/api/auth/google-drive-session', { method: 'DELETE', cache: 'no-store' });
    } catch {
      // Continue with the Supabase logout even if the local Drive handoff is unavailable.
    }
    const supabase = createClient();
    if (supabase) await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  }

  return (
    <div className="mw-workspace">
      <aside className="mw-rail" aria-label="Workspace navigation">
        <Link className="mw-rail-logo" href="/dashboard" aria-label="ShipmentFlow dashboard">S</Link>
        <nav className="mw-rail-nav">
          <Link className={`mw-rail-link ${active === 'dashboard' ? 'active' : ''}`} href="/dashboard" title="Dashboard" aria-label="Dashboard">
            <NavIcon name="dashboard" /><span className="mw-rail-label">Dashboard</span>
          </Link>
          <Link className={`mw-rail-link ${active === 'settings' ? 'active' : ''}`} href="/dashboard/settings" title="Settings" aria-label="Settings">
            <NavIcon name="settings" /><span className="mw-rail-label">Settings</span>
          </Link>
        </nav>
        <div className="mw-rail-spacer" />
        <Link className="mw-rail-avatar" href="/dashboard/settings" title="Account settings" aria-label="Account settings">{initial}</Link>
        <button className="mw-rail-logout" type="button" onClick={logout} title="Log out" aria-label="Log out">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 17l5-5-5-5M15 12H3M15 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" /></svg>
        </button>
      </aside>
      <div className="mw-main-column">
        <header className="mw-topbar">
          <div><h1>{title}</h1><span className="mw-eyebrow">{eyebrow}</span></div>
          <div className="mw-topbar-actions">
            <Link className="mw-top-link" href="/demo">Demo</Link>
            <span className="mw-user-chip" title={email}>{email}</span>
          </div>
        </header>
        <main className="mw-content">{children}</main>
      </div>
    </div>
  );
}

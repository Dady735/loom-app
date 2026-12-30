'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { clearDriveSession } from '@/lib/drive-session';
import Integrations from './Integrations';

export default function Dashboard({ email }) {
  const router = useRouter();
  async function logout() {
    clearDriveSession();
    try {
      await fetch('/api/auth/google-drive-session', { method: 'DELETE', cache: 'no-store' });
    } catch {
      // Local Drive state is already cleared; continue with Supabase logout.
    }
    const supabase = createClient();
    if (supabase) await supabase.auth.signOut();
    router.push('/login'); router.refresh();
  }
  return (
    <div className="sf-dashboard">
      <header className="sf-header"><Link className="sf-brand" href="/"><span className="sf-brand-mark">S</span>ShipmentFlow</Link><div className="sf-header-actions"><Link className="sf-button sf-button-ghost" href="/demo">Demo</Link><button className="sf-button sf-button-ghost" onClick={logout}>Log out</button></div></header>
      <main className="sf-dashboard-main">
        <p className="sf-eyebrow">YOUR WORKSPACE</p><h1>Operations dashboard</h1><p className="sf-muted">Signed in as {email}</p>
        <Integrations />
      </main>
    </div>
  );
}

import Link from 'next/link';
import { redirect } from 'next/navigation';
import DriveWorkspace from '@/components/DriveWorkspace';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

// Phase 1 dashboard: account + Google Drive only.
// The full operations dashboard (components/Dashboard.jsx + legacy iframe)
// is on hold — see lib/features.js.
export default async function DashboardPage() {
  const supabase = await createClient();
  if (!supabase) return <main className="sf-setup"><h1>Authentication setup required</h1><p>Add the Supabase and Google values from <code>.env.example</code> to this Vercel project&apos;s Environment Variables, then redeploy.</p><Link href="/">Back to home</Link></main>;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');
  return (
    <DriveWorkspace
      user={{
        email: user.email || '',
        displayName: user.user_metadata?.full_name || user.user_metadata?.name || '',
        avatarUrl: user.user_metadata?.avatar_url || '',
        provider: user.app_metadata?.provider || '',
        createdAt: user.created_at || ''
      }}
    />
  );
}

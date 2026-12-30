import Link from 'next/link';
import { redirect } from 'next/navigation';
import SettingsDashboard from '@/components/SettingsDashboard';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  const supabase = await createClient();
  if (!supabase) return <main className="sf-setup"><h1>Authentication setup required</h1><p>Add the Supabase and Google values from <code>.env.example</code> to this Vercel project's Environment Variables, then redeploy.</p><Link href="/">Back to home</Link></main>;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');
  return <SettingsDashboard email={user.email} />;
}

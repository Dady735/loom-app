'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { clearDriveSession } from '@/lib/drive-session';

const GOOGLE_OAUTH_SCOPES = [
  'openid',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/drive.file'
].join(' ');

export default function AuthForm({ mode = 'login' }) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const signup = mode === 'signup';

  async function submit(event) {
    event.preventDefault();
    setError(''); setMessage('');
    if (!supabase) return setError('Authentication is not configured yet. Add the Vercel environment variables first.');
    setLoading(true);
    try {
      if (signup) {
        const { data, error: authError } = await supabase.auth.signUp({
          email, password,
          options: { data: { full_name: name }, emailRedirectTo: `${window.location.origin}/auth/callback` }
        });
        if (authError) throw authError;
        if (!data.session) {
          setMessage('Check your email to confirm your account, then log in.');
          return;
        }
      } else {
        const { error: authError } = await supabase.auth.signInWithPassword({ email, password });
        if (authError) throw authError;
      }
      router.push('/dashboard'); router.refresh();
    } catch (authError) {
      setError(authError.message || 'Authentication failed. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  async function googleLogin() {
    setError(''); setMessage('');
    if (!supabase) return setError('Authentication is not configured yet.');
    setLoading(true);
    clearDriveSession();
    const { error: authError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/auth/callback`,
        scopes: GOOGLE_OAUTH_SCOPES,
        queryParams: { access_type: 'offline', prompt: 'consent' }
      }
    });
    if (authError) { setError(authError.message); setLoading(false); }
  }

  return (
    <div className="sf-auth-card">
      {!supabase && <p className="sf-notice">Authentication setup is required. Add Supabase and Google environment variables in Vercel.</p>}
      <form onSubmit={submit} className="sf-form">
        {signup && <label>Full name<input value={name} onChange={event => setName(event.target.value)} autoComplete="name" /></label>}
        <label>Email<input type="email" required value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" placeholder="you@example.com" /></label>
        <label>Password<input type="password" required minLength={signup ? 8 : 1} value={password} onChange={event => setPassword(event.target.value)} autoComplete={signup ? 'new-password' : 'current-password'} /></label>
        {error && <p className="sf-error" role="alert">{error}</p>}
        {message && <p className="sf-success" role="status">{message}</p>}
        <button className="sf-button sf-button-full" disabled={loading || !supabase} type="submit">{loading ? 'Please wait…' : signup ? 'Create account' : 'Log in'}</button>
      </form>
      <div className="sf-divider"><span>or</span></div>
      <button className="sf-button sf-button-secondary sf-button-full" onClick={googleLogin} disabled={loading || !supabase} type="button">Continue with Google</button>
      <p className="sf-auth-switch">{signup ? 'Already have an account?' : 'New to ShipmentFlow?'} <Link href={signup ? '/login' : '/signup'}>{signup ? 'Log in' : 'Create an account'}</Link></p>
    </div>
  );
}

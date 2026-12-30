'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';

export default function ResetPasswordForm() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [ready, setReady] = useState(false);
  const [hasSession, setHasSession] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    async function checkSession() {
      if (!supabase) { if (active) setReady(true); return; }
      const { data: { user } } = await supabase.auth.getUser();
      if (!active) return;
      setHasSession(Boolean(user));
      setReady(true);
    }
    checkSession();
    return () => { active = false; };
  }, [supabase]);

  async function submit(event) {
    event.preventDefault();
    setError('');
    if (!supabase) return setError('Authentication is not configured yet.');
    if (password !== confirmPassword) return setError('Passwords do not match. Please type the same password twice.');
    setLoading(true);
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;
      router.push('/dashboard'); router.refresh();
    } catch (updateError) {
      setError(updateError.message || 'Could not update your password. Please try the reset link again.');
    } finally {
      setLoading(false);
    }
  }

  if (!supabase) {
    return <div className="mw-auth-card"><p className="mw-notice">Authentication setup is required. Add Supabase and Google environment variables in Vercel (see README).</p></div>;
  }

  if (!ready) {
    return <div className="mw-auth-card"><p className="mw-success" role="status">Checking your reset link…</p></div>;
  }

  if (!hasSession) {
    return (
      <div className="mw-auth-card">
        <p className="mw-error" role="alert">This reset link is expired or invalid. Please request a new one.</p>
        <p className="mw-auth-switch"><Link href="/forgot-password">Send a new reset email</Link></p>
      </div>
    );
  }

  const passwordField = (value, onChange, name) => (
    <div className="mw-password-field">
      <input
        name={name}
        type={showPassword ? 'text' : 'password'}
        required
        minLength={8}
        value={value}
        onChange={onChange}
        autoComplete="new-password"
        placeholder="At least 8 characters"
      />
      <button
        className="mw-password-toggle"
        type="button"
        onClick={() => setShowPassword(current => !current)}
        aria-label={showPassword ? 'Hide password' : 'Show password'}
      >
        {showPassword ? 'Hide' : 'Show'}
      </button>
    </div>
  );

  return (
    <div className="mw-auth-card">
      <form onSubmit={submit} className="mw-form">
        <label>New password{passwordField(password, event => setPassword(event.target.value), 'password')}</label>
        <label>Confirm new password{passwordField(confirmPassword, event => setConfirmPassword(event.target.value), 'confirmPassword')}</label>
        {error && <p className="mw-error" role="alert">{error}</p>}
        <button className="mw-button mw-button-primary mw-button-full" disabled={loading} type="submit">{loading ? 'Updating…' : 'Set new password & open dashboard'}</button>
      </form>
    </div>
  );
}

'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';

export default function ForgotPasswordForm() {
  const supabase = useMemo(() => createClient(), []);
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError(''); setMessage('');
    if (!supabase) return setError('Authentication is not configured yet.');
    setLoading(true);
    try {
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/auth/callback?next=/reset-password`
      });
      if (resetError) throw resetError;
      setMessage('Password reset email sent. Open the link in that email to choose a new password.');
    } catch (resetError) {
      setError(resetError.message || 'Could not send the reset email. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mw-auth-card">
      {!supabase && <p className="mw-notice">Authentication setup is required. Add Supabase and Google environment variables in Vercel (see README).</p>}
      <form onSubmit={submit} className="mw-form">
        <label>Email<input name="email" type="email" required value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" placeholder="you@example.com" /></label>
        {error && <p className="mw-error" role="alert">{error}</p>}
        {message && <p className="mw-success" role="status">{message}</p>}
        <button className="mw-button mw-button-primary mw-button-full" disabled={loading || !supabase} type="submit">{loading ? 'Sending…' : 'Send reset email'}</button>
      </form>
      <p className="mw-auth-switch">Remembered your password? <Link href="/login">Log in</Link></p>
    </div>
  );
}

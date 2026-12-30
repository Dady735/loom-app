'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { clearDriveHandoff, clearDriveSession } from '@/lib/drive-session';
import { clearUnlockedConnection } from '@/lib/browser-connection';

const GOOGLE_OAUTH_SCOPES = [
  'openid',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/drive.file'
].join(' ');

function GoogleIcon() {
  return <svg className="mw-google-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.9h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.4Z" /><path fill="#34A853" d="M12 22c2.7 0 5-.9 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1a5.9 5.9 0 0 1-5.5-4.1H3.2v2.6A10 10 0 0 0 12 22Z" /><path fill="#FBBC05" d="M6.5 14a6 6 0 0 1 0-3.9V7.5H3.2a10 10 0 0 0 0 9.1L6.5 14Z" /><path fill="#EA4335" d="M12 6c1.5 0 2.8.5 3.8 1.5L18.7 4A10 10 0 0 0 3.2 7.5L6.5 10A5.9 5.9 0 0 1 12 6Z" /></svg>;
}

function friendlyAuthError(message) {
  const text = String(message || '');
  if (/invalid login credentials/i.test(text)) return 'Email or password is incorrect. Please try again.';
  if (/email not confirmed/i.test(text)) return 'Please confirm your email first, then log in.';
  if (/already.*registered|already.*exists/i.test(text)) return 'This email is already registered. Please log in instead.';
  if (/password should be|at least.*characters/i.test(text)) return 'Password must be at least 8 characters.';
  if (/rate limit/i.test(text)) return 'Too many attempts. Please wait a minute and try again.';
  return text || 'Authentication failed. Please try again.';
}

export default function AuthForm({ mode = 'login' }) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const signup = mode === 'signup';

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('error') === 'auth_callback_failed') {
      setError('Google sign-in could not be completed. Please try again, or use email and password.');
    }
    const notice = params.get('message');
    if (notice === 'password_updated') setMessage('Your password was updated. You are now logged in.');
    if (notice === 'check_email') setMessage('Check your email to confirm your account, then log in.');
  }, []);

  async function clearPreviousAccountState() {
    // A new password session can replace the previous account without a
    // Google OAuth redirect. Never carry its Drive token or decrypted
    // credentials into the newly authenticated user's dashboard.
    clearDriveSession();
    clearUnlockedConnection();
    if (typeof window !== 'undefined') window.__shipmentflowDriveToken = '';
    await clearDriveHandoff();
  }

  async function submit(event) {
    event.preventDefault();
    setError(''); setMessage('');
    if (!supabase) return setError('Authentication is not configured yet. Add the Vercel environment variables first.');
    if (signup && password !== confirmPassword) return setError('Passwords do not match. Please type the same password twice.');
    setLoading(true);
    try {
      if (signup) {
        const { data, error: authError } = await supabase.auth.signUp({
          email, password,
          options: { data: { full_name: name }, emailRedirectTo: `${window.location.origin}/auth/callback` }
        });
        if (authError) throw authError;
        if (!data.session) {
          setMessage('Account created. Check your email to confirm it, then log in.');
          return;
        }
      } else {
        const { error: authError } = await supabase.auth.signInWithPassword({ email, password });
        if (authError) throw authError;
      }
      await clearPreviousAccountState();
      router.push('/dashboard'); router.refresh();
    } catch (authError) {
      setError(friendlyAuthError(authError.message));
    } finally {
      setLoading(false);
    }
  }

  async function googleLogin() {
    setError(''); setMessage('');
    if (!supabase) return setError('Authentication is not configured yet.');
    setLoading(true);
    await clearPreviousAccountState();
    try {
      const { error: authError } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}/auth/callback`,
          scopes: GOOGLE_OAUTH_SCOPES,
          queryParams: { access_type: 'offline', prompt: 'consent' }
        }
      });
      if (authError) { setError(authError.message); setLoading(false); }
    } catch (oauthError) {
      setError(oauthError.message || 'Google sign-in could not be started.');
      setLoading(false);
    }
  }

  const passwordInput = (value, onChange, fieldName, autocomplete) => (
    <div className="mw-password-field">
      <input
        name={fieldName}
        type={showPassword ? 'text' : 'password'}
        required
        minLength={signup ? 8 : 1}
        value={value}
        onChange={onChange}
        autoComplete={autocomplete}
        placeholder={signup ? 'At least 8 characters' : 'Your password'}
      />
      <button
        className="mw-password-toggle"
        type="button"
        onClick={() => setShowPassword(value => !value)}
        aria-label={showPassword ? 'Hide password' : 'Show password'}
      >
        {showPassword ? 'Hide' : 'Show'}
      </button>
    </div>
  );

  return (
    <div className="mw-auth-card">
      {!supabase && <p className="mw-notice">Authentication setup is required. Add Supabase and Google environment variables in Vercel (see README).</p>}
      <form onSubmit={submit} className="mw-form">
        {signup && <label>Full name<input name="name" value={name} onChange={event => setName(event.target.value)} autoComplete="name" placeholder="Your full name" /></label>}
        <label>Email<input name="email" type="email" required value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" placeholder="you@example.com" /></label>
        <label>
          Password
          {passwordInput(password, event => setPassword(event.target.value), 'password', signup ? 'new-password' : 'current-password')}
        </label>
        {!signup && (
          <p className="p1-auth-row"><Link href="/forgot-password">Forgot password?</Link></p>
        )}
        {signup && (
          <>
            <label>
              Confirm password
              {passwordInput(confirmPassword, event => setConfirmPassword(event.target.value), 'confirmPassword', 'new-password')}
            </label>
            <p className="mw-fine-print">Use at least 8 characters. You will save your data in your own Google Drive after login.</p>
          </>
        )}
        {error && <p className="mw-error" role="alert">{error}</p>}
        {message && <p className="mw-success" role="status">{message}</p>}
        <button className="mw-button mw-button-primary mw-button-full" disabled={loading || !supabase} type="submit">{loading ? 'Please wait…' : signup ? 'Create account' : 'Log in'}</button>
      </form>
      <div className="mw-divider"><span>or continue with</span></div>
      <button className="mw-button mw-button-google mw-button-full" onClick={googleLogin} disabled={loading || !supabase} type="button"><GoogleIcon />Continue with Google</button>
      <p className="mw-auth-switch">{signup ? 'Already have an account?' : 'New to ShipmentFlow?'} <Link href={signup ? '/login' : '/signup'}>{signup ? 'Log in' : 'Create an account'}</Link></p>
      <p className="mw-auth-privacy">Google login also requests permission to access your Drive (drive.file) so your data can stay in your Drive.</p>
    </div>
  );
}

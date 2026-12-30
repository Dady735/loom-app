import SiteHeader from '@/components/SiteHeader';
import AuthForm from '@/components/AuthForm';

export default function SignupPage() {
  return <><SiteHeader /><main className="sf-auth-page"><div><p className="sf-eyebrow">GET STARTED</p><h1>Create your account</h1><p className="sf-muted">Email/password or Google. Your app data stays in your Drive.</p><AuthForm mode="signup" /></div></main></>;
}

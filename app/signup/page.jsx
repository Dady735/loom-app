import AuthForm from '@/components/AuthForm';
import AuthShell from '@/components/AuthShell';

export default function SignupPage() {
  return (
    <AuthShell>
      <div className="mw-auth-heading">
        <p className="mw-eyebrow">GET STARTED</p>
        <h2>Create your account</h2>
        <p>Email/password or Google. Your app data stays in your Drive.</p>
      </div>
      <AuthForm mode="signup" />
    </AuthShell>
  );
}

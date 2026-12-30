import AuthForm from '@/components/AuthForm';
import AuthShell from '@/components/AuthShell';

export default function LoginPage() {
  return (
    <AuthShell>
      <div className="mw-auth-heading">
        <p className="mw-eyebrow">WELCOME BACK</p>
        <h2>Log in to your workspace</h2>
        <p>Email/password or Google. Your data stays in your Google Drive.</p>
      </div>
      <AuthForm mode="login" />
    </AuthShell>
  );
}

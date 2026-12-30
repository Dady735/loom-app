import ResetPasswordForm from '@/components/ResetPasswordForm';
import AuthShell from '@/components/AuthShell';

export default function ResetPasswordPage() {
  return (
    <AuthShell>
      <div className="mw-auth-heading">
        <p className="mw-eyebrow">NEW PASSWORD</p>
        <h2>Set a new password</h2>
        <p>Choose a new password of at least 8 characters for your account.</p>
      </div>
      <ResetPasswordForm />
    </AuthShell>
  );
}

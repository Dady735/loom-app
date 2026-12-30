import ForgotPasswordForm from '@/components/ForgotPasswordForm';
import AuthShell from '@/components/AuthShell';

export default function ForgotPasswordPage() {
  return (
    <AuthShell>
      <div className="mw-auth-heading">
        <p className="mw-eyebrow">FORGOT PASSWORD</p>
        <h2>Reset your password</h2>
        <p>We will email you a secure link to choose a new password.</p>
      </div>
      <ForgotPasswordForm />
    </AuthShell>
  );
}

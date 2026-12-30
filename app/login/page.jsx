import SiteHeader from '@/components/SiteHeader';
import AuthForm from '@/components/AuthForm';

export default function LoginPage() {
  return <><SiteHeader /><main className="sf-auth-page"><div><p className="sf-eyebrow">WELCOME BACK</p><h1>Log in to ShipmentFlow</h1><p className="sf-muted">Access your shipment workspace.</p><AuthForm mode="login" /></div></main></>;
}

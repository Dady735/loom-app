import Link from 'next/link';

export default function SiteHeader() {
  return (
    <header className="sf-header">
      <Link className="sf-brand" href="/"><span className="sf-brand-mark">S</span>ShipmentFlow</Link>
      <div className="sf-header-actions">
        <Link className="sf-button sf-button-ghost" href="/login">Log in</Link>
        <Link className="sf-button" href="/signup">Get started</Link>
      </div>
    </header>
  );
}

import Link from 'next/link';

const features = [
  ['01', 'Shipment tracking', 'Clear delivery visibility in one place.'],
  ['02', 'Your Google Drive', 'Your app data stays in your own Drive.'],
  ['03', 'Your Shopify store', 'Connect with your own secure API token.']
];

export default function AuthShell({ children }) {
  return (
    <main className="mw-auth-page">
      <div className="mw-auth-shell">
        <section className="mw-auth-brand-panel" aria-label="ShipmentFlow introduction">
          <Link className="mw-auth-brand" href="/">
            <span className="mw-brand-mark">S</span>
            <span>ShipmentFlow</span>
          </Link>
          <div className="mw-auth-brand-copy">
            <p className="mw-eyebrow">LOGISTICS CONTROL CENTER</p>
            <h1>Every shipment.<br /><span>One clear view.</span></h1>
            <p>Your orders, delivery updates, and workspace — together without the everyday chase.</p>
          </div>
          <div className="mw-auth-feature-list">
            {features.map(([number, title, description]) => (
              <div className="mw-auth-feature" key={number}>
                <span className="mw-feature-number">{number}</span>
                <div><b>{title}</b><span>{description}</span></div>
              </div>
            ))}
          </div>
          <div className="mw-auth-security">
            <span className="mw-security-check" aria-hidden="true">✓</span>
            <div><b>Your data stays yours</b><span>Private connections. Encrypted Shopify credentials.</span></div>
          </div>
        </section>
        <section className="mw-auth-form-panel">{children}</section>
      </div>
    </main>
  );
}

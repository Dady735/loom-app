import Link from 'next/link';

const features = [
  ['01', 'Email or Google login', 'Sign up with a password or continue with Google.'],
  ['02', 'Your Google Drive', 'Your data is saved in your own Drive folder.'],
  ['03', 'No central database', 'Phase 1 stores everything in your Drive only.']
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
            <div><b>Your data stays yours</b><span>Saved in your Google Drive — not on our servers.</span></div>
          </div>
        </section>
        <section className="mw-auth-form-panel">{children}</section>
      </div>
    </main>
  );
}

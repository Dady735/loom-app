import Link from 'next/link';
import WorkspaceShell from './WorkspaceShell';

export default function Dashboard({ email }) {
  return (
    <WorkspaceShell email={email} title="Dashboard" eyebrow="OPERATIONS WORKSPACE">
      <div className="mw-page-intro">
        <div>
          <p className="mw-eyebrow">YOUR WORKSPACE</p>
          <h2>Operations, without the chase.</h2>
          <p>Everything you need to keep your shipments moving, all in one place.</p>
        </div>
        <Link className="mw-button mw-button-primary" href="/dashboard/settings">Open settings</Link>
      </div>
      <div className="mw-overview-grid">
        <article className="mw-overview-card">
          <div className="mw-overview-icon mw-overview-icon-pink" aria-hidden="true">G</div>
          <div><p className="mw-card-label">GOOGLE DRIVE</p><h3>Your private storage</h3><p>Keep your app data in your own Google Drive folder.</p><Link href="/dashboard/settings">Manage connection →</Link></div>
        </article>
        <article className="mw-overview-card">
          <div className="mw-overview-icon mw-overview-icon-green" aria-hidden="true">S</div>
          <div><p className="mw-card-label">SHOPIFY</p><h3>Your store connection</h3><p>Add your store and Admin API token in Settings.</p><Link href="/dashboard/settings">Connect store →</Link></div>
        </article>
        <article className="mw-overview-card">
          <div className="mw-overview-icon mw-overview-icon-violet" aria-hidden="true">✓</div>
          <div><p className="mw-card-label">PRIVATE BY DESIGN</p><h3>Credentials stay encrypted</h3><p>Your Shopify token is encrypted before it is saved to Drive.</p><Link href="/dashboard/settings">Review security →</Link></div>
        </article>
      </div>
      <section className="mw-card mw-workspace-card">
        <div className="mw-card-heading"><div><p className="mw-eyebrow">QUICK ACCESS</p><h2>Shipment tools</h2><p>Try the tracking demo or manage your live connections.</p></div></div>
        <div className="mw-tool-grid">
          <Link className="mw-tool-card" href="/demo"><span className="mw-tool-number">01</span><div><b>Shipment tracking demo</b><span>Explore a readable delivery timeline with sample data.</span></div><span aria-hidden="true">→</span></Link>
          <Link className="mw-tool-card" href="/dashboard/settings"><span className="mw-tool-number">02</span><div><b>Shopify order sync</b><span>Connect your store, then sync your recent orders securely.</span></div><span aria-hidden="true">→</span></Link>
        </div>
      </section>
    </WorkspaceShell>
  );
}

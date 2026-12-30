import Link from 'next/link';
import SiteHeader from '@/components/SiteHeader';

export default function Home() {
  return <><SiteHeader /><main className="sf-landing">
    <section className="sf-hero"><div><p className="sf-eyebrow">SHIPMENT OPERATIONS, SIMPLIFIED</p><h1>Know where every <span>shipment</span> is.</h1><p className="sf-hero-lead">One secure workspace for your account, your Google Drive, and your Shopify store.</p><div className="sf-hero-actions"><Link className="sf-button" href="/signup">Create your account</Link><Link className="sf-button sf-button-secondary" href="/login">Log in</Link><Link className="sf-text-link" href="/demo">Explore the demo →</Link></div></div><div className="sf-hero-card"><span className="sf-demo-pill">SECURE SaaS</span><h2>Your data stays yours.</h2><p>Email or Google login. Your app data stays in your Google Drive. Your Shopify token is encrypted before storage.</p><ul><li>✓ Email + Google authentication</li><li>✓ User-controlled Drive storage</li><li>✓ Encrypted Shopify connection</li></ul></div></section>
    <section className="sf-features" id="features"><p className="sf-eyebrow">EVERYTHING IN ONE PLACE</p><h2>Less chasing. More clarity.</h2><div className="sf-feature-grid"><article><h3>Shipment tracking</h3><p>Readable delivery timelines and delay visibility.</p></article><article><h3>Your Google Drive</h3><p>Store your app data in your own Drive folder.</p></article><article><h3>Shopify connection</h3><p>Connect your store with your own Admin API token.</p></article></div></section>
  </main></>;
}

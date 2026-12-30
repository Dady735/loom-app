import Link from 'next/link';
import { redirect } from 'next/navigation';
import SiteHeader from '@/components/SiteHeader';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

// Phase 1 landing: login/signup + Google Drive only. All operations
// features are on hold (see lib/features.js).
export default async function Home() {
  const supabase = await createClient();
  if (supabase) {
    const { data: { user } } = await supabase.auth.getUser();
    if (user) redirect('/dashboard');
  }

  return (
    <>
      <SiteHeader />
      <main className="sf-landing">
        <section className="sf-hero">
          <div>
            <p className="sf-eyebrow">ShipmentFlow — Phase 1</p>
            <h1>Your account. Your Google Drive. <span>Your data.</span></h1>
            <p className="sf-hero-lead">
              Create an account with email or Google, connect your Drive, and your data
              is stored in your own Drive folder — not in our database.
            </p>
            <div className="sf-hero-actions">
              <Link className="sf-button" href="/signup">Create your account</Link>
              <Link className="sf-button sf-button-secondary" href="/login">Log in</Link>
            </div>
            <p className="sf-hero-note">Email or Google login · Data in your Drive · No central database</p>
          </div>
          <div className="sf-hero-card">
            <span className="sf-demo-pill">PHASE 1 ACTIVE</span>
            <h2>Only one feature today — by design.</h2>
            <p>We are launching in steps. Step 1 is accounts and Drive storage. Everything else comes next.</p>
            <ul>
              <li>✓ Email + Google authentication</li>
              <li>✓ Connect your own Google Drive</li>
              <li>✓ Data file saved in your Drive only</li>
            </ul>
          </div>
        </section>

        <section className="sf-features" id="features">
          <p className="sf-eyebrow">How Phase 1 works</p>
          <h2>Three steps, nothing else.</h2>
          <div className="sf-feature-grid">
            <article>
              <h3>1. Log in or sign up</h3>
              <p>Use email and password, forgot-password reset, or one-click Google login.</p>
            </article>
            <article>
              <h3>2. Connect Google Drive</h3>
              <p>Grant Drive access (files this app creates only) and we prepare your ShipmentFlow folder.</p>
            </article>
            <article>
              <h3>3. Your data stays yours</h3>
              <p>Your workspace is saved as a file in your Drive. No central customer database in Phase 1.</p>
            </article>
          </div>
          <p className="sf-muted p1-landing-hold-note">
            On hold for Phase 2: complaint tracking, delivery sync, delay reports, failed-delivery alerts,
            logistics search and Shopify/courier connections.
          </p>
        </section>
      </main>
    </>
  );
}

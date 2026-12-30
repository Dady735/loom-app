import { redirect } from 'next/navigation';

// Phase 1 hold: connection settings (Shopify/PostEx etc.) return in Phase 2.
// The dashboard is protected by middleware, so logged-out visitors still
// land on /login first.
export default function SettingsPage() {
  redirect('/dashboard');
}

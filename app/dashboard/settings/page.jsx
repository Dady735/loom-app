import { redirect } from 'next/navigation';

// Settings live inside the Phase 1 dashboard for now: the Shopify settings
// section (API URL, Client ID/Secret, OAuth URL) is at #shopify-settings.
// The dashboard is protected by middleware, so logged-out visitors still
// land on /login first.
export default function SettingsPage() {
  redirect('/dashboard#shopify-settings');
}

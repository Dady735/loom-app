// Phase 1 scope control.
//
// Active in Phase 1 (the only feature shipped right now):
//   - Email / password + Google login & signup (Supabase Auth)
//   - Forgot / reset password
//   - Connect the signed-in user's own Google Drive (drive.file scope)
//   - Store the user's workspace data ONLY in their Drive folder
//
// Everything in HELD_FEATURES is intentionally disabled until Phase 2.
// The held code stays in this repository (apps-script/, public/legacy-*.html,
// lib/legacy-*.js, components/Dashboard.jsx, ...) but its pages redirect and
// its API routes answer 503 FEATURE_ON_HOLD while PHASE1_ONLY is true.
// To start Phase 2, flip this flag and remove the per-route guards.

export const PHASE1_ONLY = true;

export const DRIVE_FOLDER_NAME = 'ShipmentFlow';
export const WORKSPACE_FILE_NAME = 'workspace.json';
export const CONNECTION_FILE_NAME = 'shopify-connection.json';

export const HELD_FEATURES = [
  {
    id: 'complaint-tracker',
    name: 'Complaint Tracker',
    description: 'Delayed orders, complaint aging, bulk actions and exports.'
  },
  {
    id: 'delivery-status-sync',
    name: 'Delivery Status Sync',
    description: 'Shopify and PostEx delivery-status synchronization.'
  },
  {
    id: 'delay-tracker',
    name: 'Delay Tracker',
    description: 'Excel/CSV import, delay analysis and PDF reports.'
  },
  {
    id: 'failed-deliveries',
    name: 'Failed Deliveries',
    description: 'Failed orders, return SLA timers and alert settings.'
  },
  {
    id: 'failed-delivery-radar',
    name: 'Failed Delivery Radar',
    description: 'Automatic failed-delivery checks and email alerts.'
  },
  {
    id: 'logistics-search',
    name: 'Logistics Search',
    description: 'Order and tracking lookup across Shopify, PostEx and Rocket.'
  },
  {
    id: 'shopify-courier-connections',
    name: 'Shopify & Courier Connections',
    description:
      'Shopify store sync, PostEx and Rocket courier connections. (Shopify API settings — API URL, Client ID/Secret, OAuth URL — can now be added in Settings on the dashboard and are saved encrypted in your Drive.)'
  },
  {
    id: 'public-demo',
    name: 'Public Demo',
    description: 'Fictional sample-shipment tracking demo.'
  }
];

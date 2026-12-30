# ShipmentFlow Logistics Control Center

ShipmentFlow is a per-user logistics operations SaaS built with **Next.js, Vercel, Supabase Auth and Google Drive**. The full operations dashboard is available at `/dashboard` after login.

It includes the attached legacy dashboard modules:

- **Complaint Tracker** — delayed-order snapshot, city limits, complaint aging, bulk actions, CSV/PDF exports and refresh controls.
- **Delivery Status Sync** — PostEx to Shopify status synchronization, Sindh/Other delay rules, single tracking timelines and reviewed manual overrides.
- **Delay Tracker** — browser-side Excel/CSV import, delay analysis, selection, copy and PDF export.
- **Failed Deliveries** — Shopify failed orders, return SLA timers, hide/remove controls, alert settings and exports.
- **Failed Delivery Radar** — failed-order detection, per-order alert history, manual/test email controls and optional automatic checks while the dashboard is open.
- **Logistics Search** — Shopify, PostEx and Rocket lookup by order or tracking identifier.
- **Settings and activity** — dashboard logo, themes, activity logs, quick actions and connection settings.

The old Apps Script project is retained under `apps-script/` for reference and data migration. It is not required by the Vercel dashboard and has not been deleted.

## Architecture

```text
Browser legacy dashboard (public/legacy-dashboard.html)
          │ authenticated same-origin /api/legacy
          ▼
Next.js route handlers (Vercel)
          ├── Shopify Admin API / GraphQL
          ├── PostEx API
          ├── Rocket Courier API (optional)
          └── the signed-in user's Google Drive JSON files
```

There is **no central customer/order database and no Supabase service-role key**. Shopify and courier credentials are encrypted in the signed-in user's own Drive. Order and complaint JSON remains in that user's Drive as well.

## Local setup

1. Install dependencies and start the app:

   ```bash
   npm install
   npm run dev
   ```

2. Copy `.env.example` values into your local environment or Vercel Environment Variables:

   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `NEXT_PUBLIC_GOOGLE_CLIENT_ID`

3. Configure Supabase Google OAuth with Drive authorization and the callback URL:

   ```text
   https://your-project.supabase.co/auth/v1/callback
   ```

   The app requests `openid`, email/profile and `https://www.googleapis.com/auth/drive.file` scopes. Complete the Google consent screen and add the test user if Google still shows the OAuth app as unverified.

4. Run the production check:

   ```bash
   npm run build
   ```

## Connect your own accounts

Open **Dashboard → Connections → Settings**:

1. Connect your own Google Drive account.
2. Add your own Shopify store, Admin API access token, and API version (`2026-10` by default; an existing saved custom version is retained).
3. Add your PostEx token for live tracking. Rocket client ID/token are optional.
4. Choose a security passphrase of at least 12 characters and save the encrypted connection.

The connection is stored as `shopify-connection.json` in the user's `ShipmentFlow` Drive folder using PBKDF2 and AES-GCM. The passphrase is not stored by the app. After a fresh tab or full refresh, the dashboard asks for that passphrase to unlock the connection. Unlocked Shopify/courier credentials remain only in browser-tab memory; they are not written to localStorage, sessionStorage, cookies or a central database. The short-lived Drive token is tab-scoped and bound to the signed-in ShipmentFlow account, so switching accounts requires a fresh Drive authorization.

Each user must connect their own Google and Shopify accounts. Do not use a central connector or another user's credentials.

## Dashboard data files

The Vercel backend looks for the legacy JSON names and, when a new file is needed, creates it in the user's `ShipmentFlow` Drive folder:

- `complaints_db.json`
- `complaints_settings.json`
- `dashboard_cache.json`
- `dashboard_logo.json`
- `failed_deliveries_state.json`
- `failed_delivery_radar_state.json`
- `delivery_sync_state.json`

Legacy Apps Script files at Drive root are attempted as a migration source when the current Google token can access them. If Google's `drive.file` scope cannot see an older file, reconnect/authorize the required access or recreate the data in the new per-user folder; the app does not copy data to a central service.

## Email alerts (optional)

Failed Deliveries and Failed Delivery Radar can send test and alert emails through [Resend](https://resend.com/) when you manually add these Vercel environment variables:

- `RESEND_API_KEY`
- `ALERT_FROM_EMAIL` — a verified sender on your own email provider account

If they are absent, email actions return a clear configuration error; the app does not pretend an email was sent. No secret is committed to Git.

## Reviewed manual overrides

Manual Override is disabled until an administrator sets `SYNC_OVERRIDE_ALLOWED_EMAILS` in Vercel to a comma/space-separated list of authorized account emails. The allowlist is read only on the server; values sent by a browser or stored in the encrypted connection are not trusted. Each override still requires an unexpired, one-use review and an exact Shopify order/shipment match.

## Refresh and automation behavior

- **Run Sync**, **Refresh snapshot**, **Abhi Check Karo**, test email and manual alert controls call the authenticated Vercel API directly.
- The complaint snapshot refreshes every 30 minutes while the dashboard is open.
- Failed Delivery Radar checks every 5 minutes while that tab is open and alerts are enabled.
- A central Vercel cron cannot safely use one user's private Google/Shopify credentials for every customer. Background automation therefore is not claimed or simulated. The legacy Apps Script triggers remain only in the old project.

This keeps credentials per-user and avoids a shared service-role credential or central order database.

## Excel and PDF reports

SheetJS, jsPDF and jsPDF-AutoTable are vendored under `public/vendor/`, so imports and exports do not depend on a third-party script CDN. The default PDF logo is also a local asset.

## Repository map

```text
app/dashboard/page.jsx                 authenticated dashboard route
components/Dashboard.jsx              full dashboard frame and unlock flow
components/Integrations.jsx           encrypted per-user connection settings
public/legacy-dashboard.html           attached full dashboard UI, demo removed
public/vendor/                        local Excel/PDF assets
app/api/legacy/route.js               authenticated, allowlisted Vercel API
lib/legacy-core.js                    Shopify/PostEx rules and sync engine
lib/legacy-modules.js                 dashboard modules and reviewed overrides
lib/legacy-drive.js                   per-user Drive JSON store
lib/crypto.js                         PBKDF2/AES-GCM connection encryption
apps-script/                          unchanged legacy Apps Script source
```

## Security checklist

- Keep all API tokens and OAuth client secrets out of Git and chat.
- Use each user's own Google Drive and Shopify account.
- Test manual overrides in a sandbox before production use.
- Review Google OAuth consent, Drive API access and alert recipients.
- Do not add a Supabase service-role key or a central customer/order table.
- The dashboard can contain customer/order information; protect the owning Google account and exports.

## Legacy Apps Script reference

`apps-script/` contains the original `.gs` backend and `Index.html`. Those files use Apps Script-only services such as `google.script.run`, `UrlFetchApp`, `ScriptApp` triggers and `MailApp`; they are not directly deployable as a Vercel backend. The Vercel implementation replaces those contracts with the route handlers and modules listed above.

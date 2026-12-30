# ShipmentFlow — Phase 1: Login + Google Drive (SaaS on Vercel)

ShipmentFlow is being launched in phases. **Phase 1 ships exactly one feature:**
accounts (email/password + Google) with all data stored in the signed-in
user's own Google Drive. Every operations module is **on hold** until Phase 2.

## Phase status

| Area | Status |
|---|---|
| Login / Signup (email + password) | ✅ Active |
| Continue with Google | ✅ Active |
| Forgot / reset password | ✅ Active |
| Connect Google Drive + save data to Drive | ✅ Active |
| Shopify settings in Settings (API URL, Client ID/Secret, OAuth URL — frontend form) | ✅ Active (encrypted in Drive) |
| Complaint Tracker, Delivery Status Sync, Delay Tracker | ⏸ On hold (Phase 2) |
| Failed Deliveries, Failed Delivery Radar | ⏸ On hold (Phase 2) |
| Logistics Search, Shopify/PostEx/Rocket connections | ⏸ On hold (Phase 2) |
| Public demo | ⏸ On hold |

Held code is **not deleted**. It stays in `apps-script/` (original Apps Script
source), `public/legacy-dashboard.html`, `lib/legacy-*.js`,
`components/Dashboard.jsx` / `Integrations.jsx`, and the `/api/legacy` +
`/api/shopify/*` routes. In Phase 1 those pages redirect to `/dashboard` and
those APIs answer `503 FEATURE_ON_HOLD` (see `lib/features.js` +
`lib/feature-hold.js`). Phase 2 re-enables them one by one.

## Phase 1 routes

| Route | What it does |
|---|---|
| `/` | Minimal landing. Logged-in users are sent to `/dashboard`. |
| `/login` | Email/password login, Google login, forgot-password link. |
| `/signup` | Create account (name, email, password + confirm), Google login. |
| `/forgot-password` | Sends a Supabase password-reset email. |
| `/reset-password` | Reached from the reset email; sets a new password. |
| `/auth/callback` | OAuth/email-confirmation callback; hands the short-lived Google Drive token to the dashboard. |
| `/dashboard` | Protected workspace: account card, Google Drive connect, Drive data editor, Shopify settings, on-hold list, logout. |
| `/dashboard/settings` | Redirects to `/dashboard#shopify-settings`. |
| `/demo`, `/dashboard/settings`, `/legacy-dashboard.html` | On hold — redirect to `/login` or `/dashboard`. |
| `/api/health` | `{ status: "ok" }` |
| `/api/auth/google-drive-session` | Active: one-time Drive-token handoff after Google login. |
| `/api/legacy`, `/api/shopify/*` | On hold — `503 FEATURE_ON_HOLD`. |

## How the data works (no central database)

```text
Browser (Next.js on Vercel)
  ├── Supabase Auth ......... email/password + Google identity only
  └── Google Drive (user's own account, drive.file scope)
        └── ShipmentFlow/            <- folder created in the user's Drive
              └── workspace.json     <- Phase 1 user data (profile, notes, timestamps)
```

- Supabase is used **only for authentication**. There is no customer/order
  table and no service-role key anywhere in the app.
- Google login requests `openid`, email/profile and
  `https://www.googleapis.com/auth/drive.file`. The short-lived provider
  token is handed to the browser once via an httpOnly cookie
  (`/api/auth/google-drive-session`) and kept tab-scoped in `sessionStorage`.
- Users who signed up with email/password connect Drive from the dashboard
  with Google Identity Services (same `drive.file` scope, same client ID).
- `workspace.json` lives only in the user's Drive. Deleting the file from
  Drive deletes the Phase 1 data; the app never copies it to a server.

## Shopify settings (Settings section on `/dashboard#shopify-settings`)

The dashboard's **Settings — Shopify** section lets each user add their own
Shopify app values from the frontend:

- Shopify store domain (e.g. `example.myshopify.com`) and API version (`2025-01`)
- `SHOPIFY_API_URL` — auto-filled as `https://{store}/admin/api/{version}`, editable
- `SHOPIFY_CLIENT_ID` — text field
- `SHOPIFY_CLIENT_SECRET` — masked field with Show/Hide
- `SHOPIFY_OAUTH_URL` — auto-filled as `https://{store}/admin/oauth/access_token`, editable

On **Save**, the values are encrypted with the user's security passphrase
(PBKDF2 + AES-GCM, at least 12 characters) and written to
`shopify-connection.json` in the user's own Drive `ShipmentFlow` folder —
the same encrypted connection file Phase 2 sync will use (any existing
access token / courier fields are preserved). **Load saved settings**
decrypts them back into this tab with the same passphrase. The secret is
never stored in plain text, `localStorage`, a central database, or Vercel
env vars by this form. Saving requires Drive to be connected first.

## Local setup

```bash
npm install
cp .env.example .env.local   # fill the three NEXT_PUBLIC_* values
npm run dev                  # http://localhost:3000
```

## Deploying on Vercel (SaaS)

The Vercel project (`shipmentflow-saas`, framework: Next.js) is connected to
this GitHub repository. Every push to the production branch deploys
automatically; other branches get preview deployments.

1. **Environment variables** — Vercel → Project → Settings → Environment
   Variables (Production + Preview + Development):
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `NEXT_PUBLIC_GOOGLE_CLIENT_ID`
2. **Supabase** → Authentication → URL Configuration:
   - Site URL: your production URL (e.g. `https://shipmentflow-static.vercel.app`)
   - Redirect URLs: `https://your-production-domain/**`,
     `http://localhost:3000/**`, and your Vercel preview pattern
     (e.g. `https://*-your-team-slug.vercel.app/**`) if you test previews.
3. **Supabase** → Authentication → Providers → Google: enabled, with the
   Google **Client ID + Client Secret** from Google Cloud Console.
4. **Google Cloud Console** → APIs & Services → Credentials → OAuth Web client:
   - Authorized JavaScript origins: production domain + `http://localhost:3000`
   - Authorized redirect URI: `https://<your-project-ref>.supabase.co/auth/v1/callback`
   - Enable the Google Drive API for the project.
   - While the consent screen is in *Testing* mode, add each test user
     (your own Google account) under OAuth consent screen → Test users.
5. Push / merge to the production branch and confirm the deployment is
   **READY** in Vercel. Production URL: `https://shipmentflow-static.vercel.app`

> Secrets rule: the Google client **secret** and any Supabase service-role
> key never go into Git, chat, or `NEXT_PUBLIC_*` variables.

## Verify Phase 1 after deploy

1. Open `/signup`, create an account with email + password, confirm via email.
2. Log in — you land on `/dashboard`.
3. Click **Connect Google Drive**, approve the Google consent screen.
4. Edit display name / workspace name / notes → **Save to Drive**.
5. Open Drive: `ShipmentFlow/workspace.json` should contain exactly that data.
6. Try `/demo` and `/legacy-dashboard.html` — both should bounce away (hold).
7. Log out with a different Google account and confirm its Drive is separate.

## Repository map (Phase 1)

```text
app/page.jsx                    Phase 1 landing (logged-in → /dashboard)
app/login, app/signup           auth pages
app/forgot-password, app/reset-password
app/auth/callback/route.js      OAuth callback + Drive-token handoff
app/dashboard/page.jsx          protected Phase 1 workspace
components/AuthForm.jsx         login/signup form (email + Google)
components/DriveWorkspace.jsx   account + Drive connect + Drive data editor
lib/features.js                 PHASE1_ONLY flag + held-feature list
lib/feature-hold.js             503 guard for held API routes
lib/drive.js                    Drive folder/file helpers (any JSON file)
lib/drive-session.js            tab-scoped Drive token storage
middleware.js                   protects /dashboard, holds legacy HTML
apps-script/, public/legacy-*, lib/legacy-*, components/Dashboard.jsx
                                held Phase 2 code (kept, not routed)
```

## Security checklist

- Use each user's own Google account/Drive; never a shared connector account.
- Keep tokens and OAuth secrets out of Git and chat.
- The `drive.file` scope means the app can only see files it created —
  it cannot browse the user's whole Drive.
- Test in production with your own account before inviting customers.

# ShipmentFlow Logistics Control Center

**One calm dashboard for delayed orders, courier synchronization, failed deliveries, and shipment search.**

A self-contained **Google Apps Script + HTML/CSS/JavaScript** project for Pakistan e-commerce operations. It connects **Shopify**, **PostEx**, and **Rocket Courier**, with scheduled automation and email alerts—without a separate Flask, React, or database server.

The repository also includes a dependency-free **public SaaS MVP** at `index.html`: a responsive landing page with an interactive, fictional shipment-tracking demo, ready for static Vercel deployment.

> **Public demo:** Open `index.html` for the SaaS landing page and browser tracking demo. **Apps Script dashboard:** open `apps-script/Index.html` for the full operations dashboard. Live Shopify/PostEx/Rocket data requires your own private Apps Script deployment and API credentials.

## Watch the project demo

[![ShipmentFlow dashboard product demo](docs/demo-poster.png)](docs/demo.mp4)

**[▶ Play the captioned demo video](docs/demo.mp4)** · [Open the browser demo](apps-script/Index.html)

The included video is a short, captioned 720p product overview with no audio. It uses sample data only and does not contain customer records or credentials.

---

## Project at a glance

| Area | Details |
|---|---|
| Product | ShipmentFlow logistics and complaint operations dashboard |
| Platform | Google Apps Script V8 web app |
| Frontend | Responsive HTML, CSS, and vanilla JavaScript |
| Backend | Apps Script server functions called with `google.script.run` |
| Integrations | Shopify Admin API/GraphQL, PostEx, Rocket Courier |
| Storage | Google Drive JSON files + Apps Script properties/cache |
| Automation | Hourly sync/cache refresh, 5-minute failed-delivery radar, daily SLA reminders |
| Timezone | `Asia/Karachi` for Pakistan dates and schedules |
| Default access | Signed-in Google users (`ANYONE_WITH_GOOGLE_ACCOUNT`) |

## Features

### 1. Complaint Tracker
- Delayed-order snapshot with KPI cards and age-distribution chart.
- Search, filters, sorting, bulk actions, and complaint aging.
- Per-city delay limits with a configurable default for other cities.
- CSV and PDF reports, plus customizable dashboard branding.

### 2. Delivery Status Sync
- PostEx-to-Shopify status synchronization using a priority rule engine.
- Sindh delay threshold: **3 days**; other regions: **5 days**.
- Stale shipment detection after **2 days** without movement.
- Single-tracking timeline with an explanation of the selected status.
- Reviewed manual overrides with an authorized-staff allowlist.

### 3. Delay Tracker
- Import `.xlsx`, `.xls`, or `.csv` order sheets in the browser.
- Automatic date/city detection and region-based delay analysis.
- Filter, select, copy, and export delayed-order reports.
- Optional PDF branding and customizable report filenames.

### 4. Failed Deliveries
- Finds Shopify orders marked as failed deliveries/returns.
- Tracks the return-to-merchant-warehouse workflow.
- **24-hour return SLA timer** with overdue email notifications.
- Hide orders, configure recipients, and export selected reports.

### 5. Failed Delivery Radar
- Checks for new failed orders every **5 minutes** when enabled.
- Sends one alert per newly detected order instead of repeating emails.
- Keeps alert history and supports manual/test emails.

### 6. Logistics Search
- Search by Shopify order number or courier tracking number.
- Looks across Shopify, PostEx, and Rocket Courier.
- Detects the courier, retrieves shipment details, and checks return status.

## What technologies are used?

| Technology | Purpose in this project |
|---|---|
| **Google Apps Script V8** | Server-side business logic and web-app entry point |
| **HtmlService** | Serves the dashboard HTML |
| **`google.script.run`** | Connects browser actions to Apps Script functions |
| **Shopify Admin API / GraphQL** | Orders, fulfillments, returns, and status updates |
| **PostEx API** | Courier tracking, bulk tracking, and delivery history |
| **Rocket Courier API** | Rocket tracking and charge lookups |
| **UrlFetchApp** | Secure server-to-server API requests |
| **Script Properties** | Keeps API credentials and configuration out of source code |
| **Google DriveApp** | Stores complaint, settings, cache, and logo JSON files |
| **CacheService** | Caches tokens and selected lookup responses |
| **LockService** | Prevents overlapping scheduled jobs |
| **ScriptApp triggers** | Hourly, 5-minute, and daily automation |
| **MailApp** | Failed-delivery and SLA email alerts |
| **SheetJS (xlsx)** | Browser-side Excel/CSV import |
| **jsPDF + autoTable** | CSV/PDF report generation support |
| **Google Fonts** | Dashboard typography |

No API secrets are stored in this repository. Add them in the Apps Script project instead.

## How the data flows

```text
 Browser dashboard (Index.html)
          │ google.script.run
          ▼
 Google Apps Script server modules
          │ UrlFetchApp
          ├── Shopify  → orders, fulfillments, returns
          ├── PostEx   → tracking and delivery history
          └── Rocket   → tracking and charges
          │
          ├── DriveApp  → JSON data and snapshots
          ├── CacheService / LockService
          └── MailApp   → alert emails
```

The dashboard reads cached snapshots for quick loading. Scheduled jobs refresh those snapshots and synchronize delivery statuses in the background.

## Repository structure

```text
.
├── index.html                   # Public SaaS landing page + tracking demo
├── styles.css                   # Responsive public/demo styling
├── app.js                       # Fictional browser-only tracking demo
├── vercel.json                  # Static Vercel configuration
├── apps-script/
│   ├── appsscript.json          # Apps Script manifest and web-app settings
│   ├── Code.gs                  # Shared config, auth, Drive storage, dashboard API
│   ├── DeliveryStatusSync.gs    # PostEx → Shopify rule engine and overrides
│   ├── LogisticsSearch.gs       # Cross-courier shipment search
│   ├── DelayTracker.gs          # Delay analysis and Shopify delay helper
│   ├── FailedDeliveries.gs      # Failed-return monitoring and 24h SLA alerts
│   ├── FailedDeliveryRadar.gs   # 5-minute new-failure email radar
│   ├── AutoRefresh.gs           # Hourly cache and sync trigger management
│   └── Index.html               # Responsive dashboard + browser demo mode
├── docs/
│   ├── demo-poster.png          # README preview image
│   └── demo.mp4                 # Captioned product demonstration
├── .gitignore
└── README.md
```

## Legacy static demo and Vercel deployment

The root static site is a **public MVP only**. Its tracking results use fictional sample shipments `SF1001`, `SF1002`, and `SF1003`, all stored in `app.js` for demonstration. It does not expose live customer records, Drive data, API tokens, or server-side credentials. The full-stack Next.js SaaS is in `app/`.

### Local preview

Open `index.html` in a browser, or run `python3 -m http.server 8000` from the repository root and visit `http://localhost:8000`. No npm install or build step is required.

### Deploy the public MVP on Vercel

1. Create a [Vercel](https://vercel.com/) account and push this repository to GitHub.
2. Import `Dady735/loom-app` into Vercel.
3. Use the static-site defaults: framework **Other**, build command empty, output directory **`.`** (repository root).
4. Deploy. The public page and tracking demo will be available on Vercel's generated HTTPS URL.

> Vercel hosts only the public static files. Connect the full dashboard to courier and Shopify integrations separately through your private Apps Script web app; do not publish Script Properties, OAuth credentials, or customer JSON files.

## Apps Script quick start

### Roman Urdu quick guide

1. [Google Apps Script](https://script.google.com/) par naya project banao.
2. `apps-script/` ke saare files upload karo.
3. **Project Settings → Script Properties** mein apni API values add karo.
4. Editor se `syncCheckToken` aur `autoRefreshInstall` run karo.
5. Phir `autoRefreshRunNow` run karke pehla snapshot banao.
6. **Deploy → New deployment → Web app** se dashboard deploy karo.
7. Browser mein `apps-script/Index.html` kholkar demo mode bhi dekh sakte ho.

### Detailed setup

#### 1. Create and upload the Apps Script project

1. Open [script.google.com](https://script.google.com/) and create a new project.
2. Upload every file in [`apps-script/`](apps-script/):
   - `.gs` files are the server-side modules.
   - `Index.html` is the dashboard UI.
   - `appsscript.json` is the project manifest.
3. Save the project. No npm install or build step is required.

#### 2. Add Script Properties

Open **Project Settings → Script Properties** and add your own values:

| Property | Required? | Purpose |
|---|---|---|
| `SHOPIFY_OAUTH_URL` | Yes | Endpoint that exchanges your client credentials for a Shopify access token |
| `SHOPIFY_CLIENT_ID` | Yes | Shopify/custom OAuth client ID |
| `SHOPIFY_CLIENT_SECRET` | Yes | Shopify/custom OAuth client secret |
| `SHOPIFY_API_URL` | Yes | Shopify Admin API base URL for your store and API version |
| `POSTEX_TOKEN` | Yes | PostEx integration token |
| `ROCKET_TOKEN` | For Rocket search | Rocket Courier API token |
| `ROCKET_CLIENT_ID` | For Rocket search | Rocket Courier client ID |
| `FD_ALERT_EMAILS` | Optional | Default Failed Deliveries alert recipients |
| `FA_ALERT_EMAILS` | Optional | Default Failed Delivery Radar recipients |
| `SYNC_OVERRIDE_ALLOWED_EMAILS` | Optional | Staff emails allowed to use reviewed manual overrides |

**Note:** Script property names are case-sensitive. The dashboard can also save alert recipients later from its settings panels.

Do not paste real secrets into `README.md`, `.gs` files, or Git commits.

#### 3. Authorize and test

From the Apps Script editor, run these functions in order:

1. `syncCheckToken` — verifies that Shopify authentication is available.
2. `autoRefreshInstall` — installs the hourly complaint-cache and delivery-sync triggers.
3. `autoRefreshRunNow` — creates the first dashboard snapshot.
4. Open the deployed dashboard and configure alert emails/schedules.
5. Use `installFailedDeliveryTimer` for the daily Failed Deliveries SLA trigger. Enable Failed Delivery Radar from its dashboard settings to install its 5-minute trigger.

Review the Google authorization prompts carefully. The manifest requests the scopes needed for Drive, external requests, script triggers, and email.

#### 4. Deploy the web app

1. Choose **Deploy → New deployment → Web app**.
2. Set **Execute as** to **Me**.
3. Set **Who has access** to **Anyone with Google account** for the safer default. The included manifest uses `ANYONE_WITH_GOOGLE_ACCOUNT`.
4. Deploy and open the generated `/exec` URL.
5. After changing server code or HTML, create a **new version** and update the web-app deployment.

> The dashboard can contain customer and order information. If you intentionally choose public access, review that decision carefully and restrict access wherever possible.

## Browser demo mode

`Index.html` automatically detects when it is opened outside Apps Script and uses sample data. This makes the UI easy to explore before connecting live accounts.

- **Demo mode:** sample orders, tracking histories, and alert states; no live API calls.
- **Deployed mode:** browser actions call the Apps Script functions through `google.script.run`.
- Excel/PDF libraries and Google Fonts are loaded from public CDNs, so those enhancements need internet access.

## Data and automation notes

The project creates these Drive JSON files on first use:

- `complaints_db.json` — complaint tracking dates
- `complaints_settings.json` — city limits and default threshold
- `dashboard_cache.json` — dashboard snapshot
- `dashboard_logo.json` — optional dashboard branding

They are intentionally excluded by `.gitignore`. Protect the Google account that owns them and keep a backup of important operational data.

Scheduled behavior:

| Job | Cadence | What it does |
|---|---|---|
| Complaint dashboard cache | Hourly | Refreshes the delayed-order snapshot |
| Delivery Status Sync | Hourly | Synchronizes a rolling 180-day order window |
| Failed Delivery Radar | Every 5 minutes when enabled | Detects new failed orders and sends one email per order |
| Failed Deliveries SLA check | Daily at the configured Pakistan-time hour | Sends overdue return reminders |

## Troubleshooting

| Symptom | Check |
|---|---|
| `Shopify authentication failed` | Confirm all four Shopify properties and run `syncCheckToken`. |
| PostEx returns `HTTP 401/403` | Check `POSTEX_TOKEN` and the integration's permissions. |
| Rocket lookup says credentials missing | Add `ROCKET_TOKEN` and `ROCKET_CLIENT_ID`. |
| Dashboard has no fresh data | Run `autoRefreshRunNow`, then check `autoRefreshStatus`. |
| Alerts are not sent | Save valid recipient emails, enable the relevant radar, and run its test-email action. |
| Excel/PDF features do not load | Check CDN/network access; the rest of the dashboard still works. |
| Web app still shows old code | Create a new deployment version after editing. |

## Security checklist

- Keep credentials only in **Script Properties**.
- Do not commit Drive JSON files, order exports, or customer information.
- Prefer signed-in Google users for web-app access.
- Test manual overrides in a sandbox before using them in production.
- Review Apps Script execution logs and alert recipients regularly.

---

**Built as a focused operations toolkit:** Shopify + PostEx + Rocket Courier, powered by Google Apps Script, with a polished dashboard and automation included.

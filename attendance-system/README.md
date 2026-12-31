# Attendance & Salary Management System

Two Flutter Android apps sharing one Supabase (PostgreSQL + Auth) project:

- **Admin app** (`apps/admin_app`) — dashboard, employee management,
  schedules & salary settings, attendance/holiday/leave management,
  payroll calculation, CSV/PDF reports, audit log, Employee-APK sharing.
- **Employee app** (`apps/employee_app`) — Org Code + Employee ID login,
  TIME IN / TIME OUT, **fully offline punches (SQLite) with automatic
  idempotent sync**, history. No salary data access (RLS-enforced).

Shared salary/attendance logic lives in one pure-Dart package
(`packages/attendance_core`) with unit tests, so both apps always agree.

```text
attendance-system/
├── README.md                  ← you are here
├── docs/
│   ├── SUPABASE_SETUP.md      schema, RLS, first admin, security checks
│   ├── BUILD_AND_INSTALL.md   Flutter setup, build scripts, CI, signing
│   ├── ARCHITECTURE_AND_DECISIONS.md   sync protocol, payroll rules, assumptions
│   └── TESTING_REPORT.md      what was verified, Phase-5 field checklist
├── supabase/
│   ├── migrations/            001_schema.sql + 002_rls_and_triggers.sql
│   ├── functions/create-employee/   optional server-side user creation
│   └── seed_first_admin.sql.example
├── packages/attendance_core/  calculators + models + tests (pure Dart)
├── apps/admin_app/            Admin APK source (incl. android/)
├── apps/employee_app/         Employee APK source (incl. android/)
└── scripts/
    ├── bootstrap_gradle_wrapper.sh
    └── build-apks.sh          tests + analyze + BOTH APKs → dist/
```

## ⚠ Build-environment honesty

The sandbox this was authored in has **no Flutter, Dart, Java, or Android
SDK**, and Google's download hosts are unreachable from it, so **no APK
was compiled here** (your rule: state the limitation, deliver buildable
source + exact commands). `TESTING_REPORT.md` details what *was*
verified (SQL via the real PostgreSQL parser, all Dart files
syntax-parsed, XML/icons validated) and what still needs a Flutter
machine or CI: `flutter analyze`, `dart test`, and the APK builds
themselves — the included GitHub Actions workflow runs all of them.

**Get the APKs fastest:** GitHub → Actions → *Build Attendance APKs* →
Run workflow (set `SUPABASE_URL` / `SUPABASE_ANON_KEY` repo variables
first) → download the `admin-app-apk` and `employee-app-apk` artifacts.

## Quick start

1. **Supabase:** create a project → run `001_schema.sql`, then
   `002_rls_and_triggers.sql` in the SQL Editor → disable *Confirm email*
   → create org + first admin per `docs/SUPABASE_SETUP.md`.
2. **Build:** `docs/BUILD_AND_INSTALL.md` (one-command script or CI).
3. **Admin:** sign in → Settings (currency/timezone) → Employees → Add
   Employee (creates the login, schedule, salary settings).
4. **Distribute:** Admin → Settings → **Download Employee APK** → share
   the one common APK (WhatsApp/Bluetooth/…). Employees install it, sign
   in with **Organization Code + Employee ID + password**, and punch
   TIME IN / TIME OUT — online or off.

## Key rules implemented

- Per-employee shift, grace period, weekly-offs (Sun=0…Sat=6), and
  late/early policies: `none | fixed | per_minute | double_per_minute |
  per_hour` — double only when explicitly configured
  (20 min × Rs2 × 2 = Rs80 in tests).
- Monthly / daily / hourly salary; absent, late, early-departure, leave
  (paid/unpaid/half) deductions; optional overtime multiplier.
- Holidays never count as absence/deduction; approved-leave rules are
  configurable; weekly offs per employee; org-wide or per-employee
  date holidays (incl. yearly repeats).
- Offline-first punches: SQLite → append-only events (client UUIDs,
  original device timestamps preserved, `is_offline` audit flag) →
  server trigger materializes attendance exactly once. Employees cannot
  edit timestamps or read salary data (RLS, not just UI).
- Every admin modification of history is audit-logged with previous/new
  values, actor, timestamp, and reason.
- No service-role key in either APK; config via `--dart-define` only.

## Decisions to confirm (see Architecture doc for alternatives)

1. **Employee ID is globally unique** (login is by ID; synthetic Auth
   email derived from Org Code + ID). Per-org duplicate IDs would need
   email-based login instead.
2. Supabase **"Confirm email" must be OFF** for employee accounts
   (synthetic inboxes). Employee creation works via a throwaway client
   by default, or via the optional Edge Function
   (`USE_EDGE_FUNCTION=true`) which also enables in-app password resets.
3. One **common Employee APK** for everybody (bundled into the Admin APK
   by the build script/CI, or hosted at `employee_apk_url`).
4. Same-day shifts only (no overnight shifts yet).

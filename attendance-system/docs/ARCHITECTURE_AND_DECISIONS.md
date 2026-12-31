# Architecture & Decisions

## Shape

```
attendance-system/
  supabase/
    migrations/001_schema.sql          13 tables, constraints, indexes
    migrations/002_rls_and_triggers.sql RLS, helpers, triggers, grants
    functions/create-employee/          optional server-side user creation
    seed_first_admin.sql.example       first-org/admin template
  packages/attendance_core/             PURE Dart (no Flutter/network)
    attendance_calculator.dart          shift → late/early/working/overtime
    salary_calculator.dart              monthly payroll rules + tests
    models.dart                         shared row models (fromMap)
    auth_ids.dart                       synthetic-email derivation, weekday
  apps/admin_app/                       Admin APK (indigo, full control)
  apps/employee_app/                    Employee APK (teal, minimal)
  scripts/                              bootstrap wrapper, build both APKs
  docs/
.github/workflows/build-attendance-apks.yml   CI: tests + analyze + APKs
```

State management is **Riverpod** in both apps; UI is **Material 3**
light/dark (system). The two apps share only `attendance_core` — no shared
UI, so each APK stays independently understandable and buildable.

## Data model

`organizations`, `profiles` (1:1 with Auth users; holds org + role),
`employees`, `work_schedules` (shift/grace/weekly-off per employee),
`salary_settings` (per-employee type, amounts, late/early policies, leave
rule, overtime), `attendance` (one materialized row per employee/day),
`attendance_events` (append-only punches), `holidays` (org-wide or
per-employee, optional yearly recurrence), `leaves`, `salary_records` +
`salary_deductions` (saved payroll + itemized lines), `audit_logs`,
`organization_settings` (currency, timezone, Employee APK URL).

Weekly-off days use **Postgres numbering: Sunday=0 … Saturday=6**
(`attendance_core.postgresDow` converts Dart weekdays).

## Attendance & offline sync protocol

1. Employee taps TIME IN/OUT → app validates against **today's local
   events** (duplicate Time In and Time Out-without-In are blocked in the
   UI *and* by the append-only event design).
2. The punch is written to **SQLite first** (`sqflite` — chosen over Drift
   to avoid a code-generation step in this hand-delivered codebase; the
   interface is isolated in `local_db.dart` if you later migrate) with a
   **client-generated UUID**, device timestamp, and an `is_offline` flag
   (connectivity at record time). It works identically offline.
3. Sync (on punch when online, on connectivity regain, on app resume/
   pull-to-refresh, manual "Sync now") pushes pending events with
   `upsert(onConflict: id, ignoreDuplicates: true)` — retries can never
   duplicate. Failed rows keep `retry_count`/`last_error` and retry.
4. Server trigger `apply_attendance_event()` materializes `attendance`:
   first Time In of the day wins; Time Out only fills an empty slot;
   `attendance_date` is **recomputed server-side** from
   `device_timestamp` in the organization's timezone. Device timestamps are
   preserved verbatim; `server_timestamp` (DB default) is the audit time.
   **Offline timestamps are device-asserted, not independently verified** —
   hence the `is_offline` audit flag end-to-end (event → attendance →
   admin lists show "Offline punch").
5. Employee app then pulls fresh `attendance`/schedule/holidays into its
   cache, so history and the next offline session are complete.

Employees have **no write policy on `attendance`** and no access to salary
tables at all (002 SQL) — tampering via the API is denied by RLS, not just
hidden in UI. Admin manual edits update `attendance` and always require a
reason stored in `audit_logs` (previous/new values + actor + timestamp).

## Payroll rules (single source: `salary_calculator.dart`)

Caller supplies every calendar day of the month. Highlights:

- Absent deduction (monthly): `monthlySalary / calendarDays` per absent
  **working** day. Weekly-offs/holidays/approved leave are never absent.
- Late/early policies are configurable per employee: `none`, `fixed`,
  `per_minute`, `double_per_minute`, `per_hour` (ceil). Double is explicit
  opt-in (e.g. 20 min × Rs2 × 2 = Rs80), never automatic.
- Approved leave follows the employee's `leave_deduction_rule`:
  paid / unpaid / half. Leave falling on a weekly-off/holiday costs nothing.
- Daily wage: paid per worked day + paid/half leave days (unworked
  off-days unpaid). Hourly: paid working minutes (+paid leave credited at
  scheduled shift length). Overtime (optional, per-employee toggle +
  multiplier, default 1.5×) pays minutes past shift-end at the derived
  hourly rate; for hourly staff those minutes are paid via the overtime
  line only (no double straight-time).
- Final = base − absent − leave − late − early + overtime + other
  adjustments, floored at 0, rounded to 2dp. Saved with itemized
  `salary_deductions` lines for exactly the amounts subtracted.

## Identity decisions (please confirm — these are the product assumptions)

1. **Employee login = Organization Code + Employee ID + password.**
   Supabase Auth needs an email, so the app derives a deterministic
   synthetic email `emp.<org>.<employee_id>@attend.local`. Consequence:
   **`employee_code` is globally unique** (DB constraint), because login
   is by Employee ID without a pre-auth lookup (RLS forbids pre-auth
   queries). Same IDs in different orgs are therefore not allowed — tell
   us if you need per-org IDs and we'll switch login to email-based.
2. **Admin creates employee Auth users without any service-role key in the
   APK** (throwaway secondary client, or the optional Edge Function).
   Requires Supabase "Confirm email" OFF (synthetic inboxes don't exist).
3. **Deactivation** = `employees.employment_status=inactive` +
   `profiles.is_active=false` (blocks login and, via RLS helpers, all data
   access). The Auth user is kept so reactivation is instant and history
   survives.
4. **Admin "Download Employee APK"**: the Admin build bundles the common
   Employee APK (`scripts/build-apks.sh` / CI do this automatically) and
   shares it via the Android share sheet; otherwise it opens the
   organization’s `employee_apk_url`. One APK for everyone — never
   per-employee builds.
5. **Shifts are same-day** (no overnight shifts). If night shifts are
   needed, `attendance_calculator.dart` is the one place to extend.
6. **One organization per deployment** is the tested shape (the schema and
   RLS fully support multiple orgs in one project, and admins are scoped
   to theirs; multi-org verification is in the testing checklist).

## Known limitations (honest list)

- Offline-mode reopening uses the cached profile on the device; punches
  recorded then are flagged offline and only reach the server after a real
  online sign-in (by design — the server must verify the user).
- Device clocks can be wrong/forged; server recomputes the *date* in org
  timezone but punch *times* remain device-asserted (flagged in UI/audit).
  GPS/geofencing was out of scope.
- Password reset from the Admin app requires the optional Edge Function;
  without it, use the Supabase Dashboard (see setup doc).
- Reports export CSV (Excel-openable) and PDF tables; no native `.xlsx`.
- `flutter analyze` cleanliness and APK builds must be re-verified on a
  Flutter machine / in CI — see `TESTING_REPORT.md` for what was and
  wasn't exercised in the authoring environment.

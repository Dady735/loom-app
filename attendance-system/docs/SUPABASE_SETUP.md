# Supabase Setup

One shared Supabase project serves both apps (`admin_app` + `employee_app`).
PostgreSQL + Supabase Auth + Row Level Security. **No service-role key ever
ships in an APK.**

## 1. Create the project

1. [supabase.com](https://supabase.com) → New project (pick a region close to
   your users, e.g. Singapore/Western US).
2. Wait for provisioning. Note **Project URL** and the **anon public key**
   (Settings → API). You'll pass them to Flutter with `--dart-define —`
   see `BUILD_AND_INSTALL.md`.

## 2. Run the schema (in this order)

Supabase Dashboard → **SQL Editor** → run each file completely:

1. `supabase/migrations/001_schema.sql` — 13 tables, constraints, indexes.
2. `supabase/migrations/002_rls_and_triggers.sql` — RLS policies, helper
   functions, profile-creation trigger, attendance-event trigger.

(If you use the Supabase CLI instead: copy `supabase/migrations/*.sql` into
your CLI project and `supabase db push`. Function names/files already follow
the `00N_name.sql` ordering convention.)

## 3. Auth settings (important)

Dashboard → **Authentication → Providers → Email**:

- **Disable "Confirm email"**. Employee accounts use synthetic emails
  (`emp.<org>.<employee_id>@attend.local`) with no inbox, so confirmation
  mail could never be clicked. Admin accounts are created by you directly
  in the Dashboard (step 4), so disabling confirmation is safe here.
- Keep "Secure email change" as is; you are not using mail flows.
- Password minimum length: the apps enforce ≥ 6; raise it here if your
  policy requires more (employee creation will then fail with Supabase's
  message).

Dashboard → **Authentication → URL Configuration**: not needed for the
mobile apps (no OAuth/deep links), leave defaults.

## 4. Create your organization + first admin

Follow `supabase/seed_first_admin.sql.example` (it's a commented template):

1. Run its **Step A** SQL to insert your organization + settings row.
   Save the returned organization `id`.
2. Dashboard → **Authentication → Users → Add user**:
   - Email: a real admin email you control, strong password, **Auto-confirm**
     user ON.
   - **User metadata** (JSON):
     `{"organization_id": "<id from step A>", "role": "admin", "full_name": "Your Name"}`
3. The `handle_new_user()` trigger creates the matching `profiles` row.
   Run the template's **Step B** query to verify `role = 'admin'`.

From now on, everything else (organizations' employees) is managed from the
Admin app — no more SQL.

## 5. Create employees (Admin app)

Admin app → Employees → **Add Employee** creates, in one flow:

1. a Supabase Auth user (synthetic email derived from Organization Code +
   Employee ID),
2. the `profiles` row (via trigger, role `employee`),
3. `employees`, `work_schedules`, and `salary_settings` rows,
4. an `audit_logs` entry.

Two supported creation paths:

| Path | How | Config |
|---|---|---|
| **A (default)** | Throwaway secondary Supabase client in the Admin app calls `signUp` with the anon key. No privileged key in the APK; requires step 3 (confirm-email OFF). | default build |
| **B (optional, hardened)** | Admin app calls the `create-employee` Edge Function; the service-role key exists only as a server secret. Also enables in-app password resets. | build Admin with `--dart-define=USE_EDGE_FUNCTION=true` + deploy function below |

### Deploying the Edge Function (path B, optional)

```bash
supabase functions deploy create-employee
# SUPABASE_SERVICE_ROLE_KEY is provided automatically as a secret in
# Supabase-hosted projects (verify under Project Settings → Edge Functions).
```

The function re-verifies the caller is an active admin of the same
organization before creating/resetting anything.

> **Password resets:** with path A, reset an employee password in the
> Supabase Dashboard (Authentication → Users → select user → Send password
> recovery is NOT usable for synthetic inboxes — instead use
> "Reset password" via the Dashboard user actions if available, or deploy
> path B and use Admin app → Edit Employee → Reset Employee Password).

## 6. Verify security before going live (5 minutes)

Run these checks with the apps (or SQL Editor **as** test users via
Dashboard → Authentication → "View as"? simplest: use the apps):

1. **Org isolation:** create two orgs (SQL insert like Step A for a second
   org + its admin). Admin of Org 1 must never see Org 2 employees — every
   Admin screen is org-scoped and RLS enforces it server-side.
2. **Employee salary denial:** sign in as an employee; the Employee app
   never queries salary tables. Direct API check (optional): with the
   employee's JWT, `GET /rest/v1/salary_settings` returns 403/empty —
   RLS has no employee policy on salary tables.
3. **Employee own-data only:** Employee app history shows only that
   employee's days even for the same Employee ID pattern in another org
   (Employee IDs are globally unique — see Architecture doc).
4. **Tamper resistance:** as an employee, attempt
   `PATCH /rest/v1/attendance` — RLS denies it (no employee write policy);
   punches only enter via append-only `attendance_events`.

## 7. Things you should NOT do

- Never put the **service_role** key in Flutter `--dart-define`, source,
  or CI variables for the apps. It bypasses RLS entirely.
- Never disable RLS on salary tables "temporarily".
- Do not reuse the anon key of a *different* project in the two apps —
  both apps must point at the same project.

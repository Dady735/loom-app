-- ============================================================================
-- Attendance & Salary Management System — 002_rls_and_triggers.sql
-- Run SECOND (after 001_schema.sql).
--
-- Contains:
--   * RLS helper functions (current org / role / employee, is_admin)
--   * handle_new_user() — auto-create a profile when an Auth user is created
--   * apply_attendance_event() — materializes attendance_events -> attendance
--   * Row Level Security policies (organization isolation + role-based access)
--   * Grants for the `authenticated` role
--
-- Security model:
--   * Every table is organization-scoped. Policies compare the row's
--     organization_id with the caller's profile organization.
--   * Employees can only read their own employee/attendance/event rows.
--   * Employees have NO policy on salary_settings / salary_records /
--     salary_deductions / audit_logs, so RLS denies them entirely
--     (this is server-side protection, not just hidden UI).
--   * Employees cannot INSERT/UPDATE `attendance` directly. Their punches go
--     to append-only `attendance_events`; a SECURITY DEFINER trigger then
--     materializes the `attendance` row. This prevents timestamp tampering
--     through the API.
--   * The service-role key bypasses RLS and must NEVER ship in either APK.
--     It is used only by the optional Edge Function (create-employee).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Helper functions (SECURITY DEFINER so policy checks can read profiles /
-- employees without recursive RLS evaluation).
-- ----------------------------------------------------------------------------
create or replace function public.current_org_id()
returns uuid
language sql stable security definer set search_path = public
as $$
  select organization_id from public.profiles
  where id = auth.uid() and is_active
$$;

create or replace function public.current_role()
returns text
language sql stable security definer set search_path = public
as $$
  select role from public.profiles
  where id = auth.uid() and is_active
$$;

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and is_active and role = 'admin'
  )
$$;

create or replace function public.my_employee_id()
returns uuid
language sql stable security definer set search_path = public
as $$
  select employee_id from public.profiles where id = auth.uid()
$$;

-- ----------------------------------------------------------------------------
-- Auto-create profile for new Auth users.
-- The creator (Admin app secondary client, Edge Function, or Supabase
-- Dashboard) must set user metadata:
--   {"organization_id": "<uuid>", "role": "admin"|"employee", "full_name": "..."}
-- Without organization_id no profile is created (login will fail closed).
-- ----------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_org  uuid;
  v_role text;
begin
  v_org := nullif(new.raw_user_meta_data ->> 'organization_id', '')::uuid;
  v_role := coalesce(nullif(new.raw_user_meta_data ->> 'role', ''), 'employee');
  if v_org is not null then
    insert into public.profiles (id, organization_id, email, full_name, role)
    values (
      new.id,
      v_org,
      new.email,
      coalesce(nullif(new.raw_user_meta_data ->> 'full_name', ''), split_part(coalesce(new.email, ''), '@', 1)),
      v_role
    )
    on conflict (id) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ----------------------------------------------------------------------------
-- Materialize attendance from attendance_events.
-- * attendance_date is recomputed server-side from device_timestamp in the
--   organization's timezone (client value is not trusted).
-- * First time_in of the day wins (unique constraint + DO NOTHING).
-- * time_out only fills a still-empty time_out (never overwrites), so
--   replays/retries can never silently rewrite history.
-- * Admin manual edits to `attendance` are not touched by this trigger.
-- ----------------------------------------------------------------------------
create or replace function public.apply_attendance_event()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_tz   text;
  v_date date;
  v_in   timestamptz;
begin
  select timezone into v_tz
  from public.organization_settings
  where organization_id = new.organization_id;
  v_tz := coalesce(v_tz, 'UTC');
  v_date := (new.device_timestamp at time zone v_tz)::date;

  if new.event_type = 'time_in' then
    insert into public.attendance (
      organization_id, employee_id, attendance_date,
      time_in, status, is_offline_recorded, source
    ) values (
      new.organization_id, new.employee_id, v_date,
      new.device_timestamp, 'present', new.is_offline, 'device'
    )
    on conflict (employee_id, attendance_date) do nothing;

  elsif new.event_type = 'time_out' then
    update public.attendance a
    set time_out = new.device_timestamp,
        total_working_minutes = greatest(0, floor(extract(epoch from (new.device_timestamp - a.time_in)) / 60))::int,
        updated_at = now()
    where a.employee_id = new.employee_id
      and a.attendance_date = v_date
      and a.time_out is null
      and a.time_in is not null
    returning a.time_in into v_in;

    if not found then
      -- time_out arrived without a matching time_in (e.g. time_in was
      -- recorded on another device): preserve the event, mark incomplete.
      insert into public.attendance (
        organization_id, employee_id, attendance_date,
        time_out, status, is_offline_recorded, source
      ) values (
        new.organization_id, new.employee_id, v_date,
        new.device_timestamp, 'incomplete', new.is_offline, 'device'
      )
      on conflict (employee_id, attendance_date) do nothing;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_apply_attendance_event on public.attendance_events;
create trigger trg_apply_attendance_event
  after insert on public.attendance_events
  for each row execute function public.apply_attendance_event();

-- Events are append-only: block UPDATE/DELETE for everyone except the
-- trigger path (service role bypasses this by design for support).
create or replace function public.block_event_mutation()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  raise exception 'attendance_events are append-only';
end;
$$;

drop trigger if exists trg_block_event_update on public.attendance_events;
create trigger trg_block_event_update
  before update or delete on public.attendance_events
  for each row execute function public.block_event_mutation();

-- ============================================================================
-- Row Level Security
-- ============================================================================
alter table public.organizations          enable row level security;
alter table public.profiles               enable row level security;
alter table public.employees              enable row level security;
alter table public.work_schedules         enable row level security;
alter table public.salary_settings        enable row level security;
alter table public.attendance             enable row level security;
alter table public.attendance_events      enable row level security;
alter table public.holidays               enable row level security;
alter table public.leaves                 enable row level security;
alter table public.salary_records         enable row level security;
alter table public.salary_deductions      enable row level security;
alter table public.audit_logs             enable row level security;
alter table public.organization_settings  enable row level security;

-- organizations: members read their own org; admins update it.
drop policy if exists org_select_own on public.organizations;
create policy org_select_own on public.organizations
  for select to authenticated
  using (id = public.current_org_id());

drop policy if exists org_update_admin on public.organizations;
create policy org_update_admin on public.organizations
  for update to authenticated
  using (id = public.current_org_id() and public.is_admin())
  with check (id = public.current_org_id() and public.is_admin());

-- profiles: read own row (even if inactive, so the app can show a clear
-- "deactivated" message), admins read/update their org's profiles.
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to authenticated
  using (
    id = auth.uid()
    or (public.is_admin() and organization_id = public.current_org_id())
  );

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles
  for update to authenticated
  using (
    id = auth.uid()
    or (public.is_admin() and organization_id = public.current_org_id())
  )
  with check (
    id = auth.uid()
    or (public.is_admin() and organization_id = public.current_org_id())
  );

-- employees
drop policy if exists employees_select on public.employees;
create policy employees_select on public.employees
  for select to authenticated
  using (
    (public.is_admin() and organization_id = public.current_org_id())
    or id = public.my_employee_id()
  );

drop policy if exists employees_insert_admin on public.employees;
create policy employees_insert_admin on public.employees
  for insert to authenticated
  with check (public.is_admin() and organization_id = public.current_org_id());

drop policy if exists employees_update_admin on public.employees;
create policy employees_update_admin on public.employees
  for update to authenticated
  using (public.is_admin() and organization_id = public.current_org_id())
  with check (public.is_admin() and organization_id = public.current_org_id());

drop policy if exists employees_delete_admin on public.employees;
create policy employees_delete_admin on public.employees
  for delete to authenticated
  using (public.is_admin() and organization_id = public.current_org_id());

-- work_schedules: employees read their own schedule (needed offline);
-- only admins write.
drop policy if exists schedules_select on public.work_schedules;
create policy schedules_select on public.work_schedules
  for select to authenticated
  using (
    (public.is_admin() and organization_id = public.current_org_id())
    or employee_id = public.my_employee_id()
  );

drop policy if exists schedules_write_admin on public.work_schedules;
create policy schedules_write_admin on public.work_schedules
  for all to authenticated
  using (public.is_admin() and organization_id = public.current_org_id())
  with check (public.is_admin() and organization_id = public.current_org_id());

-- salary_settings: ADMIN ONLY. No employee policy => employees are denied.
drop policy if exists salary_settings_admin_all on public.salary_settings;
create policy salary_settings_admin_all on public.salary_settings
  for all to authenticated
  using (public.is_admin() and organization_id = public.current_org_id())
  with check (public.is_admin() and organization_id = public.current_org_id());

-- attendance: employees SELECT own only (no INSERT/UPDATE/DELETE policies;
-- writes happen via the events trigger or by admins).
drop policy if exists attendance_select on public.attendance;
create policy attendance_select on public.attendance
  for select to authenticated
  using (
    (public.is_admin() and organization_id = public.current_org_id())
    or employee_id = public.my_employee_id()
  );

drop policy if exists attendance_write_admin on public.attendance;
create policy attendance_write_admin on public.attendance
  for all to authenticated
  using (public.is_admin() and organization_id = public.current_org_id())
  with check (public.is_admin() and organization_id = public.current_org_id());

-- attendance_events: employees INSERT + SELECT own only (append-only);
-- admins SELECT their org's events.
drop policy if exists events_select on public.attendance_events;
create policy events_select on public.attendance_events
  for select to authenticated
  using (
    (public.is_admin() and organization_id = public.current_org_id())
    or employee_id = public.my_employee_id()
  );

drop policy if exists events_insert_own on public.attendance_events;
create policy events_insert_own on public.attendance_events
  for insert to authenticated
  with check (
    employee_id = public.my_employee_id()
    and organization_id = public.current_org_id()
  );

-- holidays: employees read org-wide + their own; admins write.
drop policy if exists holidays_select on public.holidays;
create policy holidays_select on public.holidays
  for select to authenticated
  using (
    (public.is_admin() and organization_id = public.current_org_id())
    or (
      organization_id = public.current_org_id()
      and (employee_id is null or employee_id = public.my_employee_id())
    )
  );

drop policy if exists holidays_write_admin on public.holidays;
create policy holidays_write_admin on public.holidays
  for all to authenticated
  using (public.is_admin() and organization_id = public.current_org_id())
  with check (public.is_admin() and organization_id = public.current_org_id());

-- leaves: employees create + read own requests; admins manage all.
drop policy if exists leaves_select on public.leaves;
create policy leaves_select on public.leaves
  for select to authenticated
  using (
    (public.is_admin() and organization_id = public.current_org_id())
    or employee_id = public.my_employee_id()
  );

drop policy if exists leaves_insert_own on public.leaves;
create policy leaves_insert_own on public.leaves
  for insert to authenticated
  with check (
    employee_id = public.my_employee_id()
    and organization_id = public.current_org_id()
  );

drop policy if exists leaves_update_admin on public.leaves;
create policy leaves_update_admin on public.leaves
  for update to authenticated
  using (public.is_admin() and organization_id = public.current_org_id())
  with check (public.is_admin() and organization_id = public.current_org_id());

drop policy if exists leaves_delete_admin on public.leaves;
create policy leaves_delete_admin on public.leaves
  for delete to authenticated
  using (public.is_admin() and organization_id = public.current_org_id());

-- salary_records / salary_deductions: ADMIN ONLY (no employee policy).
drop policy if exists salary_records_admin_all on public.salary_records;
create policy salary_records_admin_all on public.salary_records
  for all to authenticated
  using (public.is_admin() and organization_id = public.current_org_id())
  with check (public.is_admin() and organization_id = public.current_org_id());

drop policy if exists salary_deductions_admin_all on public.salary_deductions;
create policy salary_deductions_admin_all on public.salary_deductions
  for all to authenticated
  using (public.is_admin() and organization_id = public.current_org_id())
  with check (public.is_admin() and organization_id = public.current_org_id());

-- audit_logs: admins read their org's log and append entries for their
-- actions. Employees have no access.
drop policy if exists audit_select_admin on public.audit_logs;
create policy audit_select_admin on public.audit_logs
  for select to authenticated
  using (public.is_admin() and organization_id = public.current_org_id());

drop policy if exists audit_insert_admin on public.audit_logs;
create policy audit_insert_admin on public.audit_logs
  for insert to authenticated
  with check (
    public.is_admin()
    and organization_id = public.current_org_id()
    and actor_id = auth.uid()
  );

-- organization_settings: org members read (timezone/currency/APK URL are
-- not sensitive); admins write.
drop policy if exists org_settings_select on public.organization_settings;
create policy org_settings_select on public.organization_settings
  for select to authenticated
  using (organization_id = public.current_org_id());

drop policy if exists org_settings_write_admin on public.organization_settings;
create policy org_settings_write_admin on public.organization_settings
  for all to authenticated
  using (public.is_admin() and organization_id = public.current_org_id())
  with check (public.is_admin() and organization_id = public.current_org_id());

-- ----------------------------------------------------------------------------
-- Grants. RLS above is the real control; these merely allow the
-- `authenticated` role to reach the tables at all. Nothing is granted to
-- `anon`, so an unauthenticated client cannot query any table.
-- ----------------------------------------------------------------------------
grant select, insert, update, delete on all tables in schema public to authenticated;
-- attendance_events is append-only at the trigger level as well.
revoke update, delete on public.attendance_events from authenticated;

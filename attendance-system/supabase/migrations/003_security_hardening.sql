-- ============================================================================
-- Attendance & Salary Management System — 003_security_hardening.sql
-- Run THIRD (after 001_schema.sql and 002_rls_and_triggers.sql).
--
-- Closes two privilege-escalation paths that row-level security alone cannot
-- express, because the offending column lives on a row the user is allowed
-- to update / insert:
--
--   1. profiles.role — `profiles_update` lets a user update their OWN profile
--      row. Without a column guard an employee could run
--          update profiles set role = 'admin' where id = auth.uid();
--      and immediately pass public.is_admin(), gaining salary_settings,
--      salary_records, salary_deductions, audit_logs and every other
--      admin-only table. The trigger below only lets a non-admin change
--      their own display name (full_name), and blocks role / organization_id
--      / employee_id / is_active / email changes outright.
--
--   2. leaves.status — employees may create their own leave requests, but a
--      self-inserted row with status = 'approved' would become a paid leave
--      day and change their salary. Self-inserts are forced to 'pending';
--      only an admin can approve.
--
-- Both guards are enforced in Postgres, not in the apps, so they also hold
-- for anyone calling the Supabase REST API directly with a valid employee
-- JWT. Safe to re-run.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. profiles: block privilege escalation
-- ----------------------------------------------------------------------------
create or replace function public.guard_profile_privileges()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  -- Admins may change anything inside their own organization (the RLS
  -- policies already scope which rows they can reach).
  if public.is_admin() and new.organization_id = public.current_org_id() then
    return new;
  end if;

  if new.role is distinct from old.role then
    raise exception 'Only an administrator can change a profile role'
      using errcode = '42501';
  end if;
  if new.organization_id is distinct from old.organization_id then
    raise exception 'A profile cannot be moved between organizations'
      using errcode = '42501';
  end if;
  if new.employee_id is distinct from old.employee_id then
    raise exception 'Only an administrator can link an employee record'
      using errcode = '42501';
  end if;
  if new.is_active is distinct from old.is_active then
    raise exception 'Only an administrator can activate or deactivate a profile'
      using errcode = '42501';
  end if;
  if new.email is distinct from old.email then
    raise exception 'Only an administrator can change the profile email'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_profile_privileges on public.profiles;
create trigger trg_guard_profile_privileges
  before update on public.profiles
  for each row execute function public.guard_profile_privileges();

-- Column-level defence in depth: even if a future policy is loosened, the
-- authenticated role cannot write the sensitive columns directly.
revoke update on public.profiles from authenticated;
grant update (full_name) on public.profiles to authenticated;

-- ----------------------------------------------------------------------------
-- 2. leaves: employees can only create pending requests
-- ----------------------------------------------------------------------------
drop policy if exists leaves_insert_own on public.leaves;
create policy leaves_insert_own on public.leaves
  for insert to authenticated
  with check (
    employee_id = public.my_employee_id()
    and organization_id = public.current_org_id()
    and status = 'pending'
    and approved_by is null
  );

-- Only an administrator may move a request out of 'pending'.
create or replace function public.guard_leave_status()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if public.is_admin() then
    return new;
  end if;
  if new.status is distinct from old.status then
    raise exception 'Only an administrator can approve or reject leave'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_leave_status on public.leaves;
create trigger trg_guard_leave_status
  before update on public.leaves
  for each row execute function public.guard_leave_status();

-- ----------------------------------------------------------------------------
-- 3. attendance_events: employees may only append their own rows, and only
--    with the organization resolved server-side from their profile.
--    (The existing INSERT policy already checks both; this adds a trigger so
--    a crafted payload cannot attribute a punch to another employee even if
--    a policy is changed later.)
-- ----------------------------------------------------------------------------
create or replace function public.guard_event_insert()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  -- SECURITY DEFINER paths (service role / migrations) and admins bypass.
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;
  if new.employee_id is distinct from public.my_employee_id() then
    raise exception 'Employees can only record their own attendance'
      using errcode = '42501';
  end if;
  if new.organization_id is distinct from public.current_org_id() then
    raise exception 'Attendance event organization mismatch'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_event_insert on public.attendance_events;
create trigger trg_guard_event_insert
  before insert on public.attendance_events
  for each row execute function public.guard_event_insert();

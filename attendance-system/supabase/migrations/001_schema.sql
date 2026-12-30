-- ============================================================================
-- Attendance & Salary Management System — 001_schema.sql
-- PostgreSQL schema for Supabase (run FIRST, in the Supabase SQL Editor,
-- or via `supabase db push` if you use the Supabase CLI).
--
-- Tables:
--   organizations, profiles, employees, work_schedules, salary_settings,
--   attendance, attendance_events, holidays, leaves,
--   salary_records, salary_deductions, audit_logs, organization_settings
--
-- Run 002_rls_and_triggers.sql immediately after this file.
-- ============================================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- organizations
-- ----------------------------------------------------------------------------
create table if not exists public.organizations (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  -- Short login code typed in the Employee app (e.g. ACME). Unique.
  code       text not null unique
             check (code ~ '^[A-Za-z0-9\-]{2,20}$'),
  status     text not null default 'active'
             check (status in ('active', 'suspended')),
  created_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- profiles  (one row per Supabase Auth user; id = auth.users.id)
-- Created automatically by handle_new_user() trigger in 002 (reads
-- organization_id / role from the Auth user's metadata).
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id              uuid primary key references auth.users (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  email           text,
  full_name       text,
  role            text not null default 'employee'
                  check (role in ('admin', 'employee')),
  employee_id     uuid, -- FK added below (circular with employees.profile_id)
  is_active       boolean not null default true,
  created_at      timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- employees
-- employee_code is GLOBALLY unique (not just per-org) because employees log
-- in with Employee ID only: the Employee app derives the synthetic Auth
-- email emp.<org>.<employee_id>@attend.local from it. See docs.
-- ----------------------------------------------------------------------------
create table if not exists public.employees (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations (id) on delete cascade,
  profile_id        uuid unique references public.profiles (id) on delete set null,
  employee_code     text not null unique
                    check (employee_code ~ '^[A-Za-z0-9\-]{2,20}$'),
  full_name         text not null,
  phone             text,
  email             text,
  joining_date      date,
  employment_status text not null default 'active'
                    check (employment_status in ('active', 'inactive', 'suspended')),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

alter table public.profiles
  add constraint profiles_employee_id_fk
  foreign key (employee_id) references public.employees (id) on delete set null;

-- ----------------------------------------------------------------------------
-- work_schedules (one per employee)
-- weekly_off_days: Postgres day-of-week numbers, Sunday=0 .. Saturday=6.
-- e.g. Sunday off = {0}; Friday+Saturday off = {5,6}.
-- ----------------------------------------------------------------------------
create table if not exists public.work_schedules (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references public.organizations (id) on delete cascade,
  employee_id           uuid not null unique references public.employees (id) on delete cascade,
  shift_start           time not null,
  shift_end             time not null,
  grace_period_minutes  int not null default 0 check (grace_period_minutes >= 0),
  weekly_off_days       int[] not null default '{}'
                        check (weekly_off_days <@ '{0,1,2,3,4,5,6}'::int[]),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  check (shift_end > shift_start)
);

-- ----------------------------------------------------------------------------
-- salary_settings (one per employee) — ADMIN ONLY via RLS (see 002).
-- late_policy / early_departure_policy values:
--   none | fixed | per_minute | double_per_minute | per_hour
-- ----------------------------------------------------------------------------
create table if not exists public.salary_settings (
  id                           uuid primary key default gen_random_uuid(),
  organization_id              uuid not null references public.organizations (id) on delete cascade,
  employee_id                  uuid not null unique references public.employees (id) on delete cascade,
  salary_type                  text not null default 'monthly'
                               check (salary_type in ('monthly', 'daily', 'hourly')),
  monthly_salary               numeric(14, 2) check (monthly_salary is null or monthly_salary >= 0),
  daily_wage                   numeric(14, 2) check (daily_wage is null or daily_wage >= 0),
  hourly_wage                  numeric(14, 2) check (hourly_wage is null or hourly_wage >= 0),
  late_policy                  text not null default 'none'
                               check (late_policy in ('none', 'fixed', 'per_minute', 'double_per_minute', 'per_hour')),
  late_penalty_amount          numeric(14, 2) not null default 0 check (late_penalty_amount >= 0),
  early_departure_policy       text not null default 'none'
                               check (early_departure_policy in ('none', 'fixed', 'per_minute', 'double_per_minute', 'per_hour')),
  early_departure_penalty_amount numeric(14, 2) not null default 0 check (early_departure_penalty_amount >= 0),
  leave_deduction_rule         text not null default 'unpaid'
                               check (leave_deduction_rule in ('paid', 'unpaid', 'half')),
  enable_overtime              boolean not null default false,
  overtime_multiplier          numeric(6, 2) not null default 1.5 check (overtime_multiplier > 0),
  created_at                   timestamptz not null default now(),
  updated_at                   timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- attendance (one materialized row per employee per day)
-- Written by the attendance_events trigger (device punches) or by admins
-- (manual edits, always with an audit_logs row). Employees have NO direct
-- write access (RLS in 002) — this is what prevents timestamp tampering.
-- status: present | late | absent | incomplete | leave | holiday | weekly_off
-- ----------------------------------------------------------------------------
create table if not exists public.attendance (
  id                        uuid primary key default gen_random_uuid(),
  organization_id           uuid not null references public.organizations (id) on delete cascade,
  employee_id               uuid not null references public.employees (id) on delete cascade,
  attendance_date           date not null, -- in the organization's timezone
  time_in                   timestamptz,
  time_out                  timestamptz,
  status                    text not null default 'present'
                            check (status in ('present', 'late', 'absent', 'incomplete', 'leave', 'holiday', 'weekly_off')),
  total_working_minutes     int check (total_working_minutes is null or total_working_minutes >= 0),
  late_minutes              int not null default 0 check (late_minutes >= 0),
  early_departure_minutes   int not null default 0 check (early_departure_minutes >= 0),
  is_offline_recorded       boolean not null default false,
  source                    text not null default 'device'
                            check (source in ('device', 'admin_manual', 'system')),
  edited_by                 uuid references public.profiles (id) on delete set null,
  notes                     text,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  unique (employee_id, attendance_date)
);

-- ----------------------------------------------------------------------------
-- attendance_events (append-only punch log; the offline-sync source of truth)
-- id is generated by the Employee app device (UUID v4) BEFORE sync, so a
-- retry after a network failure upserts the same row — duplicates impossible.
-- device_timestamp = when the punch happened on the device (preserved as-is).
-- server_timestamp = when Supabase first received it (audit).
-- is_offline = the punch was recorded without connectivity (audit flag:
-- offline timestamps are device-asserted, NOT independently verified).
-- ----------------------------------------------------------------------------
create table if not exists public.attendance_events (
  id               uuid primary key,
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  employee_id      uuid not null references public.employees (id) on delete cascade,
  attendance_date  date not null, -- client-computed in org timezone; trigger recomputes authoritatively
  event_type       text not null check (event_type in ('time_in', 'time_out')),
  device_timestamp timestamptz not null,
  server_timestamp timestamptz not null default now(),
  is_offline       boolean not null default false,
  device_id        text,
  created_at       timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- holidays (employee_id NULL = applies to all employees of the org)
-- Weekly offs live in work_schedules; this table is date-specific holidays.
-- ----------------------------------------------------------------------------
create table if not exists public.holidays (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references public.organizations (id) on delete cascade,
  employee_id        uuid references public.employees (id) on delete cascade,
  holiday_date       date not null,
  holiday_name       text not null,
  is_recurring_yearly boolean not null default false,
  created_by         uuid references public.profiles (id) on delete set null,
  created_at         timestamptz not null default now()
);

create unique index if not exists holidays_org_wide_unique
  on public.holidays (organization_id, holiday_date)
  where employee_id is null;
create unique index if not exists holidays_employee_unique
  on public.holidays (organization_id, employee_id, holiday_date)
  where employee_id is not null;

-- ----------------------------------------------------------------------------
-- leaves
-- ----------------------------------------------------------------------------
create table if not exists public.leaves (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  employee_id     uuid not null references public.employees (id) on delete cascade,
  start_date      date not null,
  end_date        date not null,
  leave_type      text not null default 'leave',
  status          text not null default 'pending'
                  check (status in ('pending', 'approved', 'rejected')),
  reason          text,
  approved_by     uuid references public.profiles (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (end_date >= start_date)
);

-- ----------------------------------------------------------------------------
-- salary_records (one computed record per employee per month; admin-only)
-- ----------------------------------------------------------------------------
create table if not exists public.salary_records (
  id                        uuid primary key default gen_random_uuid(),
  organization_id           uuid not null references public.organizations (id) on delete cascade,
  employee_id               uuid not null references public.employees (id) on delete cascade,
  period_month              date not null, -- first day of the month
  salary_type               text not null,
  base_payable              numeric(14, 2) not null default 0,
  absent_deduction          numeric(14, 2) not null default 0,
  late_deduction            numeric(14, 2) not null default 0,
  early_departure_deduction numeric(14, 2) not null default 0,
  leave_deduction           numeric(14, 2) not null default 0,
  overtime_pay              numeric(14, 2) not null default 0,
  other_adjustments         numeric(14, 2) not null default 0,
  final_salary              numeric(14, 2) not null default 0,
  present_days              int not null default 0,
  absent_days               int not null default 0,
  late_minutes_total        int not null default 0,
  details                   jsonb not null default '{}'::jsonb,
  calculated_by             uuid references public.profiles (id) on delete set null,
  calculated_at             timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  unique (employee_id, period_month)
);

-- ----------------------------------------------------------------------------
-- salary_deductions (itemized lines behind a salary record; admin-only)
-- ----------------------------------------------------------------------------
create table if not exists public.salary_deductions (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  employee_id     uuid not null references public.employees (id) on delete cascade,
  salary_record_id uuid references public.salary_records (id) on delete cascade,
  deduction_type  text not null
                  check (deduction_type in ('late', 'early_departure', 'absent', 'leave', 'other')),
  deduction_date  date,
  minutes         int check (minutes is null or minutes >= 0),
  amount          numeric(14, 2) not null check (amount >= 0),
  notes           text,
  created_by      uuid references public.profiles (id) on delete set null,
  created_at      timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- audit_logs (every admin modification of historical data)
-- ----------------------------------------------------------------------------
create table if not exists public.audit_logs (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  actor_id        uuid references public.profiles (id) on delete set null,
  actor_role      text,
  entity_type     text not null, -- attendance | employee | holiday | leave | salary | schedule ...
  entity_id       uuid,
  action          text not null, -- create | update | delete | approve | reject ...
  previous_value  jsonb,
  new_value       jsonb,
  reason          text,
  created_at      timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- organization_settings (one row per organization)
-- ----------------------------------------------------------------------------
create table if not exists public.organization_settings (
  id                        uuid primary key default gen_random_uuid(),
  organization_id           uuid not null unique references public.organizations (id) on delete cascade,
  currency                  text not null default 'PKR',
  timezone                  text not null default 'Asia/Karachi',
  -- Public HTTPS URL of the common Employee APK (used by the Admin app's
  -- "Download Employee APK" button). Leave empty until you host the APK.
  employee_apk_url          text,
  allow_offline_attendance  boolean not null default true,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- Indexes
-- ----------------------------------------------------------------------------
create index if not exists idx_profiles_org        on public.profiles (organization_id);
create index if not exists idx_employees_org       on public.employees (organization_id);
create index if not exists idx_employees_status    on public.employees (organization_id, employment_status);
create index if not exists idx_schedules_employee  on public.work_schedules (employee_id);
create index if not exists idx_salary_settings_emp on public.salary_settings (employee_id);
create index if not exists idx_attendance_org_date on public.attendance (organization_id, attendance_date);
create index if not exists idx_attendance_emp_date on public.attendance (employee_id, attendance_date desc);
create index if not exists idx_events_emp_ts       on public.attendance_events (employee_id, device_timestamp desc);
create index if not exists idx_holidays_org_date   on public.holidays (organization_id, holiday_date);
create index if not exists idx_leaves_emp_status   on public.leaves (employee_id, status);
create index if not exists idx_salary_records_org  on public.salary_records (organization_id, period_month);
create index if not exists idx_salary_deductions_emp on public.salary_deductions (employee_id, deduction_date);
create index if not exists idx_audit_org_created   on public.audit_logs (organization_id, created_at desc);

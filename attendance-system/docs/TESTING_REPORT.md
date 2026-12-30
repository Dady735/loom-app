# Testing Report

## Environment used to author this delivery

| Tool | Available here? | Evidence |
|---|---|---|
| Flutter / Dart | **No** | `flutter: command not found` |
| Java / Android SDK | **No** | `java: command not found`, no `ANDROID_HOME` |
| Flutter SDK bootstrap | **Blocked** | GitHub clone works, but Dart/engine download from `storage.googleapis.com` fails (network allowlist: github/pypi/npm only); `pub.dev` and `dl.google.com` also unreachable |
| PostgreSQL grammar check | Yes (via PyPI) | `pglast` (libpg_query) installed from PyPI |
| Dart syntax check | Yes (via PyPI) | `tree-sitter-dart` |

**Consequence (per your instruction):** no APK was compiled in the
authoring sandbox, and `flutter analyze` / `dart test` could not be
executed here. The complete buildable source is delivered instead, plus
`scripts/build-apks.sh` and a GitHub Actions workflow that run the full
pipeline (tests → analyze → both APKs) on a real toolchain. Nothing below
claims a runtime test that didn't happen.

## What WAS verified here

1. **SQL syntax (real PostgreSQL parser):**
   `001_schema.sql` → 30 statements parsed OK;
   `002_rls_and_triggers.sql` → 82 statements parsed OK (libpg_query).
   PL/pgSQL function *bodies* are strings to that parser, so trigger
   logic was additionally reviewed by hand — please still run the
   SQL once in Supabase and watch for notices on first apply.
2. **Dart syntax:** all 43 `.dart` files parse with tree-sitter-dart
   with **0 errors** (this caught one real bug during development:
   a variable named `late` — a Dart keyword — since renamed).
3. **Android scaffolding:** both `AndroidManifest.xml`/styles/vector
   resources are well-formed XML; launcher PNGs are valid at all five
   densities (48–192px) and were visually inspected.
4. **Bash scripts:** `bash -n` clean for `build-apks.sh` and
   `bootstrap_gradle_wrapper.sh`.
5. **Logic review:** salary rules re-derived against the specification
   examples (incl. fixing an overtime double-pay bug for hourly staff
   found on review). Money is rounded to 2dp; final salary floors at 0.

## What the automated tests cover (run in CI / locally — not yet executed here)

`packages/attendance_core/test/` (pure Dart, `dart test`):

- `attendance_calculator_test.dart` — on-time vs grace boundary (09:15
  with 15-min grace is *not* late; 09:35 is 20 min late), early
  departure, overtime minutes, incomplete day, absent vs holiday vs
  weekly-off (Sunday=0), worked-on-off-day flagging.
- `deductionFor` — **spec example: 20 min × Rs2 × double = Rs80**,
  per-minute, fixed-once, per-hour ceil (61 min → 2 units), none=0.
- `salary_calculator_test.dart` — monthly absent = salary/31 (Rs31,000 →
  Rs1,000/day in Jan 2026 fixture), unpaid vs half vs paid leave,
  holiday never deducted, daily-wage payable-days, hourly +
  overtime-at-1.5× (straight-time exclusion), Sunday weekly-off handling.
- `auth_ids` — synthetic email determinism/case-insensitivity, Postgres
  day-of-week mapping.
- App widget tests (`apps/*/test/`) — pure formatting helpers.

CI (`.github/workflows/build-attendance-apks.yml`) runs these plus
`flutter analyze` and both release builds on every relevant push.

## Phase 5 field checklist — run these on a real phone (not done here)

Please execute and record results before production use:

1. **Happy path:** admin creates employee → employee signs in (Org Code +
   ID) → Time In → Time Out → history shows correct hours/late minutes →
   admin sees the day in Attendance, computes payroll, values match a
   hand calculation.
2. **Offline:** airplane mode → Time In/Out succeed, "Pending sync"
   badges show, history works offline → connectivity back → auto-sync,
   badges clear, admin sees punches with *original* timestamps and
   `is_offline` flag.
3. **Sync retry/idempotency:** toggle airplane mode mid-sync; force-kill
   and reopen; confirm exactly one attendance row/event per punch
   (check `attendance_events` count in SQL Editor).
4. **Duplicate guards:** second Time In same day blocked; Time Out
   without Time In blocked (also after app restart, offline).
5. **Networks:** test on Wi-Fi, mobile data, and a flaky connection
   (router throttle) per spec Phase 5.
6. **Organization isolation:** second org + admin; confirm neither admin
   nor employee of Org A can see Org B data in any screen or via direct
   REST calls with their JWT.
7. **Employee restrictions:** employee JWT → `salary_settings`,
   `salary_records`, `audit_logs` reads denied; `attendance` PATCH
   denied; other employees' rows invisible.
8. **Salary calculations:** fixture employees for each policy (none /
   fixed / per-minute / double / per-hour; early departure; monthly /
   daily / hourly; paid/unpaid/half leave; overtime on/off) vs the
   unit-test expectations.
9. **Holidays:** org-wide + per-employee + yearly holiday → not absent,
   no deduction; weekly-off config change applies next sync.
10. **Audit:** admin manual attendance edit with reason → audit log shows
    previous/new/actor/time/reason; mark absent/holiday/leave from
    Attendance → Mark Day likewise.
11. **Deactivation:** deactivate → employee login rejected with clear
    message; reactivate → same credentials work, history intact.
12. **Exports:** CSV opens in Excel with correct totals; PDF renders the
    filtered period.

## Known-risk areas to watch in first `flutter analyze` / build

- Dependency version resolution on your Flutter version (pubspecs use
  caret ranges tested-era versions; CI pins Flutter 3.32.0).
- `MemoryLocalStorage`-free secondary client: relies on the pure-Dart
  `supabase` client's default in-memory storage for the throwaway client
  (see `admin_service.dart`); failure mode is a clear StateError at
  employee creation, never affecting the admin session.
- First-run `gradle-wrapper.jar` harvest needs `flutter create` once
  (script does it automatically).

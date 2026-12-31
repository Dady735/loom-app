# Build & Install Guide

## Prerequisites (on your build machine)

| Tool | Version | Check |
|---|---|---|
| Flutter | 3.32+ (CI pins 3.32.0) | `flutter --version` |
| Dart | ships with Flutter | `dart --version` |
| JDK | 17 (Temurin/Adoptium recommended) | `java -version` |
| Android SDK | via Android Studio or cmdline-tools; accept licenses | `flutter doctor` |
| Git | any recent | `git --version` |

Run `flutter doctor` until Android toolchain shows ✓.

> **About this repo's scaffolding:** `apps/*/android/` contains the full
> Flutter 3.27+ Gradle-Kotlin-DSL template (hand-written, icons included).
> The one binary Flutter normally generates — `gradle-wrapper.jar` — is
> bootstrapped on first build by `scripts/bootstrap_gradle_wrapper.sh`
> (it harvests the wrapper from a temporary `flutter create` scaffold).
> The build script and CI run it automatically.

## Environment variables (build-time, never commit values)

Both apps read config from `--dart-define` (see `apps/*/env.example`):

| Variable | Required | Meaning |
|---|---|---|
| `SUPABASE_URL` | yes | `https://<project-ref>.supabase.co` |
| `SUPABASE_ANON_KEY` | yes | anon **public** key (safe to ship; RLS protects data) |
| `EMPLOYEE_APK_URL` | no (admin only) | default public URL of the Employee APK |
| `USE_EDGE_FUNCTION` | no (admin only) | `true` to create employees via the Edge Function |

## Option A — GitHub Actions (no local Flutter needed)

The workflow `.github/workflows/build-attendance-apks.yml` builds **both**
APKs, runs the core unit tests + `flutter analyze`, bundles the Employee
APK into the Admin APK, and uploads both as artifacts.

1. Repo **Settings → Secrets and variables → Actions → Variables**: add
   `SUPABASE_URL`, `SUPABASE_ANON_KEY` (and optionally `EMPLOYEE_APK_URL`).
   (These are *variables*, not secrets — the anon key is public by design.
   Never add the service-role key.)
2. **Actions → Build Attendance APKs → Run workflow** (choose release/debug).
3. Download artifacts `employee-app-apk` and `admin-app-apk`.

The workflow also triggers on pushes touching `attendance-system/**`.

## Option B — Local build (one command)

```bash
cd attendance-system
SUPABASE_URL=https://<ref>.supabase.co \
SUPABASE_ANON_KEY=<anon key> \
EMPLOYEE_APK_URL=https://your-host/employee_app.apk \
scripts/build-apks.sh            # release; add --debug for debug APKs
```

This runs: wrapper bootstrap → `attendance_core` tests → Employee
`flutter analyze` + build → copies the Employee APK into the Admin app's
assets → Admin analyze + build → collects deliverables:

```
attendance-system/dist/employee_app.apk
attendance-system/dist/admin_app.apk
```

## Option C — Manual Flutter commands

```bash
# Employee app (run on device/emulator or build)
cd apps/employee_app
flutter pub get
flutter run --dart-define=SUPABASE_URL=... --dart-define=SUPABASE_ANON_KEY=...
flutter build apk --release --dart-define=... (same defines)

# Admin app
cd apps/admin_app
flutter pub get
# optional but recommended: bundle Employee APK for offline sharing
cp ../employee_app/build/app/outputs/flutter-apk/app-release.apk assets/employee_app.apk
flutter run --dart-define=SUPABASE_URL=... --dart-define=SUPABASE_ANON_KEY=... \
            --dart-define=EMPLOYEE_APK_URL=... --dart-define=USE_EDGE_FUNCTION=true
flutter build apk --release --dart-define=... (same defines)
```

Run the shared logic tests anytime:

```bash
cd packages/attendance_core && dart pub get && dart test
```

## Signing release APKs properly

Out of the box, release builds fall back to **debug signing** (installable;
fine for internal sideloading, but a later admin/employee update must keep
the same key). For a stable identity, create a keystore **once**:

```bash
keytool -genkey -v -keystore upload-keystore.jks -storetype JKS \
  -keyalg RSA -keysize 2048 -validity 10000 -alias upload
# copy apps/<app>/android/key.properties.example → android/key.properties
# fill in passwords/alias/storeFile; keep both files safe & backed up.
```

With `key.properties` present, builds use your key (both apps can share one
keystore; keep the files out of git — `*.jks`/`key.properties` are ignored).

## Install & distribute

- **USB:** `adb install dist/admin_app.apk` / `dist/employee_app.apk`
- **Direct:** copy APKs to the phone (WhatsApp/Bluetooth/USB) → tap →
  allow "Install via unknown apps" for your file manager.
- **Admin → Settings → Download Employee APK:** shares the bundled Employee
  APK (if built via Option A/B) via the Android share sheet, or opens the
  configured `EMPLOYEE_APK_URL`. The admin then sends that **one common**
  Employee APK to all employees (WhatsApp/Bluetooth/etc.). There is never a
  per-employee APK build.
- **Updating employees:** build/publish a new Employee APK, share it the
  same way; employees install over the old one (same signing key keeps
  their local offline punches & login cache).

## First-run checklist after installing

1. Admin app: sign in with the Dashboard-created admin (see
   `SUPABASE_SETUP.md` step 4).
2. Settings: confirm currency/timezone; set Employee APK URL if not bundled.
3. Employees: add staff (creates logins + schedules + salary settings).
4. Share Employee APK; employees sign in with **Org Code + Employee ID +
   password**, then try an airplane-mode Time In/Out (see
   `TESTING_REPORT.md` for the full offline test script).

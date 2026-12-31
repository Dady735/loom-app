#!/usr/bin/env bash
# Builds BOTH release APKs (Employee first, then Admin with the Employee APK
# bundled for the "Download Employee APK" share button).
#
# Usage:
#   SUPABASE_URL=https://<ref>.supabase.co \
#   SUPABASE_ANON_KEY=<anon key> \
#   EMPLOYEE_APK_URL=https://your-host/employee_app.apk \   (optional)
#   USE_EDGE_FUNCTION=true \                                (optional)
#   scripts/build-apks.sh [--debug]
#
# Output:
#   dist/employee_app.apk
#   dist/admin_app.apk
#   (plus the standard Flutter build outputs under each app's build/)
#
# Signing: if android/key.properties exists in an app, release builds use
# it; otherwise they fall back to debug signing (installable, suitable for
# internal distribution). See android/key.properties.example.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODE_FLAG="--release"
MODE_NAME="release"
if [ "${1:-}" = "--debug" ]; then
  MODE_FLAG="--debug"
  MODE_NAME="debug"
fi

if ! command -v flutter >/dev/null 2>&1; then
  echo "ERROR: flutter not on PATH. Install Flutter first (see docs/BUILD_AND_INSTALL.md)." >&2
  exit 1
fi
if [ -z "${SUPABASE_URL:-}" ] || [ -z "${SUPABASE_ANON_KEY:-}" ]; then
  echo "ERROR: SUPABASE_URL and SUPABASE_ANON_KEY must be set." >&2
  echo "Example:" >&2
  echo "  SUPABASE_URL=https://<ref>.supabase.co SUPABASE_ANON_KEY=<anon key> scripts/build-apks.sh" >&2
  exit 1
fi

DEFINE_ARGS=(
  --dart-define=SUPABASE_URL="$SUPABASE_URL"
  --dart-define=SUPABASE_ANON_KEY="$SUPABASE_ANON_KEY"
)
if [ -n "${EMPLOYEE_APK_URL:-}" ]; then
  DEFINE_ARGS+=(--dart-define=EMPLOYEE_APK_URL="$EMPLOYEE_APK_URL")
fi
if [ -n "${USE_EDGE_FUNCTION:-}" ]; then
  DEFINE_ARGS+=(--dart-define=USE_EDGE_FUNCTION="$USE_EDGE_FUNCTION")
fi

# 1) Gradle wrapper JARs (one-time harvest from a flutter scaffold).
"$ROOT/scripts/bootstrap_gradle_wrapper.sh"

# 2) Shared core unit tests (pure Dart salary/attendance rules).
echo "== Running attendance_core tests =="
(cd "$ROOT/packages/attendance_core" && dart pub get >/dev/null && dart test)

# 3) Employee APK.
echo "== Building Employee APK ($MODE_NAME) =="
(cd "$ROOT/apps/employee_app" \
  && flutter pub get \
  && flutter analyze \
  && flutter build apk $MODE_FLAG "${DEFINE_ARGS[@]}")

EMPLOYEE_APK="$ROOT/apps/employee_app/build/app/outputs/flutter-apk/app-$MODE_NAME.apk"
if [ ! -f "$EMPLOYEE_APK" ]; then
  echo "ERROR: Employee APK not found at $EMPLOYEE_APK" >&2
  exit 1
fi

# 4) Bundle the Employee APK into the Admin app so its
#    "Download Employee APK" button can share the exact file offline
#    (WhatsApp/Bluetooth) without any hosting URL.
echo "== Bundling Employee APK into Admin app assets =="
cp "$EMPLOYEE_APK" "$ROOT/apps/admin_app/assets/employee_app.apk"
echo "   (git status will show this binary as modified — do not commit it;"
echo "    restore the placeholder with: git checkout -- apps/admin_app/assets/employee_app.apk)"

# 5) Admin APK.
echo "== Building Admin APK ($MODE_NAME) =="
(cd "$ROOT/apps/admin_app" \
  && flutter pub get \
  && flutter analyze \
  && flutter build apk $MODE_FLAG "${DEFINE_ARGS[@]}")

ADMIN_APK="$ROOT/apps/admin_app/build/app/outputs/flutter-apk/app-$MODE_NAME.apk"
if [ ! -f "$ADMIN_APK" ]; then
  echo "ERROR: Admin APK not found at $ADMIN_APK" >&2
  exit 1
fi

# 6) Collect deliverables.
mkdir -p "$ROOT/dist"
cp "$EMPLOYEE_APK" "$ROOT/dist/employee_app.apk"
cp "$ADMIN_APK" "$ROOT/dist/admin_app.apk"

echo ""
echo "BUILD SUCCEEDED"
echo "  Employee APK: $ROOT/dist/employee_app.apk"
echo "  Admin APK:    $ROOT/dist/admin_app.apk"
echo "Install on Android: adb install dist/admin_app.apk && adb install dist/employee_app.apk"
echo "Or copy the files to a phone and tap to install (allow unknown apps)."

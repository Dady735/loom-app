#!/usr/bin/env python3
"""Generate the android/ scaffolding for both Flutter apps.

The text files follow the Flutter 3.27+ template (Gradle Kotlin DSL).
Launcher icons are drawn with the Python standard library only.

This script has already been run for the committed tree; re-run it only if
you must regenerate android/ from scratch. NOTE: `gradle-wrapper.jar` is a
binary and cannot be generated here — run
`scripts/bootstrap_gradle_wrapper.sh` once on a machine with Flutter
installed (it harvests the wrapper from a `flutter create` scaffold), or
run `flutter create .` in each app folder. See docs/BUILD_APKS.md.
"""
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent  # attendance-system/

APPS = [
    {
        "dir": "admin_app",
        "label": "Attendance Admin",
        "application_id": "com.looma.attendance.admin",
        "color": (38, 70, 190),  # indigo (admin)
    },
    {
        "dir": "employee_app",
        "label": "Employee Attendance",
        "application_id": "com.looma.attendance.employee",
        "color": (14, 124, 102),  # teal (employee)
    },
]

DENSITIES = {
    "mipmap-mdpi": 48,
    "mipmap-hdpi": 72,
    "mipmap-xhdpi": 96,
    "mipmap-xxhdpi": 144,
    "mipmap-xxxhdpi": 192,
}


def png_bytes(width, height, rgba_rows):
    """Minimal RGBA PNG encoder (stdlib only). rgba_rows: list of bytes per row (RGBA)."""
    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    raw = b"".join(b"\x00" + row for row in rgba_rows)
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr)
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def launcher_icon(size, color):
    """Solid brand color with a white clock ring + hands."""
    rows = []
    cx = cy = (size - 1) / 2.0
    ring_r = size * 0.30
    ring_w = max(2.0, size * 0.045)
    hand_w = max(2.0, size * 0.04)
    for y in range(size):
        row = bytearray()
        for x in range(size):
            r = ((x - cx) ** 2 + (y - cy) ** 2) ** 0.5
            on_ring = abs(r - ring_r) <= ring_w / 2
            # minute hand: center -> up; hour hand: center -> 4 o'clock
            on_minute = abs(x - cx) <= hand_w / 2 and cy - ring_r * 0.8 <= y <= cy
            dx, dy = x - cx, y - cy
            on_hour = (abs(dy - dx * 0.9) <= hand_w / 2) and dx >= 0 and dy >= 0 and r <= ring_r * 0.75
            if on_ring or on_minute or on_hour:
                row += bytes((255, 255, 255, 255))
            else:
                row += bytes((*color, 255))
        rows.append(bytes(row))
    return png_bytes(size, size, rows)


SETTINGS_GRADLE = """\
pluginManagement {
    val flutterSdkPath = run {
        val properties = java.util.Properties()
        file("local.properties").inputStream().use { properties.load(it) }
        val flutterSdkPath = properties.getProperty("flutter.sdk")
        require(flutterSdkPath != null) { "flutter.sdk not set in local.properties" }
        return@run flutterSdkPath
    }

    includeBuild("$flutterSdkPath/packages/flutter_tools/gradle")

    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

plugins {
    id("dev.flutter.flutter-plugin-loader") version "1.0.0"
    id("com.android.application") version "8.7.3" apply false
    id("org.jetbrains.kotlin.android") version "2.1.0" apply false
}

include(":app")
"""

ROOT_BUILD_GRADLE = """\
allprojects {
    repositories {
        google()
        mavenCentral()
    }
}

tasks.register<Delete>("clean") {
    delete(rootProject.layout.buildDirectory)
}
"""

GRADLE_PROPERTIES = """\
# Keep the Gradle JVM modest: GitHub's ubuntu runner has ~7 GB RAM and the
# Android toolchain + Kotlin compiler + R8 in a single 4 GB heap gets the
# process killed (the build then dies right after "Running Gradle task
# 'assembleRelease'..." with no Gradle error at all).
org.gradle.jvmargs=-Xmx2048m -XX:MaxMetaspaceSize=512m -XX:+HeapDumpOnOutOfMemoryError
org.gradle.parallel=false
org.gradle.daemon=false
# File-system watching is not needed in CI and triggers spurious
# "Caught exception: Already watching path: .../android" tool crashes.
org.gradle.vfs.watch=false
android.useAndroidX=true
kotlin.code.style=official
"""

WRAPPER_PROPERTIES = """\
distributionBase=GRADLE_USER_HOME
distributionPath=wrapper/dists
zipStoreBase=GRADLE_USER_HOME
zipStorePath=wrapper/dists
distributionUrl=https\\://services.gradle.org/distributions/gradle-8.9-all.zip
"""

APP_BUILD_GRADLE_TEMPLATE = """\
import java.io.FileInputStream
import java.util.Properties

plugins {
    id("com.android.application")
    id("kotlin-android")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

android {
    namespace = "{application_id}"
    compileSdk = flutter.compileSdkVersion
    // Pinned: some plugins (e.g. url_launcher_android) require NDK
    // 27.x, which is newer than the value bundled with older Flutter
    // releases. NDK versions are backward compatible. flutter.ndkVersion
    // made Gradle refuse the build with
    // "url_launcher_android requires Android NDK 27.0.12077973".
    ndkVersion = "27.0.12077973"

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = JavaVersion.VERSION_17.toString()
    }

    defaultConfig {
        applicationId = "{application_id}"
        // You can update the following values to match your application currently
        // in use. When using the version field set by the flutter tool, use a consistent
        // with the version defined in pubspec.yaml.
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        // Production signing: create android/key.properties (see
        // docs/BUILD_APKS.md) pointing at your own keystore. If the file is
        // absent, release builds fall back to the debug signing config so
        // internal APKs still build and install (debug-signed APKs cannot
        // be updated in place by a differently-signed build).
        create("release") {
            val keystorePropertiesFile = rootProject.file("key.properties")
            if (keystorePropertiesFile.exists()) {
                val keystoreProperties = Properties()
                keystoreProperties.load(FileInputStream(keystorePropertiesFile))
                keyAlias = keystoreProperties["keyAlias"] as String?
                keyPassword = keystoreProperties["keyPassword"] as String?
                storeFile = keystoreProperties.getProperty("storeFile")?.let { file(it) }
                storePassword = keystoreProperties["storePassword"] as String?
            }
        }
    }

    buildTypes {
        release {
            signingConfig = if (rootProject.file("key.properties").exists()) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
        }
    }
}

flutter {
    source = "../.."
}
"""

MANIFEST_TEMPLATE = """\
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <uses-permission android:name="android.permission.INTERNET"/>
    <application
        android:label="{label}"
        android:name="${applicationName}"
        android:icon="@mipmap/ic_launcher"
        android:roundIcon="@mipmap/ic_launcher_round">
        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:launchMode="singleTop"
            android:theme="@style/LaunchTheme"
            android:configChanges="orientation|keyboardHidden|keyboard|screenSize|smallestScreenSize|screenLayout|uiMode|navigation|fontScale"
            android:hardwareAccelerated="true"
            android:windowSoftInputMode="adjustResize">
            <!-- This keeps the activity from restarting when the orientation changes. -->
            <meta-data
              android:name="io.flutter.embedding.android.NormalTheme"
              android:resource="@style/NormalTheme"
              />

            <intent-filter>
                <action android:name="android.intent.action.MAIN"/>
                <category android:name="android.intent.category.LAUNCHER"/>
            </intent-filter>
        </activity>
        <!-- Don't delete the meta-data below.
             This is used by the Flutter tool to generate generated plugin registrant inspections. -->
        <meta-data
            android:name="flutterEmbedding"
            android:value="2" />
    </application>
    <!-- Required to quit a process and restart a process of a Flutter application with the hot-reload mechanism. -->
    <queries>
        <intent>
            <action android:name="android.intent.action.PROCESS_TEXT"/>
            <data android:mimeType="text/plain"/>
        </intent>
    </queries>
</manifest>
"""

MAIN_ACTIVITY_TEMPLATE = """\
package {package}

import io.flutter.embedding.android.FlutterActivity

class MainActivity : FlutterActivity()
"""

STYLES_XML = """\
<?xml version="1.0" encoding="utf-8"?>
<resources>
    <!-- Theme applied to the Android window while the process is starting
         (light mode). Standard Flutter template themes: no extra dependency
         (androidx core-splashscreen) is required, so resource linking cannot
         fail on missing Theme.SplashScreen / postSplashScreenTheme attrs. -->
    <style name="LaunchTheme" parent="@android:style/Theme.Light.NoTitleBar">
        <item name="android:windowBackground">@drawable/launch_background</item>
    </style>
    <!-- Theme applied once Flutter draws its first frame. -->
    <style name="NormalTheme" parent="@android:style/Theme.Light.NoTitleBar">
        <item name="android:windowBackground">?android:colorBackground</item>
    </style>
</resources>
"""

STYLES_NIGHT_XML = """\
<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="LaunchTheme" parent="@android:style/Theme.Black.NoTitleBar">
        <item name="android:windowBackground">@drawable/launch_background</item>
    </style>
    <style name="NormalTheme" parent="@android:style/Theme.Black.NoTitleBar">
        <item name="android:windowBackground">?android:colorBackground</item>
    </style>
</resources>
"""

LAUNCH_BG_TEMPLATE = """\
<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <solid android:color="@android:color/{bg}"/>
</shape>
"""

ADAPTIVE_ICON_TEMPLATE = """\
<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@drawable/ic_launcher_foreground"/>
</adaptive-icon>
"""

FOREGROUND_VECTOR = """\
<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp" android:height="108dp"
    android:viewportWidth="108" android:viewportHeight="108">
    <path android:pathData="M54,28 m-26,0 a26,26 0 1,0 52,0 a26,26 0 1,0 -52,0"
        android:strokeColor="#FFFFFF" android:strokeWidth="5"
        android:fillColor="@android:color/transparent"/>
    <path android:pathData="M54,54 L54,36 M54,54 L66,60"
        android:strokeColor="#FFFFFF" android:strokeWidth="5"
        android:strokeLineCap="round" android:fillColor="@android:color/transparent"/>
</vector>
"""


def write(path: Path, content: str):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content)
    print("wrote", path.relative_to(ROOT))


def generate(app):
    base = ROOT / "apps" / app["dir"] / "android"
    app_id = app["application_id"]
    color_hex = "#%02X%02X%02X" % app["color"]

    write(base / "settings.gradle.kts", SETTINGS_GRADLE)
    write(base / "build.gradle.kts", ROOT_BUILD_GRADLE)
    write(base / "gradle.properties", GRADLE_PROPERTIES)
    write(base / "gradle" / "wrapper" / "gradle-wrapper.properties", WRAPPER_PROPERTIES)
    write(base / "app" / "build.gradle.kts",
          APP_BUILD_GRADLE_TEMPLATE.replace("{application_id}", app_id))
    write(base / "app" / "src" / "main" / "AndroidManifest.xml",
          MANIFEST_TEMPLATE.replace("{label}", app["label"]).replace("${applicationName}", "${applicationName}"))

    pkg_path = base / "app" / "src" / "main" / "kotlin" / Path(*app_id.split("."))
    write(pkg_path / "MainActivity.kt", MAIN_ACTIVITY_TEMPLATE.format(package=app_id))

    res = base / "app" / "src" / "main" / "res"
    write(res / "values" / "styles.xml", STYLES_XML)
    write(res / "values-night" / "styles.xml", STYLES_NIGHT_XML)
    write(res / "values" / "colors.xml",
          '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
          f'    <color name="ic_launcher_background">{color_hex}</color>\n</resources>\n')
    write(res / "drawable" / "launch_background.xml", LAUNCH_BG_TEMPLATE.replace("{bg}", "white"))
    write(res / "drawable-v21" / "launch_background.xml", LAUNCH_BG_TEMPLATE.replace("{bg}", "white"))
    write(res / "drawable" / "ic_launcher_foreground.xml", FOREGROUND_VECTOR)
    write(res / "mipmap-anydpi-v26" / "ic_launcher.xml", ADAPTIVE_ICON_TEMPLATE)
    write(res / "mipmap-anydpi-v26" / "ic_launcher_round.xml", ADAPTIVE_ICON_TEMPLATE)

    for folder, size in DENSITIES.items():
        path = res / folder / "ic_launcher.png"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(launcher_icon(size, app["color"]))
        print("wrote", path.relative_to(ROOT))
        round_path = res / folder / "ic_launcher_round.png"
        round_path.write_bytes(launcher_icon(size, app["color"]))
        print("wrote", round_path.relative_to(ROOT))


if __name__ == "__main__":
    for app in APPS:
        generate(app)
    print("Done. Now run scripts/bootstrap_gradle_wrapper.sh on a machine with Flutter.")

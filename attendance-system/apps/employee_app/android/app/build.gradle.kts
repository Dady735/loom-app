import java.io.FileInputStream
import java.util.Properties

plugins {
    id("com.android.application")
    id("kotlin-android")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

android {
    namespace = "com.looma.attendance.employee"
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
        applicationId = "com.looma.attendance.employee"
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

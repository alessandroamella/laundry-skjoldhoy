plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// CI passes these; without them the release APK is signed with the debug key
val keystore: String? = System.getenv("KEYSTORE_FILE")
val code = (System.getenv("VERSION_CODE") ?: "1").toInt()

android {
    namespace = "io.github.alessandroamella.laundry"
    compileSdk = 35

    defaultConfig {
        applicationId = "io.github.alessandroamella.laundry"
        minSdk = 31
        targetSdk = 34
        versionCode = code
        versionName = "1.$code"
    }

    signingConfigs {
        create("release") {
            if (keystore != null) {
                storeFile = file(keystore)
                storePassword = System.getenv("KEYSTORE_PASSWORD")
                keyAlias = "laundry"
                keyPassword = System.getenv("KEYSTORE_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName(if (keystore != null) "release" else "debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin {
    jvmToolchain(17)
}

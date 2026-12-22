plugins {
    id("com.android.application")
}

val releaseStoreFile = providers.environmentVariable("ANDROID_KEYSTORE_PATH")
val releaseStorePassword = providers.environmentVariable("ANDROID_KEYSTORE_PASSWORD")
val releaseKeyAlias = providers.environmentVariable("ANDROID_KEY_ALIAS")
val releaseKeyPassword = providers.environmentVariable("ANDROID_KEY_PASSWORD")
val hasReleaseSigning = listOf(
    releaseStoreFile,
    releaseStorePassword,
    releaseKeyAlias,
    releaseKeyPassword,
).all { !it.orNull.isNullOrBlank() }

android {
    namespace = "com.alandaitch.anden"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.alandaitch.anden"
        minSdk = 26
        targetSdk = 36
        versionCode = 9
        versionName = "1.3.3"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = file(releaseStoreFile.get())
                storePassword = releaseStorePassword.get()
                keyAlias = releaseKeyAlias.get()
                keyPassword = releaseKeyPassword.get()
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            if (hasReleaseSigning) signingConfig = signingConfigs.getByName("release")
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        buildConfig = true
    }

    sourceSets {
        getByName("main") {
            java.setSrcDirs(listOf("src/twa/java"))
            assets.setSrcDirs(emptyList<String>())
        }
    }

    packaging.resources.excludes += "/META-INF/{AL2.0,LGPL2.1}"

    testOptions {
        unitTests.isIncludeAndroidResources = true
    }

    lint {
        abortOnError = true
        checkReleaseBuilds = true
        warningsAsErrors = true
        disable += setOf(
            "AndroidGradlePluginVersion",
            "GradleDependency",
            "ObsoleteSdkInt",
            "OldTargetApi",
        )
    }
}

dependencies {
    implementation("com.google.androidbrowserhelper:androidbrowserhelper:2.7.3")

    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test:core:1.7.0")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
    androidTestImplementation("androidx.test:runner:1.7.0")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.7.0")
}

val verifyProductionSigning by tasks.registering {
    group = "verification"
    description = "Fails unless every production signing input is present."
    doLast {
        val missing = mapOf(
            "ANDROID_KEYSTORE_PATH" to releaseStoreFile,
            "ANDROID_KEYSTORE_PASSWORD" to releaseStorePassword,
            "ANDROID_KEY_ALIAS" to releaseKeyAlias,
            "ANDROID_KEY_PASSWORD" to releaseKeyPassword,
        ).filterValues { it.orNull.isNullOrBlank() }.keys
        check(missing.isEmpty()) { "Missing production signing variables: ${missing.joinToString()}." }
        check(file(releaseStoreFile.get()).isFile) {
            "ANDROID_KEYSTORE_PATH does not point to a file."
        }
    }
}

tasks.register("bundleProduction") {
    group = "build"
    description = "Builds a Play-ready AAB using the existing upload key."
    dependsOn(verifyProductionSigning, "bundleRelease")
}

tasks.matching { it.name == "bundleRelease" }.configureEach {
    mustRunAfter(verifyProductionSigning)
}

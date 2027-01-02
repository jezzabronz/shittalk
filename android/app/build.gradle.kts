plugins { id("com.android.application") }

android {
    namespace = "nz.shittalk"
    compileSdk = 36
    defaultConfig {
        applicationId = "io.github.jezzabronz.shittalk"
        minSdk = 29
        targetSdk = 36
        versionCode = 3
        versionName = "0.1.2"
        buildConfigField("boolean", "INSPECT", (System.getenv("INSPECT") == "1").toString())   // for testing the release build
    }
    signingConfigs {
        // The key isn't in here. Every release has to be signed with the same one, or phones refuse the update.
        System.getenv("KEYSTORE")?.let { create("release") { storeFile = file(it); storePassword = System.getenv("KEYSTORE_PASSWORD"); keyAlias = "shittalk"; keyPassword = System.getenv("KEYSTORE_PASSWORD") } }
    }
    buildTypes {
        release { isMinifyEnabled = true; isShrinkResources = true; proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "rules.pro"); signingConfig = signingConfigs.findByName("release") }
        debug { applicationIdSuffix = ".debug" }
    }
    buildFeatures { buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    lint { checkReleaseBuilds = false }
}
dependencies {
    implementation("androidx.core:core:1.17.0")
    implementation("androidx.webkit:webkit:1.15.0")
    // Receives web push through Google's own services, straight from the server: no Firebase account needed.
    implementation("org.unifiedpush.android:connector:3.3.6")
    implementation("org.unifiedpush.android:embedded-fcm-distributor:3.1.0")
}

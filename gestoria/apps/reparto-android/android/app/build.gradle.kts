import groovy.json.JsonSlurper
import java.net.URI
import java.util.Base64

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

/** Lo que llega con `--dart-define`: las direcciones del entorno de prueba (`lib/config.dart`). */
val defines =
    (findProperty("dart-defines") as String? ?: "")
        .split(",")
        .filter { it.isNotEmpty() }
        .associate { String(Base64.getDecoder().decode(it)).split("=", limit = 2).let { (k, v) -> k to v } }
val asksPreview = gradle.startParameter.taskNames.any { it.contains("Preview", ignoreCase = true) ||
        Regex("(^|:)(assemble|bundle|install|build)(Release|Debug|Profile)?$").matches(it) }

if (asksPreview) {
    for (name in listOf("PREVIEW_ACCOUNT", "PREVIEW_API", "PREVIEW_SITE")) {
        val address = defines[name].orEmpty()
        if (address.isEmpty()) {
            if (name == "PREVIEW_SITE") continue
            throw GradleException("Configura la cuenta y el servidor de ensayo ($name).")
        }
        val url = URI(address)
        val here = url.scheme == "http" && url.host == "127.0.0.1" && System.getenv("CI") == "1"
        val origin = "${url.scheme}://${url.host}${if (url.port < 0) "" else ":${url.port}"}"
        if ((url.scheme != "https" && !here) || origin != address ||
            Regex("(^|\\.)gestoria24\\.com\\.?$", RegexOption.IGNORE_CASE).containsMatchIn(url.host)
        ) {
            throw GradleException("Usa solo orígenes HTTPS del entorno de prueba ($name).")
        }
    }
}

android {
    namespace = "com.gestoria24.reparto"
    compileSdk = flutter.compileSdkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = "com.gestoria24.reparto"
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
        manifestPlaceholders["label"] = "gestorIA Reparto"
        manifestPlaceholders["mailHost"] = "gestoria24.com"
    }

    buildFeatures { resValues = true }

    flavorDimensions += "store"
    productFlavors {
        // El APK de gestoria24.com/android.
        create("web") { dimension = "store" }
        // Google Play: sin ubicación «todo el tiempo» y sin instalar APK (README).
        create("play") { dimension = "store" }
        // La de prueba: se instala al lado y nunca habla con producción.
        create("preview") {
            dimension = "store"
            applicationIdSuffix = ".preview"
            manifestPlaceholders["label"] = "Reparto de prueba"
            manifestPlaceholders["mailHost"] =
                defines["PREVIEW_SITE"]?.takeIf { it.isNotEmpty() }?.let { URI(it).host } ?: "reparto.invalid"
        }
    }

    // Los avisos son opcionales: sin el archivo de Firebase, la app se arma y abre igual.
    System.getenv("GOOGLE_SERVICES_JSON")?.takeIf { it.isNotEmpty() }?.let { path ->
        val json = JsonSlurper().parse(file(path)) as Map<*, *>
        val project = json["project_info"] as Map<*, *>
        val name = "com.gestoria24.reparto" + if (asksPreview) ".preview" else ""
        val client =
            (json["client"] as List<*>).map { it as Map<*, *> }.first {
                ((it["client_info"] as Map<*, *>)["android_client_info"] as Map<*, *>)["package_name"] == name
            }
        defaultConfig {
            resValue("string", "google_app_id", (client["client_info"] as Map<*, *>)["mobilesdk_app_id"] as String)
            resValue("string", "gcm_defaultSenderId", project["project_number"] as String)
            resValue("string", "project_id", project["project_id"] as String)
            resValue(
                "string",
                "google_api_key",
                ((client["api_key"] as List<*>).first() as Map<*, *>)["current_key"] as String,
            )
        }
    }

    buildTypes {
        release {
            // La llave del dueño la pone el flujo de GitHub al final; aquí, la de depuración.
            signingConfig = signingConfigs.getByName("debug")
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.exifinterface:exifinterface:1.4.2")
    implementation("com.google.firebase:firebase-messaging:25.0.1")
}

flutter {
    source = "../.."
}

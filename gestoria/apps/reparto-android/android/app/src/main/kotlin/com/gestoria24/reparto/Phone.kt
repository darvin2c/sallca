package com.gestoria24.reparto

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.webkit.CookieManager
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.FileProvider
import androidx.exifinterface.media.ExifInterface
import com.google.firebase.messaging.FirebaseMessaging
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import java.io.ByteArrayOutputStream
import java.io.File
import java.security.GeneralSecurityException
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.TimeZone
import java.util.UUID
import java.util.concurrent.Executors
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/** El proveedor de archivos propio: los de los paquetes de Flutter no se pisan con él. */
class Files : FileProvider()

private const val ASK_NOTICES = 7301
private const val NONCE = 12

/** Lo que `lib/phone.dart` le pide a Android. */
class Phone(private val activity: Activity, messenger: BinaryMessenger) {
    private val channel = MethodChannel(messenger, "reparto/phone")

    /** Uno solo: lo que se guarda y se lee queda en el orden en que se pidió. */
    private val worker = Executors.newSingleThreadExecutor()
    private var asking: MethodChannel.Result? = null
    private var link: String? = null
    private var opened = false

    init {
        channel.setMethodCallHandler(::handle)
    }

    fun close() {
        channel.setMethodCallHandler(null)
        worker.shutdown()
    }

    /** El botón del correo: con la app ya abierta se avisa; si no, espera a `open`. */
    fun arrive(intent: Intent?) {
        // Abrirla desde «recientes» trae el mismo enlace otra vez: ese ya se usó.
        if (intent == null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        val url = intent.takeIf { it.action == Intent.ACTION_VIEW }?.dataString ?: return
        intent.data = null
        if (opened) channel.invokeMethod("link", url) else link = url
    }

    private fun handle(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "open" -> result.success(open())
            "noticeToken" -> noticeToken(result)
            "notices" -> notices(call.argument<Boolean>("ask") == true, result)
            "openUrl" -> result.success(start(Intent(Intent.ACTION_VIEW, Uri.parse(call.argument("url")))))
            "openMail" ->
                result.success(start(Intent.makeMainSelectorActivity(Intent.ACTION_MAIN, Intent.CATEGORY_APP_EMAIL)))
            "openSettings" -> {
                start(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", activity.packageName, null)))
                result.success(null)
            }
            "openBatterySettings" -> {
                start(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                result.success(null)
            }
            else -> worker.execute { work(call, result) }
        }
    }

    private fun work(call: MethodCall, result: MethodChannel.Result) {
        fun text(name: String) = call.argument<String>(name)!!
        val answer =
            runCatching<Any?> {
                when (call.method) {
                    "read" -> SafeStore.read(activity, text("key"))
                    "write" -> SafeStore.write(activity, text("key"), text("value")).let { null }
                    "delete" -> SafeStore.delete(activity, text("key")).let { null }
                    "cookies" -> CookieManager.getInstance().getCookie(text("url"))
                    "setCookies" -> {
                        val jar = CookieManager.getInstance()
                        call.argument<List<String>>("values")!!.forEach { jar.setCookie(text("url"), it) }
                        jar.flush()
                        null
                    }
                    "seal" -> seal(text("key"), text("label"), text("text"))
                    "unseal" -> unseal(text("key"), text("label"), call.argument<ByteArray>("box")!!)
                    "uuid" -> UUID.randomUUID().toString()
                    "newKey" -> ByteArray(32).also(SecureRandom()::nextBytes).toHex()
                    "battery" -> battery()
                    "savesBattery" ->
                        !activity.getSystemService(PowerManager::class.java)
                            .isIgnoringBatteryOptimizations(activity.packageName)
                    "install" -> install(File(text("path")), text("sha256"))
                    "shrink" ->
                        shrink(
                            File(text("path")),
                            call.argument<Int>("side")!!,
                            call.argument<Int>("maxBytes")!!,
                            call.argument<List<Int>>("qualities")!!,
                        )
                    "clearNotices" -> NotificationManagerCompat.from(activity).cancelAll().let { null }
                    "remind" -> {
                        Reminder.set(activity, text("title"), text("body"), call.argument<Int>("seconds")!!)
                        null
                    }
                    "cancelReminder" -> Reminder.cancel(activity).let { null }
                    else -> throw NoSuchMethodException(call.method)
                }
            }
        activity.runOnUiThread {
            answer.fold(result::success) { result.error("phone", "${call.method}: ${it.javaClass.simpleName}", null) }
        }
    }

    private fun open(): Map<String, Any?> {
        opened = true
        val info = activity.packageManager.getPackageInfo(activity.packageName, 0)
        @Suppress("DEPRECATION")
        val build = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode.toInt() else info.versionCode
        return mapOf(
            "filesDir" to activity.filesDir.path,
            "cacheDir" to activity.cacheDir.path,
            "brand" to Build.BRAND,
            "version" to info.versionName,
            "build" to build,
            "zone" to TimeZone.getDefault().id,
            "link" to link.also { link = null },
        )
    }

    private fun start(intent: Intent): Boolean =
        try {
            activity.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            true
        } catch (_: ActivityNotFoundException) {
            false
        } catch (_: SecurityException) {
            false
        }

    private fun battery(): Double {
        val now = activity.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val level = now?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = now?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
        return if (level >= 0 && scale > 0) level / scale.toDouble() else -1.0
    }

    /* ---------------------------------------------------------------- avisos */

    private fun noticeToken(result: MethodChannel.Result) {
        // Sin el archivo de Firebase al armar la app, no hay avisos.
        val messaging = runCatching { FirebaseMessaging.getInstance() }.getOrNull() ?: return result.success(null)
        messaging.token.addOnCompleteListener { result.success(if (it.isSuccessful) it.result else null) }
    }

    private fun granted() = NotificationManagerCompat.from(activity).areNotificationsEnabled()

    private fun canAsk(): Boolean {
        if (Build.VERSION.SDK_INT < 33) return false
        val permission = Manifest.permission.POST_NOTIFICATIONS
        if (activity.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED) return false
        // Android no dice «ya no puedo preguntar»: se sabe porque ya se preguntó y no pide explicación.
        val asked = activity.getPreferences(Activity.MODE_PRIVATE).getBoolean("asked-notices", false)
        return !asked || activity.shouldShowRequestPermissionRationale(permission)
    }

    private fun notices(ask: Boolean, result: MethodChannel.Result) {
        if (!ask || asking != null || Build.VERSION.SDK_INT < 33 || !canAsk()) {
            return result.success(mapOf("granted" to granted(), "canAsk" to canAsk()))
        }
        asking = result
        activity.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), ASK_NOTICES)
    }

    /** La respuesta a los avisos; las demás son de los paquetes de Flutter. */
    fun answered(code: Int): Boolean {
        if (code != ASK_NOTICES) return false
        activity.getPreferences(Activity.MODE_PRIVATE).edit().putBoolean("asked-notices", true).apply()
        asking?.success(mapOf("granted" to granted(), "canAsk" to canAsk()))
        asking = null
        return true
    }

    /* ----------------------------------------------------------- actualización */

    /** Solo Reparto, con la huella que publicó la API, llega al instalador; el resto se borra. */
    private fun install(file: File, sha256: String): Boolean {
        val digest = MessageDigest.getInstance("SHA-256")
        val folder = File(activity.cacheDir, "update").apply { deleteRecursively(); mkdirs() }
        val copy = File(folder, "reparto.apk")
        file.inputStream().use { input ->
            copy.outputStream().use { output ->
                val buffer = ByteArray(1 shl 16)
                while (true) {
                    val read = input.read(buffer)
                    if (read < 0) break
                    digest.update(buffer, 0, read)
                    output.write(buffer, 0, read)
                }
            }
        }
        file.delete()
        val found = activity.packageManager.getPackageArchiveInfo(copy.path, 0)?.packageName
        if (digest.digest().toHex() != sha256 || found != activity.packageName) {
            copy.delete()
            return false
        }
        val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.files", copy)
        val opened =
            start(
                Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION),
            )
        check(opened) { "No se abrió el instalador." }
        return true
    }

    /* ------------------------------------------------------------------ fotos */

    /** La foto derecha, de [side] px y sin sus datos: se vuelve a dibujar, no se copia. */
    private fun shrink(file: File, side: Int, maxBytes: Int, qualities: List<Int>): String {
        val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.path, size)
        val longest = maxOf(size.outWidth, size.outHeight)
        require(longest > 0) { "No es una foto." }
        var sample = 1
        while (longest / (sample * 2) >= side) sample *= 2
        val read = BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample })!!
        val exif = ExifInterface(file.path)
        val scale = minOf(1f, side.toFloat() / maxOf(read.width, read.height))
        val turn =
            Matrix().apply {
                postScale(if (exif.isFlipped) -scale else scale, scale)
                postRotate(exif.rotationDegrees.toFloat())
            }
        val done = Bitmap.createBitmap(read, 0, 0, read.width, read.height, turn, true)
        val bytes = ByteArrayOutputStream()
        for (quality in qualities) {
            bytes.reset()
            done.compress(Bitmap.CompressFormat.JPEG, quality, bytes)
            if (bytes.size() <= maxBytes) break
        }
        if (done !== read) done.recycle()
        read.recycle()
        return File(activity.cacheDir, "foto-${UUID.randomUUID()}.jpg").apply { writeBytes(bytes.toByteArray()) }.path
    }

    /* ---------------------------------------------------------------- cifrado */

    private fun cipher(mode: Int, keyHex: String, label: String, nonce: ByteArray) =
        Cipher.getInstance("AES/GCM/NoPadding").apply {
            val key = keyHex.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
            init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
            updateAAD(label.toByteArray(Charsets.UTF_8))
        }

    private fun seal(keyHex: String, label: String, text: String): ByteArray {
        val nonce = ByteArray(NONCE).also(SecureRandom()::nextBytes)
        return nonce + cipher(Cipher.ENCRYPT_MODE, keyHex, label, nonce).doFinal(text.toByteArray(Charsets.UTF_8))
    }

    private fun unseal(keyHex: String, label: String, box: ByteArray): String? =
        try {
            val nonce = box.copyOf(NONCE)
            String(cipher(Cipher.DECRYPT_MODE, keyHex, label, nonce).doFinal(box, NONCE, box.size - NONCE), Charsets.UTF_8)
        } catch (_: GeneralSecurityException) {
            null
        } catch (_: IllegalArgumentException) {
            null
        }
}

private fun ByteArray.toHex() = joinToString("") { "%02x".format(it) }

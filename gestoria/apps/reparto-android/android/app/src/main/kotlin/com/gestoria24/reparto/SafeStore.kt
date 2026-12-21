package com.gestoria24.reparto

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.GeneralSecurityException
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONException
import org.json.JSONObject

/**
 * El almacén seguro: cada valor va cifrado con una llave que no sale del celular (Android Keystore).
 * El lugar, los nombres y el formato son los de `expo-secure-store`, con los que guardaba la app
 * anterior: al actualizar, nadie pierde su sesión ni lo que marcó.
 */
object SafeStore {
    private const val ALIAS = "AES/GCM/NoPadding:key_v1:keystoreUnauthenticated"

    private fun prefs(context: Context) = context.getSharedPreferences("SecureStore", Context.MODE_PRIVATE)

    private fun name(key: String) = "key_v1-$key"

    private fun held(): SecretKey? =
        (KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.getEntry(ALIAS, null)
            as? KeyStore.SecretKeyEntry)?.secretKey

    private fun fresh(): SecretKey =
        KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(
                KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setKeySize(256)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .build(),
            )
            generateKey()
        }

    @Synchronized
    fun read(context: Context, key: String): String? {
        val saved = prefs(context).getString(name(key), null) ?: return null
        return try {
            val item = JSONObject(saved)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            val iv = Base64.decode(item.getString("iv"), Base64.DEFAULT)
            cipher.init(Cipher.DECRYPT_MODE, held() ?: throw GeneralSecurityException(), GCMParameterSpec(item.getInt("tlen"), iv))
            String(cipher.doFinal(Base64.decode(item.getString("ct"), Base64.DEFAULT)), Charsets.UTF_8)
        } catch (_: GeneralSecurityException) {
            // La llave ya no está (celular restaurado): lo cifrado con ella no se puede leer nunca más.
            delete(context, key)
            null
        } catch (_: JSONException) {
            delete(context, key)
            null
        }
    }

    @Synchronized
    fun write(context: Context, key: String, value: String) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, held() ?: fresh()) }
        val sealed = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
        val item =
            JSONObject()
                .put("ct", Base64.encodeToString(sealed, Base64.NO_WRAP))
                .put("iv", Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
                .put("tlen", cipher.parameters.getParameterSpec(GCMParameterSpec::class.java).tLen)
                .put("scheme", "aes")
                .put("usesKeystoreSuffix", true)
                .put("keystoreAlias", "key_v1")
                .put("requireAuthentication", false)
        check(prefs(context).edit().putString(name(key), item.toString()).commit()) { "No se pudo guardar." }
    }

    @Synchronized
    fun delete(context: Context, key: String) {
        check(prefs(context).edit().remove(name(key)).commit()) { "No se pudo borrar." }
    }
}

package app.konvert.android

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import java.io.File
import java.security.KeyStore
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

// The key that encrypts the account session. It is only written wrapped by another key, which
// lives in Android's Keystore and never leaves it: a copy of the app's folder opens nothing.
object DeviceKey {
  private const val ALIAS = "konvert-device-key"
  private const val AES = "AES/GCM/NoPadding"

  private fun wrapping(): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
    val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256)
      .build()
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run { init(spec); generateKey() }
  }

  /** Base64 of the key, or null: the engine then keeps the session in memory only, and says so */
  fun get(context: Context, plain: File): String? {
    val sealed = File(context.noBackupFilesDir, "device.sealed")
    return try {
      val wrap = wrapping()
      if (sealed.exists()) {
        try {
          val b = sealed.readBytes()
          val c = Cipher.getInstance(AES).apply { init(Cipher.DECRYPT_MODE, wrap, GCMParameterSpec(128, b, 0, 12)) }
          return Base64.encodeToString(c.doFinal(b, 12, b.size - 12), Base64.NO_WRAP)
        } catch (e: Exception) {
          // Restored on another phone, or Keystore emptied: this key is lost, a new one is made
          Log.w("Konvert", "device key", e)
        }
      }
      // Up to 2.6 the key was written as it is: taken over once, then erased
      val key = if (plain.length() == 32L) plain.readBytes() else ByteArray(32).also { SecureRandom().nextBytes(it) }
      val c = Cipher.getInstance(AES).apply { init(Cipher.ENCRYPT_MODE, wrap) }
      val tmp = File(sealed.path + ".tmp")
      tmp.writeBytes(c.iv + c.doFinal(key))
      if (!tmp.renameTo(sealed)) return null
      plain.delete()
      Base64.encodeToString(key, Base64.NO_WRAP)
    } catch (e: Exception) {
      Log.w("Konvert", "keystore", e)
      null
    }
  }
}

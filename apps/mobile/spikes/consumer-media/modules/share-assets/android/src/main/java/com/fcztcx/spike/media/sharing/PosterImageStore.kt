package com.fcztcx.spike.media.sharing

import android.content.ContentResolver
import android.content.ContentValues
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

/** Worker-thread export helper. Not called until a QR encoder is reviewed and integrated.
 * Uses only an image supplied by the owned renderer. Never reads the gallery.
 * Caller owns bitmap recycling; cancellation cannot undo a completed publication.
 */
internal object PosterImageStore {
  fun save(resolver: ContentResolver, image: Bitmap, cancelled: AtomicBoolean): String {
    if (Build.VERSION.SDK_INT < 29) return "unavailable"
    if (cancelled.get()) return "cancelled"
    var inserted: Uri? = null
    var published = false
    var result: String
    try {
      val values = ContentValues().apply {
        put(MediaStore.Images.Media.DISPLAY_NAME, "IDO-" + UUID.randomUUID() + ".png")
        put(MediaStore.Images.Media.MIME_TYPE, "image/png")
        put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/IDO")
        put(MediaStore.Images.Media.IS_PENDING, 1)
      }
      val uri = resolver.insert(MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values)
        ?: throw IllegalStateException("POSTER_INSERT_FAILED")
      inserted = uri
      resolver.openOutputStream(uri, "w")?.use { stream ->
        if (!image.compress(Bitmap.CompressFormat.PNG, 100, stream)) {
          throw IllegalStateException("POSTER_ENCODE_FAILED")
        }
      } ?: throw IllegalStateException("POSTER_STREAM_FAILED")
      if (cancelled.get()) {
        result = "cancelled"
      } else {
        val updated = resolver.update(uri, ContentValues().apply {
          put(MediaStore.Images.Media.IS_PENDING, 0)
        }, null, null)
        if (updated != 1) throw IllegalStateException("POSTER_PUBLISH_FAILED")
        published = true
        result = "saved" // Only after the OS commits visibility in the gallery.
      }
    } catch (_: SecurityException) { result = "permission" }
    catch (_: Exception) { result = "failed" }
    finally {
      if (!published && inserted != null) {
        try {
          if (resolver.delete(inserted, null, null) != 1) result = "failed"
        } catch (_: Exception) { result = "failed" }
      }
    }
    return result
  }
}

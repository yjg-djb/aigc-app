package com.fcztcx.spike.media.sharing

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.URI

/** Isolated candidate. PosterImageStore is prepared; no QR encoder has SDK admission yet. */
class IdoShareAssetsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("IdoShareAssets")
    AsyncFunction("copyLink") { raw: String, promise: Promise ->
      val context = foregroundContext()
      if (context == null || !validURL(raw)) {
        promise.reject("INVALID_SHARE_CONTEXT", "A foreground public share is required", null)
      } else {
        try {
          val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
          clipboard.setPrimaryClip(ClipData.newPlainText("IDO", raw))
          promise.resolve(null) // Never reads clipboard data.
        } catch (_: Exception) { promise.reject("COPY_FAILED", "Unable to copy link", null) }
      }
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("savePoster") { id: String, title: String, raw: String, promise: Promise ->
      if (id.isBlank() || foregroundContext() == null || !validURL(raw) || title.isBlank() || title.length > 256) {
        promise.resolve("failed")
      } else {
        // Explicit unsupported port. Do not save an empty image or claim success without a real QR.
        promise.resolve("unavailable")
      }
    }.runOnQueue(Queues.MAIN)
    Function("cancelPoster") { _: String -> Unit } // No export can be started by this candidate.
  }

  private fun foregroundContext(): Context? {
    val activity = appContext.currentActivity ?: return null
    if (activity.isFinishing || activity.isDestroyed || !activity.packageName.contains(".spike.") ||
      (activity as? LifecycleOwner)?.lifecycle?.currentState != Lifecycle.State.RESUMED) return null
    return activity.applicationContext
  }

  private fun validURL(raw: String): Boolean {
    if (raw.length > 2048) return false
    return try {
      val uri = URI(raw)
      uri.scheme == "https" && !uri.host.isNullOrBlank() &&
        uri.rawUserInfo == null && uri.rawQuery == null && uri.rawFragment == null
    } catch (_: Exception) { false }
  }
}

package com.fcztcx.alipay

import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import com.alipay.sdk.app.PayTask
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/** ADR-0011 Android internal candidate. Native returns never establish payment authority. */
class IdoAlipayModule : Module() {
  companion object {
    private const val APPLICATION_ID = "com.fcztcx.mobile"
    private const val CANDIDATE_ID = "alipay-android-internal-20261206-v1"
    private const val PRODUCTION_CANDIDATE_ID = "alipay-android-prod-20261211-v1"
    private const val EXPIRES_AT = "2026-12-13T03:00:00.000Z"
    private const val ACCEPTED_EPOCH_SECONDS = 1796526000L
    // Fixed epoch instead of parsing the ISO date: the Java time API needs API 26, and minSdk is 24 without desugaring.
    private const val EXPIRES_EPOCH_SECONDS = 1797130800L
    private const val META = "com.fcztcx.alipay."

    // Process-wide: remounting the JS screen/module must not allow overlapping cashiers.
    private val busy = AtomicBoolean(false)
    private val worker = Executors.newSingleThreadExecutor { job ->
      Thread(job, "ido-alipay-handoff").apply { isDaemon = true }
    }
    private val main = Handler(Looper.getMainLooper())
  }

  /** Empty unless this exact staging candidate was configured into the manifest and is inside its window. */
  private fun configuration(): Map<String, String> {
    val context = appContext.reactContext ?: return emptyMap()
    if (context.packageName != APPLICATION_ID) return emptyMap()
    val info = try {
      if (Build.VERSION.SDK_INT >= 33) {
        context.packageManager.getApplicationInfo(context.packageName, PackageManager.ApplicationInfoFlags.of(PackageManager.GET_META_DATA.toLong()))
      } else {
        @Suppress("DEPRECATION")
        context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA)
      }
    } catch (_: Exception) {
      return emptyMap()
    }
    val meta = info.metaData ?: return emptyMap()
    val env = meta.getString(META + "ENVIRONMENT")
    val configuredId = meta.getString(META + "CANDIDATE_ID")
    // ADR-0017 production store release: bound strictly to package name and approved release ID without a 7-day kill-switch.
    if (env == "production" && configuredId == PRODUCTION_CANDIDATE_ID && meta.getBoolean(META + "PRODUCTION_ELIGIBLE", false)) {
      return mapOf("candidateId" to PRODUCTION_CANDIDATE_ID, "applicationId" to APPLICATION_ID, "environment" to "production")
    }
    // The manifest parser stores android:value="false" as a Boolean, so that marker is read as one; a missing or
    // non-boolean value keeps the default true and fails closed.
    if (configuredId != CANDIDATE_ID || env != "staging" ||
      meta.getBoolean(META + "PRODUCTION_ELIGIBLE", true) || meta.getString(META + "EXPIRES_AT") != EXPIRES_AT) return emptyMap()
    val now = System.currentTimeMillis()
    if (now >= EXPIRES_EPOCH_SECONDS * 1000 || now < ACCEPTED_EPOCH_SECONDS * 1000) return emptyMap()
    return mapOf("candidateId" to CANDIDATE_ID, "applicationId" to APPLICATION_ID, "expiresAt" to EXPIRES_AT)
  }

  override fun definition() = ModuleDefinition {
    Name("IdoAlipay")

    // Reading the configuration never creates an SDK object or touches the network.
    Function("configuration") { configuration() }

    AsyncFunction("pay") { orderString: String, expiresAt: Double, privacyAccepted: Boolean, promise: Promise ->
      if (configuration().isEmpty()) {
        promise.reject("ALIPAY_CANDIDATE_DENIED", "Internal payment candidate is unavailable", null)
        return@AsyncFunction
      }
      val activity = appContext.currentActivity
      val lifecycle = (activity as? LifecycleOwner)?.lifecycle
      if (activity == null || activity.isFinishing || activity.isDestroyed ||
        lifecycle?.currentState != Lifecycle.State.RESUMED) {
        promise.reject("ALIPAY_NOT_FOREGROUND", "Payment requires a foreground activity", null)
        return@AsyncFunction
      }
      if (!privacyAccepted) {
        promise.reject("ALIPAY_PRIVACY_REQUIRED", "Payment privacy consent is required", null)
        return@AsyncFunction
      }
      if (orderString.isEmpty() || orderString.length > 8192 ||
        orderString.any { it.code < 32 || it.code > 126 } ||
        !orderString.contains("method=alipay.trade.app.pay&") ||
        !orderString.contains("sign_type=RSA2&") || !expiresAt.isFinite() ||
        expiresAt % 1.0 != 0.0 || expiresAt - System.currentTimeMillis() < 5000 ||
        expiresAt - System.currentTimeMillis() > 86_400_000) {
        promise.reject("ALIPAY_ACTION_INVALID", "Payment action is invalid or expired", null)
        return@AsyncFunction
      }
      if (!busy.compareAndSet(false, true)) {
        promise.reject("ALIPAY_NATIVE_BUSY", "A payment handoff is still pending", null)
        return@AsyncFunction
      }
      // No SDK object is created during module registration or availability checks.
      // Construction and the synchronous vendor call both stay off the UI thread.
      worker.execute {
        try {
          if (expiresAt - System.currentTimeMillis() < 5000) {
            main.post { promise.reject("ALIPAY_ACTION_INVALID", "Payment action expired before handoff", null) }
            return@execute
          }
          val result = PayTask(activity).payV2(orderString, true)
          val code = result["resultStatus"]?.takeIf { it.matches(Regex("[0-9]{4}")) } ?: "unknown"
          val observation = when (code) {
            "6001" -> "cancelled"
            "8000", "6002", "6004", "unknown" -> "unknown"
            else -> "returned"
          }
          // Never send memo, signed result, trade token or order string over the bridge. Even 9000 only causes a server query.
          main.post { promise.resolve(mapOf("status" to observation, "providerCode" to code)) }
        } catch (_: Exception) {
          main.post { promise.reject("ALIPAY_NATIVE_EXECUTION_FAILED", "Payment result requires server verification", null) }
        } finally {
          // JS timeouts/unmounts cannot release this lock while the SDK is still running.
          busy.set(false)
        }
      }
    }.runOnQueue(Queues.MAIN)
  }
}

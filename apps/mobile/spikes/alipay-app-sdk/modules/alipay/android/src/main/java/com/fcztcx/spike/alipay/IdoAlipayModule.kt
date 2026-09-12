package com.fcztcx.spike.alipay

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

class IdoAlipayModule : Module() {
  companion object {
    // Process-wide: remounting the JS screen/module must not allow overlapping cashiers.
    private val busy = AtomicBoolean(false)
    private val worker = Executors.newSingleThreadExecutor { job ->
      Thread(job, "ido-alipay-handoff").apply { isDaemon = true }
    }
    private val main = Handler(Looper.getMainLooper())
  }

  override fun definition() = ModuleDefinition {
    Name("IdoAlipay")

    AsyncFunction("pay") { orderString: String, expiresAt: Double, privacyAccepted: Boolean, promise: Promise ->
      val activity = appContext.currentActivity
      val lifecycle = (activity as? LifecycleOwner)?.lifecycle
      if (activity == null || activity.isFinishing || activity.isDestroyed ||
        lifecycle?.currentState != Lifecycle.State.RESUMED) {
        promise.reject("ALIPAY_NOT_FOREGROUND", "Payment requires a foreground activity", null)
        return@AsyncFunction
      }
      if (!activity.packageName.contains(".spike.")) {
        promise.reject("ALIPAY_SPIKE_ONLY", "Payment module requires an isolated build", null)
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
          // Never send memo, signed result, trade token or order string over the bridge.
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

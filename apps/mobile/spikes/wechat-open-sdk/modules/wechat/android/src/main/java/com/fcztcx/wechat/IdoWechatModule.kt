package com.fcztcx.wechat

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import com.tencent.mm.opensdk.modelpay.PayReq
import com.tencent.mm.opensdk.openapi.IWXAPI
import com.tencent.mm.opensdk.openapi.WXAPIFactory
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Isolated spike. Native returns never establish payment authority; the server query decides. */
class IdoWechatModule : Module() {
  companion object {
    // Pinned by the admission ADR together with the registered AppID; pending values keep the module inert.
    const val CANDIDATE_ID = "ADMISSION_PENDING"
    const val EXPIRES_AT = "ADMISSION_PENDING"
    const val ACCEPTED_EPOCH_SECONDS = 0L
    const val EXPIRES_EPOCH_SECONDS = 0L
    const val APP_ID = "ADMISSION_PENDING"
    private const val APPLICATION_ID = "com.fcztcx.mobile"
    private const val META = "com.fcztcx.wechat."
    private val main = Handler(Looper.getMainLooper())

    // Process-wide single handoff; only the main thread touches it.
    private var pending: Promise? = null
    private var leftForeground = false

    /** Called by WechatPayEntryActivity with the PayResp errCode. A cold return without a pending promise is ignored. */
    fun deliver(code: Int) {
      main.post { finish(code.toString()) }
    }

    private fun finish(code: String) {
      val active = pending ?: return
      pending = null
      leftForeground = false
      val normalized = if (Regex("-?[0-9]{1,3}").matches(code)) code else "unknown"
      val status = when (normalized) { "0" -> "returned"; "-2" -> "cancelled"; else -> "unknown" }
      // Drop extData/returnKey; even errCode 0 only causes a server query.
      active.resolve(mapOf("status" to status, "providerCode" to normalized))
    }

    fun configuration(context: Context?): Map<String, String> {
      if (context == null || context.packageName != APPLICATION_ID || CANDIDATE_ID == "ADMISSION_PENDING"
        || !Regex("wx[0-9a-f]{16}").matches(APP_ID)) return emptyMap()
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
      // android:value="false" is stored as a Boolean; a missing or non-boolean value keeps the default true and fails closed.
      if (meta.getString(META + "CANDIDATE_ID") != CANDIDATE_ID || meta.getString(META + "ENVIRONMENT") != "staging" ||
        meta.getBoolean(META + "PRODUCTION_ELIGIBLE", true) || meta.getString(META + "EXPIRES_AT") != EXPIRES_AT ||
        meta.getString(META + "APP_ID") != APP_ID) return emptyMap()
      val now = System.currentTimeMillis()
      if (now >= EXPIRES_EPOCH_SECONDS * 1000 || now < ACCEPTED_EPOCH_SECONDS * 1000) return emptyMap()
      return mapOf("candidateId" to CANDIDATE_ID, "applicationId" to APPLICATION_ID, "appId" to APP_ID, "expiresAt" to EXPIRES_AT)
    }

    fun api(context: Context): IWXAPI = WXAPIFactory.createWXAPI(context, APP_ID, true)
  }

  private var registered: IWXAPI? = null

  override fun definition() = ModuleDefinition {
    Name("IdoWechat")

    // Reading the configuration never creates an SDK object or touches the network.
    Function("configuration") { configuration(appContext.reactContext) }

    // Returning from WeChat without a callback must not leave the order stuck; the server query decides.
    OnActivityEntersBackground { main.post { if (pending != null) leftForeground = true } }
    OnActivityEntersForeground {
      main.post { if (pending != null && leftForeground) main.postDelayed({ if (leftForeground) finish("unknown") }, 2000) }
    }

    AsyncFunction("pay") { parameters: Map<String, String>, expiresAt: Double, privacyAccepted: Boolean, promise: Promise ->
      val context = appContext.reactContext
      if (configuration(context).isEmpty() || context == null) {
        promise.reject("WECHAT_CANDIDATE_DENIED", "Internal payment candidate is unavailable", null)
        return@AsyncFunction
      }
      val activity = appContext.currentActivity
      val lifecycle = (activity as? LifecycleOwner)?.lifecycle
      if (activity == null || activity.isFinishing || activity.isDestroyed || lifecycle?.currentState != Lifecycle.State.RESUMED) {
        promise.reject("WECHAT_NOT_FOREGROUND", "Payment requires a foreground activity", null)
        return@AsyncFunction
      }
      if (!privacyAccepted) {
        promise.reject("WECHAT_PRIVACY_REQUIRED", "Payment privacy consent is required", null)
        return@AsyncFunction
      }
      val remaining = expiresAt - System.currentTimeMillis()
      if (parameters.keys != setOf("appId", "partnerId", "prepayId", "packageValue", "nonceStr", "timeStamp", "sign") ||
        parameters["appId"] != APP_ID || parameters["packageValue"] != "Sign=WXPay" ||
        !Regex("[0-9]{1,32}").matches(parameters["partnerId"] ?: "") ||
        !Regex("[A-Za-z0-9_-]{1,64}").matches(parameters["prepayId"] ?: "") ||
        !Regex("[A-Za-z0-9]{1,32}").matches(parameters["nonceStr"] ?: "") ||
        !Regex("[0-9]{10}").matches(parameters["timeStamp"] ?: "") ||
        !Regex("[A-Za-z0-9+/=]{16,1024}").matches(parameters["sign"] ?: "") ||
        !expiresAt.isFinite() || expiresAt % 1.0 != 0.0 || remaining < 5000 || remaining > 86_400_000) {
        promise.reject("WECHAT_ACTION_INVALID", "Payment action is invalid or expired", null)
        return@AsyncFunction
      }
      if (pending != null) {
        promise.reject("WECHAT_NATIVE_BUSY", "A payment handoff is still pending", null)
        return@AsyncFunction
      }
      // The SDK is created and registered only after the explicit launch/consent/foreground checks.
      val api = registered ?: api(context).also { if (it.registerApp(APP_ID)) registered = it }
      if (registered == null) {
        promise.reject("WECHAT_NATIVE_EXECUTION_FAILED", "WeChat registration failed", null)
        return@AsyncFunction
      }
      if (!api.isWXAppInstalled) {
        promise.resolve(mapOf("status" to "not-installed", "providerCode" to "unknown"))
        return@AsyncFunction
      }
      val request = PayReq().apply {
        appId = APP_ID
        partnerId = parameters.getValue("partnerId")
        prepayId = parameters.getValue("prepayId")
        packageValue = "Sign=WXPay"
        nonceStr = parameters.getValue("nonceStr")
        timeStamp = parameters.getValue("timeStamp")
        sign = parameters.getValue("sign")
      }
      if (!request.checkArgs()) {
        promise.reject("WECHAT_ACTION_INVALID", "Payment action is invalid", null)
        return@AsyncFunction
      }
      pending = promise
      leftForeground = false
      if (!api.sendReq(request)) finish("unknown")
    }.runOnQueue(Queues.MAIN)
  }
}

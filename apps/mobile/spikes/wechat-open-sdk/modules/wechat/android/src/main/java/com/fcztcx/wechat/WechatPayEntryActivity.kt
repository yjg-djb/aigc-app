package com.fcztcx.wechat

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import com.tencent.mm.opensdk.constants.ConstantsAPI
import com.tencent.mm.opensdk.modelbase.BaseReq
import com.tencent.mm.opensdk.modelbase.BaseResp
import com.tencent.mm.opensdk.openapi.IWXAPIEventHandler

/** Reached only through the <applicationId>.wxapi.WXPayEntryActivity alias. Forwards the PayResp code and closes. */
class WechatPayEntryActivity : Activity(), IWXAPIEventHandler {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    handle(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    handle(intent)
  }

  private fun handle(intent: Intent?) {
    // An inert (pending or expired) candidate never parses third-party intents.
    if (intent == null || IdoWechatModule.configuration(applicationContext).isEmpty()) { finish(); return }
    try {
      if (!IdoWechatModule.api(applicationContext).handleIntent(intent, this)) finish()
    } catch (_: Exception) {
      finish()
    }
  }

  override fun onReq(req: BaseReq?) { finish() }

  override fun onResp(resp: BaseResp?) {
    if (resp != null && resp.type == ConstantsAPI.COMMAND_PAY_BY_WX) IdoWechatModule.deliver(resp.errCode)
    finish()
  }
}

import UIKit
import ExpoModulesCore
import WechatOpenSDK

// Process-owned state, accessed only on the main queue. JS remount/timeout cannot unlock it.
// Spike: the pinned candidate values are pending until an admission ADR supplies the registered AppID.
final class IdoWechatHandoff: NSObject, WXApiDelegate {
  static let shared = IdoWechatHandoff()
  private static let candidateId = "ADMISSION_PENDING"
  private static let expiresAt = "ADMISSION_PENDING"
  private static let acceptedEpochSeconds: TimeInterval = 0
  private static let expiresEpochSeconds: TimeInterval = 0
  private static let appId = "ADMISSION_PENDING"
  private static let universalLink = "ADMISSION_PENDING"
  private static let bundleId = "com.fcztcx.mobile"

  private struct Pending {
    let id: UUID
    let promise: Promise
    var leftForeground: Bool
  }
  private var pending: Pending?
  private var registered = false

  /** Empty unless the exact candidate markers, URL scheme and window all match. Reading never initializes the SDK. */
  var configuration: [String: String] {
    let info = Bundle.main
    let now = Date().timeIntervalSince1970
    guard Self.candidateId != "ADMISSION_PENDING", Self.appId.range(of: "^wx[0-9a-f]{16}$", options: .regularExpression) != nil,
      Self.universalLink.hasPrefix("https://staging.fcztcx.com/"), Self.universalLink.hasSuffix("/"),
      info.bundleIdentifier == Self.bundleId,
      info.object(forInfoDictionaryKey: "IdoWechatCandidateId") as? String == Self.candidateId,
      info.object(forInfoDictionaryKey: "IdoWechatCandidateEnvironment") as? String == "staging",
      info.object(forInfoDictionaryKey: "IdoWechatCandidateProductionEligible") as? Bool == false,
      info.object(forInfoDictionaryKey: "IdoWechatCandidateExpiresAt") as? String == Self.expiresAt,
      info.object(forInfoDictionaryKey: "IdoWechatAppId") as? String == Self.appId,
      info.object(forInfoDictionaryKey: "IdoWechatUniversalLink") as? String == Self.universalLink,
      now >= Self.acceptedEpochSeconds, now < Self.expiresEpochSeconds,
      let types = info.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]],
      types.contains(where: { ($0["CFBundleURLSchemes"] as? [String]) == [Self.appId] }) else { return [:] }
    return ["candidateId": Self.candidateId, "bundleId": Self.bundleId, "appId": Self.appId, "expiresAt": Self.expiresAt]
  }

  func pay(_ parameters: [String: String], expiresAt: Double, privacyAccepted: Bool, promise: Promise) {
    dispatchPrecondition(condition: .onQueue(.main))
    guard !configuration.isEmpty else { promise.reject("WECHAT_CANDIDATE_DENIED", "Internal payment candidate is unavailable"); return }
    guard privacyAccepted else { promise.reject("WECHAT_PRIVACY_REQUIRED", "Payment privacy consent is required"); return }
    guard UIApplication.shared.applicationState == .active else { promise.reject("WECHAT_NOT_FOREGROUND", "Payment requires the foreground app"); return }
    let remaining = expiresAt - Date().timeIntervalSince1970 * 1000
    guard Set(parameters.keys) == ["appId", "partnerId", "prepayId", "packageValue", "nonceStr", "timeStamp", "sign"],
      parameters["appId"] == Self.appId, parameters["packageValue"] == "Sign=WXPay",
      let partnerId = parameters["partnerId"], partnerId.range(of: "^[0-9]{1,32}$", options: .regularExpression) != nil,
      let prepayId = parameters["prepayId"], prepayId.range(of: "^[A-Za-z0-9_-]{1,64}$", options: .regularExpression) != nil,
      let nonce = parameters["nonceStr"], nonce.range(of: "^[A-Za-z0-9]{1,32}$", options: .regularExpression) != nil,
      let stamp = parameters["timeStamp"], stamp.range(of: "^[0-9]{10}$", options: .regularExpression) != nil, let seconds = UInt32(stamp),
      let sign = parameters["sign"], sign.range(of: "^[A-Za-z0-9+/=]{16,1024}$", options: .regularExpression) != nil,
      expiresAt.isFinite, expiresAt.rounded(.towardZero) == expiresAt, remaining >= 5000, remaining <= 86_400_000 else {
      promise.reject("WECHAT_ACTION_INVALID", "Payment action is invalid or expired"); return
    }
    guard pending == nil else { promise.reject("WECHAT_NATIVE_BUSY", "A payment handoff is still pending"); return }
    // The SDK is registered only after the explicit launch/consent/foreground checks.
    if !registered { registered = WXApi.registerApp(Self.appId, universalLink: Self.universalLink) }
    guard registered else { promise.reject("WECHAT_NATIVE_EXECUTION_FAILED", "WeChat registration failed"); return }
    guard WXApi.isWXAppInstalled() else { promise.resolve(["status": "not-installed", "providerCode": "unknown"]); return }
    let request = PayReq()
    request.partnerId = partnerId
    request.prepayId = prepayId
    request.package = "Sign=WXPay"
    request.nonceStr = nonce
    request.timeStamp = seconds
    request.sign = sign
    let id = UUID()
    pending = Pending(id: id, promise: promise, leftForeground: false)
    WXApi.send(request) { [weak self] sent in
      DispatchQueue.main.async { if !sent { self?.finish(id: id, code: "unknown") } }
    }
  }

  func handle(_ url: URL) -> Bool {
    dispatchPrecondition(condition: .onQueue(.main))
    guard !configuration.isEmpty, url.scheme == Self.appId, url.absoluteString.utf8.count <= 32768 else { return false }
    // No promise survives a killed process; a cold return only lets the order screen re-read the server.
    return WXApi.handleOpen(url, delegate: self)
  }

  func handle(_ activity: NSUserActivity) -> Bool {
    dispatchPrecondition(condition: .onQueue(.main))
    guard !configuration.isEmpty, activity.activityType == NSUserActivityTypeBrowsingWeb,
      let link = activity.webpageURL?.absoluteString, link.hasPrefix(Self.universalLink), link.utf8.count <= 32768 else { return false }
    return WXApi.handleOpenUniversalLink(activity, delegate: self)
  }

  func onResp(_ resp: BaseResp) {
    guard resp is PayResp, let active = pending else { return }
    DispatchQueue.main.async { self.finish(id: active.id, code: String(resp.errCode)) }
  }

  func onReq(_ req: BaseReq) {}

  /** A user who returns from WeChat without a callback must not leave the order stuck; the server query decides. */
  func appWillResignActive() { if pending != nil { pending?.leftForeground = true } }
  func appDidBecomeActive() {
    guard let active = pending, active.leftForeground else { return }
    DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in self?.finish(id: active.id, code: "unknown") }
  }

  private func finish(id: UUID, code: String) {
    dispatchPrecondition(condition: .onQueue(.main))
    guard let active = pending, active.id == id else { return }
    pending = nil
    let normalized = code.range(of: "^-?[0-9]{1,3}$", options: .regularExpression) != nil ? code : "unknown"
    let status = normalized == "0" ? "returned" : (normalized == "-2" ? "cancelled" : "unknown")
    // Drop vendor extData/returnKey. Even errCode 0 only causes a server query.
    active.promise.resolve(["status": status, "providerCode": normalized])
  }
}

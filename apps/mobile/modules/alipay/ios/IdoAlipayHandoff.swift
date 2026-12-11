import UIKit
import CryptoKit
import AlipaySDK
import ExpoModulesCore

// Process-owned state, accessed only on the main queue. JS remount/timeout cannot unlock it.
final class IdoAlipayHandoff {
  static let shared = IdoAlipayHandoff()
  private struct Pending {
    let id: UUID
    let promise: Promise
  }
  private var pending: Pending?
  private var returnedURLHashes: [String] = []

  var configuration: [String: String] {
    let expected = "fcztcx-alipay-pay"
    guard Bundle.main.bundleIdentifier == "com.fcztcx.mobile",
      Bundle.main.object(forInfoDictionaryKey: "IdoAlipayCallbackScheme") as? String == expected,
      let types = Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]],
      types.contains(where: { ($0["CFBundleURLSchemes"] as? [String])?.contains(expected) == true }) else { return [:] }
    let env = Bundle.main.object(forInfoDictionaryKey: "IdoAlipayCandidateEnvironment") as? String
    let prodEligible = Bundle.main.object(forInfoDictionaryKey: "IdoAlipayCandidateProductionEligible") as? Bool
    let configuredId = Bundle.main.object(forInfoDictionaryKey: "IdoAlipayCandidateId") as? String
    if env == "production" && prodEligible == true && configuredId == "alipay-ios-prod-20261211-v1" {
      return ["candidateId": "alipay-ios-prod-20261211-v1", "bundleId": "com.fcztcx.mobile", "paymentScheme": expected, "environment": "production"]
    }
    let candidateId = "alipay-ios-internal-20261206-v1"
    let expiresAt = "2026-12-13T03:00:00.000Z"
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    guard env == "staging", prodEligible == false, configuredId == candidateId,
      Bundle.main.object(forInfoDictionaryKey: "IdoAlipayCandidateExpiresAt") as? String == expiresAt,
      let deadline = formatter.date(from: expiresAt), Date() < deadline,
      Date().timeIntervalSince1970 >= 1796526000 else { return [:] }
    return ["candidateId": candidateId, "bundleId": "com.fcztcx.mobile", "paymentScheme": expected, "expiresAt": expiresAt]
  }

  private var scheme: String? { configuration["paymentScheme"] }

  func pay(_ orderString: String, expiresAt: Double, privacyAccepted: Bool, promise: Promise) {
    dispatchPrecondition(condition: .onQueue(.main))
    guard let scheme else { promise.reject("ALIPAY_CANDIDATE_DENIED", "Internal payment candidate is unavailable"); return }
    guard privacyAccepted else { promise.reject("ALIPAY_PRIVACY_REQUIRED", "Payment privacy consent is required"); return }
    guard UIApplication.shared.applicationState == .active else { promise.reject("ALIPAY_NOT_FOREGROUND", "Payment requires the foreground app"); return }
    let remaining = expiresAt - Date().timeIntervalSince1970 * 1000
    guard !orderString.isEmpty, orderString.utf8.count <= 8192,
      orderString.utf8.allSatisfy({ $0 >= 32 && $0 <= 126 }),
      orderString.contains("method=alipay.trade.app.pay&"), orderString.contains("sign_type=RSA2&"),
      expiresAt.isFinite, expiresAt.rounded(.towardZero) == expiresAt, remaining >= 5000, remaining <= 86_400_000 else {
      promise.reject("ALIPAY_ACTION_INVALID", "Payment action is invalid or expired"); return
    }
    guard pending == nil else { promise.reject("ALIPAY_NATIVE_BUSY", "A payment handoff is still pending"); return }
    let id = UUID()
    pending = Pending(id: id, promise: promise)
    // The SDK is initialized only after the explicit launch/consent/foreground checks.
    AlipaySDK.defaultService().payOrder(orderString, fromScheme: scheme) { [weak self] result in
      let code = Self.providerCode(result)
      DispatchQueue.main.async { self?.finish(id: id, code: code) }
    }
  }

  func handle(_ url: URL) -> Bool {
    dispatchPrecondition(condition: .onQueue(.main))
    guard let scheme, url.scheme == scheme, url.host == "safepay",
      url.user == nil, url.password == nil, url.port == nil,
      (url.path.isEmpty || url.path == "/"), url.fragment == nil, url.absoluteString.utf8.count <= 32768 else { return false }
    // No promise survives a killed process. Do not initialize SDK or replay an order on cold return.
    // After login, the existing order repository/controller re-fetches the authoritative order.
    guard let pending else { return true }
    let hash = SHA256.hash(data: Data(url.absoluteString.utf8)).map { String(format: "%02x", $0) }.joined()
    guard !returnedURLHashes.contains(hash) else { return true }
    returnedURLHashes.append(hash)
    if returnedURLHashes.count > 64 { returnedURLHashes.removeFirst() }
    AlipaySDK.defaultService().processOrder(withPaymentResult: url) { [weak self] result in
      let code = Self.providerCode(result)
      DispatchQueue.main.async { self?.finish(id: pending.id, code: code) }
    }
    return true
  }

  private static func providerCode(_ result: [AnyHashable: Any]?) -> String {
    guard let code = result?["resultStatus"] as? String, code.utf8.count == 4,
      code.utf8.allSatisfy({ $0 >= 48 && $0 <= 57 }) else { return "unknown" }
    return code
  }

  private func finish(id: UUID, code: String) {
    dispatchPrecondition(condition: .onQueue(.main))
    guard let active = pending, active.id == id else { return }
    pending = nil
    let status = code == "6001" ? "cancelled" : (["8000", "6002", "6004", "unknown"].contains(code) ? "unknown" : "returned")
    // Drop vendor memo/result/signature/token. Even 9000 only causes a server query.
    active.promise.resolve(["status": status, "providerCode": code])
  }
}

import ExpoModulesCore

public final class IdoAlipayModule: Module {
  public func definition() -> ModuleDefinition {
    Name("IdoAlipay")
    Function("configuration") { () -> [String: String] in
      return IdoAlipayHandoff.shared.configuration
    }
    AsyncFunction("pay") { (orderString: String, expiresAt: Double, privacyAccepted: Bool, promise: Promise) in
      IdoAlipayHandoff.shared.pay(orderString, expiresAt: expiresAt, privacyAccepted: privacyAccepted, promise: promise)
    }.runOnQueue(.main)
  }
}

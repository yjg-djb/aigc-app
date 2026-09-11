import ExpoModulesCore

public final class IdoAlipayModule: Module {
  public func definition() -> ModuleDefinition {
    Name("IdoAlipay")
    AsyncFunction("pay") { (orderString: String, expiresAt: Double, privacyAccepted: Bool, promise: Promise) in
      IdoAlipayHandoff.shared.pay(orderString, expiresAt: expiresAt, privacyAccepted: privacyAccepted, promise: promise)
    }.runOnQueue(.main)
  }
}

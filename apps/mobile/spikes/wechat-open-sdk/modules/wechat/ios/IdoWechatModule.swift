import ExpoModulesCore

public final class IdoWechatModule: Module {
  public func definition() -> ModuleDefinition {
    Name("IdoWechat")
    // Reading the configuration never registers the SDK or touches the network.
    Function("configuration") { () -> [String: String] in
      return IdoWechatHandoff.shared.configuration
    }
    AsyncFunction("pay") { (parameters: [String: String], expiresAt: Double, privacyAccepted: Bool, promise: Promise) in
      IdoWechatHandoff.shared.pay(parameters, expiresAt: expiresAt, privacyAccepted: privacyAccepted, promise: promise)
    }.runOnQueue(.main)
  }
}

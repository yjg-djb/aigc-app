import UIKit
import ExpoModulesCore

public final class IdoAlipayAppDelegateSubscriber: ExpoAppDelegateSubscriber {
  public func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
    return IdoAlipayHandoff.shared.handle(url)
  }
}

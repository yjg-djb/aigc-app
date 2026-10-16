import UIKit
import ExpoModulesCore

public final class IdoWechatAppDelegateSubscriber: ExpoAppDelegateSubscriber {
  public func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
    return IdoWechatHandoff.shared.handle(url)
  }

  public func application(_ application: UIApplication, continue userActivity: NSUserActivity,
                          restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
    return IdoWechatHandoff.shared.handle(userActivity)
  }

  public func applicationWillResignActive(_ application: UIApplication) {
    IdoWechatHandoff.shared.appWillResignActive()
  }

  public func applicationDidBecomeActive(_ application: UIApplication) {
    IdoWechatHandoff.shared.appDidBecomeActive()
  }
}

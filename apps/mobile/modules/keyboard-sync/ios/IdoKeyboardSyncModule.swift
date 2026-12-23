import ExpoModulesCore
import UIKit

public final class IdoKeyboardSyncModule: Module {
  private final class TargetEntry {
    let id: String
    var extraGap: CGFloat
    weak var view: UIView?
    var lastTargetY: CGFloat = 0

    init(id: String, extraGap: CGFloat) {
      self.id = id
      self.extraGap = extraGap
    }
  }

  private static let nativeIdSelector = NSSelectorFromString("nativeId")

  private var targets: [String: TargetEntry] = [:]
  private var changeObserver: NSObjectProtocol?
  private var hideObserver: NSObjectProtocol?
  private var activeKeyboardScreenFrame: CGRect?

  public func definition() -> ModuleDefinition {
    Name("IdoKeyboardSync")

    Function("register") { (id: String, extraGap: Double) in
      DispatchQueue.main.async {
        self.registerTarget(id: id, extraGap: CGFloat(extraGap))
      }
    }

    Function("unregister") { (id: String) in
      DispatchQueue.main.async {
        self.unregisterTarget(id: id)
      }
    }

    OnDestroy {
      DispatchQueue.main.async {
        self.tearDown()
      }
    }
  }

  private func registerTarget(id: String, extraGap: CGFloat) {
    if let existing = targets[id] {
      existing.extraGap = extraGap
      if existing.view == nil || existing.view?.window == nil {
        existing.view = findView(withId: id)
      }
    } else {
      let entry = TargetEntry(id: id, extraGap: extraGap)
      entry.view = findView(withId: id)
      targets[id] = entry
    }
    ensureObservers()

    if let frame = activeKeyboardScreenFrame {
      applyKeyboard(endScreenFrame: frame, duration: 0, curveRaw: 7, isHiding: false, onlyId: id)
    }
  }

  private func unregisterTarget(id: String) {
    if let entry = targets.removeValue(forKey: id), let view = entry.view, entry.lastTargetY != 0 {
      view.transform = .identity
    }
    if targets.isEmpty {
      removeObservers()
    }
  }

  private func tearDown() {
    for entry in targets.values {
      if let view = entry.view, entry.lastTargetY != 0 {
        view.transform = .identity
      }
    }
    targets.removeAll()
    removeObservers()
  }

  private func ensureObservers() {
    guard changeObserver == nil else { return }
    let nc = NotificationCenter.default
    // queue: nil runs synchronously on UIKit's posting thread (main thread) inside the exact
    // CATransaction that animates the system keyboard — zero JS bridge or RunLoop frame delay.
    changeObserver = nc.addObserver(
      forName: UIResponder.keyboardWillChangeFrameNotification,
      object: nil,
      queue: nil
    ) { [weak self] notification in
      if Thread.isMainThread {
        self?.handleKeyboardNotification(notification, forceHide: false)
      } else {
        DispatchQueue.main.async {
          self?.handleKeyboardNotification(notification, forceHide: false)
        }
      }
    }
    hideObserver = nc.addObserver(
      forName: UIResponder.keyboardWillHideNotification,
      object: nil,
      queue: nil
    ) { [weak self] notification in
      if Thread.isMainThread {
        self?.handleKeyboardNotification(notification, forceHide: true)
      } else {
        DispatchQueue.main.async {
          self?.handleKeyboardNotification(notification, forceHide: true)
        }
      }
    }
  }

  private func removeObservers() {
    let nc = NotificationCenter.default
    if let observer = changeObserver { nc.removeObserver(observer) }
    if let observer = hideObserver { nc.removeObserver(observer) }
    changeObserver = nil
    hideObserver = nil
    activeKeyboardScreenFrame = nil
  }

  private func handleKeyboardNotification(_ notification: Notification, forceHide: Bool) {
    guard let userInfo = notification.userInfo,
          let endFrameValue = userInfo[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue else {
      return
    }
    let endScreenFrame = endFrameValue.cgRectValue
    let duration = (userInfo[UIResponder.keyboardAnimationDurationUserInfoKey] as? TimeInterval) ?? 0.25
    let curveNumber = (userInfo[UIResponder.keyboardAnimationCurveUserInfoKey] as? NSNumber)?.uintValue ?? 7
    let isHiding = forceHide || endScreenFrame.height <= 0
    activeKeyboardScreenFrame = isHiding ? nil : endScreenFrame
    applyKeyboard(endScreenFrame: endScreenFrame, duration: duration, curveRaw: curveNumber, isHiding: isHiding, onlyId: nil)
  }

  private func applyKeyboard(
    endScreenFrame: CGRect,
    duration: TimeInterval,
    curveRaw: UInt,
    isHiding: Bool,
    onlyId: String?
  ) {
    let entries: [TargetEntry]
    if let onlyId = onlyId, let single = targets[onlyId] {
      entries = [single]
    } else {
      entries = Array(targets.values)
    }

    for entry in entries {
      let view: UIView?
      if let cached = entry.view, cached.window != nil, !cached.isHidden, cached.alpha > 0.001 {
        view = cached
      } else {
        let resolved = findView(withId: entry.id)
        entry.view = resolved
        view = resolved
      }
      guard let targetView = view,
            let window = targetView.window,
            let superview = targetView.superview,
            targetView.bounds.height > 0 else {
        continue
      }

      let endInWindow = window.convert(endScreenFrame, from: window.screen.coordinateSpace)
      let effectivelyHidden = isHiding || endInWindow.minY >= window.bounds.height - 1 || endInWindow.height <= 0

      let targetY: CGFloat
      if effectivelyHidden {
        targetY = 0
      } else {
        // Compute the untransformed resting bottom edge in window coordinates via center + bounds
        // (invariant to targetView.transform under UIKit and React Native Fabric).
        let restingBottomPoint = CGPoint(
          x: targetView.center.x,
          y: targetView.center.y + targetView.bounds.height * 0.5
        )
        let restingBottomY = superview.convert(restingBottomPoint, to: window).y
        let rawShift = restingBottomY - endInWindow.minY + entry.extraGap
        targetY = rawShift > 0 ? -rawShift : 0
      }

      if abs(targetY - entry.lastTargetY) < 0.5 {
        continue
      }
      entry.lastTargetY = targetY

      let targetTransform = targetY == 0
        ? CGAffineTransform.identity
        : CGAffineTransform(translationX: 0, y: targetY)

      if duration <= 0.001 {
        targetView.transform = targetTransform
      } else {
        let options = UIView.AnimationOptions(rawValue: curveRaw << 16)
          .union(.beginFromCurrentState)
          .union(.allowUserInteraction)
        UIView.animate(withDuration: duration, delay: 0, options: options, animations: {
          targetView.transform = targetTransform
        }, completion: nil)
      }
    }
  }

  private func matches(_ view: UIView, id: String) -> Bool {
    if view.accessibilityIdentifier == id {
      return true
    }
    if view.responds(to: Self.nativeIdSelector),
       let value = view.perform(Self.nativeIdSelector)?.takeUnretainedValue() as? String,
       value == id {
      return true
    }
    return false
  }

  private func findView(withId id: String) -> UIView? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let windows = scenes
      .flatMap { $0.windows }
      .filter { !$0.isHidden && $0.alpha > 0.001 }
      .sorted { $0.windowLevel.rawValue > $1.windowLevel.rawValue }
    for window in windows {
      if let found = search(in: window, id: id) {
        return found
      }
    }
    return nil
  }

  private func search(in view: UIView, id: String) -> UIView? {
    if matches(view, id: id) {
      return view
    }
    if view.isHidden || view.alpha <= 0.001 {
      return nil
    }
    for subview in view.subviews {
      if let found = search(in: subview, id: id) {
        return found
      }
    }
    return nil
  }
}

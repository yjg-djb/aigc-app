import ExpoModulesCore
import UIKit
import Photos
import CoreImage.CIFilterBuiltins

public final class IdoShareAssetsModule: Module {
  private var pendingID: String?
  private var pending: Promise?
  private var writing = false
  public func definition() -> ModuleDefinition {
    Name("IdoShareAssets")
    AsyncFunction("copyLink") { (raw: String, promise: Promise) in
      guard let url = self.publicURL(raw) else { promise.reject("INVALID_SHARE_URL", "Invalid public share URL"); return }
      UIPasteboard.general.url = url
      promise.resolve()
    }.runOnQueue(.main)
    AsyncFunction("savePoster") { (id: String, title: String, raw: String, promise: Promise) in
      guard self.pendingID == nil, self.publicURL(raw) != nil, !title.isEmpty, title.count <= 256 else {
        promise.resolve("failed"); return
      }
      self.pendingID = id; self.pending = promise
      PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
        DispatchQueue.main.async {
          guard self.pendingID == id else { return }
          guard status == .authorized || status == .limited else { self.resolve("permission"); return }
          guard let image = self.poster(title: title, url: raw) else { self.resolve("failed"); return }
          self.writing = true
          PHPhotoLibrary.shared().performChanges({
            PHAssetChangeRequest.creationRequestForAsset(from: image)
          }) { success, _ in
            DispatchQueue.main.async {
              guard self.pendingID == id else { return }
              self.writing = false
              self.resolve(success ? "saved" : "failed")
            }
          }
        }
      }
    }.runOnQueue(.main)
    Function("cancelPoster") { (id: String) in
      DispatchQueue.main.async { if self.pendingID == id && !self.writing { self.resolve("cancelled") } }
    }
    OnDestroy { DispatchQueue.main.async { if !self.writing { self.resolve("cancelled") } } }
  }

  private func publicURL(_ raw: String) -> URL? {
    guard let value = URLComponents(string: raw), value.scheme == "https", value.host != nil,
      value.user == nil, value.password == nil, value.query == nil, value.fragment == nil else { return nil }
    return value.url
  }
  private func resolve(_ value: String) {
    let promise = pending; pending = nil; pendingID = nil
    promise?.resolve(value)
  }
  private func poster(title: String, url: String) -> UIImage? {
    let qr = CIFilter.qrCodeGenerator()
    qr.message = Data(url.utf8); qr.correctionLevel = "M"
    guard let output = qr.outputImage,
      let cg = CIContext().createCGImage(output.transformed(by: CGAffineTransform(scaleX: 8, y: 8)), from: output.extent.applying(CGAffineTransform(scaleX: 8, y: 8))) else { return nil }
    let paragraph = NSMutableParagraphStyle()
    paragraph.alignment = .center; paragraph.lineBreakMode = .byTruncatingTail
    let format = UIGraphicsImageRendererFormat(); format.scale = 1; format.opaque = true
    return UIGraphicsImageRenderer(size: CGSize(width: 900, height: 1200), format: format).image { renderer in
      UIColor.white.setFill(); renderer.fill(CGRect(x: 0, y: 0, width: 900, height: 1200))
      let heading: [NSAttributedString.Key: Any] = [.font: UIFont.boldSystemFont(ofSize: 58), .foregroundColor: UIColor.black, .paragraphStyle: paragraph]
      ("IDO" as NSString).draw(in: CGRect(x: 60, y: 90, width: 780, height: 80), withAttributes: heading)
      (title as NSString).draw(in: CGRect(x: 70, y: 225, width: 760, height: 220), withAttributes: [.font: UIFont.systemFont(ofSize: 40, weight: .semibold), .foregroundColor: UIColor.black, .paragraphStyle: paragraph])
      renderer.cgContext.interpolationQuality = .none
      UIImage(cgImage: cg).draw(in: CGRect(x: 225, y: 510, width: 450, height: 450))
      ("扫码查看详情" as NSString).draw(in: CGRect(x: 60, y: 1040, width: 780, height: 70), withAttributes: [.font: UIFont.systemFont(ofSize: 32), .foregroundColor: UIColor.darkGray, .paragraphStyle: paragraph])
    }
  }
}

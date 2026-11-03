import ExpoModulesCore
import Speech
import AVFoundation
import UIKit

public final class IdoVoiceInputModule: Module {
  private var current: String?
  private var pending: Promise?
  private var engine: AVAudioEngine?
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var task: SFSpeechRecognitionTask?
  private var timer: Timer?
  private var interruption: NSObjectProtocol?
  private var tapped = false
  private var audioActive = false
  private var microphoneAuthorized = false
  private var processing = false
  private var recognizer: SFSpeechRecognizer?

  public func definition() -> ModuleDefinition {
    Name("IdoVoiceInput")
    Events("listening", "processing")
    AsyncFunction("start") { (id: String, promise: Promise) in self.start(id, promise) }.runOnQueue(.main)
    Function("finish") { (id: String) in DispatchQueue.main.async { self.finish(id) } }
    Function("cancel") { (id: String) in DispatchQueue.main.async { if self.current == id { self.resolveFailure("interrupted") } } }
    OnAppBecomesActive { DispatchQueue.main.async { if let id = self.current, self.microphoneAuthorized, self.engine == nil { self.listen(id) } } }
    OnAppEntersBackground { DispatchQueue.main.async { self.resolveFailure("interrupted") } }
    OnDestroy { DispatchQueue.main.async { self.resolveFailure("interrupted") } }
  }

  private func start(_ id: String, _ promise: Promise) {
    guard current == nil else { promise.resolve(["status": "failed", "code": "busy"]); return }
    guard UIApplication.shared.applicationState != .background else { promise.resolve(["status": "failed", "code": "interrupted"]); return }
    current = id; pending = promise
    let authorizeMicrophone = {
      guard self.current == id else { return }
      AVAudioSession.sharedInstance().requestRecordPermission { granted in
        DispatchQueue.main.async {
          guard self.current == id else { return }
          if granted { self.microphoneAuthorized = true; self.listen(id) } else { self.resolveFailure("permission-denied") }
        }
      }
    }
    switch SFSpeechRecognizer.authorizationStatus() {
    case .authorized: authorizeMicrophone()
    case .notDetermined:
      SFSpeechRecognizer.requestAuthorization { status in
        DispatchQueue.main.async {
          guard self.current == id else { return }
          if status == .authorized { authorizeMicrophone() } else { self.resolveFailure("permission-denied") }
        }
      }
    default: resolveFailure("permission-denied")
    }
  }

  private func listen(_ id: String) {
    guard current == id, engine == nil, microphoneAuthorized else { return }
    guard UIApplication.shared.applicationState == .active else { return }
    guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "zh-CN")), recognizer.isAvailable else {
      resolveFailure("recognizer-unavailable"); return
    }
    self.recognizer = recognizer
    do {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.record, mode: .measurement, options: .duckOthers)
      try session.setActive(true, options: .notifyOthersOnDeactivation)
      audioActive = true
      let audio = AVAudioEngine()
      let input = audio.inputNode
      let format = input.outputFormat(forBus: 0)
      guard format.sampleRate > 0, format.channelCount > 0 else { resolveFailure("unavailable"); return }
      let recognition = SFSpeechAudioBufferRecognitionRequest()
      recognition.shouldReportPartialResults = false
      // System recognition may use Apple's service; consent copy declares this before start.
      engine = audio; request = recognition
      input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in recognition.append(buffer) }
      tapped = true
      task = recognizer.recognitionTask(with: recognition) { result, error in
        DispatchQueue.main.async {
          guard self.current == id else { return }
          if let result = result, result.isFinal {
            let text = result.bestTranscription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines)
            if text.isEmpty { self.resolveFailure("no-speech") } else { self.resolve(["status": "recognized", "text": text]) }
          } else if let error = error {
            self.resolveFailure((error as NSError).domain == NSURLErrorDomain ? "network" : "failed")
          }
        }
      }
      audio.prepare()
      try audio.start()
      interruption = NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { _ in
        if self.current == id { self.resolveFailure("interrupted") }
      }
      timer = Timer.scheduledTimer(withTimeInterval: 60, repeats: false) { _ in self.finish(id) }
      sendEvent("listening", ["id": id])
    } catch { resolveFailure("failed") }
  }

  private func finish(_ id: String) {
    guard current == id, request != nil, !processing else { return }
    processing = true
    engine?.stop()
    if tapped { engine?.inputNode.removeTap(onBus: 0); tapped = false }
    request?.endAudio()
    sendEvent("processing", ["id": id])
    timer?.invalidate()
    timer = Timer.scheduledTimer(withTimeInterval: 10, repeats: false) { _ in
      if self.current == id { self.resolveFailure("no-speech") }
    }
  }

  private func resolveFailure(_ code: String) { resolve(["status": "failed", "code": code]) }
  private func resolve(_ result: [String: String]) {
    guard let promise = pending else { return }
    pending = nil; current = nil // Clear identity before cancellation can issue a callback.
    microphoneAuthorized = false; processing = false; recognizer = nil
    timer?.invalidate(); timer = nil
    if let observer = interruption { NotificationCenter.default.removeObserver(observer) }
    interruption = nil
    engine?.stop()
    if tapped { engine?.inputNode.removeTap(onBus: 0); tapped = false }
    request?.endAudio(); task?.cancel()
    request = nil; task = nil; engine = nil
    if audioActive {
      audioActive = false
      do { try AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) }
      catch { promise.resolve(["status": "failed", "code": "failed"]); return }
    }
    promise.resolve(result)
  }
}

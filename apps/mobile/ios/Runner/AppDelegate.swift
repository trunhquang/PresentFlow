import Flutter
import UIKit
import UniformTypeIdentifiers

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  private let pptxPicker = PresentFlowPptxPicker()
  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    if let registrar = engineBridge.pluginRegistry.registrar(forPlugin: "PresentFlowPptxPicker") {
      pptxPicker.register(registrar.messenger())
    }
  }
}

private final class PresentFlowPptxPicker: NSObject, UIDocumentPickerDelegate {
  private var pending: FlutterResult?
  private var channel: FlutterMethodChannel?
  private let maxBytes = 20 * 1024 * 1024
  func register(_ messenger: FlutterBinaryMessenger) {
    let c = FlutterMethodChannel(name: "vn.presentflow/pptx_picker", binaryMessenger: messenger)
    channel = c
    c.setMethodCallHandler { [weak self] call, result in
      guard call.method == "pickPptx" else { result(FlutterMethodNotImplemented); return }
      guard let self = self, self.pending == nil,
            let type = UTType(filenameExtension: "pptx"),
            let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first(where: { $0.activationState == .foregroundActive }),
            var presenter = scene.windows.first(where: { $0.isKeyWindow })?.rootViewController else {
        result(FlutterError(code: "PICKER_UNAVAILABLE", message: nil, details: nil)); return
      }
      while let next = presenter.presentedViewController { presenter = next }
      self.pending = result
      let picker = UIDocumentPickerViewController(forOpeningContentTypes: [type], asCopy: false)
      picker.allowsMultipleSelection = false
      picker.delegate = self
      presenter.present(picker, animated: true)
    }
  }
  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    let callback = pending
    pending = nil
    callback?(nil)
  }
  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    guard let callback = pending else { return }
    guard urls.count == 1, let url = urls.first, url.pathExtension.lowercased() == "pptx" else {
      pending = nil
      callback(FlutterError(code: "INVALID_INPUT", message: nil, details: nil))
      return
    }
    DispatchQueue.global(qos: .userInitiated).async {
      let scoped = url.startAccessingSecurityScopedResource()
      defer { if scoped { url.stopAccessingSecurityScopedResource() } }
      var output: Any = FlutterError(code: "INVALID_INPUT", message: nil, details: nil)
      var coordinationError: NSError?
      NSFileCoordinator().coordinate(readingItemAt: url, options: .withoutChanges, error: &coordinationError) { path in
        do {
          let handle = try FileHandle(forReadingFrom: path)
          defer { try? handle.close() }
          var data = Data()
          while let chunk = try handle.read(upToCount: 65536), !chunk.isEmpty {
            if data.count + chunk.count > self.maxBytes {
              output = FlutterError(code: "PAYLOAD_TOO_LARGE", message: nil, details: nil)
              return
            }
            data.append(chunk)
          }
          if !data.isEmpty { output = FlutterStandardTypedData(bytes: data) }
        } catch { /* Stable error, no URL or file content in logs. */ }
      }
      DispatchQueue.main.async {
        self.pending = nil
        callback(coordinationError == nil ? output : FlutterError(code: "INVALID_INPUT", message: nil, details: nil))
      }
    }
  }
}

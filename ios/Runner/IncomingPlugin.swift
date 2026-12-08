import Flutter
import UIKit

final class IncomingPlugin: NSObject, FlutterPlugin {
    static func register(with registrar: FlutterPluginRegistrar) {
        let channel = FlutterMethodChannel(name: "az/incoming", binaryMessenger: registrar.messenger())
        registrar.addMethodCallDelegate(IncomingPlugin(), channel: channel)
    }
    func handle(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
        guard call.method == "take" else { result(FlutterMethodNotImplemented); return }
        guard let group = Bundle.main.object(forInfoDictionaryKey:"AZGroup") as? String,
              let store = UserDefaults(suiteName:group) else { result(nil); return }
        let url = store.string(forKey:"incoming")
        store.removeObject(forKey:"incoming")
        result(url)
    }
}

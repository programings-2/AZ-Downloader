import UIKit
import UniformTypeIdentifiers

final class ShareViewController: UIViewController {
    private var started = false
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !started else { return }; started = true
        let items = extensionContext?.inputItems as? [NSExtensionItem] ?? []
        let providers = items.flatMap { $0.attachments ?? [] }
        for type in [UTType.url.identifier, UTType.plainText.identifier] {
            guard let provider = providers.first(where: { $0.hasItemConformingToTypeIdentifier(type) }) else { continue }
            provider.loadItem(forTypeIdentifier: type, options: nil) { item, _ in
                let text = (item as? URL)?.absoluteString ?? (item as? String) ?? ""
                let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)
                let range = NSRange(text.startIndex..<text.endIndex, in: text)
                let url = detector?.firstMatch(in: text, options: [], range: range)?.url
                DispatchQueue.main.async { self.finish(url) }
            }
            return
        }
        finish(nil)
    }
    private func finish(_ url: URL?) {
        guard let url = url, url.scheme == "https",
              let group = Bundle.main.object(forInfoDictionaryKey: "AZGroup") as? String,
              let store = UserDefaults(suiteName: group) else {
            extensionContext?.cancelRequest(withError: NSError(domain:"AZShare", code:1)); return
        }
        store.set(url.absoluteString, forKey:"incoming")
        let arabic = Locale.preferredLanguages.first?.hasPrefix("ar") ?? true
        let alert = UIAlertController(title:"AZ Downloader PRO", message:arabic ? "تم حفظ الرابط. افتح AZ لتحليله." : "Link saved. Open AZ to analyze it.", preferredStyle:.alert)
        alert.addAction(UIAlertAction(title:arabic ? "تم" : "Done",style:.default){ _ in self.extensionContext?.completeRequest(returningItems:nil) })
        present(alert, animated:true)
    }
}

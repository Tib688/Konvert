import SwiftUI
import WebKit

/// Konvert's iPhone page, inside the app. The page tells the app what is moving; iOS draws the Dynamic Island.
@MainActor final class Page: NSObject, ObservableObject {
    @Published var offline = false
    let web: WKWebView
    private let live = Live()
    private var extra = UIBackgroundTaskIdentifier.invalid

    private static let home: URL = {
        #if DEBUG
        if let test = ProcessInfo.processInfo.environment["KONVERT_URL"], let url = URL(string: test) { return url }
        #endif
        return URL(string: "https://konvert-auth.vercel.app/app")!
    }()

    override init() {
        let setup = WKWebViewConfiguration()
        setup.allowsInlineMediaPlayback = true
        // The page behaves as it does on the Home Screen: no "add me" screen
        setup.userContentController.addUserScript(WKUserScript(
            source: "Object.defineProperty(navigator, 'standalone', { value: true });",
            injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web = WKWebView(frame: .zero, configuration: setup)
        super.init()
        setup.userContentController.add(Weak(self), name: "island")
        web.navigationDelegate = self
        web.uiDelegate = self
        web.isOpaque = false
        web.backgroundColor = UIColor(named: "Back")
        web.scrollView.backgroundColor = UIColor(named: "Back")
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        load()
    }

    func load() {
        offline = false
        web.load(URLRequest(url: Self.home))
    }

    /// konvert://open/dl, from a tap on the Dynamic Island; konvert://add?u=…, from the link of a friend
    func open(_ url: URL) {
        if url.scheme == "konvert", url.host == "add",
           let who = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "u" })?.value,
           who.range(of: "^[a-z0-9._]{3,24}$", options: .regularExpression) != nil {
            web.evaluateJavaScript("window.konvertGo?.('add:\(who)')")
            return
        }
        guard url.scheme == "konvert", ["dl", "fr"].contains(url.lastPathComponent) else { return }
        web.evaluateJavaScript("window.konvertGo?.('\(url.lastPathComponent)')")
    }

    func isBack() {
        endExtra()
        live.isBack()
    }

    /// iOS leaves about 30 seconds to an app that goes away: the progress keeps moving that long
    func isAway() {
        guard live.busy, extra == .invalid else { return }
        extra = UIApplication.shared.beginBackgroundTask { [weak self] in self?.endExtra() }
    }

    private func endExtra() {
        guard extra != .invalid else { return }
        UIApplication.shared.endBackgroundTask(extra)
        extra = .invalid
    }

    private func isOurs(_ url: URL?) -> Bool {
        url?.scheme == Self.home.scheme && url?.host == Self.home.host && url?.port == Self.home.port
    }
}

extension Page: WKScriptMessageHandler {
    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, isOurs(message.frameInfo.request.url) else { return }
        if let color = (message.body as? [String: Any])?["icon"] as? String { return wear(color) }
        guard let s = message.body as? [String: Any], let key = s["key"] as? String, let title = s["title"] as? String else {
            live.nothing()
            if !live.busy { endExtra() }
            return
        }
        live.show(key: key, .init(
            title: String(title.prefix(120)),
            text: String((s["text"] as? String ?? "").prefix(120)),
            progress: (s["p"] as? Double).map { min(1, max(0, $0)) },
            done: s["done"] as? Bool ?? false))
    }

    /// The app icon takes the colour chosen in Konvert; iOS tells the person
    private func wear(_ color: String) {
        guard ["lime", "orange", "pink", "violet", "blue", "mint"].contains(color) else { return }
        let name = color == "lime" ? nil : "AppIcon\(color.capitalized)"
        guard UIApplication.shared.supportsAlternateIcons, UIApplication.shared.alternateIconName != name else { return }
        UIApplication.shared.setAlternateIconName(name)
    }

    /// The web view keeps its handler: without this, neither would ever be freed
    private final class Weak: NSObject, WKScriptMessageHandler {
        weak var page: Page?
        init(_ page: Page) { self.page = page }
        func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { page?.userContentController(c, didReceive: m) }
    }
}

extension Page: WKNavigationDelegate, WKUIDelegate {
    func webView(_ web: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        if isOurs(url) || ["blob", "about"].contains(url.scheme) { return .allow }
        // Everything else opens in Safari
        if action.navigationType == .linkActivated, url.scheme == "https" { await UIApplication.shared.open(url) }
        return .cancel
    }

    func webView(_ web: WKWebView, createWebViewWith c: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, url.scheme == "https" { UIApplication.shared.open(url) }
        return nil
    }

    func webView(_ web: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { offline = true }
    }

    // The page asks for the microphone for voice messages; iOS then asks the person once
    func webView(_ web: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin, initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType) async -> WKPermissionDecision {
        type == .microphone && frame.isMainFrame ? .grant : .deny
    }
    func webViewWebContentProcessDidTerminate(_ web: WKWebView) { web.reload() }
}

struct PageView: UIViewRepresentable {
    let page: Page
    func makeUIView(context: Context) -> WKWebView { page.web }
    func updateUIView(_ view: WKWebView, context: Context) {}
}

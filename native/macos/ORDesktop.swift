import AppKit
import WebKit
import Security

struct DeviceOptions {
    let workspace: URL
    let write: Bool
    let terminal: Bool
}

func nodeExecutable() throws -> URL {
    let candidates = [ProcessInfo.processInfo.environment["OR_NODE_PATH"], "/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"].compactMap { $0 }
    guard let executable = candidates.first(where: { FileManager.default.isExecutableFile(atPath: $0) }) else {
        throw NSError(domain: "OR", code: 1, userInfo: [NSLocalizedDescriptionKey: "Install Node.js 22.18 or newer, then reopen OR."])
    }
    return URL(fileURLWithPath: executable)
}

func freshToken() throws -> String {
    var bytes = [UInt8](repeating: 0, count: 32)
    guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else {
        throw NSError(domain: "OR", code: 2, userInfo: [NSLocalizedDescriptionKey: "Unable to generate local access token."])
    }
    return Data(bytes).base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
}

func localDeviceProcess(_ options: DeviceOptions, token: String) throws -> Process {
    guard let resources = Bundle.main.resourceURL else { throw NSError(domain: "OR", code: 3) }
    let service = resources.appendingPathComponent("or/src/cli.mjs")
    guard FileManager.default.fileExists(atPath: service.path) else { throw NSError(domain: "OR", code: 4) }
    let process = Process()
    process.executableURL = try nodeExecutable()
    process.arguments = [service.path, "desktop"]
    process.currentDirectoryURL = resources.appendingPathComponent("or")
    process.environment = [
        "PATH": "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin",
        "OR_DESKTOP_TOKEN": token,
        "OR_DESKTOP_PORT": "0",
        "OR_WORKSPACE": options.workspace.path,
        "OR_ALLOW_WRITE": options.write ? "1" : "0",
        "OR_ALLOW_TERMINAL": options.terminal ? "1" : "0"
    ]
    process.standardInput = FileHandle.nullDevice
    process.standardOutput = FileHandle.nullDevice
    return process
}

func portFromOutput(_ text: String) -> Int? {
    let marker = "OR local device at http://127.0.0.1:"
    guard let index = text.range(of: marker)?.upperBound else { return nil }
    guard let end = text[index...].firstIndex(of: "\n") else { return nil }
    return Int(text[index..<end])
}

@MainActor
final class DesktopDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
    private var window: NSWindow?
    private var web: WKWebView?
    private var service: Process?
    private var token: String?
    private var localURL: URL?
    private var readiness = ""
    private var stderrPipe: Pipe?
    private let smokeWorkspace: URL?

    init(smokeWorkspace: URL? = nil) {
        self.smokeWorkspace = smokeWorkspace
        super.init()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let options: DeviceOptions
        if let smokeWorkspace {
            options = DeviceOptions(workspace: smokeWorkspace, write: false, terminal: false)
        } else {
            NSApp.activate(ignoringOtherApps: true)
            let picker = NSOpenPanel()
            picker.title = "Choose an OR workspace"
            picker.message = "OR can access files inside the directory you select."
            picker.canChooseDirectories = true
            picker.canChooseFiles = false
            picker.allowsMultipleSelection = false
            let write = NSButton(checkboxWithTitle: "Allow file changes", target: nil, action: nil)
            let terminal = NSButton(checkboxWithTitle: "Allow contained macOS terminal commands", target: nil, action: nil)
            let permissions = NSStackView(views: [write, terminal])
            permissions.orientation = .vertical
            permissions.alignment = .leading
            permissions.spacing = 8
            let container = NSView(frame: NSRect(x: 0, y: 0, width: 380, height: 60))
            permissions.translatesAutoresizingMaskIntoConstraints = false
            container.addSubview(permissions)
            NSLayoutConstraint.activate([permissions.leadingAnchor.constraint(equalTo: container.leadingAnchor), permissions.topAnchor.constraint(equalTo: container.topAnchor)])
            picker.accessoryView = container
            guard picker.runModal() == .OK, let workspace = picker.url else { NSApp.terminate(nil); return }
            options = DeviceOptions(workspace: workspace, write: write.state == .on, terminal: terminal.state == .on)
        }
        do {
            let accessToken = try freshToken()
            token = accessToken
            let child = try localDeviceProcess(options, token: accessToken)
            let pipe = Pipe()
            stderrPipe = pipe
            child.standardError = pipe
            pipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
                let bytes = handle.availableData
                if bytes.isEmpty { handle.readabilityHandler = nil; return }
                let text = String(decoding: bytes, as: UTF8.self)
                DispatchQueue.main.async { self?.handleOutput(text) }
            }
            child.terminationHandler = { [weak self] _ in DispatchQueue.main.async { self?.serviceStopped() } }
            service = child
            try child.run()
            let hostWindow = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1000, height: 760), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
            hostWindow.title = "OR — Local device"
            hostWindow.center()
            let configuration = WKWebViewConfiguration()
            configuration.websiteDataStore = .nonPersistent()
            let webView = WKWebView(frame: hostWindow.contentView!.bounds, configuration: configuration)
            webView.autoresizingMask = [.width, .height]
            webView.navigationDelegate = self
            webView.uiDelegate = self
            hostWindow.contentView = webView
            window = hostWindow
            web = webView
            if smokeWorkspace == nil { hostWindow.makeKeyAndOrderFront(nil) }
            if let localURL { webView.load(URLRequest(url: localURL)) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 10) { [weak self] in
                guard let self, self.localURL == nil, self.window != nil else { return }
                self.showError("The OR local device did not start. Check the selected workspace and Node installation.")
                NSApp.terminate(nil)
            }
        } catch { showError(error.localizedDescription); NSApp.terminate(nil) }
    }

    private func handleOutput(_ text: String) {
        guard localURL == nil else { return }
        readiness += text
        if readiness.count > 4096 { readiness = String(readiness.suffix(4096)) }
        if let port = portFromOutput(readiness), let url = URL(string: "http://127.0.0.1:\(port)/") {
            localURL = url
            web?.load(URLRequest(url: url))
        }
    }

    private func serviceStopped() {
        guard window != nil else { return }
        showError("The OR local device service stopped. Reopen OR to connect again.")
        NSApp.terminate(nil)
    }

    private func showError(_ message: String) {
        if smokeWorkspace != nil { finishSmoke(false, reason: message); return }
        let alert = NSAlert()
        alert.messageText = "OR"
        alert.informativeText = message
        alert.alertStyle = .warning
        alert.runModal()
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url, let localURL,
              url.scheme == "http", url.host == "127.0.0.1", url.port == localURL.port else { decisionHandler(.cancel); return }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView.url?.host == "127.0.0.1", webView.url?.port == localURL?.port else { return }
        waitForInterface(remaining: 100)
    }

    private func waitForInterface(remaining: Int) {
        guard let web, let token else { return }
        guard remaining > 0 else { showError("The OR device interface did not initialize."); return }
        web.evaluateJavaScript("document.documentElement.dataset.orReady === 'true'") { [weak self] result, _ in
            guard let self else { return }
            guard result as? Bool == true else {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { self.waitForInterface(remaining: remaining - 1) }
                return
            }
            // Base64url tokens contain only alphanumerics, '-' and '_'.
            web.evaluateJavaScript("document.querySelector('#token').value = '\(token)'; document.querySelector('#unlock').click();") { [weak self] _, error in
                guard let self else { return }
                if error != nil { self.showError("Unable to unlock the OR device interface.") }
                else if self.smokeWorkspace != nil { self.checkSmoke(remaining: 100) }
            }
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "Confirm")
        alert.addButton(withTitle: "Cancel")
        completionHandler(alert.runModal() == .alertFirstButtonReturn)
    }

    private func checkSmoke(remaining: Int) {
        guard let web else { finishSmoke(false, reason: "Missing WebKit view"); return }
        if remaining <= 0 {
            web.evaluateJavaScript("document.querySelector('#message')?.textContent || document.readyState") { [weak self] result, _ in
                self?.finishSmoke(false, reason: (result as? String) ?? "WebKit status unavailable")
            }
            return
        }
        web.evaluateJavaScript("document.querySelector('#message')?.textContent === 'Unlocked' && document.querySelector('#connection')?.hidden === false") { [weak self] result, _ in
            guard let self else { return }
            if result as? Bool == true { self.finishSmoke(true) }
            else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { self.checkSmoke(remaining: remaining - 1) } }
        }
    }

    private func finishSmoke(_ success: Bool, reason: String = "") {
        window = nil
        stderrPipe?.fileHandleForReading.readabilityHandler = nil
        if let service, service.isRunning { service.terminate(); service.waitUntilExit() }
        print(success ? "OR native WebKit UI smoke passed" : "OR native WebKit UI smoke failed: \(reason)")
        exit(success ? 0 : 1)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) {
        window = nil
        stderrPipe?.fileHandleForReading.readabilityHandler = nil
        if let service, service.isRunning { service.terminate() }
    }
}

// The bundle smoke entry launches the packaged device service on an isolated
// directory, verifies its real HTTP response, and terminates the child.
func smoke(workspace: URL) throws {
    let token = try freshToken()
    let child = try localDeviceProcess(DeviceOptions(workspace: workspace, write: false, terminal: false), token: token)
    let pipe = Pipe()
    child.standardError = pipe
    try child.run()
    defer { if child.isRunning { child.terminate(); child.waitUntilExit() } }
    let ready = DispatchSemaphore(value: 0)
    let output = PortOutput()
    pipe.fileHandleForReading.readabilityHandler = { handle in
        let bytes = handle.availableData
        if bytes.isEmpty { ready.signal(); return }
        output.append(String(decoding: bytes, as: UTF8.self))
        if output.port != nil { ready.signal() }
    }
    defer { pipe.fileHandleForReading.readabilityHandler = nil }
    guard ready.wait(timeout: .now() + 10) == .success, let port = output.port, let url = URL(string: "http://127.0.0.1:\(port)/") else { throw NSError(domain: "OR", code: 5, userInfo: [NSLocalizedDescriptionKey: "Packaged device service did not start."]) }
    let html = try String(contentsOf: url, encoding: .utf8)
    guard html.contains("Action approval"), html.contains("Local device") else { throw NSError(domain: "OR", code: 6) }
    print("OR macOS bundle smoke passed")
}

final class PortOutput: @unchecked Sendable {
    private let lock = NSLock()
    private var text = ""
    func append(_ chunk: String) { lock.lock(); text += chunk; lock.unlock() }
    var port: Int? { lock.lock(); defer { lock.unlock() }; return portFromOutput(text) }
}

@main
struct ORMain {
    @MainActor static func main() {
        if CommandLine.arguments.count == 3 && CommandLine.arguments[1] == "--smoke" {
            do { try smoke(workspace: URL(fileURLWithPath: CommandLine.arguments[2])); exit(0) }
            catch { FileHandle.standardError.write(Data("OR bundle smoke failed\n".utf8)); exit(1) }
        }
        let app = NSApplication.shared
        let smokeWorkspace = CommandLine.arguments.count == 3 && CommandLine.arguments[1] == "--ui-smoke" ? URL(fileURLWithPath: CommandLine.arguments[2]) : nil
        let delegate = DesktopDelegate(smokeWorkspace: smokeWorkspace)
        app.delegate = delegate
        app.setActivationPolicy(smokeWorkspace == nil ? .regular : .accessory)
        app.run()
    }
}

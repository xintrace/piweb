// Pi Web.app：piweb 的 macOS 原生窗口外壳（WKWebView）。
//
// 默认内嵌官方 Node.js（payload/node/bin/node），用户无需自己安装 Node。
// 如果构建时选择不内嵌（PIWEB_EMBED_NODE=0），则复用用户 shell 里的 node。
//
// 行为：
// - 启动时在后台运行 `node server.mjs`，等 /api/health 就绪后在自己的窗口里加载页面
// - 窗口内是 WKWebView：支持本地服务、SSE、WebSocket、文件上传/下载、语音输入
// - 关闭窗口后服务继续运行，点 Dock 图标可重新打开窗口；Quit 时结束 server 进程
// - 端口被占用时自动顺延下一个空闲端口；可从菜单修改端口
// - 日志写到 ~/Library/Logs/PiWeb/server.log

import AppKit
import Darwin
import Foundation
import SystemConfiguration
import UserNotifications
import WebKit

let appName = "Pi Web"
let defaultPort = 30142
let minNodeMajor = 20

/// 读取 macOS 系统代理设置（系统设置 → 网络 → 代理），转换为 Node 可用的环境变量。
/// Node 的 fetch 不会自动使用系统代理，需要同时设置 NODE_USE_ENV_PROXY=1 才会生效。
func systemProxyEnvironment() -> [String: String] {
    guard let settings = SCDynamicStoreCopyProxies(nil) as? [String: Any] else { return [:] }
    func intValue(_ key: String) -> Int {
        if let n = settings[key] as? NSNumber { return n.intValue }
        if let s = settings[key] as? String, let n = Int(s) { return n }
        return 0
    }
    func stringValue(_ key: String) -> String {
        return (settings[key] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    }
    func proxyURL(enableKey: String, hostKey: String, portKey: String) -> String? {
        guard intValue(enableKey) == 1 else { return nil }
        let host = stringValue(hostKey)
        let port = intValue(portKey)
        guard !host.isEmpty, port > 0 else { return nil }
        return "http://\(host):\(port)"
    }
    var env: [String: String] = [:]
    if let https = proxyURL(enableKey: "HTTPSEnable", hostKey: "HTTPSProxy", portKey: "HTTPSPort") {
        env["HTTPS_PROXY"] = https
    }
    if let http = proxyURL(enableKey: "HTTPEnable", hostKey: "HTTPProxy", portKey: "HTTPPort") {
        env["HTTP_PROXY"] = http
    }
    guard !env.isEmpty else { return [:] }
    var noProxy = ["localhost", "127.0.0.1"]
    if let exceptions = settings["ExceptionsList"] as? [String] {
        for raw in exceptions {
            let item = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if item.isEmpty || item == "<local>" { continue }
            // NO_PROXY 用前导点表示域名后缀，系统代理的忽略列表用 *.local 这种写法
            if item.hasPrefix("*.") {
                noProxy.append(String(item.dropFirst()))
            } else {
                noProxy.append(item)
            }
        }
    }
    env["NO_PROXY"] = noProxy.joined(separator: ",")
    return env
}

/// 避免 WKUserContentController 强持有 AppDelegate 造成循环引用
final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?

    init(_ target: WKScriptMessageHandler) {
        self.target = target
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}

/// Dock 图标右下角的“任务完成”徽标：原图标 + 绿色圆形对勾
final class DockDoneBadgeView: NSView {
    override func draw(_ dirtyRect: NSRect) {
        let rect = bounds
        NSApp.applicationIconImage?.draw(in: rect)
        let side = min(rect.width, rect.height)
        let badgeSize = side * 0.30
        let inset = side * 0.02
        let badge = NSRect(
            x: rect.maxX - badgeSize - inset,
            y: rect.minY + inset,
            width: badgeSize,
            height: badgeSize
        )
        // 白色描边让徽标在任意图标底色上都清晰
        NSColor.white.setFill()
        NSBezierPath(ovalIn: badge.insetBy(dx: -badgeSize * 0.05, dy: -badgeSize * 0.05)).fill()
        NSColor(calibratedRed: 0.18, green: 0.76, blue: 0.35, alpha: 1).setFill()
        NSBezierPath(ovalIn: badge).fill()
        let check = NSBezierPath()
        check.lineWidth = max(1.5, badgeSize * 0.13)
        check.lineCapStyle = .round
        check.lineJoinStyle = .round
        check.move(to: NSPoint(x: badge.minX + badgeSize * 0.26, y: badge.minY + badgeSize * 0.52))
        check.line(to: NSPoint(x: badge.minX + badgeSize * 0.43, y: badge.minY + badgeSize * 0.35))
        check.line(to: NSPoint(x: badge.minX + badgeSize * 0.75, y: badge.minY + badgeSize * 0.68))
        NSColor.white.setStroke()
        check.stroke()
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler, UNUserNotificationCenterDelegate {
    private var server: Process?
    private var window: NSWindow?
    private var webView: WKWebView?
    private var logURL: URL = URL(fileURLWithPath: "/tmp/piweb-server.log")
    private var payloadURL: URL?
    private var port = String(defaultPort)
    private var starting = false
    private var signalSources: [DispatchSourceSignal] = []
    private var downloadDestinations: [ObjectIdentifier: URL] = [:]
    private var dockBadgeActive = false

    private var serverURL: URL { URL(string: "http://127.0.0.1:\(port)")! }
    private var healthURL: URL { serverURL.appendingPathComponent("api/health") }
    private var appVersion: String {
        (Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String) ?? ""
    }

    // MARK: - Lifecycle

    func applicationDidFinishLaunching(_ notification: Notification) {
        installSignalHandlers()
        buildMainMenu()
        UNUserNotificationCenter.current().delegate = self
        payloadURL = Bundle.main.resourceURL?.appendingPathComponent("payload")
        port = ProcessInfo.processInfo.environment["PIWEB_PORT"]
            ?? UserDefaults.standard.string(forKey: "piweb.port")
            ?? String(defaultPort)
        startServer(showsWindow: true)
    }

    func applicationWillTerminate(_ notification: Notification) {
        stopServer()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        // 关闭窗口后点 Dock 图标：重新显示窗口
        if server != nil { showWindow(forceLoad: false) } else { startServer(showsWindow: true) }
        return false
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        false
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        // 用户切回 app 后清除 Dock 完成徽标
        if dockBadgeActive { setDockDone(false) }
    }

    /// 在 Dock 图标右下角显示/清除完成徽标
    private func setDockDone(_ done: Bool) {
        dockBadgeActive = done
        let tile = NSApp.dockTile
        if done {
            tile.contentView = DockDoneBadgeView(frame: NSRect(origin: .zero, size: tile.size))
        } else {
            tile.contentView = nil
        }
        tile.display()
    }

    // MARK: - Menu

    private func buildMainMenu() {
        let main = NSMenu()

        let appItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "About \(appName)", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(menuItem("Check for Updates…", #selector(checkUpdatesAction), "", symbol: "arrow.triangle.2.circlepath"))
        appMenu.addItem(.separator())
        appMenu.addItem(menuItem("Open in Browser", #selector(openInBrowserAction), "", symbol: "globe"))
        appMenu.addItem(menuItem("Show Server Log", #selector(showLogAction), "", symbol: "doc.text"))
        appMenu.addItem(menuItem("Restart Server", #selector(restartAction), "", symbol: "arrow.clockwise"))
        appMenu.addItem(menuItem("Port…", #selector(changePortAction), "", symbol: "number"))
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Hide \(appName)", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit \(appName)", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        main.addItem(appItem)

        let editItem = NSMenuItem()
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "Cut", action: Selector(("cut:")), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: Selector(("copy:")), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: Selector(("paste:")), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: Selector(("selectAll:")), keyEquivalent: "a")
        editItem.submenu = editMenu
        main.addItem(editItem)

        let viewItem = NSMenuItem()
        let viewMenu = NSMenu(title: "View")
        viewMenu.addItem(menuItem("Reload", #selector(reloadAction), "r"))
        viewMenu.addItem(.separator())
        viewMenu.addItem(menuItem("Zoom In", #selector(zoomInAction), "+"))
        viewMenu.addItem(menuItem("Zoom Out", #selector(zoomOutAction), "-"))
        viewMenu.addItem(menuItem("Actual Size", #selector(zoomResetAction), "0"))
        viewMenu.addItem(.separator())
        let fullScreen = NSMenuItem(title: "Toggle Full Screen", action: Selector(("toggleFullScreen:")), keyEquivalent: "f")
        fullScreen.keyEquivalentModifierMask = [.control, .command]
        viewMenu.addItem(fullScreen)
        viewItem.submenu = viewMenu
        main.addItem(viewItem)

        let windowItem = NSMenuItem()
        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        windowItem.submenu = windowMenu
        main.addItem(windowItem)

        NSApp.mainMenu = main
        NSApp.windowsMenu = windowMenu
    }

    private func menuItem(_ title: String, _ action: Selector, _ key: String, symbol: String? = nil) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
        item.target = self
        if let symbol, let image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil) {
            item.image = image
        }
        return item
    }

    @objc private func openInBrowserAction() {
        NSWorkspace.shared.open(serverURL)
    }

    @objc private func checkUpdatesAction() {
        // 页面里的 VersionStatus 监听该事件：强制刷新版本信息并打开更新面板
        showWindow(forceLoad: false)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in
            self?.webView?.evaluateJavaScript("window.dispatchEvent(new Event('piweb-check-updates'))", completionHandler: nil)
        }
    }

    @objc private func showLogAction() {
        ensureLogFile()
        NSWorkspace.shared.open(logURL)
    }

    @objc private func restartAction() {
        stopServer()
        startServer(showsWindow: true)
    }

    @objc private func reloadAction() {
        webView?.load(URLRequest(url: serverURL))
    }

    @objc private func zoomInAction() {
        if let webView { webView.pageZoom = min(2.5, webView.pageZoom + 0.1) }
    }

    @objc private func zoomOutAction() {
        if let webView { webView.pageZoom = max(0.5, webView.pageZoom - 0.1) }
    }

    @objc private func zoomResetAction() {
        webView?.pageZoom = 1
    }

    @objc private func changePortAction() {
        let alert = NSAlert()
        alert.messageText = "Server Port"
        alert.informativeText = "Pi Web will restart on the new port."
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 220, height: 24))
        field.stringValue = port
        alert.accessoryView = field
        alert.addButton(withTitle: "Save")
        alert.addButton(withTitle: "Cancel")
        NSApp.activate(ignoringOtherApps: true)
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        let text = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let value = Int(text), value >= 1, value <= 65535, String(value) != port else { return }
        UserDefaults.standard.set(String(value), forKey: "piweb.port")
        stopServer()
        port = String(value)
        startServer(showsWindow: true)
    }

    // MARK: - Window & WebView

    private func showWindow(forceLoad: Bool) {
        let hidden = ProcessInfo.processInfo.environment["PIWEB_NO_OPEN"] == "1"

        if let window, let webView {
            if forceLoad {
                webView.load(URLRequest(url: serverURL))
            } else if webView.url == nil {
                webView.load(URLRequest(url: serverURL))
            }
            if !hidden {
                window.makeKeyAndOrderFront(nil)
                NSApp.activate(ignoringOtherApps: true)
            }
            return
        }

        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.preferences.isElementFullscreenEnabled = true
        // 隐藏系统标题栏后，用 page 内的 class 为红黄绿按钮预留位置，并接管空白区域拖拽
        let shellScript = WKUserScript(
            source: """
            (function () {
              var mark = function () {
                if (document.documentElement) document.documentElement.classList.add('piweb-macos-shell');
              };
              mark();
              if (document.readyState === 'loading') {
                document.addEventListener('DOMContentLoaded', mark, { once: true });
              }
            })();
            """,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        configuration.userContentController.addUserScript(shellScript)
        configuration.userContentController.add(WeakScriptMessageHandler(self), name: "piwebWindowDrag")
        configuration.userContentController.add(WeakScriptMessageHandler(self), name: "piwebNotify")
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.autoresizingMask = [.width, .height]
        self.webView = webView

        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1400, height: 900),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        // 隐藏标题栏：内容铺满窗口，只保留左上角红黄绿按钮浮动在内容之上
        window.title = appName
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.titlebarSeparatorStyle = .none
        window.minSize = NSSize(width: 900, height: 600)
        window.isReleasedWhenClosed = false
        window.contentView = webView
        window.setFrameAutosaveName("PiWebMainWindow")
        window.center()
        self.window = window

        if !hidden {
            window.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
        }
        webView.load(URLRequest(url: serverURL))
    }

    // MARK: - WKScriptMessageHandler

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        // 页面顶部空白区域按下时，用当前鼠标事件拖动窗口（隐藏标题栏后原生拖拽区不再可用）
        if message.name == "piwebWindowDrag" {
            if let dict = message.body as? [String: Any], dict["action"] as? String == "zoom" {
                window?.performZoom(nil)
                return
            }
            guard let window, let event = NSApp.currentEvent else { return }
            window.performDrag(with: event)
            return
        }
        if message.name == "piwebNotify" {
            handleNotifyMessage(message.body)
        }
    }

    // MARK: - Notifications

    /// 页面通过 WKWebView 的原生桥发来通知请求：未授权时请求系统权限，授权后发送本地通知
    private func handleNotifyMessage(_ body: Any) {
        guard let dict = body as? [String: Any],
              let kind = dict["type"] as? String else { return }
        if kind == "requestPermission" {
            requestNotificationPermission()
            return
        }
        if kind == "dockDone" {
            DispatchQueue.main.async { self.setDockDone(true) }
            return
        }
        if kind == "dockClear" {
            DispatchQueue.main.async { self.setDockDone(false) }
            return
        }
        guard kind == "notify",
              let title = dict["title"] as? String else { return }
        let bodyText = dict["body"] as? String ?? ""
        let tag = dict["tag"] as? String ?? UUID().uuidString
        postNativeNotification(title: title, body: bodyText, tag: tag)
    }

    private func requestNotificationPermission() {
        let center = UNUserNotificationCenter.current()
        center.requestAuthorization(options: [.alert, .sound, .badge]) { granted, error in
            if let error {
                DispatchQueue.main.async { self.logLine("[piweb] notification permission error: \(error.localizedDescription)") }
            } else {
                DispatchQueue.main.async { self.logLine("[piweb] notification permission granted=\(granted)") }
            }
        }
    }

    private func postNativeNotification(title: String, body: String, tag: String) {
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { settings in
            // 从未询问过权限时顺便弹一次系统授权请求，本次通知随后会被丢弃
            if settings.authorizationStatus == .notDetermined {
                self.requestNotificationPermission()
                return
            }
            guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else {
                DispatchQueue.main.async {
                    self.logLine("[piweb] notification skipped (authorizationStatus=\(settings.authorizationStatus.rawValue))")
                }
                return
            }
            let content = UNMutableNotificationContent()
            content.title = title
            content.body = body
            content.sound = .default
            content.userInfo = ["tag": tag]
            let request = UNNotificationRequest(identifier: tag, content: content, trigger: nil)
            center.add(request) { error in
                if let error {
                    DispatchQueue.main.async { self.logLine("[piweb] notification add failed: \(error.localizedDescription)") }
                }
            }
        }
    }

    /// 应用在前台时也显示通知横幅
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .sound, .list])
    }

    /// 点击原生通知：回到对应会话（通知已被系统标记为已投递）
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let tag = response.notification.request.content.userInfo["tag"] as? String ?? ""
        let tagJSON = (try? JSONSerialization.data(withJSONObject: tag, options: .fragmentsAllowed))
            .flatMap { String(data: $0, encoding: .utf8) } ?? "\"\""
        DispatchQueue.main.async {
            self.showWindow(forceLoad: false)
            NSApp.activate(ignoringOtherApps: true)
            let script = "window.__piwebNotifyClick && window.__piwebNotifyClick(\(tagJSON));"
            self.webView?.evaluateJavaScript(script, completionHandler: nil)
        }
        completionHandler()
    }

    // MARK: - Server

    private func startServer(showsWindow: Bool) {
        guard server == nil, !starting else {
            if showsWindow { showWindow(forceLoad: false) }
            return
        }
        guard let payload = payloadURL,
              FileManager.default.fileExists(atPath: payload.appendingPathComponent("server.mjs").path) else {
            fail("The app bundle is missing its payload (server.mjs). Rebuild the app.")
            return
        }
        starting = true

        DispatchQueue.global(qos: .userInitiated).async {
            let path = self.shellPath()
            let basePort = Int(self.port) ?? defaultPort

            // 先看端口上是不是已经有 piweb 在运行（比如用 npm/npx 启动的）
            if self.isPiWebRunning(basePort) {
                DispatchQueue.main.async {
                    self.starting = false
                    if showsWindow { self.showWindow(forceLoad: false) }
                }
                return
            }

            let node = self.findNode(path: path)
            var chosen = basePort
            while chosen < basePort + 50 && !self.isPortFree(chosen) {
                chosen += 1
            }

            DispatchQueue.main.async {
                guard let node else {
                    self.starting = false
                    self.fail("Node.js \(minNodeMajor)+ was not found and this build has no bundled Node.js.\n\nInstall Node.js (Homebrew, nvm or the official installer), then reopen Pi Web. You can also point PIWEB_NODE at a node binary.")
                    return
                }
                self.port = String(chosen)
                if chosen != basePort {
                    UserDefaults.standard.set(self.port, forKey: "piweb.port")
                }
                self.launchServer(node: node, shellPath: path, showsWindow: showsWindow)
            }
        }
    }

    private func launchServer(node: String, shellPath: String, showsWindow: Bool) {
        guard let payload = payloadURL else { return }
        guard let log = openLog() else {
            starting = false
            fail("Could not open the log file at \(logURL.path).")
            return
        }
        let header = "\n=== \(ISO8601DateFormatter().string(from: Date())) piweb \(appVersion) port \(port) node \(node) ===\n"
        if let data = header.data(using: .utf8) { try? log.write(contentsOf: data) }

        let process = Process()
        process.executableURL = URL(fileURLWithPath: node)
        process.arguments = [payload.appendingPathComponent("server.mjs").path, "--port", port, "--no-open"]
        process.currentDirectoryURL = payload
        var env = ProcessInfo.processInfo.environment
        // shellPath 在前，让 pi 和项目命令优先用用户自己的 node；内嵌 node 放最后兜底
        var parts: [String] = []
        if !shellPath.isEmpty { parts.append(shellPath) }
        if let existing = env["PATH"], !existing.isEmpty { parts.append(existing) }
        if let bundled = bundledNodeBinDir() { parts.append(bundled) }
        env["PATH"] = parts.joined(separator: ":")
        // 让 server 识别桌面 app 模式，并提供在线更新所需的安装路径与外壳进程信息
        env["PIWEB_DESKTOP"] = "1"
        env["PIWEB_APP_PATH"] = Bundle.main.bundlePath
        env["PIWEB_LAUNCHER_PID"] = String(ProcessInfo.processInfo.processIdentifier)
        // 从 Finder 启动的 app 拿不到终端里的代理环境变量；注入系统代理并开启 Node 的
        // NODE_USE_ENV_PROXY，否则在线更新等出网请求会直连并报 "fetch failed"。
        let hasProxyEnv = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"].contains {
            !(env[$0] ?? "").isEmpty
        }
        if !hasProxyEnv {
            for (key, value) in systemProxyEnvironment() where env[key] == nil {
                env[key] = value
            }
        }
        if env["NODE_USE_ENV_PROXY"] == nil,
           !(env["HTTPS_PROXY"] ?? "").isEmpty || !(env["HTTP_PROXY"] ?? "").isEmpty {
            env["NODE_USE_ENV_PROXY"] = "1"
        }
        process.environment = env
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = log
        process.standardError = log

        process.terminationHandler = { [weak self] proc in
            DispatchQueue.main.async {
                guard let self, self.server === proc else { return }
                self.server = nil
            }
        }

        do {
            try process.run()
        } catch {
            starting = false
            fail("Could not start Node.js at \(node): \(error.localizedDescription)")
            return
        }
        server = process
        starting = false
        try? log.close()

        DispatchQueue.global(qos: .userInitiated).async {
            let deadline = Date().addingTimeInterval(30)
            var ready = false
            while Date() < deadline {
                if !process.isRunning { break }
                if self.fetchHealth(timeout: 0.5) { ready = true; break }
                usleep(200_000)
            }
            DispatchQueue.main.async {
                if ready {
                    if showsWindow { self.showWindow(forceLoad: true) }
                } else if process.isRunning {
                    self.fail("The server did not respond within 30 seconds. Check the log: \(self.logURL.path)")
                } else {
                    self.fail("The Pi Web server exited right after starting. Check the log: \(self.logURL.path)")
                }
            }
        }
    }

    private func stopServer() {
        guard let process = server else { return }
        server = nil
        process.terminationHandler = nil
        process.terminate()
        let deadline = Date().addingTimeInterval(2)
        while process.isRunning && Date() < deadline {
            usleep(50_000)
        }
        if process.isRunning {
            kill(process.processIdentifier, SIGKILL)
        }
    }

    /// 被系统或 kill 结束时也要停掉 server 子进程
    private func installSignalHandlers() {
        for sig in [SIGINT, SIGTERM] {
            signal(sig, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: sig, queue: .main)
            source.setEventHandler { [weak self] in
                self?.stopServer()
                exit(0)
            }
            source.resume()
            signalSources.append(source)
        }
    }

    private func fail(_ message: String) {
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = "\(appName) could not start"
        alert.informativeText = message
        alert.addButton(withTitle: "Open Log")
        alert.addButton(withTitle: "OK")
        NSApp.activate(ignoringOtherApps: true)
        if alert.runModal() == .alertFirstButtonReturn {
            ensureLogFile()
            NSWorkspace.shared.open(logURL)
        }
    }

    // MARK: - WKWebView delegates

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }
        let local = url.host == "127.0.0.1" || url.host == "localhost"

        // window.open / target=_blank
        if navigationAction.targetFrame == nil {
            if local {
                webView.load(URLRequest(url: url))
            } else if url.scheme == "http" || url.scheme == "https" || url.scheme == "mailto" {
                NSWorkspace.shared.open(url)
            }
            decisionHandler(.cancel)
            return
        }

        // 外部链接交给默认浏览器
        if (url.scheme == "http" || url.scheme == "https") && !local {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        // 无法直接显示的内容（zip、二进制等）走下载
        decisionHandler(navigationResponse.canShowMIMEType ? .allow : .download)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        nil
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.canChooseFiles = true
        panel.begin { response in
            completionHandler(response == .OK ? panel.urls : nil)
        }
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        // 语音输入（麦克风）在本地页面直接允许，系统仍会弹 TCC 授权
        decisionHandler(.grant)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        logLine("[piweb] page loaded")
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        logLine("[piweb] navigation failed: \(error.localizedDescription)")
    }

    private func logLine(_ text: String) {
        if let data = "\(text)\n".data(using: .utf8) {
            FileHandle.standardError.write(data)
        }
    }

    // MARK: - Downloads

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let dir = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
            ?? FileManager.default.homeDirectoryForCurrentUser
        let name = suggestedFilename.isEmpty ? "download" : suggestedFilename
        let ext = (name as NSString).pathExtension
        let base = (name as NSString).deletingPathExtension
        var candidate = dir.appendingPathComponent(name)
        var index = 2
        while FileManager.default.fileExists(atPath: candidate.path) {
            let next = ext.isEmpty ? "\(base) (\(index))" : "\(base) (\(index)).\(ext)"
            candidate = dir.appendingPathComponent(next)
            index += 1
        }
        downloadDestinations[ObjectIdentifier(download)] = candidate
        completionHandler(candidate)
    }

    func downloadDidFinish(_ download: WKDownload) {
        if let url = downloadDestinations.removeValue(forKey: ObjectIdentifier(download)) {
            NSWorkspace.shared.activateFileViewerSelecting([url])
        }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloadDestinations.removeValue(forKey: ObjectIdentifier(download))
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = "Download failed"
        alert.informativeText = error.localizedDescription
        alert.runModal()
    }

    // MARK: - Node & shell

    /// 从用户的登录 shell 读取 PATH，让 Homebrew、nvm、pi-node 里的 node/pi 都能被找到。
    /// 用标记包裹 `$PATH`，避免 oh-my-zsh 等 rc 文件的启动警告混进 stdout 污染 PATH
    /// （污染项过长/含换行会让子进程 spawn 报 ENAMETOOLONG）。
    private func shellPath() -> String {
        let shell = ProcessInfo.processInfo.environment["SHELL"] ?? "/bin/zsh"
        let process = Process()
        process.executableURL = URL(fileURLWithPath: shell)
        let begin = "__PIWEB_PATH_BEGIN__"
        let end = "__PIWEB_PATH_END__"
        process.arguments = ["-ilc", "printf '\n\(begin)%s\(end)\n' \"$PATH\""]
        process.standardInput = FileHandle.nullDevice
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = FileHandle.nullDevice

        let semaphore = DispatchSemaphore(value: 0)
        process.terminationHandler = { _ in semaphore.signal() }
        do {
            try process.run()
        } catch {
            return ProcessInfo.processInfo.environment["PATH"] ?? ""
        }
        if semaphore.wait(timeout: .now() + 5) == .timedOut {
            process.terminate()
            return ProcessInfo.processInfo.environment["PATH"] ?? ""
        }
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        let output = String(data: data, encoding: .utf8) ?? ""
        var raw = output
        if let beginRange = output.range(of: begin, options: .backwards),
           let endRange = output.range(of: end, options: .backwards, range: beginRange.upperBound..<output.endIndex),
           beginRange.upperBound <= endRange.lowerBound {
            raw = String(output[beginRange.upperBound..<endRange.lowerBound])
        }
        let cleaned = sanitizePath(raw)
        if !cleaned.isEmpty { return cleaned }
        return sanitizePath(ProcessInfo.processInfo.environment["PATH"] ?? "")
    }

    /// 过滤掉含换行/控制字符、超长或路径组件超过文件系统限制的项
    private func sanitizePath(_ raw: String) -> String {
        var seen = Set<String>()
        var result: [String] = []
        for part in raw.split(separator: ":", omittingEmptySubsequences: false) {
            var entry = String(part)
            if entry.contains("\n") || entry.contains("\r") {
                let lines = entry.split(whereSeparator: { $0 == "\n" || $0 == "\r" })
                    .map { $0.trimmingCharacters(in: .whitespaces) }
                    .filter { !$0.isEmpty }
                entry = lines.last ?? ""
            }
            entry = entry.trimmingCharacters(in: .whitespaces)
            if entry.isEmpty { continue }
            if entry.unicodeScalars.contains(where: { $0.value < 0x20 || $0.value == 0x7f }) { continue }
            // 只接受绝对路径（POSIX 或 Windows 盘符），过滤警告文本残片与相对路径
            let isAbsolute = entry.hasPrefix("/") || (entry.count >= 3 && entry.dropFirst().first == ":" && (entry.dropFirst(2).first == "/" || entry.dropFirst(2).first == "\\"))
            if !isAbsolute { continue }
            if entry.count > 4096 { continue }
            let components = entry.split(whereSeparator: { $0 == "/" || $0 == "\\" })
            if components.contains(where: { $0.count > 255 }) { continue }
            if seen.insert(entry).inserted { result.append(entry) }
        }
        return result.joined(separator: ":")
    }

    private func bundledNode() -> String? {
        guard let payload = payloadURL else { return nil }
        let path = payload.appendingPathComponent("node/bin/node").path
        return FileManager.default.isExecutableFile(atPath: path) ? path : nil
    }

    private func bundledNodeBinDir() -> String? {
        guard let payload = payloadURL else { return nil }
        let dir = payload.appendingPathComponent("node/bin").path
        return FileManager.default.fileExists(atPath: dir) ? dir : nil
    }

    private func findNode(path: String) -> String? {
        if let bundled = bundledNode() { return bundled }
        if let override = ProcessInfo.processInfo.environment["PIWEB_NODE"],
           FileManager.default.isExecutableFile(atPath: override) {
            return override
        }
        let fm = FileManager.default
        var candidates: [String] = []
        for dir in path.split(separator: ":") where !dir.isEmpty {
            candidates.append("\(dir)/node")
        }
        candidates.append("/opt/homebrew/bin/node")
        candidates.append("/usr/local/bin/node")
        candidates.append("\(NSHomeDirectory())/.local/share/pi-node/current/bin/node")
        for candidate in candidates where fm.isExecutableFile(atPath: candidate) {
            if nodeVersion(candidate) >= minNodeMajor { return candidate }
        }
        // 版本检查失败也回退到第一个可执行的 node，把报错留给 server
        return candidates.first { fm.isExecutableFile(atPath: $0) }
    }

    private func nodeVersion(_ binary: String) -> Int {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: binary)
        process.arguments = ["-p", "process.versions.node.split('.')[0]"]
        process.standardInput = FileHandle.nullDevice
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = FileHandle.nullDevice
        do {
            try process.run()
            process.waitUntilExit()
            let data = pipe.fileHandleForReading.readDataToEndOfFile()
            return Int((String(data: data, encoding: .utf8) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)) ?? 0
        } catch {
            return 0
        }
    }

    // MARK: - Port checks

    private func isPortFree(_ port: Int) -> Bool {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { return true }
        defer { close(fd) }
        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = in_port_t(UInt16(port).bigEndian)
        addr.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))
        let result = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        if result == 0 { return false } // 有进程在监听
        return errno == ECONNREFUSED
    }

    /// 端口上是已有的桌面模式 piweb 实例吗？
    /// 仅 web/npm 实例（/api/health 不带 desktop:true）不能复用：否则 app 会加载成 web 界面，
    /// 菜单「Check for Updates…」与设置页的在线更新都不可用，因此应另起桌面 server。
    private func isPiWebRunning(_ port: Int) -> Bool {
        guard let url = URL(string: "http://127.0.0.1:\(port)/api/health") else { return false }
        let semaphore = DispatchSemaphore(value: 0)
        var ok = false
        var request = URLRequest(url: url)
        request.timeoutInterval = 0.8
        request.cachePolicy = .reloadIgnoringLocalCacheData
        let task = URLSession.shared.dataTask(with: request) { data, response, _ in
            if let http = response as? HTTPURLResponse, http.statusCode == 200,
               let data = data, let text = String(data: data, encoding: .utf8),
               text.contains("\"ok\":true"), text.contains("sessionsRoot"), text.contains("\"desktop\":true") {
                ok = true
            }
            semaphore.signal()
        }
        task.resume()
        _ = semaphore.wait(timeout: .now() + 1.5)
        return ok
    }

    private func fetchHealth(timeout: TimeInterval) -> Bool {
        let semaphore = DispatchSemaphore(value: 0)
        var ok = false
        var request = URLRequest(url: healthURL)
        request.timeoutInterval = timeout
        request.cachePolicy = .reloadIgnoringLocalCacheData
        let task = URLSession.shared.dataTask(with: request) { data, response, _ in
            if let http = response as? HTTPURLResponse, http.statusCode == 200,
               let data = data, let text = String(data: data, encoding: .utf8),
               text.contains("\"ok\":true") {
                ok = true
            }
            semaphore.signal()
        }
        task.resume()
        _ = semaphore.wait(timeout: .now() + timeout + 0.5)
        return ok
    }

    // MARK: - Log

    private func logDirectory() -> URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Logs/PiWeb", isDirectory: true)
    }

    private func ensureLogFile() {
        let dir = logDirectory()
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        logURL = dir.appendingPathComponent("server.log")
        if !FileManager.default.fileExists(atPath: logURL.path) {
            FileManager.default.createFile(atPath: logURL.path, contents: nil)
        }
    }

    private func openLog() -> FileHandle? {
        ensureLogFile()
        guard let handle = try? FileHandle(forWritingTo: logURL) else { return nil }
        handle.seekToEndOfFile()
        return handle
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()

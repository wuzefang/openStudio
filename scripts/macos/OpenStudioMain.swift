import Cocoa
import WebKit
import Darwin

final class OpenStudioAppDelegate: NSObject, NSApplicationDelegate, WKUIDelegate, WKNavigationDelegate {
    private var window: NSWindow!
    private var webView: WKWebView!
    private var serverProcess: Process?
    private var serverPort: UInt16 = 4789

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupMainMenu()
        setupWindow()
        startBundledNodeServer()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        stopServer()
    }

    private func setupMainMenu() {
        let mainMenu = NSMenu()

        // App Menu
        let appMenuItem = NSMenuItem()
        let appMenu = NSMenu(title: "OpenStudio")
        appMenu.addItem(withTitle: "关于 OpenStudio", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "隐藏 OpenStudio", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "退出 OpenStudio", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appMenuItem.submenu = appMenu
        mainMenu.addItem(appMenuItem)

        // Edit Menu (enables Cmd+C/V/X/A/Z natively inside WebView inputs)
        let editMenuItem = NSMenuItem()
        let editMenu = NSMenu(title: "编辑")
        editMenu.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(NSMenuItem.separator())
        editMenu.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenuItem.submenu = editMenu
        mainMenu.addItem(editMenuItem)

        // View Menu
        let viewMenuItem = NSMenuItem()
        let viewMenu = NSMenu(title: "视图")
        viewMenu.addItem(withTitle: "重新加载", action: #selector(reloadWebView), keyEquivalent: "r")
        viewMenu.addItem(NSMenuItem.separator())
        viewMenu.addItem(withTitle: "进入全屏", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        viewMenuItem.submenu = viewMenu
        mainMenu.addItem(viewMenuItem)

        // Window Menu
        let windowMenuItem = NSMenuItem()
        let windowMenu = NSMenu(title: "窗口")
        windowMenu.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        windowMenuItem.submenu = windowMenu
        mainMenu.addItem(windowMenuItem)

        NSApp.mainMenu = mainMenu
    }

    @objc private func reloadWebView() {
        webView?.reload()
    }

    private func setupWindow() {
        let screenRect = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 920)
        let width = min(1440.0, max(1180.0, screenRect.width * 0.92))
        let height = min(920.0, max(760.0, screenRect.height * 0.90))
        let originX = screenRect.origin.x + (screenRect.width - width) / 2.0
        let originY = screenRect.origin.y + (screenRect.height - height) / 2.0

        let style: NSWindow.StyleMask = [.titled, .closable, .miniaturizable, .resizable]
        window = NSWindow(
            contentRect: NSRect(x: originX, y: originY, width: width, height: height),
            styleMask: style,
            backing: .buffered,
            defer: false
        )
        window.title = "OpenStudio"
        window.minSize = NSSize(width: 1120, height: 720)
        window.backgroundColor = NSColor(calibratedRed: 0.035, green: 0.039, blue: 0.055, alpha: 1.0)
        window.appearance = NSAppearance(named: .darkAqua)
        window.isReleasedWhenClosed = false

        let config = WKWebViewConfiguration()
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")
        config.mediaTypesRequiringUserActionForPlayback = []

        webView = WKWebView(frame: window.contentView!.bounds, configuration: config)
        webView.autoresizingMask = [.width, .height]
        webView.uiDelegate = self
        webView.navigationDelegate = self
        webView.setValue(false, forKey: "drawsBackground")

        let splashHTML = """
        <!doctype html>
        <html>
        <head><meta charset="utf-8"><style>
          html,body{margin:0;height:100%;background:#090a0e;color:#f5f6f8;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:14px;}
          .mark{width:54px;height:54px;border-radius:16px;background:#12141a;border:1px solid rgba(255,255,255,.12);display:grid;place-items:center;font-size:24px;font-weight:800;box-shadow:0 12px 36px rgba(10,132,255,.22);}
          .title{font-size:16px;font-weight:600;letter-spacing:-.02em;}
          .sub{font-size:12px;color:#8b90a0;}
        </style></head>
        <body><div class="mark">O</div><div class="title">OpenStudio</div><div class="sub">正在启动本地创作引擎…</div></body>
        </html>
        """
        webView.loadHTMLString(splashHTML, baseURL: nil)

        window.contentView?.addSubview(webView)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    private func isPortAvailable(_ port: UInt16) -> Bool {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        if fd < 0 { return false }
        defer { close(fd) }
        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = port.bigEndian
        addr.sin_addr.s_addr = inet_addr("127.0.0.1")
        let result = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                Darwin.bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        return result == 0
    }

    private func pickPort() -> UInt16 {
        if isPortAvailable(4789) { return 4789 }
        for candidate in UInt16(4790)...UInt16(4850) {
            if isPortAvailable(candidate) { return candidate }
        }
        return 4789
    }

    private func startBundledNodeServer() {
        guard let resourceDir = Bundle.main.resourceURL else {
            showBootError("无法定位应用资源目录。")
            return
        }

        let nodeBin = resourceDir.appendingPathComponent("node/bin/node")
        let appDir = resourceDir.appendingPathComponent("app")
        let serverEntry = appDir.appendingPathComponent("server/index.mjs")
        let distDir = appDir.appendingPathComponent("dist")

        guard FileManager.default.isExecutableFile(atPath: nodeBin.path),
              FileManager.default.fileExists(atPath: serverEntry.path) else {
            showBootError("内置 Node 运行时或服务端脚本缺失，请重新下载安装包。")
            return
        }

        let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        let dataDir = appSupport.appendingPathComponent("OpenStudio/workspaces", isDirectory: true)
        try? FileManager.default.createDirectory(at: dataDir, withIntermediateDirectories: true)

        serverPort = pickPort()

        let proc = Process()
        proc.executableURL = nodeBin
        proc.arguments = [serverEntry.path]
        proc.currentDirectoryURL = appDir

        var env = ProcessInfo.processInfo.environment
        env["OPENSTUDIO_PORT"] = String(serverPort)
        env["AUTEUR_PORT"] = String(serverPort)
        env["OPENSTUDIO_DATA_DIR"] = dataDir.path
        env["OPENSTUDIO_DIST_DIR"] = distDir.path
        let extraPaths = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]
        let currentPath = env["PATH"] ?? ""
        env["PATH"] = (extraPaths + [currentPath]).filter { !$0.isEmpty }.joined(separator: ":")
        proc.environment = env

        do {
            try proc.run()
            serverProcess = proc
            waitForServerReadyAndLoad()
        } catch {
            showBootError("启动本地引擎失败：\(error.localizedDescription)")
        }
    }

    private func waitForServerReadyAndLoad() {
        let port = serverPort
        let healthUrl = URL(string: "http://127.0.0.1:\(port)/api/health")!
        let appUrl = URL(string: "http://127.0.0.1:\(port)/")!

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let deadline = Date().addingTimeInterval(15.0)
            let sessionConfig = URLSessionConfiguration.ephemeral
            sessionConfig.timeoutIntervalForRequest = 1.5
            let session = URLSession(configuration: sessionConfig)

            while Date() < deadline {
                if let p = self?.serverProcess, !p.isRunning {
                    DispatchQueue.main.async {
                        self?.showBootError("本地服务异常退出（退出码 \(p.terminationStatus)）。")
                    }
                    return
                }
                let sem = DispatchSemaphore(value: 0)
                var ready = false
                let task = session.dataTask(with: healthUrl) { _, response, _ in
                    if let http = response as? HTTPURLResponse, http.statusCode == 200 {
                        ready = true
                    }
                    sem.signal()
                }
                task.resume()
                _ = sem.wait(timeout: .now() + 1.5)
                if ready {
                    DispatchQueue.main.async {
                        self?.webView.load(URLRequest(url: appUrl))
                    }
                    return
                }
                Thread.sleep(forTimeInterval: 0.15)
            }

            DispatchQueue.main.async {
                self?.showBootError("本地引擎启动超时，请检查端口占用后重试。")
            }
        }
    }

    private func showBootError(_ message: String) {
        let escaped = message
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
        let html = """
        <!doctype html>
        <html><head><meta charset="utf-8"><style>
          html,body{margin:0;height:100%;background:#090a0e;color:#f5f6f8;font-family:-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;padding:32px;text-align:center;}
          .box{max-width:460px;background:#12141a;border:1px solid rgba(255,69,58,.4);border-radius:16px;padding:24px;}
          h2{margin:0 0 8px;font-size:16px;color:#ff453a;}
          p{margin:0;font-size:13px;color:#a1a5b2;line-height:1.6;}
        </style></head><body><div class="box"><h2>OpenStudio 启动失败</h2><p>\(escaped)</p></div></body></html>
        """
        webView.loadHTMLString(html, baseURL: nil)
    }

    private func stopServer() {
        guard let proc = serverProcess else { return }
        serverProcess = nil
        if proc.isRunning {
            proc.terminate()
            let deadline = Date().addingTimeInterval(2.0)
            while proc.isRunning && Date() < deadline {
                Thread.sleep(forTimeInterval: 0.05)
            }
            if proc.isRunning {
                kill(proc.processIdentifier, SIGKILL)
            }
        }
    }

    // MARK: - WKUIDelegate (file pickers, JS dialogs, external links)

    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.beginSheetModal(for: window) { response in
            completionHandler(response == .OK ? panel.urls : nil)
        }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "OpenStudio"
        alert.informativeText = message
        alert.addButton(withTitle: "确定")
        alert.beginSheetModal(for: window) { _ in completionHandler() }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "OpenStudio"
        alert.informativeText = message
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        alert.beginSheetModal(for: window) { resp in
            completionHandler(resp == .alertFirstButtonReturn)
        }
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url {
            if url.host == "127.0.0.1" || url.host == "localhost" {
                webView.load(navigationAction.request)
            } else {
                NSWorkspace.shared.open(url)
            }
        }
        return nil
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = OpenStudioAppDelegate()
app.delegate = delegate
app.run()

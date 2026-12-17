import Cocoa
import WebKit
import Carbon.HIToolbox
import ServiceManagement

@MainActor
final class Daysill: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKScriptMessageHandlerWithReply {
    private var root: LocalRoot?
    private var session: Session?
    private var address: URL?
    private var browser: WKWebView?
    private var status: NSStatusItem!
    private var window: NSWindow!
    private let info = NSTextField(labelWithString: "正在打开晓暮…")
    private var hotKey: EventHotKeyRef?
    private var keyHandler: EventHandlerRef?
    private var shortcut = "快捷键已被占用"
    private var ready = false
    private var quitting = false
    private var waitingForStop = false
    private var pickerActive = false
    private var generation = 0
    private var pendingHide: Int?
    private let login = SMAppService.mainApp

    func applicationDidFinishLaunching(_ notification: Notification) {
        do { root = try LocalRoot() }
        catch StartupError.alreadyOpen {
            let peers = NSRunningApplication.runningApplications(withBundleIdentifier: Bundle.main.bundleIdentifier ?? "")
            peers.first(where: { $0.processIdentifier != getpid() })?.activate(options: [])
            NSApp.terminate(nil)
            return
        } catch {
            alert("无法打开本机数据目录，请检查访问权限。")
            NSApp.terminate(nil)
            return
        }
        configureMenu()
        configureWindow()
        registerShortcut()
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(wake(_:)),
            name: NSWorkspace.didWakeNotification, object: nil)
        connect()
        if !CommandLine.arguments.contains("--silent") && !isLoginLaunch { reveal() }
    }

    private var isLoginLaunch: Bool {
        let event = NSAppleEventManager.shared().currentAppleEvent
        return event?.eventID == AEEventID(kAEOpenApplication) &&
            event?.paramDescriptor(forKeyword: AEKeyword(keyAEPropData))?.enumCodeValue == OSType(keyAELaunchedAsLogInItem)
    }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if window != nil { reveal() }
        return true
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    private func configureWindow() {
        let size = NSSize(width: 560, height: 710)
        window = NSWindow(contentRect: NSRect(origin: .zero, size: size),
            styleMask: [.titled,.closable,.miniaturizable,.resizable], backing: .buffered, defer: false)
        window.title = "Daysill · 晓暮"
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.contentMinSize = NSSize(width: 365, height: 440)
        window.appearance = NSAppearance(named: .aqua)
        window.center()
        window.setFrameAutosaveName("DaysillMainWindow")
        info.alignment = .center
        info.lineBreakMode = .byWordWrapping
        info.maximumNumberOfLines = 0
        info.translatesAutoresizingMaskIntoConstraints = false
        let container = NSView(frame: NSRect(origin: .zero, size: size))
        window.contentView = container
        container.addSubview(info)
        NSLayoutConstraint.activate([
            info.centerYAnchor.constraint(equalTo: container.centerYAnchor),
            info.leadingAnchor.constraint(equalTo: container.leadingAnchor, constant: 18),
            info.trailingAnchor.constraint(equalTo: container.trailingAnchor, constant: -18)
        ])
    }

    private func configureMenu() {
        let bar = NSMenu()
        let app = NSMenu(title: "Daysill")
        app.addItem(withTitle: "隐藏晓暮", action: #selector(hide), keyEquivalent: "w").target = self
        app.addItem(withTitle: "退出晓暮", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let appItem = NSMenuItem()
        bar.addItem(appItem)
        appItem.submenu = app
        let edit = NSMenu(title: "编辑")
        for (title, action, key) in [("撤销","undo:","z"),("重做","redo:","Z"),("剪切","cut:","x"),
                                     ("复制","copy:","c"),("粘贴","paste:","v"),("全选","selectAll:","a")] {
            edit.addItem(withTitle: title, action: NSSelectorFromString(action), keyEquivalent: key)
        }
        let editItem = NSMenuItem()
        bar.addItem(editItem)
        editItem.submenu = edit
        NSApp.mainMenu = bar
        status = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let button = status.button {
            if let image = NSImage(systemSymbolName: "sun.horizon", accessibilityDescription: "Daysill 晓暮") {
                image.isTemplate = true
                button.image = image
            } else { button.title = "晓暮" }
            button.toolTip = "Daysill · 晓暮"
            button.target = self
            button.action = #selector(statusClick(_:))
            button.sendAction(on: [.leftMouseUp, .rightMouseUp])
        }
    }

    private func registerShortcut() {
        var type = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        let ok = InstallEventHandler(GetApplicationEventTarget(), { _, _, _ -> OSStatus in
            DispatchQueue.main.async { (NSApp.delegate as? Daysill)?.toggle() }
            return noErr
        }, 1, &type, nil, &keyHandler)
        guard ok == noErr else { return }
        let identifier = EventHotKeyID(signature: OSType(0x4453594C), id: 1)
        for extra in [0, Int(shiftKey)] {
            let modifiers = UInt32(controlKey) | UInt32(optionKey) | UInt32(extra)
            if RegisterEventHotKey(UInt32(kVK_ANSI_W), modifiers, identifier, GetApplicationEventTarget(), 0, &hotKey) == noErr {
                shortcut = extra == 0 ? "⌃⌥W" : "⌃⌥⇧W"
                return
            }
        }
    }

    @objc private func statusClick(_ sender: NSStatusBarButton) {
        if NSApp.currentEvent?.type == .rightMouseUp || NSApp.currentEvent?.modifierFlags.contains(.control) == true {
            menu()
        } else if window.isVisible && !window.isMiniaturized { hide() }
        else { reveal() }
    }

    private func menu() {
        guard let button = status.button else { return }
        let menu = NSMenu()
        func item(_ title: String, _ action: Selector) -> NSMenuItem {
            let entry = menu.addItem(withTitle: title, action: action, keyEquivalent: "")
            entry.target = self
            return entry
        }
        _ = item("打开晓暮      " + shortcut, #selector(reveal))
        _ = item("隐藏窗口", #selector(hide))
        menu.addItem(.separator())
        let entry = item(login.status == .requiresApproval ? "在系统设置中允许登录启动" : "登录时启动", #selector(toggleLogin))
        entry.state = login.status == .enabled ? .on : .off
        _ = item("重新连接后台", #selector(reconnect))
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""
        menu.addItem(withTitle: "本地预览  " + version, action: nil, keyEquivalent: "")
        menu.addItem(.separator())
        _ = item("退出并停止后台", #selector(quit))
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: button.bounds.minY - 3), in: button)
    }
    @objc private func toggleLogin() {
        do {
            switch login.status {
            case .enabled: try login.unregister()
            case .requiresApproval: SMAppService.openSystemSettingsLoginItems()
            default: try login.register()
            }
        } catch { alert("无法修改登录启动，请先将晓暮放入「应用程序」并检查登录项设置。") }
    }
    @objc private func wake(_ note: Notification) {
        try? session?.send("resume")
        if ready { dispatchToPage("wake") }
    }
    private func toggle() {
        if NSApp.isActive && window.isKeyWindow { hide() } else { reveal() }
    }
    @objc private func reveal() {
        guard !quitting else { return }
        generation += 1
        pendingHide = nil
        if window.isMiniaturized { window.deminiaturize(nil) }
        if !NSScreen.screens.contains(where: { $0.visibleFrame.intersects(window.frame) }) { window.center() }
        if browser == nil && address != nil { loadBrowser() }
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        if let browser = browser { window.makeFirstResponder(browser) }
    }
    @objc private func hide() {
        guard !quitting, !pickerActive else { return }
        generation += 1
        pendingHide = generation
        if ready { dispatchToPage("flush-hidden") }
        window.orderOut(nil)
    }
    func windowShouldClose(_ sender: NSWindow) -> Bool { hide(); return false }
    @objc private func quit() { NSApp.terminate(nil) }

    private func releaseBrowser() {
        ready = false
        browser?.configuration.userContentController.removeScriptMessageHandler(forName: "daysill", contentWorld: .page)
        browser?.navigationDelegate = nil
        browser?.stopLoading()
        browser?.removeFromSuperview()
        browser = nil
    }

    private func connect() {
        guard let root = root, session == nil else { return }
        info.stringValue = "正在打开晓暮…"
        address = nil
        let child = Session()
        session = child
        do {
            try child.start(root: root, receive: { [weak self, weak child] line in
                guard let self = self, let child = child, self.session === child else { return }
                self.received(line)
            }, stopped: { [weak self, weak child] in
                guard let self = self, let child = child, self.session === child else { return }
                self.session = nil
                self.address = nil
                if self.quitting { NSApp.reply(toApplicationShouldTerminate: true); return }
                self.info.stringValue = "后台已退出。请在菜单栏选择「重新连接后台」。"
                if self.browser != nil { self.alert(self.info.stringValue) }
            })
        } catch {
            session = nil
            child.disconnect()
            info.stringValue = "无法启动本机服务，请确认应用完整且数据目录可写。"
            return
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self, weak child] in
            guard let self = self, let child = child, self.session === child, self.address == nil else { return }
            self.info.stringValue = "本机服务响应较慢，可从菜单栏重新连接。"
        }
    }
    @objc private func reconnect() {
        guard !quitting else { return }
        if let child = session, child.process.isRunning, address != nil {
            if ready { reveal(); return }
            releaseBrowser(); reveal(); return
        }
        if browser != nil {
            let warning = NSAlert()
            warning.messageText = "重新连接会关闭当前页面，请先复制尚未保存的文字。"
            warning.addButton(withTitle: "重新连接"); warning.addButton(withTitle: "取消")
            if warning.runModal() != .alertFirstButtonReturn { return }
        }
        let old = session
        session = nil
        old?.disconnect()
        releaseBrowser()
        connect()
        reveal()
    }

    private func received(_ line: String) {
        if line == "busy" { cancelQuit("正在整理，请等待结束或先停止整理。"); return }
        if line == "stopping" { return }
        guard address == nil, let port = UInt16(line), port > 0 else { return }
        address = URL(string: "http://127.0.0.1:\(port)/")
        if window.isVisible { loadBrowser() }
    }

    private func loadBrowser() {
        guard let address = address, browser == nil, let container = window.contentView else { return }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "daysill")
        let view = WKWebView(frame: container.bounds, configuration: config)
        view.autoresizingMask = [.width,.height]
        view.navigationDelegate = self
        view.allowsBackForwardNavigationGestures = false
        browser = view
        container.addSubview(view)
        view.load(URLRequest(url: address, cachePolicy: .reloadIgnoringLocalCacheData))
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        let allow = webView === browser && navigationAction.targetFrame?.isMainFrame == true &&
            address != nil && navigationAction.request.url == address
        decisionHandler(allow ? .allow : .cancel)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        guard webView === browser else { return }
        releaseBrowser()
        if window.isVisible { loadBrowser() }
    }
    private func dispatchToPage(_ value: Any) {
        guard let view = browser, let address = address, view.url == address else { return }
        view.callAsyncJavaScript("window.dispatchEvent(new CustomEvent('daysill-host',{detail: payload}))",
            arguments: ["payload":value], in: nil, in: .page, completionHandler: nil)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        guard let session = session, let address = address, session.process.isRunning, let view = browser,
              message.webView === view, message.frameInfo.isMainFrame, view.url == address,
              message.frameInfo.request.url == address else { replyHandler(nil, "Invalid origin"); return }
        if let payload = message.body as? [String:Any], let text = payload["copy"] as? String {
            guard ready, window.isKeyWindow, text.utf8.count <= 1024*1024 else { replyHandler(false,nil);return }
            let board = NSPasteboard.general
            board.clearContents()
            replyHandler(board.setString(text, forType: .string),nil)
            return
        }
        replyHandler(nil,nil)
        guard let command = message.body as? String else { return }
        switch command {
        case "daysill-ready":
            ready = true
            dispatchToPage(["type":"daysill-start","token":session.token,"skyFrame":false] as [String:Any])
        case "home-ready":
            if ready && ProcessInfo.processInfo.environment["DAYSILL_STARTUP_LOG"] == "1" {
                FileHandle.standardError.write(Data("Daysill: home ready\n".utf8))
            }
        case "hide-window": hide()
        case "review-menu": if window.isVisible { menu() }
        case "choose-project": chooseFolder()
        case "flushed","keep-view","save-failed":
            if quitting {
                guard !waitingForStop else { return }
                if command != "flushed" { cancelQuit("无法确认草稿已暂存，请先保存。") } else { stopServer() }
            } else if let epoch = pendingHide, command == "flushed" {
                pendingHide = nil
                DispatchQueue.main.asyncAfter(deadline: .now()+60) { [weak self] in
                    guard let self = self, self.generation == epoch, !self.window.isVisible, !self.quitting else { return }
                    self.releaseBrowser()
                }
            }
        default: break
        }
    }

    private func chooseFolder() {
        guard window.isVisible, !pickerActive else { return }
        pickerActive = true
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.allowsMultipleSelection = false
        panel.canCreateDirectories = false
        panel.beginSheetModal(for: window) { [weak self] result in
            guard let self = self else { return }
            self.pickerActive = false
            let dir = result == .OK ? panel.url?.path ?? "" : ""
            self.dispatchToPage(["type":"daysill-folder","path":dir])
        }
    }
    private func alert(_ message: String) {
        NSApp.activate(ignoringOtherApps: true)
        let dialog = NSAlert()
        dialog.messageText = "Daysill · 晓暮"
        dialog.informativeText = message
        dialog.runModal()
    }
    private func stopServer() {
        waitingForStop = true
        do { try session?.send("stop") } catch { cancelQuit("本机服务未响应，请稍后重试。") }
    }
    private func cancelQuit(_ reason: String) {
        guard quitting else { return }
        quitting = false; waitingForStop = false
        NSApp.reply(toApplicationShouldTerminate: false)
        reveal()
        alert(reason)
    }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard session?.process.isRunning == true else { return .terminateNow }
        if !quitting {
            quitting = true
            pendingHide = nil
            DispatchQueue.main.async { [weak self] in
                guard let self = self, self.quitting else { return }
                if self.ready { self.dispatchToPage("flush") } else { self.stopServer() }
            }
            DispatchQueue.main.asyncAfter(deadline: .now()+40) { [weak self] in
                self?.cancelQuit("后台未能在预期时间内退出，已保留窗口。")
            }
        }
        return .terminateLater
    }
    func applicationWillTerminate(_ notification: Notification) {
        if let hotKey = hotKey { UnregisterEventHotKey(hotKey) }
        if let keyHandler = keyHandler { RemoveEventHandler(keyHandler) }
        NSWorkspace.shared.notificationCenter.removeObserver(self)
        releaseBrowser()
        session?.disconnect()
    }
}

if CommandLine.arguments.count == 2 && ["--seal-key","--open-key"].contains(CommandLine.arguments[1]) {
    do { try SecretStore.run(seal: CommandLine.arguments[1] == "--seal-key"); exit(0) }
    catch { exit(1) }
}
signal(SIGPIPE, SIG_IGN)
umask(0o077)
MainActor.assumeIsolated {
    let application = NSApplication.shared
    let delegate = Daysill()
    application.setActivationPolicy(.accessory)
    application.delegate = delegate
    withExtendedLifetime(delegate) { application.run() }
}

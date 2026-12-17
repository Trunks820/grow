import Foundation
import CryptoKit
import Security
import Darwin

enum StartupError: Error { case invalid, alreadyOpen, unavailable }

// Each local data root owns a different encryption key. Only the ciphertext
// travels back to Node. The CLI receives one base64 line through a private pipe.
enum SecretStore {
    private static func master(create: Bool) throws -> SymmetricKey {
        guard let path = ProcessInfo.processInfo.environment["DAYSILL_DATA_DIR"], path.hasPrefix("/") else {
            throw StartupError.invalid
        }
        let scope = Data(SHA256.hash(data: Data(path.utf8))).base64EncodedString()
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "org.daysill.desktop.model-key",
            kSecAttrAccount as String: scope
        ]
        var lookup = query
        lookup[kSecReturnData as String] = true
        lookup[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(lookup as CFDictionary, &result)
        if status == errSecSuccess, let data = result as? Data, data.count == 32 {
            return SymmetricKey(data: data)
        }
        guard status == errSecItemNotFound, create else { throw StartupError.unavailable }
        let key = SymmetricKey(size: .bits256)
        var item = query
        item[kSecValueData as String] = key.withUnsafeBytes { Data($0) }
        item[kSecAttrLabel as String] = "Daysill · 模型密钥保护"
        guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw StartupError.unavailable }
        return key
    }

    static func run(seal: Bool) throws {
        guard let line = readLine(), line.utf8.count < 16384, let bytes = Data(base64Encoded: line) else {
            throw StartupError.invalid
        }
        let key = try master(create: seal)
        let output: Data
        if seal {
            guard let combined = try AES.GCM.seal(bytes, using: key).combined else { throw StartupError.invalid }
            output = combined
        } else {
            output = try AES.GCM.open(AES.GCM.SealedBox(combined: bytes), using: key)
        }
        print(output.base64EncodedString())
    }
}

final class LocalRoot {
    let url: URL
    private let descriptor: Int32
    init() throws {
        let fm = FileManager.default
        if let raw = ProcessInfo.processInfo.environment["DAYSILL_DATA_DIR"], !raw.isEmpty {
            guard raw.hasPrefix("/"), !raw.hasPrefix("//"), raw != "/" else { throw StartupError.invalid }
            url = URL(fileURLWithPath: raw, isDirectory: true).standardizedFileURL.resolvingSymlinksInPath()
        } else {
            let base = try fm.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            url = base.appendingPathComponent("Daysill", isDirectory: true)
        }
        guard url.path != "/" else { throw StartupError.invalid }
        try fm.createDirectory(at: url, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let fd = open(url.appendingPathComponent(".instance.lock").path, O_RDWR | O_CREAT | O_NOFOLLOW | O_CLOEXEC, 0o600)
        guard fd >= 0 else { throw StartupError.unavailable }
        guard flock(fd, LOCK_EX | LOCK_NB) == 0 else { close(fd); throw StartupError.alreadyOpen }
        descriptor = fd
    }
    deinit { close(descriptor) }
}

// stdout contains only a dynamically allocated port and lifecycle replies.
// The server stops on stdin EOF even when the application exits unexpectedly.
final class Session {
    let process = Process()
    private let input = Pipe()
    private let output = Pipe()
    let token = SymmetricKey(size: .bits256).withUnsafeBytes { buffer in
        buffer.map { String(format: "%02x", $0) }.joined()
    }

    func start(root: LocalRoot, receive: @escaping (String) -> Void, stopped: @escaping () -> Void) throws {
        let bundle = Bundle.main
        guard let resources = bundle.resourceURL, let executable = bundle.executableURL else { throw StartupError.invalid }
        let home = resources.appendingPathComponent("app", isDirectory: true)
        let node = executable.deletingLastPathComponent().appendingPathComponent("node")
        guard FileManager.default.isExecutableFile(atPath: node.path) else { throw StartupError.invalid }
        var env = ProcessInfo.processInfo.environment
        for name in ["NODE_OPTIONS","NODE_PATH","NODE_EXTRA_CA_CERTS","NODE_REPL_HISTORY","ELECTRON_RUN_AS_NODE"] {
            env.removeValue(forKey: name)
        }
        let user = FileManager.default.homeDirectoryForCurrentUser.path
        let paths = ["/opt/homebrew/bin","/usr/local/bin","/usr/bin","/bin","/usr/sbin","/sbin",
                     user + "/.local/bin",user + "/.npm-global/bin",user + "/.volta/bin",
                     "/Applications/Codex.app/Contents/Resources"]
        let inherited = (env["PATH"] ?? "").split(separator: ":").map(String.init).filter { $0.hasPrefix("/") }
        env["PATH"] = (inherited + paths).joined(separator: ":")
        env["DAYSILL_DATA_DIR"] = root.url.path
        env["DAYSILL_VERSION"] = bundle.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""
        process.executableURL = node
        process.arguments = ["--disable-warning=ExperimentalWarning","server.mjs","--desktop"]
        process.currentDirectoryURL = home
        process.environment = env
        process.standardInput = input
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        process.terminationHandler = { _ in DispatchQueue.main.async { stopped() } }
        try process.run()
        try send(token)
        let stream = output.fileHandleForReading
        DispatchQueue.global(qos: .utility).async {
            var buffer = Data()
            while true {
                let chunk = stream.availableData
                if chunk.isEmpty { return }
                buffer.append(chunk)
                while let i = buffer.firstIndex(of: 10) {
                    let line = String(decoding: buffer[..<i], as: UTF8.self)
                    buffer.removeSubrange(...i)
                    DispatchQueue.main.async { receive(line) }
                }
                if buffer.count > 4096 { return }
            }
        }
    }

    func send(_ line: String) throws {
        guard process.isRunning else { throw StartupError.unavailable }
        try input.fileHandleForWriting.write(contentsOf: Data((line + "\n").utf8))
    }

    func disconnect() {
        try? input.fileHandleForWriting.close()
        if process.isRunning { process.terminate() }
    }
}

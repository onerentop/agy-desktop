import AVFoundation
import Capacitor
import Foundation
import UIKit
import UserNotifications

@objc(AgyNativePlugin)
public class AgyNativePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AgyNativePlugin"
    public let jsName = "AgyNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "nativeFetch", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startSse", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopSse", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "notifyApproval", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "haptic", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "scanQrCode", returnType: CAPPluginReturnPromise),
    ]

    private static let defaultFetchTimeoutSeconds: TimeInterval = 15.0
    private static let sseConnectTimeoutSeconds: TimeInterval = 15.0
    private static let sseResourceTimeoutSeconds: TimeInterval = 60.0 * 60.0 * 24.0

    private let sseLock = NSLock()
    private var sseSessions: [String: AgySseStream] = [:]

    deinit {
        sseLock.lock()
        let active = Array(sseSessions.values)
        sseSessions.removeAll()
        sseLock.unlock()
        for stream in active {
            stream.close()
        }
    }

    // MARK: - nativeFetch (CORS-free native HTTP via URLSession)

    @objc public func nativeFetch(_ call: CAPPluginCall) {
        guard let rawUrl = call.getString("url")?.trimmingCharacters(in: .whitespacesAndNewlines),
              !rawUrl.isEmpty,
              let url = URL(string: rawUrl) else {
            call.reject("Missing or invalid required parameter: url")
            return
        }

        let scheme = (url.scheme ?? "").lowercased()
        guard scheme == "http" || scheme == "https" else {
            call.reject("Unsupported URL scheme: \(scheme)")
            return
        }

        let method = (call.getString("method") ?? "GET")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .uppercased()
        let timeoutMs = call.getInt("timeoutMs") ?? Int(Self.defaultFetchTimeoutSeconds * 1000)
        let timeoutSec = timeoutMs > 0 ? TimeInterval(timeoutMs) / 1000.0 : Self.defaultFetchTimeoutSeconds

        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeoutSec)
        request.httpMethod = method.isEmpty ? "GET" : method

        if let headers = call.getObject("headers") {
            for (key, value) in headers {
                let trimmedKey = key.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !trimmedKey.isEmpty else { continue }
                request.setValue(String(describing: value), forHTTPHeaderField: trimmedKey)
            }
        }

        if let body = call.getString("body") {
            request.httpBody = body.data(using: .utf8)
        }

        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = timeoutSec
        config.timeoutIntervalForResource = timeoutSec
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        let session = URLSession(configuration: config)

        let task = session.dataTask(with: request) { data, response, error in
            defer { session.finishTasksAndInvalidate() }

            if let error = error {
                call.reject(error.localizedDescription)
                return
            }

            guard let httpResponse = response as? HTTPURLResponse else {
                call.reject("Invalid HTTP response")
                return
            }

            var loweredHeaders: [String: String] = [:]
            for (k, v) in httpResponse.allHeaderFields {
                loweredHeaders[String(describing: k).lowercased()] = String(describing: v)
            }

            let responseBody: String
            if let data = data, !data.isEmpty {
                responseBody = String(data: data, encoding: .utf8)
                    ?? String(decoding: data, as: UTF8.self)
            } else {
                responseBody = ""
            }

            call.resolve([
                "status": httpResponse.statusCode,
                "headers": loweredHeaders,
                "body": responseBody,
            ])
        }
        task.resume()
    }

    // MARK: - Native SSE Streaming

    @objc public func startSse(_ call: CAPPluginCall) {
        guard let id = call.getString("id")?.trimmingCharacters(in: .whitespacesAndNewlines),
              !id.isEmpty else {
            call.reject("Missing required parameter: id")
            return
        }
        guard let rawUrl = call.getString("url")?.trimmingCharacters(in: .whitespacesAndNewlines),
              !rawUrl.isEmpty,
              let url = URL(string: rawUrl) else {
            call.reject("Missing or invalid required parameter: url")
            return
        }

        let scheme = (url.scheme ?? "").lowercased()
        guard scheme == "http" || scheme == "https" else {
            notifyListeners("sseError", data: [
                "id": id,
                "message": "Unsupported SSE URL scheme: \(scheme)",
            ])
            call.resolve()
            return
        }

        var headersDict: [String: String] = [:]
        if let headers = call.getObject("headers") {
            for (k, v) in headers {
                let trimmed = k.trimmingCharacters(in: .whitespacesAndNewlines)
                if !trimmed.isEmpty {
                    headersDict[trimmed] = String(describing: v)
                }
            }
        }

        let stream = AgySseStream(
            id: id,
            url: url,
            headers: headersDict,
            connectTimeout: Self.sseConnectTimeoutSeconds,
            resourceTimeout: Self.sseResourceTimeoutSeconds,
            onOpen: { [weak self] streamId in
                self?.notifyListeners("sseOpen", data: ["id": streamId])
            },
            onEvent: { [weak self] streamId, eventName, data in
                self?.notifyListeners("sseEvent", data: [
                    "id": streamId,
                    "event": eventName,
                    "data": data,
                ])
            },
            onError: { [weak self] streamId, message, status in
                self?.removeSseIfMatching(id: streamId)
                var payload: [String: Any] = [
                    "id": streamId,
                    "message": message,
                ]
                if let status = status {
                    payload["status"] = status
                }
                self?.notifyListeners("sseError", data: payload)
            }
        )

        sseLock.lock()
        let previous = sseSessions.updateValue(stream, forKey: id)
        sseLock.unlock()
        previous?.close()

        stream.start()
        call.resolve()
    }

    @objc public func stopSse(_ call: CAPPluginCall) {
        if let id = call.getString("id")?.trimmingCharacters(in: .whitespacesAndNewlines), !id.isEmpty {
            sseLock.lock()
            let removed = sseSessions.removeValue(forKey: id)
            sseLock.unlock()
            removed?.close()
        }
        call.resolve()
    }

    private func removeSseIfMatching(id: String) {
        sseLock.lock()
        if let existing = sseSessions[id], existing.isClosed {
            sseSessions.removeValue(forKey: id)
        }
        sseLock.unlock()
    }

    // MARK: - Local Approval Notifications

    @objc public func notifyApproval(_ call: CAPPluginCall) {
        let title = call.getString("title") ?? "AGY 待审批"
        let body = call.getString("body") ?? "桌面端有新的审批请求等待处理"
        let sessionId = call.getString("sessionId") ?? ""
        let count = call.getInt("count") ?? 1

        triggerHaptic(style: "warning")

        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { settings in
            let postNotification = {
                let content = UNMutableNotificationContent()
                content.title = title
                content.body = body
                content.sound = .default
                if count > 0 {
                    content.badge = NSNumber(value: count)
                }
                if !sessionId.isEmpty {
                    content.userInfo = ["sessionId": sessionId]
                }

                let identifier = sessionId.isEmpty ? "agy-approval-default" : "agy-approval-\(sessionId)"
                let request = UNNotificationRequest(identifier: identifier, content: content, trigger: nil)
                center.add(request, withCompletionHandler: nil)
            }

            switch settings.authorizationStatus {
            case .authorized, .provisional, .ephemeral:
                postNotification()
            case .notDetermined:
                center.requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
                    if granted {
                        postNotification()
                    }
                }
            default:
                break
            }
        }

        call.resolve()
    }

    // MARK: - Haptic Feedback (Taptic Engine)

    @objc public func haptic(_ call: CAPPluginCall) {
        let style = call.getString("style") ?? "light"
        triggerHaptic(style: style)
        call.resolve()
    }

    private func triggerHaptic(style: String) {
        DispatchQueue.main.async {
            switch style {
            case "medium":
                let gen = UIImpactFeedbackGenerator(style: .medium)
                gen.prepare()
                gen.impactOccurred()
            case "heavy":
                let gen = UIImpactFeedbackGenerator(style: .heavy)
                gen.prepare()
                gen.impactOccurred()
            case "success":
                let gen = UINotificationFeedbackGenerator()
                gen.prepare()
                gen.notificationOccurred(.success)
            case "warning":
                let gen = UINotificationFeedbackGenerator()
                gen.prepare()
                gen.notificationOccurred(.warning)
            case "error":
                let gen = UINotificationFeedbackGenerator()
                gen.prepare()
                gen.notificationOccurred(.error)
            default:
                let gen = UIImpactFeedbackGenerator(style: .light)
                gen.prepare()
                gen.impactOccurred()
            }
        }
    }

    // MARK: - Native QR Code Scanner (AVFoundation)

    @objc public func scanQrCode(_ call: CAPPluginCall) {
        guard AVCaptureDevice.default(for: .video) != nil else {
            call.resolve([
                "cancelled": true,
                "reason": "camera_unavailable",
            ])
            return
        }

        let presentScanner = {
            DispatchQueue.main.async {
                guard let presenter = self.bridge?.viewController else {
                    call.resolve([
                        "cancelled": true,
                        "reason": "camera_unavailable",
                    ])
                    return
                }

                let scannerVC = AgyQrScannerViewController { result in
                    switch result {
                    case .scanned(let code):
                        self.triggerHaptic(style: "success")
                        call.resolve(["content": code])
                    case .cancelled(let reason):
                        call.resolve([
                            "cancelled": true,
                            "reason": reason,
                        ])
                    }
                }
                scannerVC.modalPresentationStyle = .fullScreen
                presenter.present(scannerVC, animated: true, completion: nil)
            }
        }

        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            presentScanner()
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { granted in
                if granted {
                    presentScanner()
                } else {
                    call.resolve([
                        "cancelled": true,
                        "reason": "permission_denied",
                    ])
                }
            }
        default:
            call.resolve([
                "cancelled": true,
                "reason": "permission_denied",
            ])
        }
    }
}

// MARK: - URLSessionDataDelegate SSE Stream Reader

private final class AgySseStream: NSObject, URLSessionDataDelegate {
    let id: String
    private let url: URL
    private let headers: [String: String]
    private let connectTimeout: TimeInterval
    private let resourceTimeout: TimeInterval
    private let onOpen: (String) -> Void
    private let onEvent: (String, String, String) -> Void
    private let onError: (String, String, Int?) -> Void

    private let lock = NSLock()
    private var closed = false
    private var session: URLSession?
    private var task: URLSessionDataTask?
    private var statusCode: Int = 0
    private var errorBodyBuffer = Data()
    private var lineBuffer = Data()
    private var currentEvent: String?
    private var dataLines: [String] = []

    var isClosed: Bool {
        lock.lock()
        defer { lock.unlock() }
        return closed
    }

    init(
        id: String,
        url: URL,
        headers: [String: String],
        connectTimeout: TimeInterval,
        resourceTimeout: TimeInterval,
        onOpen: @escaping (String) -> Void,
        onEvent: @escaping (String, String, String) -> Void,
        onError: @escaping (String, String, Int?) -> Void
    ) {
        self.id = id
        self.url = url
        self.headers = headers
        self.connectTimeout = connectTimeout
        self.resourceTimeout = resourceTimeout
        self.onOpen = onOpen
        self.onEvent = onEvent
        self.onError = onError
    }

    func start() {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: connectTimeout)
        request.httpMethod = "GET"
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        request.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
        request.setValue("keep-alive", forHTTPHeaderField: "Connection")
        for (k, v) in headers {
            request.setValue(v, forHTTPHeaderField: k)
        }

        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 70.0
        config.timeoutIntervalForResource = resourceTimeout
        config.requestCachePolicy = .reloadIgnoringLocalCacheData

        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 1
        let urlSession = URLSession(configuration: config, delegate: self, delegateQueue: queue)
        let dataTask = urlSession.dataTask(with: request)

        lock.lock()
        if closed {
            lock.unlock()
            urlSession.invalidateAndCancel()
            return
        }
        self.session = urlSession
        self.task = dataTask
        lock.unlock()

        dataTask.resume()
    }

    func close() {
        lock.lock()
        if closed {
            lock.unlock()
            return
        }
        closed = true
        let currentTask = task
        let currentSession = session
        task = nil
        session = nil
        lock.unlock()

        currentTask?.cancel()
        currentSession?.invalidateAndCancel()
    }

    func urlSession(
        _ session: URLSession,
        dataTask: URLSessionDataTask,
        didReceive response: URLResponse,
        completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
    ) {
        guard !isClosed else {
            completionHandler(.cancel)
            return
        }
        guard let http = response as? HTTPURLResponse else {
            emitError("Invalid SSE HTTP response", status: nil)
            completionHandler(.cancel)
            return
        }

        statusCode = http.statusCode
        if http.statusCode >= 200 && http.statusCode < 300 {
            onOpen(id)
            completionHandler(.allow)
        } else {
            completionHandler(.allow)
        }
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard !isClosed else { return }

        if statusCode < 200 || statusCode >= 300 {
            if errorBodyBuffer.count < 4096 {
                errorBodyBuffer.append(data)
            }
            return
        }

        lineBuffer.append(data)
        while let newlineRange = lineBuffer.firstRange(of: Data([0x0A])) {
            var lineData = lineBuffer.subdata(in: 0..<newlineRange.lowerBound)
            lineBuffer.removeSubrange(0..<newlineRange.upperBound)
            if lineData.last == 0x0D {
                lineData.removeLast()
            }
            let line = String(decoding: lineData, as: UTF8.self)
            processSseLine(line)
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard !isClosed else { return }

        if statusCode != 0 && (statusCode < 200 || statusCode >= 300) {
            let errText = String(decoding: errorBodyBuffer, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
            let msg = errText.isEmpty ? "SSE HTTP error \(statusCode)" : errText
            emitError(msg, status: statusCode)
            return
        }

        if let error = error {
            let nsErr = error as NSError
            if nsErr.domain == NSURLErrorDomain && nsErr.code == NSURLErrorCancelled {
                return
            }
            emitError(error.localizedDescription, status: nil)
            return
        }

        emitError("SSE stream closed by host", status: nil)
    }

    private func processSseLine(_ line: String) {
        if line.isEmpty {
            if !dataLines.isEmpty || currentEvent != nil {
                let eventName = (currentEvent?.isEmpty == false) ? currentEvent! : "message"
                let payload = dataLines.joined(separator: "\n")
                currentEvent = nil
                dataLines.removeAll(keepingCapacity: true)
                if !isClosed {
                    onEvent(id, eventName, payload)
                }
            }
            return
        }

        if line.hasPrefix(":") {
            return
        }

        let field: String
        var value: String
        if let colonIndex = line.firstIndex(of: ":") {
            field = String(line[..<colonIndex])
            value = String(line[line.index(after: colonIndex)...])
            if value.hasPrefix(" ") {
                value.removeFirst()
            }
        } else {
            field = line
            value = ""
        }

        if field == "event" {
            currentEvent = value
        } else if field == "data" {
            dataLines.append(value)
        }
    }

    private func emitError(_ message: String, status: Int?) {
        lock.lock()
        if closed {
            lock.unlock()
            return
        }
        closed = true
        let currentSession = session
        session = nil
        task = nil
        lock.unlock()

        currentSession?.invalidateAndCancel()
        onError(id, message, status)
    }
}

// MARK: - Native AVFoundation QR Code Scanner

private enum AgyQrScanResult {
    case scanned(String)
    case cancelled(String)
}

private final class AgyQrScannerViewController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    private let completion: (AgyQrScanResult) -> Void
    private var captureSession: AVCaptureSession?
    private var previewLayer: AVCaptureVideoPreviewLayer?
    private var finished = false

    init(completion: @escaping (AgyQrScanResult) -> Void) {
        self.completion = completion
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override var preferredStatusBarStyle: UIStatusBarStyle {
        return .lightContent
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        setupCamera()
        setupOverlay()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        previewLayer?.frame = view.bounds
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        stopCapture()
    }

    private func setupCamera() {
        let session = AVCaptureSession()
        guard let videoDevice = AVCaptureDevice.default(for: .video),
              let videoInput = try? AVCaptureDeviceInput(device: videoDevice),
              session.canAddInput(videoInput) else {
            finish(.cancelled("camera_unavailable"))
            return
        }
        session.addInput(videoInput)

        let metadataOutput = AVCaptureMetadataOutput()
        guard session.canAddOutput(metadataOutput) else {
            finish(.cancelled("camera_unavailable"))
            return
        }
        session.addOutput(metadataOutput)
        metadataOutput.setMetadataObjectsDelegate(self, queue: DispatchQueue.main)
        metadataOutput.metadataObjectTypes = [.qr]

        let preview = AVCaptureVideoPreviewLayer(session: session)
        preview.frame = view.bounds
        preview.videoGravity = .resizeAspectFill
        view.layer.addSublayer(preview)

        self.captureSession = session
        self.previewLayer = preview

        DispatchQueue.global(qos: .userInitiated).async {
            session.startRunning()
        }
    }

    private func setupOverlay() {
        let cancelBtn = UIButton(type: .system)
        cancelBtn.setTitle("取消", for: .normal)
        cancelBtn.setTitleColor(.white, for: .normal)
        cancelBtn.titleLabel?.font = .systemFont(ofSize: 15, weight: .semibold)
        cancelBtn.backgroundColor = UIColor.black.withAlphaComponent(0.55)
        cancelBtn.layer.cornerRadius = 18
        cancelBtn.contentEdgeInsets = UIEdgeInsets(top: 8, left: 16, bottom: 8, right: 16)
        cancelBtn.translatesAutoresizingMaskIntoConstraints = false
        cancelBtn.addTarget(self, action: #selector(handleCancel), for: .touchUpInside)
        view.addSubview(cancelBtn)

        let frameBox = UIView()
        frameBox.backgroundColor = .clear
        frameBox.layer.borderColor = UIColor(red: 37 / 255, green: 99 / 255, blue: 235 / 255, alpha: 0.95).cgColor
        frameBox.layer.borderWidth = 2.5
        frameBox.layer.cornerRadius = 20
        frameBox.isUserInteractionEnabled = false
        frameBox.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(frameBox)

        let hintLabel = UILabel()
        hintLabel.text = "对准桌面端「远程控制」配对二维码"
        hintLabel.textColor = .white
        hintLabel.font = .systemFont(ofSize: 13.5, weight: .medium)
        hintLabel.textAlignment = .center
        hintLabel.backgroundColor = UIColor.black.withAlphaComponent(0.55)
        hintLabel.layer.cornerRadius = 12
        hintLabel.clipsToBounds = true
        hintLabel.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(hintLabel)

        NSLayoutConstraint.activate([
            cancelBtn.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 14),
            cancelBtn.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16),

            frameBox.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            frameBox.centerYAnchor.constraint(equalTo: view.centerYAnchor, constant: -24),
            frameBox.widthAnchor.constraint(equalToConstant: 248),
            frameBox.heightAnchor.constraint(equalToConstant: 248),

            hintLabel.topAnchor.constraint(equalTo: frameBox.bottomAnchor, constant: 22),
            hintLabel.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            hintLabel.widthAnchor.constraint(greaterThanOrEqualToConstant: 236),
            hintLabel.heightAnchor.constraint(equalToConstant: 36),
        ])
    }

    @objc private func handleCancel() {
        finish(.cancelled("user_cancelled"))
    }

    func metadataOutput(
        _ output: AVCaptureMetadataOutput,
        didOutput metadataObjects: [AVMetadataObject],
        from connection: AVCaptureConnection
    ) {
        guard !finished,
              let readable = metadataObjects.first as? AVMetadataMachineReadableCodeObject,
              readable.type == .qr,
              let content = readable.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines),
              !content.isEmpty else {
            return
        }
        finish(.scanned(content))
    }

    private func stopCapture() {
        guard let session = captureSession, session.isRunning else { return }
        DispatchQueue.global(qos: .userInitiated).async {
            session.stopRunning()
        }
    }

    private func finish(_ result: AgyQrScanResult) {
        guard !finished else { return }
        finished = true
        stopCapture()
        dismiss(animated: true) {
            self.completion(result)
        }
    }
}

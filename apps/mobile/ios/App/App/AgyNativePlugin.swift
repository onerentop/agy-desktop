import AVFoundation
import Capacitor
import Foundation
import Speech
import UIKit
import UserNotifications

@objc(AgyNativePlugin)
public class AgyNativePlugin: CAPPlugin, CAPBridgedPlugin, AVSpeechSynthesizerDelegate {
    public let identifier = "AgyNativePlugin"
    public let jsName = "AgyNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "nativeFetch", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startSse", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopSse", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "notifyApproval", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "haptic", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "scanQrCode", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startAudioCapture", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopAudioCapture", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startNativeSpeechRecognition", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopNativeSpeechRecognition", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "speakText", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopSpeak", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "exportTextFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "writeClipboard", returnType: CAPPluginReturnPromise),
    ]

    private static let defaultFetchTimeoutSeconds: TimeInterval = 15.0
    private static let sseConnectTimeoutSeconds: TimeInterval = 15.0
    private static let sseResourceTimeoutSeconds: TimeInterval = 60.0 * 60.0 * 24.0
    private static let maxVoiceCaptureMs: Int = 35_000

    private let sseLock = NSLock()
    private var sseSessions: [String: AgySseStream] = [:]
    private var backgroundTaskId: UIBackgroundTaskIdentifier = .invalid
    private var backgroundGraceTimer: DispatchSourceTimer?
    private var lifecycleObservers: [NSObjectProtocol] = []

    /// Shared ephemeral URLSession for nativeFetch so HTTP/2, HTTP/3, and TLS sessions
    /// stay warm across requests instead of paying a fresh TCP + TLS handshake every call.
    private lazy var httpSession: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.httpMaximumConnectionsPerHost = 6
        config.waitsForConnectivity = false
        config.timeoutIntervalForRequest = Self.defaultFetchTimeoutSeconds
        config.timeoutIntervalForResource = 60.0
        return URLSession(configuration: config)
    }()

    private var audioRecorder: AVAudioRecorder?
    private var audioCaptureFileUrl: URL?
    private var audioCaptureStartAt: Date?
    private var audioLevelTimer: Timer?

    private var speechAudioEngine: AVAudioEngine?
    private var speechRequest: SFSpeechAudioBufferRecognitionRequest?
    private var speechTask: SFSpeechRecognitionTask?
    private var speechSessionSeq: Int = 0
    private var latestSpeechTranscript: String = ""
    private var ttsSuppressNextCancel: Bool = false

    private lazy var speechSynthesizer: AVSpeechSynthesizer = {
        let synth = AVSpeechSynthesizer()
        synth.delegate = self
        return synth
    }()

    override public func load() {
        super.load()
        let center = NotificationCenter.default
        let bgObs = center.addObserver(
            forName: UIApplication.didEnterBackgroundNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.handleDidEnterBackground()
        }
        let fgObs = center.addObserver(
            forName: UIApplication.willEnterForegroundNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.handleWillEnterForeground()
        }
        lifecycleObservers = [bgObs, fgObs]
    }

    deinit {
        for obs in lifecycleObservers {
            NotificationCenter.default.removeObserver(obs)
        }
        lifecycleObservers.removeAll()
        finishBackgroundGrace(closeSse: false)
        audioLevelTimer?.invalidate()
        audioLevelTimer = nil
        if let recorder = audioRecorder {
            if recorder.isRecording { recorder.stop() }
            audioRecorder = nil
        }
        if let url = audioCaptureFileUrl {
            try? FileManager.default.removeItem(at: url)
            audioCaptureFileUrl = nil
        }
        speechAudioEngine?.stop()
        speechAudioEngine?.inputNode.removeTap(onBus: 0)
        speechRequest?.endAudio()
        speechTask?.cancel()
        if speechSynthesizer.isSpeaking {
            speechSynthesizer.stopSpeaking(at: .immediate)
        }
        sseLock.lock()
        let active = Array(sseSessions.values)
        sseSessions.removeAll()
        sseLock.unlock()
        for stream in active {
            stream.close()
        }
        httpSession.invalidateAndCancel()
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

        let task = httpSession.dataTask(with: request) { data, response, error in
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

    private func handleDidEnterBackground() {
        sseLock.lock()
        let hasActiveSse = !sseSessions.isEmpty
        sseLock.unlock()
        guard hasActiveSse else { return }

        finishBackgroundGrace(closeSse: false)
        backgroundTaskId = UIApplication.shared.beginBackgroundTask(withName: "AgySseGrace") { [weak self] in
            DispatchQueue.main.async {
                self?.finishBackgroundGrace(closeSse: true)
            }
        }
        guard backgroundTaskId != .invalid else { return }

        let timer = DispatchSource.makeTimerSource(queue: .main)
        timer.schedule(deadline: .now() + .seconds(20))
        timer.setEventHandler { [weak self] in
            self?.finishBackgroundGrace(closeSse: true)
        }
        backgroundGraceTimer = timer
        timer.resume()
    }

    private func handleWillEnterForeground() {
        finishBackgroundGrace(closeSse: false)
    }

    private func finishBackgroundGrace(closeSse: Bool) {
        backgroundGraceTimer?.cancel()
        backgroundGraceTimer = nil

        if closeSse {
            sseLock.lock()
            let active = Array(sseSessions.values)
            sseSessions.removeAll()
            sseLock.unlock()
            for stream in active {
                stream.close()
            }
        }

        if backgroundTaskId != .invalid {
            let taskId = backgroundTaskId
            backgroundTaskId = .invalid
            UIApplication.shared.endBackgroundTask(taskId)
        }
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

    // MARK: - Native Clipboard Write

    @objc public func writeClipboard(_ call: CAPPluginCall) {
        let text = call.getString("text") ?? ""
        DispatchQueue.main.async {
            UIPasteboard.general.string = text
            call.resolve(["ok": true])
        }
    }

    private func findTopPresenter() -> UIViewController? {
        guard var current = self.bridge?.viewController,
              !current.isBeingDismissed,
              !current.isBeingPresented,
              current.viewIfLoaded?.window != nil else {
            return nil
        }
        while let presented = current.presentedViewController {
            if presented.isBeingDismissed || presented.isBeingPresented {
                return nil
            }
            current = presented
        }
        guard !current.isBeingDismissed,
              !current.isBeingPresented,
              current.viewIfLoaded?.window != nil else {
            return nil
        }
        return current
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
                guard let presenter = self.findTopPresenter() else {
                    call.resolve([
                        "cancelled": true,
                        "reason": "camera_unavailable",
                    ])
                    return
                }

                var resolved = false
                let scannerVC = AgyQrScannerViewController { result in
                    guard !resolved else { return }
                    resolved = true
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
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) {
                    if !resolved && scannerVC.presentingViewController == nil {
                        resolved = true
                        call.resolve([
                            "cancelled": true,
                            "reason": "camera_unavailable",
                        ])
                    }
                }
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

    // MARK: - Voice Audio Capture (16kHz Mono PCM-16 WAV)

    @objc public func startAudioCapture(_ call: CAPPluginCall) {
        let requestedMax = call.getInt("maxDurationMs") ?? Self.maxVoiceCaptureMs
        let maxDurationMs = max(1_000, min(requestedMax, Self.maxVoiceCaptureMs))

        let beginRecording = {
            DispatchQueue.main.async {
                self.stopAudioRecorderInternal(discardFile: true)
                do {
                    let session = AVAudioSession.sharedInstance()
                    try session.setCategory(.playAndRecord, mode: .measurement, options: [.defaultToSpeaker, .allowBluetooth])
                    try session.setActive(true, options: .notifyOthersOnDeactivation)

                    let fileUrl = FileManager.default.temporaryDirectory
                        .appendingPathComponent("agy_voice_\(UUID().uuidString).wav")
                    let settings: [String: Any] = [
                        AVFormatIDKey: Int(kAudioFormatLinearPCM),
                        AVSampleRateKey: 16_000.0,
                        AVNumberOfChannelsKey: 1,
                        AVLinearPCMBitDepthKey: 16,
                        AVLinearPCMIsBigEndianKey: false,
                        AVLinearPCMIsFloatKey: false,
                    ]
                    let recorder = try AVAudioRecorder(url: fileUrl, settings: settings)
                    recorder.isMeteringEnabled = true
                    guard recorder.prepareToRecord(), recorder.record(forDuration: TimeInterval(maxDurationMs) / 1000.0) else {
                        call.reject("无法启动麦克风录音")
                        return
                    }
                    self.audioRecorder = recorder
                    self.audioCaptureFileUrl = fileUrl
                    self.audioCaptureStartAt = Date()

                    let timer = Timer.scheduledTimer(withTimeInterval: 0.08, repeats: true) { [weak self] t in
                        guard let self = self else {
                            t.invalidate()
                            return
                        }
                        guard let activeRec = self.audioRecorder else {
                            t.invalidate()
                            return
                        }
                        let elapsedMs = Int((Date().timeIntervalSince(self.audioCaptureStartAt ?? Date())) * 1000.0)
                        if !activeRec.isRecording || elapsedMs >= maxDurationMs {
                            t.invalidate()
                            if self.audioLevelTimer === t {
                                self.audioLevelTimer = nil
                            }
                            self.notifyListeners("voiceLevel", data: [
                                "level": 0.0,
                                "durationMs": maxDurationMs,
                            ])
                            return
                        }
                        activeRec.updateMeters()
                        let avgPower = activeRec.averagePower(forChannel: 0) // -160..0 dB
                        let clampedDb = max(-55.0, min(0.0, Double(avgPower)))
                        let normalizedLevel = pow((clampedDb + 55.0) / 55.0, 1.4)
                        self.notifyListeners("voiceLevel", data: [
                            "level": normalizedLevel,
                            "durationMs": elapsedMs,
                        ])
                    }
                    self.audioLevelTimer = timer
                    call.resolve()
                } catch {
                    call.reject("启动麦克风录音失败: \(error.localizedDescription)")
                }
            }
        }

        AVAudioSession.sharedInstance().requestRecordPermission { granted in
            if granted {
                beginRecording()
            } else {
                call.reject("未授予麦克风权限，请在系统设置中允许 AGY Remote 访问麦克风")
            }
        }
    }

    @objc public func stopAudioCapture(_ call: CAPPluginCall) {
        let cancel = call.getBool("cancel") ?? false
        DispatchQueue.main.async {
            let durationMs = self.audioCaptureStartAt.map { Int(Date().timeIntervalSince($0) * 1000.0) } ?? 0
            let fileUrl = self.audioCaptureFileUrl
            self.stopAudioRecorderInternal(discardFile: cancel)

            if cancel || fileUrl == nil {
                call.resolve([
                    "cancelled": true,
                    "durationMs": durationMs,
                ])
                return
            }

            guard let url = fileUrl, let wavData = try? Data(contentsOf: url), !wavData.isEmpty else {
                call.resolve([
                    "cancelled": true,
                    "durationMs": durationMs,
                ])
                return
            }
            try? FileManager.default.removeItem(at: url)
            call.resolve([
                "audioBase64": wavData.base64EncodedString(),
                "mimeType": "audio/wav",
                "durationMs": durationMs,
                "cancelled": false,
            ])
        }
    }

    private func stopAudioRecorderInternal(discardFile: Bool) {
        audioLevelTimer?.invalidate()
        audioLevelTimer = nil
        if let recorder = audioRecorder {
            if recorder.isRecording {
                recorder.stop()
            }
            audioRecorder = nil
        }
        if discardFile, let url = audioCaptureFileUrl {
            try? FileManager.default.removeItem(at: url)
        }
        audioCaptureFileUrl = nil
        audioCaptureStartAt = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    // MARK: - On-Device Speech Recognition (SFSpeechRecognizer)

    @objc public func startNativeSpeechRecognition(_ call: CAPPluginCall) {
        let rawLang = (call.getString("language") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let locale: Locale = (rawLang.isEmpty || rawLang.lowercased() == "auto")
            ? Locale.current
            : Locale(identifier: rawLang)

        SFSpeechRecognizer.requestAuthorization { authStatus in
            guard authStatus == .authorized else {
                call.reject("未授予系统语音识别权限，请在系统设置中开启或切换为桌面端引擎")
                return
            }
            AVAudioSession.sharedInstance().requestRecordPermission { micGranted in
                guard micGranted else {
                    call.reject("未授予麦克风权限")
                    return
                }
                DispatchQueue.main.async {
                    self.stopSpeechRecognitionInternal()
                    guard let recognizer = SFSpeechRecognizer(locale: locale), recognizer.isAvailable else {
                        call.reject("当前系统语音识别服务不可用，请切换为桌面端高精度引擎")
                        return
                    }
                    do {
                        let audioSession = AVAudioSession.sharedInstance()
                        try audioSession.setCategory(.record, mode: .measurement, options: .duckOthers)
                        try audioSession.setActive(true, options: .notifyOthersOnDeactivation)

                        let request = SFSpeechAudioBufferRecognitionRequest()
                        request.shouldReportPartialResults = true
                        let engine = AVAudioEngine()
                        let inputNode = engine.inputNode
                        let recordingFormat = inputNode.outputFormat(forBus: 0)
                        guard recordingFormat.sampleRate > 0, recordingFormat.channelCount > 0 else {
                            try? audioSession.setActive(false, options: .notifyOthersOnDeactivation)
                            call.reject("音频输入通道暂不可用，请重试或切换为桌面端高精度引擎")
                            return
                        }
                        inputNode.installTap(onBus: 0, bufferSize: 1024, format: recordingFormat) { buffer, _ in
                            request.append(buffer)
                        }
                        engine.prepare()
                        try engine.start()

                        self.speechSessionSeq += 1
                        let sessionSeq = self.speechSessionSeq
                        self.latestSpeechTranscript = ""
                        self.speechAudioEngine = engine
                        self.speechRequest = request
                        self.speechTask = recognizer.recognitionTask(with: request) { [weak self] result, error in
                            DispatchQueue.main.async {
                                guard let self = self, self.speechSessionSeq == sessionSeq else {
                                    return
                                }
                                if let result = result {
                                    let text = result.bestTranscription.formattedString
                                    self.latestSpeechTranscript = text
                                    if result.isFinal {
                                        self.stopSpeechRecognitionInternal()
                                        self.notifyListeners("speechResult", data: ["text": text])
                                    } else {
                                        self.notifyListeners("speechPartial", data: ["text": text])
                                    }
                                } else if let error = error {
                                    self.stopSpeechRecognitionInternal()
                                    self.notifyListeners("speechError", data: ["message": error.localizedDescription])
                                }
                            }
                        }
                        call.resolve()
                    } catch {
                        self.stopSpeechRecognitionInternal()
                        call.reject("启动本机语音识别失败: \(error.localizedDescription)")
                    }
                }
            }
        }
    }

    @objc public func stopNativeSpeechRecognition(_ call: CAPPluginCall) {
        let cancel = call.getBool("cancel") ?? false
        DispatchQueue.main.async {
            let captured = cancel ? "" : self.latestSpeechTranscript
            self.stopSpeechRecognitionInternal()
            call.resolve(["text": captured])
        }
    }

    private func stopSpeechRecognitionInternal() {
        speechSessionSeq += 1
        speechAudioEngine?.stop()
        speechAudioEngine?.inputNode.removeTap(onBus: 0)
        speechAudioEngine = nil
        speechRequest?.endAudio()
        speechRequest = nil
        speechTask?.cancel()
        speechTask = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    // MARK: - Native Text-to-Speech (AVSpeechSynthesizer)

    @objc public func speakText(_ call: CAPPluginCall) {
        let text = (call.getString("text") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else {
            notifyListeners("ttsState", data: ["speaking": false, "failed": true])
            call.resolve()
            return
        }
        let rawLang = (call.getString("language") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let rateInput = call.getDouble("rate") ?? 1.05
        DispatchQueue.main.async {
            let audioSession = AVAudioSession.sharedInstance()
            try? audioSession.setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
            try? audioSession.setActive(true, options: .notifyOthersOnDeactivation)

            if self.speechSynthesizer.isSpeaking {
                self.ttsSuppressNextCancel = true
                self.speechSynthesizer.stopSpeaking(at: .immediate)
            }
            let utterance = AVSpeechUtterance(string: text)
            if !rawLang.isEmpty && rawLang.lowercased() != "auto" {
                utterance.voice = AVSpeechSynthesisVoice(language: rawLang)
            } else {
                let hasCjk = text.range(of: "\\p{Han}", options: .regularExpression) != nil
                utterance.voice = AVSpeechSynthesisVoice(language: hasCjk ? "zh-CN" : "en-US")
            }
            let normalizedRate = Float(AVSpeechUtteranceDefaultSpeechRate) * Float(max(0.7, min(1.5, rateInput)))
            utterance.rate = max(AVSpeechUtteranceMinimumSpeechRate, min(AVSpeechUtteranceMaximumSpeechRate, normalizedRate))
            self.speechSynthesizer.speak(utterance)
            call.resolve()
        }
    }

    @objc public func stopSpeak(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.ttsSuppressNextCancel = false
            if self.speechSynthesizer.isSpeaking {
                self.speechSynthesizer.stopSpeaking(at: .immediate)
            }
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
            self.notifyListeners("ttsState", data: ["speaking": false, "failed": false])
            call.resolve()
        }
    }

    // MARK: - Native Text File Export & iOS Share Sheet

    @objc public func exportTextFile(_ call: CAPPluginCall) {
        let rawName = call.getString("filename")?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "session.md"
        guard let content = call.getString("content") else {
            call.reject("Missing content")
            return
        }

        let forbidden = CharacterSet(charactersIn: "/\\:*?\"<>|\r\n\t")
        let cleaned = rawName
            .components(separatedBy: forbidden)
            .joined(separator: "-")
            .trimmingCharacters(in: CharacterSet(charactersIn: ". "))
        let safeName = cleaned.isEmpty ? "session.md" : String(cleaned.prefix(80))

        guard let docsUrl = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else {
            call.reject("Unable to access app Documents directory")
            return
        }
        let exportsDir = docsUrl.appendingPathComponent("Exports", isDirectory: true)
        let fileUrl = exportsDir.appendingPathComponent(safeName)

        do {
            try FileManager.default.createDirectory(at: exportsDir, withIntermediateDirectories: true)
            guard let data = content.data(using: .utf8) else {
                call.reject("Failed to encode UTF-8 content")
                return
            }
            try data.write(to: fileUrl, options: .atomic)
        } catch {
            call.reject("Failed to write export file: \(error.localizedDescription)")
            return
        }

        let location = "文件 App › 我的 iPhone › AGY Remote › Exports"
        DispatchQueue.main.async {
            guard let presenter = self.findTopPresenter() else {
                call.resolve([
                    "saved": true,
                    "shared": false,
                    "cancelled": false,
                    "filename": safeName,
                    "location": location,
                ])
                return
            }

            let activityVC = UIActivityViewController(activityItems: [fileUrl], applicationActivities: nil)
            if let popover = activityVC.popoverPresentationController {
                popover.sourceView = presenter.view
                popover.sourceRect = CGRect(
                    x: presenter.view.bounds.midX,
                    y: presenter.view.bounds.maxY - 60,
                    width: 1,
                    height: 1
                )
                popover.permittedArrowDirections = []
            }
            var resolved = false
            activityVC.completionWithItemsHandler = { _, completed, _, activityError in
                if resolved { return }
                resolved = true
                if let err = activityError {
                    call.resolve([
                        "saved": true,
                        "shared": false,
                        "cancelled": false,
                        "filename": safeName,
                        "location": location,
                        "shareError": err.localizedDescription,
                    ])
                    return
                }
                call.resolve([
                    "saved": true,
                    "shared": completed,
                    "cancelled": !completed,
                    "filename": safeName,
                    "location": location,
                ])
            }
            presenter.present(activityVC, animated: true, completion: nil)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) {
                if !resolved && activityVC.presentingViewController == nil {
                    resolved = true
                    call.resolve([
                        "saved": true,
                        "shared": false,
                        "cancelled": false,
                        "filename": safeName,
                        "location": location,
                    ])
                }
            }
        }
    }

    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didStart utterance: AVSpeechUtterance) {
        notifyListeners("ttsState", data: ["speaking": true, "failed": false])
    }

    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        notifyListeners("ttsState", data: ["speaking": false, "failed": false])
    }

    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        if ttsSuppressNextCancel {
            ttsSuppressNextCancel = false
            return
        }
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        notifyListeners("ttsState", data: ["speaking": false, "failed": false])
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

    private static let idleReadTimeoutSeconds: TimeInterval = 70.0

    private let lock = NSLock()
    private var closed = false
    private var responseReceived = false
    private var session: URLSession?
    private var task: URLSessionDataTask?
    private var connectTimer: DispatchSourceTimer?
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
        // IMPORTANT: URLRequest.timeoutInterval overrides URLSessionConfiguration.timeoutIntervalForRequest
        // on iOS. Never pass the 15s connectTimeout here, otherwise idle SSE streams get killed every
        // 15s before the 20s server heartbeat arrives. Use a dedicated pre-response connect timer instead.
        let idleTimeout = max(connectTimeout, Self.idleReadTimeoutSeconds)
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: idleTimeout)
        request.httpMethod = "GET"
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        request.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
        for (k, v) in headers {
            // RFC 9113 §8.2.2 forbids hop-by-hop "Connection" headers on HTTP/2 requests.
            if k.lowercased() == "connection" {
                continue
            }
            request.setValue(v, forHTTPHeaderField: k)
        }

        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = idleTimeout
        config.timeoutIntervalForResource = resourceTimeout
        config.requestCachePolicy = .reloadIgnoringLocalCacheData

        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 1
        let urlSession = URLSession(configuration: config, delegate: self, delegateQueue: queue)
        let dataTask = urlSession.dataTask(with: request)

        let timer = DispatchSource.makeTimerSource(queue: DispatchQueue.global(qos: .utility))
        timer.schedule(deadline: .now() + max(1.0, connectTimeout))
        timer.setEventHandler { [weak self] in
            guard let self = self else { return }
            self.lock.lock()
            let shouldTimeout = !self.closed && !self.responseReceived
            self.lock.unlock()
            if shouldTimeout {
                self.emitError("SSE connect timeout", status: nil)
            }
        }

        lock.lock()
        if closed {
            lock.unlock()
            timer.cancel()
            urlSession.invalidateAndCancel()
            return
        }
        self.session = urlSession
        self.task = dataTask
        self.connectTimer = timer
        lock.unlock()

        timer.resume()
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
        let currentTimer = connectTimer
        task = nil
        session = nil
        connectTimer = nil
        lock.unlock()

        currentTimer?.cancel()
        currentTask?.cancel()
        currentSession?.invalidateAndCancel()
    }

    func urlSession(
        _ session: URLSession,
        dataTask: URLSessionDataTask,
        didReceive response: URLResponse,
        completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
    ) {
        lock.lock()
        responseReceived = true
        let currentTimer = connectTimer
        connectTimer = nil
        let isAlreadyClosed = closed
        lock.unlock()
        currentTimer?.cancel()

        guard !isAlreadyClosed else {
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
            // Forward SSE comment keep-alive frames (e.g. ": ping", ": relay-connected") as
            // heartbeat events so JS SseManager resets its liveness watchdog.
            if !isClosed {
                let comment = String(line.dropFirst()).trimmingCharacters(in: .whitespaces)
                onEvent(id, "heartbeat", comment)
            }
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
        let currentTimer = connectTimer
        session = nil
        task = nil
        connectTimer = nil
        lock.unlock()

        currentTimer?.cancel()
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

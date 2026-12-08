//
//  LocalSpeechRecognizer.swift
//  Tomato Remote
//
//  On-device open-source speech recognition powered by sherpa-onnx
//  (SenseVoiceSmall INT8). Models are downloaded on demand with SHA-256
//  verification from Hugging Face / hf-mirror so the app bundle stays small,
//  and inference runs off the main actor on the phone's CPU.
//

import CryptoKit
import Foundation
import SherpaOnnx

/// On-device SenseVoiceSmall INT8 recognizer and model manager.
///
/// Downloads verified assets (`model.int8.onnx` ~228 MB, `tokens.txt` ~316 KB)
/// into `Application Support/TomatoRemote/speech-models/sensevoice-int8/` and
/// exposes a single `transcribe(wav:)` entry point that decodes 16 kHz mono
/// PCM16 WAV bytes into normalized text.
@MainActor
final class LocalSpeechRecognizer: ObservableObject {
    static let shared = LocalSpeechRecognizer()

    /// Pinned SenseVoiceSmall INT8 assets (identical revision and hashes to the
    /// Host's `@tomato/experimental-speech-to-text-sensevoice` runtime lock).
    struct Asset: Sendable, Equatable {
        let name: String
        let path: String
        let bytes: Int64
        let sha256: String
    }

    enum State: Equatable {
        case notDownloaded
        case downloading(progress: Double, resource: String)
        case verifying(resource: String)
        case ready
        case failed(String)

        var isReady: Bool {
            if case .ready = self {
                return true
            }
            return false
        }

        var isBusy: Bool {
            switch self {
            case .downloading, .verifying: true
            default: false
            }
        }
    }

    /// Origins tried in order; `hf-mirror.com` goes first for China mainland
    /// phones with direct fallback to `huggingface.co`.
    static let origins: [String] = [
        "https://hf-mirror.com",
        "https://huggingface.co",
    ]

    static let modelAsset = Asset(
        name: "model.int8.onnx",
        path: "/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/2365baeacb507f821a0c8120fcee3d484dba7a07/model.int8.onnx",
        bytes: 239_233_841,
        sha256: "c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51"
    )

    static let tokensAsset = Asset(
        name: "tokens.txt",
        path: "/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/2365baeacb507f821a0c8120fcee3d484dba7a07/tokens.txt",
        bytes: 315_894,
        sha256: "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc"
    )

    static let allAssets: [Asset] = [tokensAsset, modelAsset]
    static let totalBytes: Int64 = allAssets.reduce(0) { $0 + $1.bytes }

    @Published private(set) var state: State = .notDownloaded
    /// Whether on-device sherpa-onnx refinement is enabled when ready.
    @Published var enabled: Bool {
        didSet {
            UserDefaults.standard.set(enabled, forKey: Self.enabledKey)
        }
    }

    private static let enabledKey = "speech.local.sherpaOnnx.enabled"
    private var downloadTask: Task<Void, Never>?
    private let worker = LocalSpeechEngine()

    private init() {
        if UserDefaults.standard.object(forKey: Self.enabledKey) == nil {
            enabled = true
        } else {
            enabled = UserDefaults.standard.bool(forKey: Self.enabledKey)
        }
        refreshAvailability()
    }

    /// Directory holding the verified ONNX model files on disk.
    static var modelDirectory: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSTemporaryDirectory())
        return base.appendingPathComponent("TomatoRemote/speech-models/sensevoice-int8", isDirectory: true)
    }

    /// Whether all required files exist on disk with expected sizes.
    var isModelInstalled: Bool {
        let dir = Self.modelDirectory
        return Self.allAssets.allSatisfy { asset in
            let url = dir.appendingPathComponent(asset.name)
            guard let attrs = try? FileManager.default.attributesOfItem(atPath: url.path),
                  let size = attrs[.size] as? NSNumber
            else { return false }
            return size.int64Value == asset.bytes
        }
    }

    /// Whether on-device recognition should run for a recording right now.
    var isAvailableForUse: Bool {
        enabled && state.isReady && isModelInstalled
    }

    /// Re-check disk presence without blocking the main thread on SHA-256.
    func refreshAvailability() {
        guard !state.isBusy else { return }
        state = isModelInstalled ? .ready : .notDownloaded
    }

    /// Start downloading missing or invalid model assets from verified origins.
    func prepareModel() {
        guard !state.isBusy else { return }
        if isModelInstalled {
            state = .ready
            return
        }
        downloadTask?.cancel()
        state = .downloading(progress: 0, resource: Self.tokensAsset.name)
        let dir = Self.modelDirectory
        downloadTask = Task { [weak self] in
            guard let self else { return }
            do {
                try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                var completedBefore: Int64 = 0
                for asset in Self.allAssets {
                    try Task.checkCancellation()
                    let destination = dir.appendingPathComponent(asset.name)
                    if Self.fileMatchesSize(destination, bytes: asset.bytes) {
                        state = .verifying(resource: asset.name)
                        if try await Self.verifySHA256(url: destination, expected: asset.sha256) {
                            completedBefore += asset.bytes
                            state = .downloading(
                                progress: Double(completedBefore) / Double(Self.totalBytes),
                                resource: asset.name
                            )
                            continue
                        }
                        try? FileManager.default.removeItem(at: destination)
                    }
                    try await download(asset: asset, to: destination, baseCompleted: completedBefore)
                    completedBefore += asset.bytes
                }
                state = .ready
                AppLog.info(.app, "端侧语音模型已就绪", detail: "SenseVoiceSmall INT8")
            } catch is CancellationError {
                state = isModelInstalled ? .ready : .notDownloaded
            } catch {
                AppLog.warning(.app, "端侧语音模型下载失败", detail: describe(error))
                state = .failed(describe(error))
            }
        }
    }

    /// Cancel an in-flight download.
    func cancelDownload() {
        downloadTask?.cancel()
        downloadTask = nil
        if !isModelInstalled {
            state = .notDownloaded
        }
    }

    /// Remove cached model files and unload the native recognizer to free memory.
    func removeModel() {
        downloadTask?.cancel()
        downloadTask = nil
        Task { await worker.unload() }
        try? FileManager.default.removeItem(at: Self.modelDirectory)
        state = .notDownloaded
        AppLog.info(.app, "已移除端侧语音模型")
    }

    /// Transcribe a canonical 16 kHz mono PCM16 WAV off the main actor.
    /// - Parameter wav: WAV bytes produced by `SpeechRecording.wav()`.
    /// - Returns: normalized recognized text, or nil if unavailable or empty.
    func transcribe(wav: Data) async -> String? {
        guard isAvailableForUse, let samples = Self.decodePCM16WAV(wav), !samples.isEmpty else { return nil }
        let modelPath = Self.modelDirectory.appendingPathComponent(Self.modelAsset.name).path
        let tokensPath = Self.modelDirectory.appendingPathComponent(Self.tokensAsset.name).path
        let started = CFAbsoluteTimeGetCurrent()
        let raw = await worker.recognize(
            samples: samples,
            sampleRate: 16000,
            modelPath: modelPath,
            tokensPath: tokensPath
        )
        let elapsedMs = Int(((CFAbsoluteTimeGetCurrent() - started) * 1000).rounded())
        guard let raw else { return nil }
        let cleaned = VoiceTranscription.normalized(Self.stripSenseVoiceTags(raw))
        guard !cleaned.isEmpty else { return nil }
        AppLog.info(
            .ui,
            "端侧 SenseVoice 识别完成",
            detail: "\(String(format: "%.1f", Double(samples.count) / 16000))s 音频 · \(elapsedMs) ms"
        )
        return cleaned
    }

    #if DEBUG
        /// Recognize one WAV and log the result, for a launch-time self-check
        /// that the native model loads and decodes on this device.
        /// - Parameter wav: canonical 16 kHz mono PCM16 WAV bytes.
        func runSelfTest(wav: Data) async {
            let started = CFAbsoluteTimeGetCurrent()
            let text = await transcribe(wav: wav)
            let elapsed = Int(((CFAbsoluteTimeGetCurrent() - started) * 1000).rounded())
            AppLog.info(
                .app,
                "端侧语音自检",
                detail: "可用 \(isAvailableForUse) · \(elapsed) ms · 结果「\(text ?? "（空）")」"
            )
        }
    #endif

    // MARK: - WAV decoding & post-processing

    /// Decode a canonical 16 kHz mono PCM16 WAV into `[-1, 1]` float samples.
    /// - Parameter wav: complete WAV bytes (44-byte header + little-endian Int16 PCM).
    /// - Returns: normalized float samples, or nil when header is invalid.
    nonisolated static func decodePCM16WAV(_ wav: Data) -> [Float]? {
        guard wav.count > 44 else { return nil }
        // Locate the "data" subchunk so standard 44-byte and extended headers both work.
        guard String(data: wav.subdata(in: 0 ..< 4), encoding: .ascii) == "RIFF",
              String(data: wav.subdata(in: 8 ..< 12), encoding: .ascii) == "WAVE"
        else { return nil }
        var offset = 12
        var dataStart: Int?
        var dataSize = 0
        while offset + 8 <= wav.count {
            let chunkId = String(data: wav.subdata(in: offset ..< offset + 4), encoding: .ascii)
            let size = wav.withUnsafeBytes { raw -> UInt32 in
                raw.loadUnaligned(fromByteOffset: offset + 4, as: UInt32.self).littleEndian
            }
            let payloadStart = offset + 8
            if chunkId == "data" {
                dataStart = payloadStart
                dataSize = min(Int(size), wav.count - payloadStart)
                break
            }
            let next = payloadStart + Int(size) + (Int(size) % 2)
            guard next > offset else { break }
            offset = next
        }
        guard let start = dataStart, dataSize >= 2 else { return nil }
        let count = dataSize / 2
        var samples = [Float](repeating: 0, count: count)
        wav.withUnsafeBytes { raw in
            for i in 0 ..< count {
                let sample = raw.loadUnaligned(fromByteOffset: start + i * 2, as: Int16.self).littleEndian
                samples[i] = Float(sample) / 32768.0
            }
        }
        return samples
    }

    /// Strip SenseVoice metadata tags (`<|zh|>`, `<|NEUTRAL|>`, `<|Speech|>`, `<|withitn|>`, etc.).
    /// - Parameter raw: raw text emitted by SenseVoice.
    /// - Returns: spoken transcript without leading/inline control tokens.
    nonisolated static func stripSenseVoiceTags(_ raw: String) -> String {
        raw.replacingOccurrences(of: "<\\|[^|]+\\|>", with: "", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    // MARK: - Asset download & SHA-256 verification

    /// Origins answering a bounded HEAD probe, the mirror first; an origin that
    /// does not answer within the probe window is skipped rather than left to
    /// burn a full connection timeout on a 229 MB body.
    private static func reachableOrigins(for asset: Asset) async -> [String] {
        await withTaskGroup(of: (String, Bool).self) { group in
            for origin in origins {
                group.addTask {
                    guard let url = URL(string: origin + asset.path) else { return (origin, false) }
                    var request = URLRequest(url: url)
                    request.httpMethod = "HEAD"
                    request.timeoutInterval = 8
                    let config = URLSessionConfiguration.ephemeral
                    config.timeoutIntervalForRequest = 8
                    config.timeoutIntervalForResource = 12
                    let session = URLSession(configuration: config)
                    defer { session.invalidateAndCancel() }
                    do {
                        let (_, response) = try await session.data(for: request)
                        let code = (response as? HTTPURLResponse)?.statusCode ?? -1
                        return (origin, (200 ..< 400).contains(code))
                    } catch {
                        return (origin, false)
                    }
                }
            }
            var answers: [String: Bool] = [:]
            for await (origin, ok) in group {
                answers[origin] = ok
            }
            let reachable = origins.filter { answers[$0] == true }
            return reachable.isEmpty ? origins : reachable
        }
    }

    /// Download one asset, trying each reachable origin and resuming a partial
    /// transfer instead of starting the 229 MB body again.
    private func download(asset: Asset, to destination: URL, baseCompleted: Int64) async throws {
        let candidates = await Self.reachableOrigins(for: asset)
        var lastError: Error?
        for origin in candidates {
            guard let url = URL(string: origin + asset.path) else { continue }
            do {
                try await downloadResumable(from: url, asset: asset, to: destination, baseCompleted: baseCompleted)
                return
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                lastError = error
                AppLog.warning(.network, "语音模型源下载失败，切换备用源", detail: "\(origin) · \(describe(error))")
            }
        }
        throw lastError ?? HubError.transport("所有模型下载源均不可用")
    }

    /// One origin's transfer, resumed across transient failures.
    ///
    /// A phone link that drops mid-body would otherwise restart at zero; the
    /// resume data keeps the bytes already received, and three attempts cover
    /// the ordinary cellular hiccup.
    private func downloadResumable(
        from url: URL, asset: Asset, to destination: URL, baseCompleted: Int64
    ) async throws {
        let resumeFile = Self.resumeDataURL(for: asset)
        var resumeData = try? Data(contentsOf: resumeFile)
        var attempt = 0
        while true {
            attempt += 1
            try Task.checkCancellation()
            let downloader = ModelDownloader { [weak self] received in
                Task { @MainActor in
                    guard let self else { return }
                    let progress = min(0.99, Double(baseCompleted + received) / Double(Self.totalBytes))
                    self.state = .downloading(progress: progress, resource: asset.name)
                }
            }
            do {
                let file = try await downloader.run(url: url, resumeData: resumeData)
                state = .verifying(resource: asset.name)
                try Task.checkCancellation()

                let size = (try? FileManager.default.attributesOfItem(atPath: file.path))?[.size] as? NSNumber
                guard size?.int64Value == asset.bytes else {
                    try? FileManager.default.removeItem(at: file)
                    throw HubError.transport("\(asset.name) 大小不符（\(size?.int64Value ?? 0) / \(asset.bytes)）")
                }
                guard try await Self.verifySHA256(url: file, expected: asset.sha256) else {
                    try? FileManager.default.removeItem(at: file)
                    throw HubError.transport("\(asset.name) 校验失败，请重试")
                }
                if FileManager.default.fileExists(atPath: destination.path) {
                    try FileManager.default.removeItem(at: destination)
                }
                try FileManager.default.moveItem(at: file, to: destination)
                try? FileManager.default.removeItem(at: resumeFile)
                return
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                let pending = downloader.resumeData(from: error)
                if let pending {
                    try? pending.write(to: resumeFile)
                    resumeData = pending
                }
                guard attempt < 3, pending != nil || attempt < 2 else { throw error }
                AppLog.warning(.network, "语音模型下载中断，续传重试", detail: "\(asset.name) · 第 \(attempt) 次")
                try await Task.sleep(nanoseconds: 800_000_000)
            }
        }
    }

    /// Where a partial transfer's resume token is kept between attempts.
    /// - Parameter asset: file being downloaded.
    /// - Returns: the token's address in the model directory.
    private static func resumeDataURL(for asset: Asset) -> URL {
        modelDirectory.appendingPathComponent("\(asset.name).resume")
    }

    private static func fileMatchesSize(_ url: URL, bytes: Int64) -> Bool {
        guard let attrs = try? FileManager.default.attributesOfItem(atPath: url.path),
              let size = attrs[.size] as? NSNumber
        else { return false }
        return size.int64Value == bytes
    }

    private static func verifySHA256(url: URL, expected: String) async throws -> Bool {
        try await Task.detached(priority: .utility) {
            let handle = try FileHandle(forReadingFrom: url)
            defer { try? handle.close() }
            var hasher = SHA256()
            while true {
                try Task.checkCancellation()
                let chunk = try handle.read(upToCount: 256 * 1024) ?? Data()
                if chunk.isEmpty {
                    break
                }
                hasher.update(data: chunk)
            }
            let hex = hasher.finalize().map { String(format: "%02x", $0) }.joined()
            return hex == expected
        }.value
    }
}

/// Streams one model file to disk through `URLSessionDownloadTask`.
///
/// The task reports bytes as they arrive and keeps the finished body in a
/// temporary file the caller moves, so a 229 MB model never sits in memory and
/// the transfer can resume from whatever a dropped link already received.
private final class ModelDownloader: NSObject, URLSessionDownloadDelegate, @unchecked Sendable {
    private let onProgress: @Sendable (Int64) -> Void
    private let lock = NSLock()
    private var continuation: CheckedContinuation<URL, Error>?
    private var session: URLSession?
    private var task: URLSessionDownloadTask?
    private var lastPublished: CFAbsoluteTime = 0

    /// @param onProgress - bytes received since this attempt began.
    init(onProgress: @escaping @Sendable (Int64) -> Void) {
        self.onProgress = onProgress
        super.init()
    }

    /// Run one transfer.
    /// - Parameters:
    ///   - url: asset address on the chosen origin.
    ///   - resumeData: bytes already received, or nil to start over.
    /// - Returns: the downloaded file, moved out of the session's temporary area.
    func run(url: URL, resumeData: Data?) async throws -> URL {
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                lock.lock()
                self.continuation = continuation
                let config = URLSessionConfiguration.default
                // Idle timeout between packets, generous for a throttled tunnel;
                // the resource timeout bounds the whole 229 MB body.
                config.timeoutIntervalForRequest = 60
                config.timeoutIntervalForResource = 3600
                config.waitsForConnectivity = true
                let session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
                self.session = session
                let task = if let resumeData {
                    session.downloadTask(withResumeData: resumeData)
                } else {
                    session.downloadTask(with: url)
                }
                self.task = task
                lock.unlock()
                task.resume()
            }
        } onCancel: {
            self.cancel()
        }
    }

    /// Stop the transfer; the caller treats this as a cancellation, not a failure.
    func cancel() {
        lock.lock()
        let task = task
        lock.unlock()
        task?.cancel()
    }

    /// Whatever a failed transfer can continue from.
    /// - Parameter error: the failure the task reported.
    /// - Returns: resume data when the system kept one.
    func resumeData(from error: Error) -> Data? {
        (error as NSError).userInfo[NSURLSessionDownloadTaskResumeData] as? Data
    }

    func urlSession(
        _ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64,
        totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64
    ) {
        let now = CFAbsoluteTimeGetCurrent()
        guard now - lastPublished >= 0.2 else { return }
        lastPublished = now
        onProgress(totalBytesWritten)
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        // The system deletes this file when the delegate returns; keep a copy the
        // caller owns before that happens.
        let kept = FileManager.default.temporaryDirectory
            .appendingPathComponent("speech-\(UUID().uuidString).download")
        if let http = downloadTask.response as? HTTPURLResponse, !(200 ..< 300).contains(http.statusCode) {
            finish(.failure(HubError.transport("下载失败（HTTP \(http.statusCode)）")))
            return
        }
        do {
            try FileManager.default.moveItem(at: location, to: kept)
        } catch {
            finish(.failure(error))
            return
        }
        finish(.success(kept))
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let error else { return }
        finish(.failure(error))
    }

    /// Resume the waiting caller once, whichever delegate callback lands first.
    /// - Parameter result: the transfer's outcome.
    private func finish(_ result: Result<URL, Error>) {
        lock.lock()
        let continuation = continuation
        self.continuation = nil
        let session = session
        self.session = nil
        lock.unlock()
        guard let continuation else { return }
        session?.invalidateAndCancel()
        continuation.resume(with: result)
    }
}

/// Owns the native `SherpaOnnxOfflineRecognizer` on a serial background actor
/// so model loading and inference never block the main thread.
private actor LocalSpeechEngine {
    private var recognizer: SherpaOnnxOfflineRecognizer?
    private var loadedModelPath: String?

    func recognize(samples: [Float], sampleRate: Int, modelPath: String, tokensPath: String) -> String? {
        guard ensureLoaded(modelPath: modelPath, tokensPath: tokensPath), let recognizer else {
            return nil
        }
        let result = recognizer.decode(samples: samples, sampleRate: sampleRate)
        return result.text
    }

    func unload() {
        recognizer = nil
        loadedModelPath = nil
    }

    private func ensureLoaded(modelPath: String, tokensPath: String) -> Bool {
        if recognizer != nil, loadedModelPath == modelPath {
            return true
        }
        guard FileManager.default.fileExists(atPath: modelPath),
              FileManager.default.fileExists(atPath: tokensPath)
        else {
            return false
        }
        let threads = max(2, min(4, ProcessInfo.processInfo.activeProcessorCount / 2))
        let senseVoice = sherpaOnnxOfflineSenseVoiceModelConfig(
            model: modelPath,
            language: "auto",
            useInverseTextNormalization: true
        )
        let modelConfig = sherpaOnnxOfflineModelConfig(
            tokens: tokensPath,
            numThreads: threads,
            provider: "cpu",
            debug: 0,
            senseVoice: senseVoice
        )
        let featConfig = sherpaOnnxFeatureConfig(sampleRate: 16000, featureDim: 80)
        var config = sherpaOnnxOfflineRecognizerConfig(
            featConfig: featConfig,
            modelConfig: modelConfig,
            decodingMethod: "greedy_search"
        )
        recognizer = SherpaOnnxOfflineRecognizer(config: &config)
        loadedModelPath = modelPath
        return true
    }
}

// Live-mode microphone capture and speech playback with Apple VoiceProcessingIO hardware AEC.
import AVFoundation
import Foundation

/// Normalized PCM16 mono audio chunk delivered in memory to the live orchestrator.
struct LiveAudioChunk: Sendable {
    let sequence: UInt64
    let sampleRate: Int
    let pcm16Data: Data
    let rmsLevel: Double
}

/// Pure PCM16 utilities shared between audio capture/playback and unit tests.
enum LiveAudioCodec {
    /// Compute normalized root-mean-square amplitude in 0...1 over little-endian Int16 PCM bytes.
    static func rmsPCM16(_ data: Data) -> Double {
        let sampleCount = data.count / MemoryLayout<Int16>.size
        guard sampleCount > 0 else { return 0 }
        var sumSquares = 0.0
        data.withUnsafeBytes { raw in
            let samples = raw.bindMemory(to: Int16.self)
            for index in 0..<sampleCount {
                let normalized = Double(Int16(littleEndian: samples[index])) / 32768.0
                sumSquares += normalized * normalized
            }
        }
        return min(1.0, sqrt(sumSquares / Double(sampleCount)))
    }

    /// Convert Float32 mono samples into little-endian signed 16-bit PCM bytes.
    static func float32ToPCM16(_ samples: UnsafePointer<Float>, count: Int) -> Data {
        guard count > 0 else { return Data() }
        var out = Data(capacity: count * MemoryLayout<Int16>.size)
        for index in 0..<count {
            let clamped = max(-1.0 as Float, min(1.0 as Float, samples[index]))
            var value = Int16((clamped * 32767.0).rounded()).littleEndian
            withUnsafeBytes(of: &value) { out.append(contentsOf: $0) }
        }
        return out
    }

    /// Convert little-endian Int16 PCM bytes into an AVAudioPCMBuffer for playback.
    static func pcm16ToFloatBuffer(_ data: Data, sampleRate: Double) -> AVAudioPCMBuffer? {
        let frameCount = AVAudioFrameCount(data.count / MemoryLayout<Int16>.size)
        guard frameCount > 0,
              let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: sampleRate, channels: 1, interleaved: false),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frameCount),
              let channel = buffer.floatChannelData?[0] else { return nil }
        buffer.frameLength = frameCount
        data.withUnsafeBytes { raw in
            let samples = raw.bindMemory(to: Int16.self)
            for index in 0..<Int(frameCount) {
                channel[index] = Float(Int16(littleEndian: samples[index])) / 32768.0
            }
        }
        return buffer
    }
}

/// Manages one full-duplex `AVAudioEngine` with hardware echo cancellation for CUA Live.
final class LiveAudioEngine: @unchecked Sendable {
    private let lock = NSLock()
    private var engine: AVAudioEngine?
    private var player: AVAudioPlayerNode?
    private var muted = false
    private var sequence: UInt64 = 0
    private var targetSampleRate: Double = 16000
    private var playbackSampleRate: Double = 24000
    private var voiceProcessingEnabled = false

    var isRunning: Bool { lock.withLock { engine?.isRunning == true } }
    var isMuted: Bool { lock.withLock { muted } }
    var hasVoiceProcessing: Bool { lock.withLock { voiceProcessingEnabled } }

    /// Check macOS microphone TCC authorization without triggering a blocking UI prompt.
    static func authorizationGranted() -> Bool {
        AVCaptureDevice.authorizationStatus(for: .audio) == .authorized
    }

    /// Request macOS microphone permission asynchronously when not yet decided.
    static func requestAuthorization() async -> Bool {
        let status = AVCaptureDevice.authorizationStatus(for: .audio)
        if status == .authorized { return true }
        if status == .denied || status == .restricted { return false }
        return await withCheckedContinuation { continuation in
            AVCaptureDevice.requestAccess(for: .audio) { granted in
                continuation.resume(returning: granted)
            }
        }
    }

    /// Start full-duplex capture (16 kHz mono PCM16) and playback (24 kHz mono) with hardware AEC.
    func start(
        inputSampleRate: Int = 16000,
        outputSampleRate: Int = 24000,
        onChunk: @escaping @Sendable (LiveAudioChunk) -> Void
    ) throws -> Bool {
        guard Self.authorizationGranted() else {
            throw NativeFailure(code: "PERMISSION_DENIED", message: "Microphone permission is required for CUA Live voice mode")
        }
        stop()

        let audioEngine = AVAudioEngine()
        let inputNode = audioEngine.inputNode
        var aecEnabled = false
        do {
            try inputNode.setVoiceProcessingEnabled(true)
            aecEnabled = true
        } catch {
            // Virtual audio devices in headless/CI machines may decline VoiceProcessingIO; keep capturing cleanly.
            aecEnabled = false
        }

        let playerNode = AVAudioPlayerNode()
        audioEngine.attach(playerNode)
        let playRate = Double(max(8000, min(48000, outputSampleRate)))
        guard let playFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: playRate, channels: 1, interleaved: false) else {
            throw NativeFailure(code: "NATIVE_ERROR", message: "Could not initialize playback audio format")
        }
        audioEngine.connect(playerNode, to: audioEngine.mainMixerNode, format: playFormat)

        let captureRate = Double(max(8000, min(48000, inputSampleRate)))
        guard let desiredFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: captureRate, channels: 1, interleaved: false) else {
            throw NativeFailure(code: "NATIVE_ERROR", message: "Could not initialize capture audio format")
        }
        let hwFormat = inputNode.outputFormat(forBus: 0)
        guard hwFormat.channelCount > 0, hwFormat.sampleRate > 0 else {
            throw NativeFailure(code: "AUDIO_UNAVAILABLE", message: "No active microphone input device is available")
        }
        let converter = AVAudioConverter(from: hwFormat, to: desiredFormat)

        inputNode.installTap(onBus: 0, bufferSize: 1024, format: hwFormat) { [weak self] buffer, _ in
            guard let self else { return }
            let isMutedNow = self.lock.withLock { self.muted }
            if isMutedNow { return }
            let pcmData: Data
            if let converter, hwFormat.sampleRate != desiredFormat.sampleRate || hwFormat.channelCount != desiredFormat.channelCount {
                let ratio = desiredFormat.sampleRate / hwFormat.sampleRate
                let capacity = AVAudioFrameCount(max(1, Int(ceil(Double(buffer.frameLength) * ratio))))
                guard let converted = AVAudioPCMBuffer(pcmFormat: desiredFormat, frameCapacity: capacity) else { return }
                var error: NSError?
                var provided = false
                converter.convert(to: converted, error: &error) { _, outStatus in
                    if provided {
                        outStatus.pointee = .noDataNow
                        return nil
                    }
                    provided = true
                    outStatus.pointee = .haveData
                    return buffer
                }
                guard error == nil, let channel = converted.floatChannelData?[0], converted.frameLength > 0 else { return }
                pcmData = LiveAudioCodec.float32ToPCM16(channel, count: Int(converted.frameLength))
            } else {
                guard let channel = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return }
                pcmData = LiveAudioCodec.float32ToPCM16(channel, count: Int(buffer.frameLength))
            }
            let rms = LiveAudioCodec.rmsPCM16(pcmData)
            let seq = self.lock.withLock { () -> UInt64 in
                self.sequence &+= 1
                return self.sequence
            }
            onChunk(LiveAudioChunk(sequence: seq, sampleRate: Int(captureRate), pcm16Data: pcmData, rmsLevel: rms))
        }

        audioEngine.prepare()
        try audioEngine.start()
        playerNode.play()

        lock.withLock {
            engine = audioEngine
            player = playerNode
            targetSampleRate = captureRate
            playbackSampleRate = playRate
            voiceProcessingEnabled = aecEnabled
            muted = false
        }
        return aecEnabled
    }

    func setMuted(_ value: Bool) {
        lock.withLock { muted = value }
    }

    /// Schedule one decoded PCM16 chunk for low-latency speaker playback.
    func enqueuePlayback(pcm16Data: Data, sampleRate: Int?) {
        let (node, defaultRate) = lock.withLock { (player, playbackSampleRate) }
        guard let node else { return }
        let rate = sampleRate.map(Double.init) ?? defaultRate
        guard let buffer = LiveAudioCodec.pcm16ToFloatBuffer(pcm16Data, sampleRate: rate) else { return }
        node.scheduleBuffer(buffer)
        if !node.isPlaying { node.play() }
    }

    /// Immediately cut assistant speech playback on user barge-in or preemption.
    func interruptPlayback() {
        let node = lock.withLock { player }
        guard let node else { return }
        node.stop()
        node.play()
    }

    func stop() {
        let (runningEngine, runningPlayer) = lock.withLock { () -> (AVAudioEngine?, AVAudioPlayerNode?) in
            let e = engine
            let p = player
            engine = nil
            player = nil
            voiceProcessingEnabled = false
            return (e, p)
        }
        runningPlayer?.stop()
        runningEngine?.inputNode.removeTap(onBus: 0)
        runningEngine?.stop()
    }
}

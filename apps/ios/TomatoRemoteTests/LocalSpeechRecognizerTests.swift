//
//  LocalSpeechRecognizerTests.swift
//  TomatoRemoteTests
//
//  Covers PCM16 WAV decoding and SenseVoice control-tag cleanup for the
//  on-device sherpa-onnx speech recognizer.
//

@testable import TomatoRemote
import XCTest

final class LocalSpeechRecognizerTests: XCTestCase {
    private func makeWAV(samples: [Int16]) -> Data {
        var pcm = Data(capacity: samples.count * 2)
        for sample in samples {
            var le = sample.littleEndian
            withUnsafeBytes(of: &le) { pcm.append(contentsOf: $0) }
        }
        var data = Data()
        func appendU32(_ v: UInt32) {
            var le = v.littleEndian
            withUnsafeBytes(of: &le) { data.append(contentsOf: $0) }
        }
        func appendU16(_ v: UInt16) {
            var le = v.littleEndian
            withUnsafeBytes(of: &le) { data.append(contentsOf: $0) }
        }
        data.append(contentsOf: Array("RIFF".utf8))
        appendU32(UInt32(36 + pcm.count))
        data.append(contentsOf: Array("WAVE".utf8))
        data.append(contentsOf: Array("fmt ".utf8))
        appendU32(16)
        appendU16(1)
        appendU16(1)
        appendU32(16000)
        appendU32(32000)
        appendU16(2)
        appendU16(16)
        data.append(contentsOf: Array("data".utf8))
        appendU32(UInt32(pcm.count))
        data.append(pcm)
        return data
    }

    func testDecodePCM16WAVNormalizesSamples() throws {
        let wav = makeWAV(samples: [0, 16384, -32768, 32767])
        let samples = try XCTUnwrap(LocalSpeechRecognizer.decodePCM16WAV(wav))
        XCTAssertEqual(samples.count, 4)
        XCTAssertEqual(samples[0], 0.0, accuracy: 0.0001)
        XCTAssertEqual(samples[1], 0.5, accuracy: 0.0001)
        XCTAssertEqual(samples[2], -1.0, accuracy: 0.0001)
        XCTAssertEqual(samples[3], Float(32767) / 32768.0, accuracy: 0.0001)
    }

    func testDecodePCM16WAVRejectsInvalidHeader() {
        XCTAssertNil(LocalSpeechRecognizer.decodePCM16WAV(Data("not a wav".utf8)))
        XCTAssertNil(LocalSpeechRecognizer.decodePCM16WAV(Data(repeating: 0, count: 44)))
    }

    func testStripSenseVoiceTagsRemovesLanguageAndEventTokens() {
        let raw = "<|zh|><|NEUTRAL|><|Speech|><|withitn|>帮我检查一下 MCP Gateway 的配置。"
        XCTAssertEqual(
            LocalSpeechRecognizer.stripSenseVoiceTags(raw),
            "帮我检查一下 MCP Gateway 的配置。"
        )
    }

    func testAssetManifestHasExpectedPinnedFiles() {
        XCTAssertEqual(LocalSpeechRecognizer.allAssets.map(\.name), ["tokens.txt", "model.int8.onnx"])
        XCTAssertEqual(LocalSpeechRecognizer.origins.first, "https://hf-mirror.com")
        XCTAssertGreaterThan(LocalSpeechRecognizer.totalBytes, 200_000_000)
    }
}

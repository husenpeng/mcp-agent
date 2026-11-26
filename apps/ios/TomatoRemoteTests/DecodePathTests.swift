//
//  DecodePathTests.swift
//  TomatoRemoteTests
//
//  One answer body is parsed once. The generic path decodes straight into the
//  caller's type and reproduces the old empty-answer rule; verbs that read raw
//  JSON still see exactly the tree the Host sent.
//

@testable import TomatoRemote
import XCTest

final class DecodePathTests: XCTestCase {
    private func response(_ json: String) -> Data {
        Data(json.utf8)
    }

    /// The answer decodes into the caller's own type, not a JSON tree.
    func testAnswerDecodesIntoCallerType() throws {
        let data = response(#"{"result":{"ok":true,"value":{"items":[{"id":"a"},{"id":"b"}]}}}"#)
        let envelope = try JSONDecoder().decode(SessionEnvelope.self, from: data)
        XCTAssertEqual(envelope.result.value?.items.map(\.id), ["a", "b"])
    }

    /// A raw-JSON verb still receives the tree unchanged.
    func testRawAnswerStaysJSON() throws {
        let data = response(#"{"result":{"ok":true,"value":{"cursor":7,"records":[{"seq":1}]}}}"#)
        let envelope = try JSONDecoder().decode(RawEnvelope.self, from: data)
        XCTAssertEqual(envelope.result.value?["cursor"]?.doubleValue, 7)
        XCTAssertEqual(envelope.result.value?["records"]?.arrayValue?.count, 1)
    }

    /// An empty answer is still named as a version mismatch.
    func testEmptyAnswerHasNoContent() {
        XCTAssertFalse(HubClient.hasContent(JSONValue.null))
        XCTAssertFalse(HubClient.hasContent(JSONValue.object([:])))
        XCTAssertTrue(HubClient.hasContent(JSONValue.object(["items": .array([])])))
        XCTAssertTrue(HubClient.hasContent(SessionItem(id: "a")))
    }

    /// A typed value with fields counts as content whatever its fields are.
    func testTypedAnswerCountsAsContent() {
        XCTAssertTrue(HubClient.hasContent(SessionList(items: [])))
    }

    private struct SessionItem: Decodable {
        let id: String
    }

    private struct SessionList: Decodable {
        let items: [SessionItem]
    }

    private struct SessionResult: Decodable {
        let ok: Bool
        let value: SessionList?
    }

    private struct SessionEnvelope: Decodable {
        let result: SessionResult
    }

    private struct RawResult: Decodable {
        let ok: Bool
        let value: JSONValue?
    }

    private struct RawEnvelope: Decodable {
        let result: RawResult
    }
}

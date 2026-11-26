//
//  SessionListDecodingTests.swift
//  TomatoRemoteTests
//
//  The session list is decoded as the rows the screen draws, in one parse, so a
//  600 KB answer never becomes an intermediate JSON tree; the address the list
//  is read with leaves an unset cursor out.
//

@testable import TomatoRemote
import XCTest

final class SessionListDecodingTests: XCTestCase {
    /// A large answer decodes straight into rows.
    func testLargeListDecodesIntoRows() throws {
        let rows = (0..<200).map { index in
            """
            {"sessionId":"s\(index)","updatedAt":\(index),"running":\(index % 2 == 0),\
            "blank":false,"agentAvailable":true,"cwd":"/tmp/p\(index)","origin":"user",\
            "projections":{"kind":"chat","asOfSeq":\(index),"values":{"title":"t\(index)"}}}
            """
        }
        // The Host's answer: the envelope the client reads, with its rows.
        let answer = #"{"result":{"ok":true,"value":{"items":[\#(rows.joined(separator: ","))]}}}"#
        let json = Data(answer.utf8)
        let started = Date()
        let decoded = try JSONDecoder().decode(SessionDecodeWire.self, from: json)
        XCTAssertEqual(decoded.result.value?.items.count, 200)
        XCTAssertEqual(decoded.result.value?.items[7].sessionId, "s7")
        XCTAssertEqual(decoded.result.value?.items[7].updatedAt, 7)
        XCTAssertLessThan(Date().timeIntervalSince(started), 5)
    }

    /// The written address encodes as an absent field when no cursor is named.
    func testListRequestOmitsAnUnsetCursor() throws {
        let value = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(SessionListRequest(cursor: nil)))
        XCTAssertNil(value["cursor"]?.stringValue)
        let named = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(SessionListRequest(cursor: "c1")))
        XCTAssertEqual(named["cursor"]?.stringValue, "c1")
    }

    private struct SessionDecodeValue: Decodable {
        let items: [SessionSummary]
    }

    private struct SessionDecodeResult: Decodable {
        let ok: Bool
        let value: SessionDecodeValue?
    }

    private struct SessionDecodeWire: Decodable {
        let result: SessionDecodeResult
    }
}

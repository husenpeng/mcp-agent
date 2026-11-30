//
//  StreamSocketTests.swift
//  TomatoRemoteTests
//
//  The mux socket must accept the opening snapshot a Host that delivers every
//  event sends for a long conversation.
//

@testable import TomatoRemote
import XCTest

final class StreamSocketTests: XCTestCase {
    /// The socket's frame limit is the one the stream names, not the system's
    /// one mebibyte, and it covers an opening the page carrier takes in stride.
    func testSocketAcceptsLargeFrames() throws {
        let base = try XCTUnwrap(URL(string: "http://127.0.0.1:9/"))
        let socket = try RemoteSocket(base: base, cookie: "", logAttempt: false)
        defer { socket.close() }
        XCTAssertEqual(socket.maximumMessageSize, RemoteSocket.maximumFrameBytes)
        XCTAssertGreaterThanOrEqual(RemoteSocket.maximumFrameBytes, 8 * 1024 * 1024)
    }
}

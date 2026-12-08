//
//  HostStabilityAndCacheTests.swift
//  TomatoRemoteTests
//
//  Covers the Host connection stability fixes (multi-cookie parsing, network
//  reachability recovery, ChatModel resume during backoff) and real-time
//  transcript caching (collision-free snapshot keys, monotonic memory cache,
//  and live event / older-page cache writebacks).
//

import Network
@testable import TomatoRemote
import XCTest

@MainActor
final class HostStabilityAndCacheTests: XCTestCase {
    private func event(_ json: String) throws -> JSONValue {
        try JSONDecoder().decode(JSONValue.self, from: Data(json.utf8))
    }

    /// Multi-cookie headers (`tomato-auth=…; tomato_session=…`) must split
    /// cleanly into separate cookie pairs rather than mangling the first value.
    func testParseCookiePairsHandlesMultiCookieHeader() {
        let pairs = RemoteSocket.parseCookiePairs("tomato-auth-abc=v1.body.sig; tomato_session=tok123")
        XCTAssertEqual(pairs.count, 2)
        XCTAssertEqual(pairs[0].name, "tomato-auth-abc")
        XCTAssertEqual(pairs[0].value, "v1.body.sig")
        XCTAssertEqual(pairs[1].name, "tomato_session")
        XCTAssertEqual(pairs[1].value, "tok123")

        let single = RemoteSocket.parseCookiePairs("only=a=b=c")
        XCTAssertEqual(single.count, 1)
        XCTAssertEqual(single[0].name, "only")
        XCTAssertEqual(single[0].value, "a=b=c")
    }

    /// Network recovery from offline or switching between Wi-Fi and cellular
    /// bumps `recoveryTick`, while initial baseline and repeated identical
    /// satisfied observations stay quiet.
    func testNetworkReachabilityBumpsOnRecoveryAndInterfaceSwitch() {
        let reachability = NetworkReachability()
        XCTAssertEqual(reachability.recoveryTick, 0)

        // Baseline observation does not fire.
        reachability.handle(satisfied: true, interface: .wifi)
        XCTAssertEqual(reachability.recoveryTick, 0)

        // Same interface stays quiet.
        reachability.handle(satisfied: true, interface: .wifi)
        XCTAssertEqual(reachability.recoveryTick, 0)

        // Drop offline then recover -> bump.
        reachability.handle(satisfied: false, interface: nil)
        XCTAssertEqual(reachability.recoveryTick, 0)
        reachability.handle(satisfied: true, interface: .wifi)
        XCTAssertEqual(reachability.recoveryTick, 1)

        // Interface switch Wi-Fi -> Cellular -> bump.
        reachability.handle(satisfied: true, interface: .cellular)
        XCTAssertEqual(reachability.recoveryTick, 2)
    }

    /// Long Host tunnel URLs share a long prefix; snapshot filenames must hash
    /// the key so two sessions on the same long tunnel never collide.
    func testHostSnapshotFileNameAvoidsLongTunnelCollision() {
        let tunnel = "https://guided-releases-whatever-contacted-extra-long-subdomain.trycloudflare.com"
        let first = HostSnapshots.fileName(for: "transcript-\(tunnel)-session-11111111-aaaa-bbbb-cccc-000000000001")
        let second = HostSnapshots.fileName(for: "transcript-\(tunnel)-session-11111111-aaaa-bbbb-cccc-000000000002")

        XCTAssertNotEqual(first, second, "distinct sessions under a long tunnel URL must not map to the same file")
        XCTAssertTrue(first.hasPrefix("transcript-"))
        XCTAssertTrue(first.hasSuffix(".json"))
    }

    /// The memory preview cache refuses to regress an entry to an older page
    /// (for example a late prefetch landing after live events were cached).
    func testPreviewCacheRefusesOlderOverwrite() throws {
        let cache = SessionPreviewCache()
        let newer = try [
            event(
                #"{"type":"user/message","seq":10,"time":1000,"data":{"role":"user","source":{"kind":"user"},"content":[{"type":"text","text":"new"}]}}"#
            ),
            event(#"{"type":"turn/end","seq":11,"time":2000,"data":{"turn":2,"reason":{"kind":"completed"}}}"#),
        ]
        let older = try [
            event(
                #"{"type":"user/message","seq":4,"time":500,"data":{"role":"user","source":{"kind":"user"},"content":[{"type":"text","text":"old"}]}}"#
            ),
        ]

        cache.store(newer, for: "s1")
        cache.store(older, for: "s1")

        XCTAssertEqual(cache.page(for: "s1")?.last?["seq"]?.doubleValue, 11)
    }

    /// Live messages and turn completions write back to `onTranscriptRead`
    /// immediately rather than waiting for a reconnect snapshot.
    func testLiveEventsWriteBackToTranscriptCacheImmediately() throws {
        let chat = ChatModel(sessionId: "live-cache")
        var snapshots: [[JSONValue]] = []
        chat.onTranscriptRead = { events in
            snapshots.append(events)
        }

        try chat.debugMerge(event(#"{"type":"turn/start","seq":1,"time":1000,"data":{"turn":1}}"#))
        try chat
            .debugMerge(
                event(
                    #"{"type":"user/message","seq":2,"time":1100,"data":{"role":"user","source":{"kind":"user"},"content":[{"type":"text","text":"hi"}]}}"#
                )
            )
        try chat
            .debugMerge(
                event(
                    #"{"type":"assistant/message","seq":3,"time":1200,"data":{"turn":1,"step":1,"message":{"role":"assistant","content":[{"type":"text","text":"hello"}]}}}"#
                )
            )
        try chat.debugMerge(event(#"{"type":"turn/end","seq":4,"time":1300,"data":{"turn":1,"reason":{"kind":"completed"}}}"#))

        XCTAssertFalse(snapshots.isEmpty, "live messages must trigger cache writebacks")
        XCTAssertEqual(snapshots.last?.last?["seq"]?.doubleValue, 4)
        XCTAssertEqual(snapshots.last?.count, 4)
    }

    /// Prepending an older page writes the expanded history back to cache too.
    func testOlderPagePrependWritesBackToTranscriptCache() throws {
        let chat = ChatModel(sessionId: "older-cache")
        var snapshots: [[JSONValue]] = []
        chat.onTranscriptRead = { events in
            snapshots.append(events)
        }

        try chat.debugMerge(event(#"{"type":"turn/start","seq":10,"time":2000,"data":{"turn":2}}"#))
        try chat.debugMerge(event(#"{"type":"turn/end","seq":11,"time":2100,"data":{"turn":2,"reason":{"kind":"completed"}}}"#))
        let countBefore = snapshots.count

        let older = try [
            event(#"{"type":"turn/start","seq":1,"time":1000,"data":{"turn":1}}"#),
            event(#"{"type":"turn/end","seq":2,"time":1100,"data":{"turn":1,"reason":{"kind":"completed"}}}"#),
        ]
        chat.debugPrependOlderPage(older)

        XCTAssertGreaterThan(snapshots.count, countBefore)
        XCTAssertEqual(snapshots.last?.first?["seq"]?.doubleValue, 1)
        XCTAssertEqual(snapshots.last?.last?["seq"]?.doubleValue, 11)
    }
}

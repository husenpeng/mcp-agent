//
//  SessionTranscriptCache.swift
//  Tomato Remote
//
//  The newest page of a conversation, kept on disk.
//
//  The preview cache in memory is gone on a cold launch, so the first open of a
//  conversation after relaunch painted a skeleton and waited for the socket.
//  This keeps the last page the Host returned, per Session and per Host: the
//  screen paints the stored page immediately and then revalidates it against
//  the newest messages.
//
//  A cache is a hint, never authority. A missing, corrupt, or foreign file
//  reads as nil, so it can neither block an open nor present another Host's
//  conversation.
//

import Foundation

/// One stored page of a conversation.
struct SessionTranscriptPage: Codable, Sendable {
    /// Events of the newest page, oldest first — the same list the Host sent.
    let events: [JSONValue]
    /// When this page was written, for pruning and for a "cached" notice.
    let savedAt: Double
}

enum SessionTranscriptCache {
    /// Events kept per conversation on disk. Holds multiple trimmed pages so
    /// scrolled-back history and newly streamed turns survive relaunches while
    /// keeping cold decode fast.
    static let eventsPerSession = 400
    /// Conversations kept on disk. A reader revisits a handful; older files are
    /// dropped first so the folder cannot grow without limit.
    static let sessions = 24

    /// Read the stored page for one Session of one Host.
    /// - Parameters:
    ///   - sessionId: Session the page belongs to.
    ///   - host: base address of the paired Host.
    /// - Returns: the stored page, or nil when nothing usable is on disk.
    static func read(sessionId: String, host: String) -> SessionTranscriptPage? {
        HostSnapshots.read(SessionTranscriptPage.self, key: key(sessionId: sessionId, host: host))
    }

    /// Read the stored page off the calling thread.
    /// - Parameters:
    ///   - sessionId: Session the page belongs to.
    ///   - host: base address of the paired Host.
    /// - Returns: the stored page, or nil when nothing usable is on disk.
    static func readDetached(sessionId: String, host: String) async -> SessionTranscriptPage? {
        await HostSnapshots.readDetached(SessionTranscriptPage.self, key: key(sessionId: sessionId, host: host))
    }

    /// Store the newest part of a conversation.
    ///
    /// Only the tail is kept: a conversation can be thousands of events long,
    /// and the opening screen draws the newest rows anyway.
    /// - Parameters:
    ///   - events: the transcript as the screen holds it, oldest first.
    ///   - sessionId: Session the events belong to.
    ///   - host: base address of the paired Host.
    static func write(_ events: [JSONValue], sessionId: String, host: String) {
        guard !events.isEmpty else { return }
        let tail = RenderProbe.measure("TranscriptCache.tail", detail: "\(events.count) 条事件") {
            Array(events.suffix(eventsPerSession))
        }
        RenderProbe.measure("TranscriptCache.scheduleWrite") {
            HostSnapshots.write(
                SessionTranscriptPage(events: tail, savedAt: Date().timeIntervalSince1970),
                key: key(sessionId: sessionId, host: host)
            )
        }
        RenderProbe.measure("TranscriptCache.prune") {
            HostSnapshots.prune(prefix: prefix, keep: sessions)
        }
    }

    /// Drop every stored conversation; called when pairing is forgotten.
    static func removeAll() {
        HostSnapshots.removeAll()
    }

    /// Key of one conversation on one Host.
    /// - Parameters:
    ///   - sessionId: Session identity.
    ///   - host: base address of the paired Host.
    /// - Returns: the snapshot key.
    private static func key(sessionId: String, host: String) -> String {
        "\(prefix)-\(host)-\(sessionId)"
    }

    /// Prefix every conversation file shares.
    private static let prefix = "transcript"
}

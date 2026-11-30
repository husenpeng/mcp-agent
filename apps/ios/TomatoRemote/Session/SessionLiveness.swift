//
//  SessionLiveness.swift
//  Tomato Remote
//
//  Whether a conversation is still working, from three sources of different age.
//

import Foundation

/// One session's liveness as three sources report it.
///
/// A conversation is only "running" while something says so. The event stream
/// is the fastest source but can drop a frame; the list's reading is durable but
/// older. Saying a finished turn is still running is the worse error, so the
/// reading only sustains a turn while it is recent enough to have seen it end.
struct SessionLiveness {
    /// What the conversation's own turn events last said, when they spoke last.
    let streamed: Bool?
    /// When the stream last announced a turn start or end, in milliseconds. A
    /// turn that started after the reading was taken cannot be closed by it.
    let streamChangedAt: Double?
    /// The newest list reading of this Session, and when it was taken.
    let reading: Bool?
    let readAt: Date?

    /// Slack for clock and request skew between the Host's stamps and the phone.
    private static let skew: TimeInterval = 2

    /// Whether a list reading can close the streamed turn.
    private static func readingSpeaks(for start: Double?, readAt: Date?) -> Bool {
        guard let start, let readAt else { return false }
        let startDate = Date(timeIntervalSince1970: start / 1000)
        return readAt >= startDate.addingTimeInterval(-skew)
    }

    /// Whether a list reading that reports a running turn may reopen a turn
    /// the stream already saw end.
    ///
    /// A reading travels: one taken before the end can land after it, and
    /// adopting it would put a finished turn back — a failed one then reads
    /// as still thinking until a later read corrects it. Only a reading
    /// younger than that end describes a turn that came after.
    /// - Parameters:
    ///   - endedAt: the Host's stamp of the turn end the stream delivered, in milliseconds.
    ///   - readAt: when the list reading landed.
    /// - Returns: true only when the reading is younger than the end by the
    ///   clock slack.
    static func readingReopens(endedAt: Double, readAt: Date) -> Bool {
        readAt >= Date(timeIntervalSince1970: endedAt / 1000).addingTimeInterval(skew)
    }

    /// Whether the Host still holds a turn for this Session.
    ///
    /// The list's reading closes a turn the stream announced only when the read
    /// happened after that announcement; a reading taken before the turn began
    /// knows nothing about it. A stream that has said nothing at all is believed
    /// only while its reading is recent.
    /// - Parameter now: the instant the answer is asked for.
    /// - Returns: true while a current source reports a running turn.
    func running(now: Date) -> Bool {
        if let streamed {
            guard streamed else { return false }
            return !(reading == false && Self.readingSpeaks(for: streamChangedAt, readAt: readAt))
        }
        guard let reading, let readAt else { return false }
        return reading && now.timeIntervalSince(readAt) < Self.readingTrustSeconds
    }

    /// How long a reading stands in for a stream that said nothing at all.
    static let readingTrustSeconds: TimeInterval = 120
}

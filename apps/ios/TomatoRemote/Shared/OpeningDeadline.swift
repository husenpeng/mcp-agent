//
//  OpeningDeadline.swift
//  Tomato Remote
//
//  How long a conversation may stay "loading" before the screen says it failed.
//

import Foundation

/// The wait an opening read gets before the screen stops calling it loading.
///
/// A socket handshake can spend fifteen seconds before its first frame, and the
/// follow loop can spend that again several times; without a deadline the
/// conversation draws its skeleton for minutes and reports nothing. A Session
/// created a moment ago then looks like one that loads forever, so the reader
/// never reaches the composer to send the prompt that would have given it
/// content.
enum OpeningDeadline {
    /// Seconds an opening may stay silent before the reader is told it failed.
    /// Exceeds the single WebSocket handshake timeout (15 s) so a slow tunnel
    /// handshake is not reported failed before it has had a chance to answer.
    static let seconds: TimeInterval = 18

    /// What the reader is told when an opening never arrived.
    static let message = "这个会话的内容没有载入。检查 Host 是否在运行，或点重试重新打开。"

    /// Whether an opening that waited this long should report itself.
    /// - Parameters:
    ///   - waited: seconds spent following this conversation with nothing painted.
    ///   - isLoadingInitial: whether the screen still shows its opening state.
    ///   - rowsEmpty: whether the transcript holds no row yet.
    /// - Returns: true when the wait is over and nothing has arrived.
    static func stalled(waited: TimeInterval, isLoadingInitial: Bool, rowsEmpty: Bool) -> Bool {
        isLoadingInitial && rowsEmpty && waited >= seconds
    }
}

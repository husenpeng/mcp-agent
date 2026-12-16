//
//  TranscriptLayout.swift
//  Tomato Remote
//
//  How a followed transcript keeps up with a turn: when to scroll, which row to
//  pin, and which row changes shorten the page under the reader's finger.
//

import CoreGraphics
import Foundation
import SwiftUI

/// The scroll decisions a followed transcript makes for one update.
///
/// A row's identity is its id text; `scrollTo` takes it as `AnyHashable`.
enum TranscriptScrollPlan: Equatable {
    /// Leave the scroll where it is.
    case hold
    /// Put the streaming row in view at its top edge.
    case followStreaming(id: String)
    /// Put one row in view at its top edge.
    case follow(id: String)
    /// Nothing to follow yet.
    case nothing

    /// Identity of the row to pin, if any.
    var anchor: AnyHashable? {
        switch self {
        case .hold, .nothing: nil
        case let .followStreaming(id): AnyHashable(id)
        case let .follow(id): AnyHashable(id)
        }
    }

    /// Whether the move is the arrival of new text: that is what is animated.
    var isScrolling: Bool {
        anchor != nil
    }
}

/// Decide where a followed transcript goes for one update.
///
/// A followed transcript is pinned to the end of the page, so a burst of streamed
/// text raises it only on its own growth. A row's top edge is not the anchor: an
/// answer that outgrows the screen, or a fold drawn under it, would carry the
/// reader into the middle of the reply and then back on the next chunk — the
/// shake the transcript showed on every burst.
/// - Parameters:
///   - streamingID: identity of the row drawing the answer as it arrives, or
///     nil once the answer has settled.
///   - entries: the row identities of the settled transcript, in display order.
///   - bottomID: identity of the end-of-page marker.
/// - Returns: the row to pin, or that there is nothing to follow.
func transcriptScrollPlan(streamingID: String?, entries: [String], bottomID: String) -> TranscriptScrollPlan {
    if streamingID != nil || !entries.isEmpty {
        return .follow(id: bottomID)
    }
    return .nothing
}

/// Distance from the scrollport's top at which the reader wants another page.
let transcriptEarlierThreshold: CGFloat = 30

/// Reaching the top pages once the conversation is positioned: the opening
/// layout is far from the top until then, and the caller holds that gate.
func shouldLoadEarlier(
    scrollOffset: CGFloat,
    hasEarlier: Bool,
    isLoading: Bool
) -> Bool {
    hasEarlier && !isLoading
        && scrollOffset.isFinite && scrollOffset <= transcriptEarlierThreshold
}

/// SwiftUI scroll identities live on rendered records (`row-…` / `process-…`),
/// not on the raw ChatItem ids held by the model.
func transcriptHistoryAnchorID(entries: [TranscriptRecord]) -> String? {
    entries.first?.id
}

/// Identity of the end-of-page marker a followed transcript pins.
let transcriptBottomID = "bottom"

/// Whether one transcript update took height out of the page.
///
/// A row that folds — a settled answer leaving the work view, a fold closing, a
/// lazy row the reader has not reached — leaves the page shorter than the
/// offset the scroll has already reached. The end stays pinned and the content
/// jumps up toward where the reader was, which is the shake a followed
/// transcript shows while a turn writes.
/// - Parameters:
///   - contentHeight: content height before the update.
///   - nextHeight: content height after it.
///   - tolerance: slack below which a shrink is rounding rather than a fold.
/// - Returns: `true` when the update shortened the page.
func transcriptShrank(contentHeight: CGFloat, to nextHeight: CGFloat, tolerance: CGFloat = 1) -> Bool {
    nextHeight < contentHeight - tolerance
}

/// Whether the transcript needs a bottom anchor rather than reading from the top.
func transcriptOverflowsViewport(
    contentHeight: CGFloat,
    viewportHeight: CGFloat,
    tolerance: CGFloat = 4
) -> Bool {
    contentHeight > viewportHeight + tolerance
}

/// The edge a transcript aligns to for the content it holds.
///
/// The caller asks this again for every content height and never for a viewport
/// height the dock moved: a dock-driven answer would re-align a page the reader
/// is already reading.
/// - Parameters:
///   - contentHeight: the transcript's laid-out height.
///   - viewportHeight: the scrollport's height.
/// - Returns: `.bottom` for a conversation taller than its scrollport, `.top`
///   for one that fits on the screen.
func transcriptContentAnchor(contentHeight: CGFloat, viewportHeight: CGFloat) -> UnitPoint {
    transcriptOverflowsViewport(contentHeight: contentHeight, viewportHeight: viewportHeight) ? .bottom : .top
}

/// One height preference translated into a state update and a follow request.
/// Equal or non-finite measurements produce no update, so the preference cannot
/// invalidate its own view merely by being delivered again.
struct TranscriptHeightUpdate: Equatable {
    let height: CGFloat
    let shouldFollowBottom: Bool
}

/// Decide how a new laid-out height changes the followed transcript.
/// - Parameters:
///   - previousHeight: height currently stored by the view.
///   - nextHeight: height reported by the layout.
///   - followsBottom: whether the reader is following the newest message.
/// - Returns: nil for a duplicate or invalid measurement; otherwise the value to
///   store and whether the normal coalesced scroll queue should follow a shrink.
func transcriptHeightUpdate(
    previousHeight: CGFloat,
    nextHeight: CGFloat,
    followsBottom: Bool
) -> TranscriptHeightUpdate? {
    // A fractional re-measure of the same layout is not a new page height: a
    // third of a point used to be enough to queue another follow move, and a
    // followed transcript then shook in place while a turn wrote.
    guard nextHeight.isFinite, abs(nextHeight - previousHeight) > 0.5 else { return nil }
    return TranscriptHeightUpdate(
        height: nextHeight,
        shouldFollowBottom: previousHeight > 0
            && followsBottom
            && transcriptShrank(contentHeight: previousHeight, to: nextHeight)
    )
}

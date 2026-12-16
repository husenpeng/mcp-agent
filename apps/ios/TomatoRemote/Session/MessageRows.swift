//
//  MessageRows.swift
//  Tomato Remote
//
//  The speakers of a transcript and the tool calls between them, drawn so no
//  two surfaces look alike.
//

import SwiftUI
import UIKit

/// The speaker's text, rendered block by block.
///
/// The Desktop renders answers through a Markdown pipeline; this view draws the
/// same kinds — headings, lists, quotes, code, diagrams — at a phone reading
/// size instead of one oversized text run.
struct MarkdownText: View {
    let text: String
    var lineSpacing: CGFloat = 4
    var truncated = false
    var cacheKey: String?

    var body: some View {
        let _ = RenderProbe.count("MarkdownText.body")
        MarkdownView(text: text, truncated: truncated, cacheKey: cacheKey)
    }
}

/// Demo `.turn .rail`: a 26 pt wash seed with the brand glyph, on a 2 pt rail
/// stem that runs down the turn's body. Shared by assistant, tool and code turns.
struct ChatTurnRail: View {
    let icon: String

    var body: some View {
        VStack(spacing: 0) {
            Image(systemName: icon)
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(TomatoBrand.solid)
                .frame(width: 26, height: 26)
                .background(TomatoGradient.softWash, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
            Rectangle()
                .fill(TomatoLine.strong)
                .frame(width: 2)
                .padding(.top, 6)
                .frame(maxHeight: .infinity)
        }
        .frame(width: 26)
    }
}

struct AssistantRow: View, Equatable {
    let text: String
    let pending: Bool
    var truncated = false
    var cacheKey: String?

    var body: some View {
        let _ = RenderProbe.count("AssistantRow.body")
        // Demo `.turn`: a narrow wash seed on a rail, then the speaker line and
        // the answer body to its right. The rail separates speakers without
        // turning every answer into a card.
        HStack(alignment: .top, spacing: 10) {
            ChatTurnRail(icon: "sparkles")
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 7) {
                    Text("Tomato")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(TomatoInk.secondary)
                    if pending {
                        RunningDot()
                    }
                    Spacer(minLength: 0)
                    // Copying the whole answer lives on this header, not on the
                    // words: a long-press menu attached to selectable text takes
                    // the gesture the system needs to start a selection.
                    Button {
                        UIPasteboard.general.string = text
                    } label: {
                        Image(systemName: "doc.on.doc")
                            .font(.system(size: 12))
                            .foregroundStyle(TomatoInk.tertiary)
                            .frame(width: 28, height: 26)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("复制整条回答")
                    .accessibilityIdentifier("chat.copy.assistant")
                }
                answer
                    .foregroundStyle(TomatoInk.primary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .textSelection(.enabled)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("chat.row.assistant")
    }

    /// The answer body: one text run while it is still arriving, the block
    /// renderer once it has settled.
    ///
    /// Re-parsing partial Markdown for every streamed chunk — and asking Mermaid
    /// to draw half-written fences — cost more than the one final render. The
    /// streaming row only has to read, so it draws inline text and keeps the
    /// transcript smooth until the durable message replaces it.
    @ViewBuilder
    private var answer: some View {
        if pending {
            // A streaming dump must not re-parse megabytes of inline Markdown on
            // every chunk; past the bound it reads as plain text until settled.
            if text.utf8.count > 100_000 {
                Text(String(text.suffix(1500)))
                    .font(.subheadline)
                    .lineSpacing(5)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                Text(inlineMarkdown(text))
                    .font(.subheadline)
                    .lineSpacing(5)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
            }
        } else {
            MarkdownText(text: text, lineSpacing: 5, truncated: truncated, cacheKey: cacheKey)
        }
    }
}

/// One tool call in a turn.
///
/// The row names the tool, one line of its arguments, and how it settled.
/// Equality is the tool payload alone: the closure only forwards the tap, so an
/// append at the tail must not re-render every visible card.
extension ToolCard: Equatable {
    static func == (lhs: ToolCard, rhs: ToolCard) -> Bool {
        lhs.tool == rhs.tool
    }
}

struct ToolCard: View {
    let tool: ToolDetail
    let open: () -> Void

    var body: some View {
        let _ = RenderProbe.count("ToolCard.body")
        Button(action: open) {
            HStack(alignment: .center, spacing: 8) {
                Image(systemName: icon)
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(tint)
                    .frame(width: 18)
                Text(tool.name)
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(TomatoToken.labelSecondary)
                    .lineLimit(1)
                Text(tool.summary)
                    .font(.footnote)
                    .foregroundStyle(TomatoToken.labelCaption)
                    .lineLimit(1)
                Spacer(minLength: 6)
                trailing
                Image(systemName: "chevron.right")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(TomatoToken.labelDimmed)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .frame(minHeight: 44)
            .background(TomatoSurface.variant, in: RoundedRectangle(cornerRadius: TomatoCorner.control, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: TomatoCorner.control, style: .continuous)
                    .strokeBorder(TomatoLine.hairline, lineWidth: 1)
            )
            .contentShape(RoundedRectangle(cornerRadius: TomatoCorner.control, style: .continuous))
        }
        .buttonStyle(TomatoPressableStyle())
        .accessibilityHint("查看工具参数与结果")
    }

    @ViewBuilder
    private var trailing: some View {
        switch tool.status {
        case .running:
            ProgressView().controlSize(.small)
        case .done:
            if let duration = tool.durationText {
                Text(duration).font(.caption2.monospacedDigit()).foregroundStyle(TomatoToken.labelCaption)
            }
        case .failed:
            Image(systemName: "exclamationmark.circle.fill")
                .font(.footnote)
                .foregroundStyle(TomatoToken.stateErrorPrimary)
        }
    }

    private var tint: Color {
        switch tool.status {
        case .failed: TomatoToken.stateErrorPrimary
        case .running: TomatoToken.stateBusinessPrimary
        case .done: TomatoToken.labelCaption
        }
    }

    private var icon: String {
        let name = tool.name.lowercased()
        if name.contains("bash") || name.contains("shell") || name.contains("terminal") {
            return "terminal"
        }
        if name.contains("read") || name.contains("write") || name.contains("edit") || name.contains("file") {
            return "doc.text"
        }
        if name.contains("glob") || name.contains("grep") || name.contains("search") {
            return "magnifyingglass"
        }
        if name.contains("web") || name.contains("fetch") {
            return "globe"
        }
        if name.contains("job") || name.contains("schedule") || name.contains("wait") {
            return "clock"
        }
        if name.contains("agent") || name.contains("subagent") {
            return "person.2"
        }
        return "wrench.and.screwdriver"
    }
}

/// The person's own message: photos, then a brand-tinted bubble, at the trailing
/// edge.
///
/// Colour, side, and shape all say "you wrote this", which is what keeps a long
/// mixed transcript readable at a glance. The bubble is sized by its own words,
/// not by the page: a short line keeps a short bubble, and the row's frame —
/// with a leading inset — does the right alignment. A photo is drawn as a
/// picture above the words, the way the Desktop draws it; a prompt that carried
/// only a photo therefore has no bubble at all.
struct UserRow: View {
    let text: String
    /// Photos the message carries, in sent order.
    var images: [ChatImageRef] = []
    /// Conversation photos the tiles read their bytes from.
    @ObservedObject var photos: ChatImages
    /// Opens one photo full screen.
    var open: (ChatImageRef) -> Void = { _ in }
    /// Asks the conversation for the bytes of one photo.
    var needs: (ChatImageRef) -> Void = { _ in }

    var body: some View {
        let _ = RenderProbe.count("UserRow.body")
        VStack(alignment: .trailing, spacing: 6) {
            if !images.isEmpty {
                UserImageRow(images: images, photos: photos, open: open, needs: needs)
            }
            if !text.isEmpty {
                if MarkdownParser.needsFullWidth(text) {
                    // A pasted code block or diagram keeps the whole transcript width.
                    bubble
                        .frame(maxWidth: .infinity, alignment: .leading)
                } else {
                    // Demo `.say-user`: at most 82% of the transcript width,
                    // right-aligned; a short line still hugs its own words.
                    HStack(spacing: 0) {
                        Spacer(minLength: 0)
                        bubble
                    }
                    .containerRelativeFrame(.horizontal) { length, _ in
                        length * 0.82
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        // A container identifier replaces its children's, so `contain` is what
        // keeps the photos addressable next to the row they belong to.
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("chat.row.user")
    }

    /// A pasted code block or diagram needs the whole width; every other message
    /// is drawn as one run of its own words, which is what makes the bubble hug.
    @ViewBuilder
    private var bubble: some View {
        if MarkdownParser.needsFullWidth(text) {
            MarkdownText(text: text)
                .foregroundStyle(TomatoInk.primary)
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
                .modifier(UserBubble(text: text))
        } else {
            Text(inlineMarkdown(text))
                .font(.subheadline)
                .lineSpacing(4)
                .foregroundStyle(TomatoInk.primary)
                .multilineTextAlignment(.leading)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
                .modifier(UserBubble(text: text))
        }
    }
}

/// Photos in one of the person's messages.
///
/// One photo keeps its own proportions; several become square tiles, the way a
/// gallery reads on a phone. A photo that is still loading, or that the Host no
/// longer holds, stays a picture-shaped placeholder — never a line of words
/// inside the message.
struct UserImageRow: View {
    let images: [ChatImageRef]
    @ObservedObject var photos: ChatImages
    let open: (ChatImageRef) -> Void
    /// Asks the conversation for one photo the row is about to draw.
    var needs: (ChatImageRef) -> Void = { _ in }

    /// Photos drawn as tiles before the rest fold into one count.
    private static let visibleTiles = 3

    var body: some View {
        Group {
            if images.count == 1, let only = images.first {
                single(only)
            } else {
                HStack(spacing: 6) {
                    ForEach(Array(images.prefix(Self.visibleTiles).enumerated()), id: \.element.id) { index, image in
                        tile(image)
                            .accessibilityIdentifier("chat.row.user.image.\(index)")
                            .accessibilityLabel("图片 \(index + 1)")
                    }
                    if images.count > Self.visibleTiles {
                        overflow
                    }
                }
            }
        }
        // A realized row asks for its bytes here; the conversation answers once
        // per photo, so scrolling back and forth costs nothing.
        .task(id: images.map(\.id)) {
            for image in images {
                needs(image)
            }
        }
    }

    /// One photo shown whole, at the width the dock leaves it.
    /// @param image - the reference to draw.
    private func single(_ image: ChatImageRef) -> some View {
        Button {
            if photos.image(for: image.id) != nil {
                open(image)
            }
        } label: {
            shape(for: image)
                .frame(minWidth: 140, maxWidth: 240, minHeight: 96, maxHeight: 280)
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 16, style: .continuous)
                        .strokeBorder(TomatoToken.borderL2, lineWidth: 0.5)
                )
                .contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        }
        .buttonStyle(TomatoPressableStyle())
        .disabled(photos.image(for: image.id) == nil)
        .accessibilityIdentifier("chat.row.user.image")
        .accessibilityLabel("图片")
        .accessibilityHint("查看大图")
    }

    /// One square tile of a multi-photo message.
    /// @param image - the reference to draw.
    private func tile(_ image: ChatImageRef) -> some View {
        Button {
            if photos.image(for: image.id) != nil {
                open(image)
            }
        } label: {
            Group {
                if let loaded = photos.image(for: image.id) {
                    Image(uiImage: loaded)
                        .resizable()
                        .scaledToFill()
                } else if photos.didFail(image.id) {
                    Image(systemName: "photo.badge.exclamationmark")
                        .font(.title3)
                        .foregroundStyle(TomatoToken.labelDimmed)
                } else {
                    ProgressView().controlSize(.small)
                }
            }
            .frame(width: 96, height: 96)
            .background(TomatoSurface.variant)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .strokeBorder(TomatoToken.borderL2, lineWidth: 0.5)
            )
            .contentShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        .buttonStyle(TomatoPressableStyle())
        .disabled(photos.image(for: image.id) == nil)
    }

    /// Photos past the tiles, stated rather than drawn. Tapping opens the first
    /// hidden one full screen, where the reader can swipe through the rest; a
    /// tile-shaped label that did nothing read as a broken tap.
    private var overflow: some View {
        Button {
            open(images[Self.visibleTiles])
        } label: {
            ZStack {
                TomatoSurface.variant
                Text("+\(images.count - Self.visibleTiles)")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(TomatoToken.labelSecondary)
            }
            .frame(width: 96, height: 96)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        .buttonStyle(TomatoPressableStyle())
        .accessibilityLabel("还有 \(images.count - Self.visibleTiles) 张，打开查看")
    }

    /// The photo itself, or the placeholder that stands in for it.
    /// @param image - the reference to draw.
    @ViewBuilder
    private func shape(for image: ChatImageRef) -> some View {
        if let loaded = photos.image(for: image.id) {
            Image(uiImage: loaded)
                .resizable()
                .scaledToFit()
        } else if photos.didFail(image.id) {
            placeholder(symbol: "photo.badge.exclamationmark", label: "图片无法显示")
        } else {
            placeholder(symbol: nil, label: "正在读取图片")
        }
    }

    /// A photo-shaped block for a picture that is not on screen yet.
    /// @param symbol - icon to draw, or nil for a spinner.
    /// @param label - the accessible name.
    private func placeholder(symbol: String?, label: String) -> some View {
        ZStack {
            TomatoSurface.variant
            if let symbol {
                Image(systemName: symbol)
                    .font(.title3)
                    .foregroundStyle(TomatoToken.labelDimmed)
            } else {
                ProgressView().controlSize(.small)
            }
        }
        .frame(width: 220, height: 150)
        .accessibilityLabel(label)
    }
}

/// The tint, shape, and copy action a message's own words carry.
///
/// Demo `.say-user`: the soft wash gradient with the wash-line outline, ink
/// text, and a single tight corner on the trailing bottom edge. It is never a
/// filled red bubble.
private struct UserBubble: ViewModifier {
    /// The message's own words; the copy action shares them verbatim.
    let text: String

    private var shape: UnevenRoundedRectangle {
        UnevenRoundedRectangle(
            topLeadingRadius: 16,
            bottomLeadingRadius: 16,
            bottomTrailingRadius: 4,
            topTrailingRadius: 16,
            style: .continuous
        )
    }

    func body(content: Content) -> some View {
        // Copying the whole message is a button, not a long-press menu: the menu
        // would win the gesture the system uses to begin a selection. It sits
        // beside the words at their baseline, and only for a message long enough
        // that copying all of it is worth a control; a short line stays a bubble
        // of its own words alone.
        HStack(alignment: .bottom, spacing: 6) {
            content
            if text.count >= Self.copyControlFrom {
                Button {
                    UIPasteboard.general.string = text
                } label: {
                    Image(systemName: "doc.on.doc")
                        .font(.system(size: 11))
                        .foregroundStyle(TomatoInk.tertiary)
                        .frame(width: 20, height: 18)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("复制这条消息")
                .accessibilityIdentifier("chat.copy.user")
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(TomatoGradient.softWash, in: shape)
        .overlay(shape.strokeBorder(TomatoLine.brandSoft, lineWidth: 1))
    }

    /// Shortest message that still shows a copy control.
    private static let copyControlFrom = 16
}

// MARK: - Row equality

// SwiftUI can only skip a row's body when the row value compares equal, and it
// compares what the view declares. Closures forward taps and the photo store is
// shared by identity, so equality is the message content alone: an append at the
// tail must not re-render every realized row above it.

extension UserRow: Equatable {
    static func == (lhs: UserRow, rhs: UserRow) -> Bool {
        lhs.text == rhs.text && lhs.images == rhs.images && lhs.photos === rhs.photos
    }
}

extension UserImageRow: Equatable {
    static func == (lhs: UserImageRow, rhs: UserImageRow) -> Bool {
        lhs.images == rhs.images && lhs.photos === rhs.photos
    }
}

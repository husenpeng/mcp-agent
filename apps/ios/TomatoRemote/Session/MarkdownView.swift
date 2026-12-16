//
//  MarkdownView.swift
//  Tomato Remote
//
//  Rendering an answer: readable type at a phone's reading size, with the block
//  kinds a technical reply actually uses — headings, lists, quotes, fenced code,
//  and Mermaid diagrams — drawn as their own views instead of one text run.
//

import SwiftUI

struct MarkdownView: View {
    let text: String
    /// The resident text is already bounded; there is no fuller copy to open.
    var truncated = false
    /// Stable row identity; blocks of a settled message never change, so the
    /// parse is cached per row instead of re-run on every body evaluation.
    var cacheKey: String?
    @State private var showFull = false
    @State private var showAllBlocks = false

    /// Bytes above which the block parser and per-block layout are skipped.
    /// A multi-megabyte answer parsed and laid out synchronously blocked the
    /// main thread for seconds even when the transcript held only a handful of
    /// rows; the mobile surface shows a readable head and offers the rest on
    /// demand instead of paying for the whole dump on every publish.
    private static let maxRenderBytes = 100_000

    /// Width one full-width block may use; diagrams center in it.
    var body: some View {
        let _ = RenderProbe.count("MarkdownView.body")
        if text.utf8.count > Self.maxRenderBytes {
            VStack(alignment: .leading, spacing: 8) {
                Text(String(text.prefix(1500)))
                    .font(.subheadline)
                    .lineSpacing(5)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
                if truncated {
                    Text("超长回答，仅保留前段")
                        .font(.footnote)
                        .foregroundStyle(TomatoInk.tertiary)
                } else {
                    Button("查看完整回答") { showFull = true }
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(TomatoBrand.solid)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .sheet(isPresented: $showFull) {
                ScrollView {
                    Text(text)
                        .font(.subheadline)
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(16)
                }
            }
        } else {
            // Identity is the block's position, not its content: a content-derived
            // id collides for two rules or two identical paragraphs, and rebuilding
            // those id strings costs the whole message on every evaluation. Blocks of
            // a settled message never move, so the index is stable and free.
            let blocks = cacheKey.flatMap { blockCache.value(for: $0) { MarkdownParser.blocks(of: text) } }
                ?? RenderProbe.measure("Markdown.blocks.uncached", detail: "\(text.utf8.count) 字节") {
                    MarkdownParser.blocks(of: text)
                }
            let visible = MarkdownRenderBudget.clip(blocks, limit: MarkdownRenderBudget.blocks, expanded: showAllBlocks)
            VStack(alignment: .leading, spacing: 8) {
                ForEach(visible.shown.indices, id: \.self) { index in
                    MarkdownBlockView(block: visible.shown[index])
                }
                if visible.hidden > 0 {
                    MarkdownMoreButton(hidden: visible.hidden, unit: "段") { showAllBlocks = true }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            // Selection on the container, not on one paragraph: a reader drags
            // across a heading, a list and its explanation as one sentence, and
            // blocks that never asked for the modifier become selectable too.
            .textSelection(.enabled)
        }
    }
}

/// Inline Markdown only: emphasis, code spans, links.
///
/// Parsed at most once per distinct run; SwiftUI rebuilds a row's body while a
/// long transcript scrolls, and `AttributedString(markdown:)` is not free.
/// - Parameter text: one line or paragraph of a message.
/// - Returns: the attributed text both speakers' plain runs draw.
func inlineMarkdown(_ text: String) -> AttributedString {
    RenderProbe.measure("Markdown.inline", detail: "\(text.utf8.count) 字节") {
        inlineCache.value(for: text) {
            (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)))
                ?? AttributedString(text)
        }
    }
}

/// Bounded cache for inline Markdown results.
private let inlineCache = InlineMarkdownCache()

/// Bounded cache for parsed block lists, keyed by stable row identity.
private let blockCache = MarkdownBlockCache()

/// Bounded cache for parsed block lists, keyed by stable row identity.
private final class MarkdownBlockCache: @unchecked Sendable {
    private static let limit = 128

    private let lock = NSLock()
    private var values: [String: [MarkdownBlock]] = [:]
    private var order: [String] = []

    /// Cached blocks for one row, or the parse of it.
    /// - Parameters:
    ///   - key: stable row identity.
    ///   - make: parser to run on a miss.
    /// - Returns: the block list.
    func value(for key: String, make: () -> [MarkdownBlock]) -> [MarkdownBlock] {
        lock.lock()
        if let hit = values[key] {
            lock.unlock()
            _ = RenderProbe.count("Markdown.blockCache.hit")
            return hit
        }
        lock.unlock()
        _ = RenderProbe.count("Markdown.blockCache.miss")
        let parsed = RenderProbe.measure("Markdown.blocks.cachedMiss", detail: "缓存未命中", work: make)
        lock.lock()
        if values[key] == nil {
            values[key] = parsed
            order.append(key)
            if order.count > Self.limit {
                for old in order.prefix(order.count - Self.limit) {
                    values[old] = nil
                }
                order.removeFirst(order.count - Self.limit)
            }
        }
        lock.unlock()
        return parsed
    }
}

/// Bounded cache for inline Markdown results.
private final class InlineMarkdownCache: @unchecked Sendable {
    private static let limit = 256

    /// Hash plus byte count: enough to detect a changed run without storing or
    /// re-comparing the megabyte source string as a dictionary key.
    private struct Key: Hashable {
        let hash: Int
        let bytes: Int
    }

    private let lock = NSLock()
    private var values: [Key: AttributedString] = [:]
    private var order: [Key] = []

    /// Cached text for one run, or the result of parsing it.
    /// - Parameters:
    ///   - text: one line or paragraph.
    ///   - make: parser to run on a miss.
    /// - Returns: the attributed text.
    func value(for text: String, make: () -> AttributedString) -> AttributedString {
        let key = Key(hash: text.hashValue, bytes: text.utf8.count)
        lock.lock()
        if let hit = values[key] {
            lock.unlock()
            let _ = RenderProbe.count("Markdown.inlineCache.hit")
            return hit
        }
        lock.unlock()
        let _ = RenderProbe.count("Markdown.inlineCache.miss")

        let parsed = make()

        lock.lock()
        if values[key] == nil {
            values[key] = parsed
            order.append(key)
            if order.count > Self.limit {
                for key in order.prefix(order.count - Self.limit) {
                    values[key] = nil
                }
                order.removeFirst(order.count - Self.limit)
            }
        }
        lock.unlock()
        return parsed
    }
}

private struct MarkdownBlockView: View {
    let block: MarkdownBlock
    @State private var showAllItems = false

    var body: some View {
        let _ = RenderProbe.count("MarkdownBlockView.body")
        switch block {
        case let .heading(level, text):
            Text(inline(text))
                .font(headingFont(level))
                .foregroundStyle(TomatoToken.labelPrimary)
                .padding(.top, level <= 2 ? 6 : 2)
        case let .paragraph(text):
            Text(inline(text))
                .font(.subheadline)
                .lineSpacing(4)
                .foregroundStyle(TomatoToken.labelPrimary)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        case let .code(language, body):
            CodeBlock(language: language, source: body)
        case let .mermaid(source):
            MermaidView(source: source)
        case let .quote(text):
            HStack(alignment: .top, spacing: 8) {
                RoundedRectangle(cornerRadius: 1.5, style: .continuous)
                    .fill(TomatoToken.borderL3)
                    .frame(width: 3)
                Text(inline(text))
                    .font(.subheadline)
                    .lineSpacing(4)
                    .foregroundStyle(TomatoToken.labelSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.vertical, 2)
        case let .bullet(items):
            // Position identity: two identical items must not share an id.
            let visible = MarkdownRenderBudget.clip(items, limit: MarkdownRenderBudget.listItems, expanded: showAllItems)
            VStack(alignment: .leading, spacing: 4) {
                ForEach(visible.shown.indices, id: \.self) { index in
                    row(marker: "•", text: visible.shown[index])
                }
                if visible.hidden > 0 {
                    MarkdownMoreButton(hidden: visible.hidden, unit: "项") { showAllItems = true }
                }
            }
        case let .numbered(items):
            let visible = MarkdownRenderBudget.clip(items, limit: MarkdownRenderBudget.listItems, expanded: showAllItems)
            VStack(alignment: .leading, spacing: 4) {
                ForEach(visible.shown.indices, id: \.self) { index in
                    row(marker: "\(index + 1).", text: visible.shown[index])
                }
                if visible.hidden > 0 {
                    MarkdownMoreButton(hidden: visible.hidden, unit: "项") { showAllItems = true }
                }
            }
        case let .table(header, rows, alignments):
            MarkdownTable(header: header, rows: rows, alignments: alignments)
        case .rule:
            Rectangle()
                .fill(TomatoToken.borderL2)
                .frame(height: 1)
                .padding(.vertical, 4)
        case let .image(alt, url):
            MarkdownImage(alt: alt, url: url)
        }
    }

    private func row(marker: String, text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(marker)
                .font(.subheadline)
                .foregroundStyle(TomatoToken.labelCaption)
            Text(inline(text))
                .font(.subheadline)
                .lineSpacing(4)
                .foregroundStyle(TomatoToken.labelPrimary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func headingFont(_ level: Int) -> Font {
        switch level {
        case 1: .headline
        case 2: .subheadline.weight(.semibold)
        default: .subheadline.weight(.semibold)
        }
    }

    private func inline(_ text: String) -> AttributedString {
        inlineMarkdown(text)
    }
}

/// The line under a clipped message, list, or table that draws the rest.
struct MarkdownMoreButton: View {
    /// Elements still hidden.
    let hidden: Int
    /// Counter word for the hidden elements, such as 项 or 行.
    let unit: String
    let action: () -> Void

    var body: some View {
        Button("展开剩余 \(hidden) \(unit)", action: action)
            .font(.footnote.weight(.medium))
            .foregroundStyle(TomatoBrand.solid)
            .buttonStyle(.plain)
            .accessibilityIdentifier("markdown.more")
    }
}

/// A fenced block: language label, copy action, and the code itself.
///
/// Demo `.code`: a near-black well with a separated caption bar; the bar's
/// language label sits in the code-bar grey with a hairline beneath it.
struct CodeBlock: View {
    let language: String?
    /// The code itself; named apart from SwiftUI's `body` view property.
    let source: String

    var body: some View {
        let _ = RenderProbe.count("CodeBlock.body")
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                Text(language?.isEmpty == false ? language!.uppercased() : "代码")
                    .font(.system(size: 12, weight: .bold, design: .monospaced))
                    .tracking(0.6)
                    .foregroundStyle(Color(.sRGB, red: 0x8B / 255, green: 0x93 / 255, blue: 0xA0 / 255, opacity: 1))
                Spacer(minLength: 0)
                Button {
                    UIPasteboard.general.string = source
                } label: {
                    Image(systemName: "doc.on.doc")
                        .font(.caption2)
                        .foregroundStyle(Color(.sRGB, red: 0xB9 / 255, green: 0xAE / 255, blue: 0x9F / 255, opacity: 1))
                        // The glyph is caption2; the touch target is not.
                        .frame(width: 32, height: 32)
                        .contentShape(Rectangle())
                }
                .buttonStyle(TomatoPressableStyle())
                .accessibilityLabel("复制代码")
                .accessibilityIdentifier("markdown.copyCode")
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .overlay(alignment: .bottom) {
                Rectangle()
                    .fill(Color.white.opacity(0.08))
                    .frame(height: 1)
            }

            ScrollView(.horizontal, showsIndicators: false) {
                Text(source)
                    .font(.system(size: 13, design: .monospaced))
                    .lineSpacing(7)
                    .foregroundStyle(TomatoInk.code)
                    .textSelection(.enabled)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
            }
        }
        .background(TomatoSurface.code)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .accessibilityIdentifier("markdown.code")
    }
}

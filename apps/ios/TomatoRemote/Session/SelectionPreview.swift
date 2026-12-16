//
//  SelectionPreview.swift
//  Tomato Remote
//
//  A debug page for the transcript's text selection: one answer paragraph a
//  reader can long-press, a selection inspector that reads back what the system
//  copied, and nothing else competing for the gesture.
//

#if DEBUG
    import SwiftUI

    /// Reachable from `-TOMATO_SELECTION_PREVIEW`.
    struct SelectionPreview: View {
        /// The paragraph a UI test selects a range of.
        static let sample = "这是用来验证局部选中与部分复制的示例文字，长度足够跨越多行，"
            + "这样拖出的选区只覆盖其中一段而不是整条消息。"

        /// A prompt long enough to carry the row's own copy control.
        static let longPrompt = "帮我把这个会话页的 Markdown 图片渲染修一下，顺便看看长消息能不能只复制其中一段。"
        /// A prompt short enough that the row leaves the bubble to its words.
        static let shortPrompt = "再看一下"

        @State private var copied = ""
        @StateObject private var photos = ChatImages()

        var body: some View {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    UserRow(text: Self.longPrompt, photos: photos)
                        .accessibilityIdentifier("selection.longPrompt")
                    UserRow(text: Self.shortPrompt, photos: photos)
                    MarkdownView(text: Self.sample)
                        .padding(.horizontal, 18)
                        .padding(.top, 24)

                    Button("读取剪贴板") {
                        copied = UIPasteboard.general.string ?? ""
                    }
                    .buttonStyle(.borderedProminent)
                    .padding(.horizontal, 18)
                    .accessibilityIdentifier("selection.inspector")

                    Text("已复制 \(copied.count) 个字符：\(copied)")
                        .font(.footnote)
                        .foregroundStyle(TomatoInk.secondary)
                        .padding(.horizontal, 18)
                        .accessibilityIdentifier("selection.pasted")
                }
            }
            .background(TomatoSurface.page)
        }
    }
#endif

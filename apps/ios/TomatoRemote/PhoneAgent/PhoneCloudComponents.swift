//
//  PhoneCloudComponents.swift
//  Tomato Remote
//
//  Additive native components for the cloud Agent (Claude) tab, ported 1:1 from
//  the approved concept demo (concept-demo/番茄调度台.html) per
//  connector_runtime/artifacts/claude-demo-spec.md. These views only draw; all
//  model wiring lives in PhoneAgentView and its sheets.
//

import SwiftUI

// MARK: - Seed catalog

/// One static agent listed on the entry-page market, mirroring DB.cloud.agents.
struct CloudAgentSeed: Identifiable {
    let id: String
    let name: String
    let category: String
    let desc: String
    let icon: String

    static let all: [CloudAgentSeed] = [
        CloudAgentSeed(id: "a1", name: "周报写手", category: "写作", desc: "汇总建联进度与投放 ROI，生成周报初稿。", icon: "doc.text"),
        CloudAgentSeed(id: "a2", name: "数据分析师", category: "分析", desc: "读表读图，给结论与口径说明。", icon: "chart.bar"),
        CloudAgentSeed(id: "a3", name: "灵感画师", category: "创作", desc: "把想法变成海报与插画草图。", icon: "photo"),
        CloudAgentSeed(id: "a4", name: "代码助手", category: "代码", desc: "解释、重构与生成代码片段。", icon: "cpu"),
        CloudAgentSeed(id: "a5", name: "发布文案", category: "写作", desc: "把 changelog 写成用户能读的发布说明。", icon: "sparkles"),
    ]

    /// Demo filter list: `all` renders as 全部.
    static let categoryOptions = ["all", "写作", "分析", "创作", "代码"]

    static func label(for category: String) -> String {
        category == "all" ? "全部" : category
    }
}

// MARK: - Chat head (demo .chat-head)

/// Sticky top bar: optional back button, 16/700 title, cloud pill, history key.
struct CloudChatHead: View {
    let title: String
    var showsBack: Bool = false
    var onBack: () -> Void = {}
    let onHistory: () -> Void

    var body: some View {
        HStack(spacing: 10) {
            if showsBack {
                backButton
            }
            Text(title)
                .font(.system(size: 16, weight: .bold))
                .lineLimit(1)
                .foregroundStyle(TomatoInk.primary)
                .frame(maxWidth: .infinity, alignment: .leading)
            DemoPill(text: "云端", state: .run, icon: "cloud")
            historyButton
        }
        .padding(.top, 12)
        .padding(.horizontal, 14)
        .padding(.bottom, 12)
        .background(TomatoSurface.page)
        .overlay(alignment: .bottom) {
            Rectangle()
                .fill(TomatoLine.hairline)
                .frame(height: 1)
        }
    }

    /// `.chat-head .back`: 38×38, 12pt radius, card fill, 1px line, ink glyph.
    private var backButton: some View {
        Button(action: onBack) {
            Image(systemName: "chevron.left")
                .font(.system(size: 18, weight: .medium))
                .foregroundStyle(TomatoInk.primary)
                .frame(width: 38, height: 38)
                .background(TomatoSurface.card, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(TomatoLine.hairline, lineWidth: 1))
        }
        .buttonStyle(TomatoPressableStyle())
        .accessibilityLabel("返回")
        .accessibilityIdentifier("phone.chat.back")
    }

    /// `.icon-btn`: 36×36, 10pt radius, card fill, 1px line, mute glyph.
    private var historyButton: some View {
        Button(action: onHistory) {
            Image(systemName: "clock.arrow.circlepath")
                .font(.system(size: 18, weight: .medium))
                .foregroundStyle(TomatoInk.secondary)
                .frame(width: 36, height: 36)
                .background(TomatoSurface.card, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(TomatoLine.hairline, lineWidth: 1))
        }
        .buttonStyle(TomatoPressableStyle())
        .accessibilityLabel("会话历史")
        // The head's title is what the reader needs before opening the list.
        .accessibilityValue(title)
        .accessibilityIdentifier("phone.chat.history")
    }
}

// MARK: - Content-first conversation head

/// Conversation chrome with back, one function menu, and one trailing creation
/// action. The title stays optically centered while the transcript owns the page.
struct CloudConversationHead<MenuContent: View>: View {
    let title: String
    let onBack: () -> Void
    let onNewChat: () -> Void
    @ViewBuilder let menuContent: MenuContent

    /// Width the leading controls take before a title may start: the head's
    /// horizontal padding, the back button, the gap after it, and the menu
    /// button. The title is inset by this on both sides, so it truncates
    /// inside a band that stays centered on the screen and never runs under
    /// the buttons; the trailing control is narrower and stays clear.
    private static var titleInset: CGFloat {
        14 + 38 + 4 + 38
    }

    init(
        title: String,
        onBack: @escaping () -> Void,
        onNewChat: @escaping () -> Void,
        @ViewBuilder menu: () -> MenuContent
    ) {
        self.title = title
        self.onBack = onBack
        self.onNewChat = onNewChat
        menuContent = menu()
    }

    var body: some View {
        HStack(spacing: 4) {
            Button(action: onBack) {
                Image(systemName: "chevron.left")
                    .font(.system(size: 19, weight: .medium))
                    .foregroundStyle(TomatoInk.primary)
                    .frame(width: 38, height: 38)
                    .contentShape(Rectangle())
            }
            .buttonStyle(TomatoPressableStyle())
            .accessibilityLabel("返回功能中心")
            .accessibilityIdentifier("phone.chat.back")

            Menu {
                menuContent
            } label: {
                Image(systemName: "line.3.horizontal")
                    .font(.system(size: 20, weight: .medium))
                    .foregroundStyle(TomatoInk.primary)
                    .frame(width: 38, height: 38)
                    .contentShape(Rectangle())
            }
            .accessibilityLabel("对话功能")
            .accessibilityIdentifier("phone.chat.menu")

            Spacer(minLength: 0)

            Button(action: onNewChat) {
                Image(systemName: "square.and.pencil")
                    .font(.system(size: 18, weight: .medium))
                    .foregroundStyle(TomatoInk.primary)
                    .frame(width: 38, height: 38)
            }
            .buttonStyle(TomatoPressableStyle())
            .accessibilityLabel("新建对话")
            .accessibilityIdentifier("phone.chat.new")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .overlay {
            Text(title)
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(TomatoInk.primary)
                .lineLimit(1)
                .truncationMode(.tail)
                .padding(.horizontal, Self.titleInset)
                .allowsHitTesting(false)
                .accessibilityIdentifier("phone.chat.title")
        }
        .background(TomatoSurface.page)
        .overlay(alignment: .bottom) {
            Rectangle()
                .fill(TomatoLine.hairline)
                .frame(height: 1)
        }
    }
}

// MARK: - Hero page head (demo .page-head.hero)

/// Entry-page hero: status row + medal, display title with gradient bar, lede,
/// and two ph-chips.
struct CloudHeroHead: View {
    let modelName: String

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .center, spacing: 8) {
                HStack(spacing: 8) {
                    Circle().fill(TomatoContainer.success.label).frame(width: 7, height: 7)
                    Text("云端 Agent · 在线")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(TomatoInk.secondary)
                }
                Spacer(minLength: 8)
                medal
            }
            Text("嗨，我是 Claude")
                .font(.system(size: 26, weight: .heavy))
                .foregroundStyle(TomatoInk.primary)
                .padding(.top, 10)
                .padding(.bottom, 12)
            RoundedRectangle(cornerRadius: 2, style: .continuous)
                .fill(TomatoGradient.signature)
                .frame(width: 56, height: 4)
            Text("不连 Mac，云端直接对话与创作。")
                .font(.system(size: 14))
                .foregroundStyle(TomatoInk.secondary)
                .padding(.top, 8)
                .frame(maxWidth: .infinity, alignment: .leading)
            chips
        }
        .padding(18)
        .background(heroBackground)
        .clipShape(RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous).strokeBorder(TomatoLine.brandSoft, lineWidth: 1))
        .overlay(alignment: .leading) {
            UnevenRoundedRectangle(
                topLeadingRadius: TomatoCorner.card,
                bottomLeadingRadius: TomatoCorner.card
            )
            .fill(TomatoGradient.spine)
            .frame(width: 4)
        }
        .padding(.top, 14)
        .padding(.horizontal, 18)
    }

    /// 36×36, 11pt radius, signature gradient, white cloud, red glow.
    private var medal: some View {
        Image(systemName: "cloud")
            .font(.system(size: 18, weight: .semibold))
            .foregroundStyle(TomatoInk.onRed)
            .frame(width: 36, height: 36)
            .background(TomatoGradient.signature, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
            .shadow(color: TomatoShadow.glow.color, radius: TomatoShadow.glow.radius, x: 0, y: TomatoShadow.glow.y)
    }

    private var chips: some View {
        HStack(spacing: 8) {
            HStack(spacing: 6) {
                Image(systemName: "cpu")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(TomatoBrand.solid)
                Text("模型")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(TomatoInk.secondary)
                Text(modelName)
                    .font(.system(size: 12, weight: .heavy))
                    .monospacedDigit()
                    .foregroundStyle(TomatoBrand.deep)
            }
            .phChip

            HStack(spacing: 6) {
                Circle().fill(TomatoContainer.success.label).frame(width: 6, height: 6)
                Text("云端")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(TomatoInk.secondary)
                Text("在线")
                    .font(.system(size: 12, weight: .heavy))
                    .foregroundStyle(TomatoInk.primary)
            }
            .phChip
        }
        .padding(.top, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var heroBackground: some View {
        ZStack {
            TomatoSurface.card
            LinearGradient(
                colors: [TomatoBrand.solid.opacity(0.10), TomatoBrand.solid.opacity(0.05), Color.clear],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
            Circle()
                .fill(RadialGradient(
                    colors: [TomatoBrand.solid.opacity(0.28), TomatoBrand.deep.opacity(0.10), .clear],
                    center: .center,
                    startRadius: 0,
                    endRadius: 75
                ))
                .frame(width: 150, height: 150)
                .offset(x: 84, y: -84)
                .allowsHitTesting(false)
        }
    }
}

private extension View {
    /// `.ph-chip`: paper fill, 1px line, 12/600 mute, 4/10 padding, capsule.
    var phChip: some View {
        padding(.horizontal, 10)
            .padding(.vertical, 4)
            .background(TomatoSurface.page, in: Capsule())
            .overlay(Capsule().strokeBorder(TomatoLine.hairline, lineWidth: 1))
    }
}

// MARK: - Transcript bubbles

/// User bubble per spec §0.1: soft wash fill + wash-line outline, 16/16/4/16,
/// 10/14 padding, 15pt, 82% max width, right aligned. No solid red gradient.
struct CloudUserBubble: View {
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

    var body: some View {
        Text(text)
            .font(.subheadline)
            .lineSpacing(4)
            .foregroundStyle(TomatoInk.userBubble)
            .padding(.vertical, 10)
            .padding(.horizontal, 14)
            .background(TomatoGradient.softWash, in: shape)
            .overlay(shape.strokeBorder(TomatoLine.brandSoft, lineWidth: 1))
            .frame(maxWidth: UIScreen.main.bounds.width * 0.82, alignment: .trailing)
    }
}

/// Cloud assistant row: a 26 pt wash seed on a 2 pt rail stem, then the speaker
/// line and the answer body to its right — the same turn layout as the Host chat.
struct CloudAgentRow<Content: View>: View {
    let sign: String
    @ViewBuilder var content: () -> Content

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            VStack(spacing: 0) {
                Image(systemName: "sparkles")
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
            VStack(alignment: .leading, spacing: 6) {
                Text(sign)
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(TomatoInk.secondary)
                    .accessibilityHidden(true)
                content()
                    .foregroundStyle(TomatoInk.primary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

/// Streaming typing dots: three 6pt faint dots, 1s blink; still under reduced
/// motion.
struct CloudTypingDots: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var animate = false

    var body: some View {
        HStack(spacing: 4) {
            ForEach(0 ..< 3) { index in
                Circle()
                    .fill(TomatoInk.tertiary)
                    .frame(width: 6, height: 6)
                    .opacity(reduceMotion ? 0.8 : dotOpacity(index))
            }
        }
        .frame(height: 20)
        .onAppear {
            guard !reduceMotion else { return }
            withAnimation(.easeInOut(duration: 1).repeatForever()) { animate = true }
        }
    }

    private func dotOpacity(_ index: Int) -> Double {
        guard animate else { return 0.4 }
        switch index {
        case 0: return 1
        case 1: return 0.7
        default: return 0.4
        }
    }
}

// MARK: - Composer chips / attach grid

/// `.cchip`: wash-tinted capsule, 12/600 deep label, brand glyph, optional
/// quiet chevron. Active keeps the wash fill and outline.
struct CloudCChip: View {
    let icon: String
    let title: String
    var chevron: Bool = false
    var active: Bool = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Image(systemName: icon)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(TomatoBrand.solid)
                Text(title)
                    .font(.system(size: 12, weight: .semibold))
                    .lineLimit(1)
                if chevron {
                    Image(systemName: "chevron.down")
                        .font(.system(size: 8, weight: .semibold))
                        .foregroundStyle(TomatoInk.tertiary)
                }
            }
            .foregroundStyle(TomatoBrand.deep)
            .padding(.horizontal, 12)
            .frame(minHeight: 34)
            .background(TomatoGradient.softWash, in: Capsule())
            .overlay(Capsule().strokeBorder(TomatoLine.brandSoft, lineWidth: 1))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
    }
}

/// Label-only attach cell, so a PhotosPicker can carry the same styling without
/// nesting a Button inside another Button.
struct CloudAttachLabel: View {
    let icon: String
    let title: String

    var body: some View {
        VStack(spacing: 6) {
            Image(systemName: icon)
                .font(.system(size: 20, weight: .medium))
                .foregroundStyle(TomatoBrand.solid)
            Text(title)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(TomatoInk.secondary)
        }
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity)
        .background(TomatoSurface.page, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(TomatoLine.hairline, lineWidth: 1))
        .contentShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

/// One cell of the `.attach` 4-column grid.
struct CloudAttachButton: View {
    let icon: String
    let title: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(spacing: 6) {
                Image(systemName: icon)
                    .font(.system(size: 20, weight: .medium))
                    .foregroundStyle(TomatoBrand.solid)
                Text(title)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(TomatoInk.secondary)
            }
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity)
            .background(TomatoSurface.page, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(TomatoLine.hairline, lineWidth: 1))
        }
        .buttonStyle(TomatoPressableStyle())
    }
}

// MARK: - Sheet pieces

/// `.opt` row: 12pt padding, 14pt radius, 48pt min height; selected carries a
/// tomato outline + wash fill and an 18pt tomato check.
struct CloudOptionRow: View {
    let title: String
    var detail: String?
    let selected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(title)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(selected ? TomatoBrand.deep : TomatoInk.primary)
                        .lineLimit(2)
                    if let detail {
                        Text(detail)
                            .font(.system(size: 12))
                            .foregroundStyle(TomatoInk.secondary)
                    }
                }
                Spacer(minLength: 8)
                if selected {
                    Image(systemName: "checkmark")
                        .font(.system(size: 18, weight: .semibold))
                        .foregroundStyle(TomatoBrand.solid)
                }
            }
            .padding(12)
            .frame(minHeight: 48)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                selected ? AnyShapeStyle(TomatoGradient.softWash) : AnyShapeStyle(TomatoSurface.page),
                in: RoundedRectangle(cornerRadius: 14, style: .continuous)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .strokeBorder(selected ? TomatoBrand.solid : TomatoLine.hairline, lineWidth: 1)
            )
        }
        .buttonStyle(TomatoPressableStyle())
    }
}

/// `.pgrid` entry: 4-column grid, vertical stack, 12pt radius, paper fill.
struct CloudPGrid: View {
    struct Item: Identifiable {
        let id = UUID()
        let icon: String
        let title: String
        /// Stable identity for VoiceOver and UI tests, when a caller needs one.
        var identifier: String?
        let action: () -> Void
    }

    let items: [Item]

    private let columns = [
        GridItem(.flexible(), spacing: 8),
        GridItem(.flexible(), spacing: 8),
        GridItem(.flexible(), spacing: 8),
        GridItem(.flexible(), spacing: 8),
    ]

    var body: some View {
        LazyVGrid(columns: columns, spacing: 8) {
            ForEach(items) { item in
                Button(action: item.action) {
                    VStack(spacing: 6) {
                        Image(systemName: item.icon)
                            .font(.system(size: 18, weight: .medium))
                            .foregroundStyle(TomatoBrand.solid)
                        Text(item.title)
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(TomatoInk.secondary)
                    }
                    .padding(.vertical, 12)
                    .frame(maxWidth: .infinity)
                    .background(TomatoSurface.page, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(TomatoLine.hairline, lineWidth: 1))
                }
                .buttonStyle(TomatoPressableStyle())
                .accessibilityIdentifier(item.identifier ?? "")
            }
        }
        .padding(.vertical, 12)
    }
}

/// Category filter chip row `.filters`: horizontal scroll, hidden indicator;
/// selected = signature gradient + on-red text.
struct CloudFilterChip: View {
    let options: [String]
    let selected: String
    let onSelect: (String) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(options, id: \.self) { option in
                    let on = option == selected
                    Button {
                        onSelect(option)
                    } label: {
                        Text(CloudAgentSeed.label(for: option))
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(on ? TomatoInk.onRed : TomatoInk.secondary)
                            .padding(.horizontal, 14)
                            .frame(minHeight: 36)
                            .background(
                                on ? AnyShapeStyle(TomatoGradient.signature) : AnyShapeStyle(TomatoSurface.card),
                                in: Capsule()
                            )
                            .overlay(Capsule().strokeBorder(on ? Color.clear : TomatoLine.hairline, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 18)
        }
    }
}

/// `.toast`: ink capsule, paper text, 13/600; the parent hides it after 1800ms.
struct CloudToast: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(TomatoSurface.page)
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .background(TomatoInk.primary, in: Capsule())
            .accessibilityElement(children: .combine)
    }
}

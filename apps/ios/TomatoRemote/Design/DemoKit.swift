//
//  DemoKit.swift
//  Tomato Remote
//
//  SwiftUI components ported 1:1 from the approved concept demo
//  (concept-demo/番茄调度台.html). Each view mirrors one demo DOM node + its CSS
//  so the native app reproduces the demo's content, components and interactions
//  pixel-for-pixel. Values below are taken verbatim from the demo stylesheet.
//

import SwiftUI

// MARK: - Chip flow (demo .ph-chips flex-wrap)

/// demo `.ph-chips{display:flex;gap:8px;flex-wrap:wrap}`: chips keep their
/// intrinsic single-line width and the row wraps whole chips, never the text
/// inside a chip.
private struct DemoChipFlow: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let maxWidth = proposal.width ?? .infinity
        var x: CGFloat = 0
        var y: CGFloat = 0
        var rowHeight: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x > 0, x + size.width > maxWidth {
                x = 0
                y += rowHeight + spacing
                rowHeight = 0
            }
            x += size.width + spacing
            rowHeight = max(rowHeight, size.height)
        }
        return CGSize(width: maxWidth == .infinity ? max(x - spacing, 0) : maxWidth, height: y + rowHeight)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX
        var y = bounds.minY
        var rowHeight: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x > bounds.minX, x + size.width > bounds.maxX {
                x = bounds.minX
                y += rowHeight + spacing
                rowHeight = 0
            }
            view.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing
            rowHeight = max(rowHeight, size.height)
        }
    }
}

// MARK: - Page head (demo .page-head)

/// demo .page-head: medal + title + sub + optional action, then a chips row,
/// a left gradient spine and a top-right tech flare.
struct DemoPageHead<Action: View>: View {
    let icon: String
    let title: String
    var sub: String?
    var chips: [(color: Color?, label: String, value: String)] = []
    @ViewBuilder var action: () -> Action

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 13) {
                Image(systemName: icon)
                    .font(.system(size: 20, weight: .semibold))
                    .foregroundStyle(TomatoInk.onRed)
                    .frame(width: 42, height: 42)
                    .background(TomatoGradient.signature, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .shadow(color: TomatoShadow.glow.color, radius: 10, x: 0, y: 4)
                VStack(alignment: .leading, spacing: 3) {
                    Text(title)
                        .font(.title3.weight(.heavy))
                        .foregroundStyle(TomatoInk.primary)
                    if let sub {
                        Text(sub)
                            .font(.caption)
                            .foregroundStyle(TomatoInk.secondary)
                    }
                }
                Spacer(minLength: 8)
                action()
            }
            if !chips.isEmpty {
                DemoChipFlow(spacing: 8) {
                    ForEach(chips.indices, id: \.self) { i in
                        let c = chips[i]
                        HStack(spacing: 5) {
                            if let color = c.color {
                                Circle().fill(color).frame(width: 7, height: 7)
                            }
                            Text(c.label)
                                .font(.caption)
                                .foregroundStyle(TomatoInk.secondary)
                            Text(c.value)
                                .font(.caption.weight(.bold).monospacedDigit())
                                .foregroundStyle(TomatoInk.primary)
                        }
                        .lineLimit(1)
                        .fixedSize(horizontal: true, vertical: false)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 5)
                        .background(TomatoSurface.variant, in: Capsule())
                    }
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 15)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(TomatoSurface.card)
        .overlay(alignment: .topTrailing) {
            Circle()
                .fill(RadialGradient(colors: [TomatoBrand.solid.opacity(0.16), .clear], center: .center, startRadius: 0, endRadius: 70))
                .frame(width: 140, height: 90)
                .offset(x: 30, y: -30)
                .allowsHitTesting(false)
        }
        .clipShape(RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous).strokeBorder(TomatoLine.hairline, lineWidth: 1))
        .overlay(alignment: .leading) {
            UnevenRoundedRectangle(topLeadingRadius: TomatoCorner.card, bottomLeadingRadius: TomatoCorner.card)
                .fill(TomatoGradient.spine)
                .frame(width: 4)
        }
        .clipShape(RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous))
    }
}

extension DemoPageHead where Action == EmptyView {
    init(icon: String, title: String, sub: String? = nil, chips: [(color: Color?, label: String, value: String)] = []) {
        self.init(icon: icon, title: title, sub: sub, chips: chips) { EmptyView() }
    }
}

// MARK: - Live card (demo .live)

/// demo .live: signature-gradient panel, white text, pulse + phase, title,
/// tool ticker, and a round meter; chevron top-right.
struct DemoLiveCard: View {
    let phase: String
    let title: String
    let ticker: String
    let round: Int
    let max: Int
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 7) {
                    Circle().fill(Color.white).frame(width: 8, height: 8)
                        .shadow(color: .white.opacity(0.8), radius: 4)
                    Text("正在发生 · \(phase)")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(Color.white.opacity(0.9))
                    Spacer()
                    Image(systemName: "chevron.right")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Color.white.opacity(0.85))
                }
                Text(title)
                    .font(.headline.weight(.bold))
                    .foregroundStyle(Color.white)
                    .lineLimit(1)
                Text(ticker)
                    .font(.caption.monospaced())
                    .foregroundStyle(Color.white.opacity(0.8))
                    .lineLimit(1)
                HStack(spacing: 10) {
                    GeometryReader { geo in
                        ZStack(alignment: .leading) {
                            Capsule().fill(Color.white.opacity(0.28))
                            Capsule().fill(Color.white)
                                // A Host that reports round 0 (or more rounds than
                                // the cap) must still draw a non-negative bar: a
                                // ratio outside 0…1 is an invalid frame width.
                                .frame(width: geometryWidth(geo, round: round, max: max))
                        }
                    }
                    .frame(height: 6)
                    Text("第 \(round) / \(max) 轮")
                        .font(.caption.weight(.bold).monospacedDigit())
                        .foregroundStyle(Color.white)
                }
                .padding(.top, 4)
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(TomatoGradient.signature)
            .overlay(
                // scanline + grid tech texture
                LinearGradient(colors: [.white.opacity(0.06), .clear], startPoint: .top, endPoint: .bottom)
            )
            .clipShape(RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous))
            .shadow(color: TomatoShadow.glow.color, radius: TomatoShadow.glow.radius, x: 0, y: TomatoShadow.glow.y)
        }
        .buttonStyle(TomatoPressableStyle())
    }

    /// Fill width of the round meter, clamped to the bar so a Host that reports
    /// an out-of-range round can never ask for a negative or non-finite frame.
    /// - Parameters:
    ///   - geo: the meter's own geometry, which supplies the bar width.
    ///   - round: rounds started, as the Host reported them.
    ///   - max: the round cap, or a value below one when the goal is open-ended.
    /// - Returns: a width in `0...geo.size.width`.
    private func geometryWidth(_ geo: GeometryProxy, round: Int, max: Int) -> CGFloat {
        guard geo.size.width.isFinite, geo.size.width > 0, max > 0 else { return 0 }
        let ratio = CGFloat(round) / CGFloat(max)
        guard ratio.isFinite else { return 0 }
        return geo.size.width * min(1, Swift.max(0, ratio))
    }
}

// MARK: - Section head / group / vine

/// demo .section-head: title left, link/micro right.
struct DemoSectionHead<Trailing: View>: View {
    let title: String
    @ViewBuilder var trailing: () -> Trailing

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(title)
                .font(.subheadline.weight(.bold))
                .foregroundStyle(TomatoInk.primary)
            Spacer(minLength: 6)
            trailing()
        }
        .padding(.horizontal, 18)
        .padding(.bottom, 10)
    }
}

extension DemoSectionHead where Trailing == EmptyView {
    init(title: String) {
        self.init(title: title) { EmptyView() }
    }
}

/// demo .group: icon + name + trailing count.
struct DemoGroup: View {
    var icon: String?
    let title: String
    var count: Int?
    /// Live/running group head: brand-red icon + title + wash count badge.
    /// Normal heads keep demo `.group` (svg tomato, title mute, count faint).
    var emphasized: Bool = false

    var body: some View {
        HStack(spacing: 8) {
            if let icon {
                Image(systemName: icon)
                    .font(.caption.weight(.bold))
                    // demo .group svg{color:var(--tomato)}
                    .foregroundStyle(TomatoBrand.solid)
            }
            Text(title)
                .font(.caption.weight(.bold))
                .foregroundStyle(emphasized ? TomatoBrand.solid : TomatoInk.secondary)
            if let count {
                Spacer()
                if emphasized {
                    Text("\(count)")
                        .font(.caption.weight(.bold).monospacedDigit())
                        .foregroundStyle(TomatoBrand.solid)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2)
                        .background(TomatoGradient.softWash, in: Capsule())
                        .overlay(Capsule().strokeBorder(TomatoLine.brandSoft, lineWidth: 1))
                } else {
                    Text("\(count)")
                        .font(.caption.weight(.semibold).monospacedDigit())
                        .foregroundStyle(TomatoInk.tertiary)
                }
            }
        }
        .padding(.horizontal, 18)
        .padding(.top, 18)
        .padding(.bottom, 8)
    }
}

/// demo .vine node states.
enum DemoVineState { case done, open, live }

/// demo .vine: vertical rail + state dots + t/d/when.
struct DemoVine: View {
    struct Node: Identifiable {
        let id = UUID()
        let state: DemoVineState
        let t: String
        let d: String
        let when: String
    }

    let nodes: [Node]

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(nodes) { node in
                HStack(alignment: .top, spacing: 12) {
                    Circle()
                        .fill(dotFill(node.state))
                        .frame(width: 10, height: 10)
                        .overlay(Circle().strokeBorder(dotBorder(node.state), lineWidth: 2))
                        .padding(.top, 5)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(node.t).font(.subheadline.weight(.semibold)).foregroundStyle(TomatoInk.primary)
                            .lineLimit(1).truncationMode(.tail)
                        Text(node.d).font(.caption).foregroundStyle(TomatoInk.secondary)
                            .lineLimit(2).truncationMode(.tail)
                        Text(node.when).font(.caption.monospacedDigit()).foregroundStyle(TomatoInk.tertiary)
                    }
                    Spacer(minLength: 0)
                }
                .padding(.vertical, 8)
            }
        }
        .padding(.leading, 26)
        .padding(.horizontal, 18)
        .overlay(alignment: .leading) {
            Rectangle().fill(TomatoLine.strong).frame(width: 2)
                .padding(.leading, 8 + 18)
                .padding(.vertical, 8)
        }
    }

    private func dotFill(_ s: DemoVineState) -> Color {
        switch s {
        case .done: TomatoContainer.success.label
        case .open: TomatoSurface.card
        case .live: TomatoBrand.solid
        }
    }

    private func dotBorder(_ s: DemoVineState) -> Color {
        switch s {
        case .done: TomatoContainer.success.label
        case .open: TomatoBrand.solid
        case .live: TomatoBrand.solid
        }
    }
}

// MARK: - Rows / plain / pill / switch

/// demo .row: card row with chip-ico, grow(t/d/micro), trailing.
struct DemoRow<Trailing: View>: View {
    var icon: String
    var neutral: Bool = false
    var wash: Bool = false
    let title: String
    var desc: String?
    var micro: String?
    /// Stable identity for VoiceOver and UI tests. Applied to the row's own
    /// button: an identifier on a wrapper renames the container instead, which
    /// left the row unreachable by its own identity.
    var identifier: String?
    @ViewBuilder var trailing: () -> Trailing
    var action: (() -> Void)?

    var body: some View {
        Button(action: { action?() }) {
            HStack(spacing: 12) {
                Image(systemName: icon)
                    .font(.system(size: 16, weight: .medium))
                    .foregroundStyle(neutral ? TomatoInk.secondary : TomatoBrand.solid)
                    .frame(width: 36, height: 36)
                    .background(neutral ? TomatoSurface.page : TomatoBrand.soft, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(TomatoInk.primary).lineLimit(1)
                    if let desc {
                        Text(desc).font(.caption).foregroundStyle(TomatoInk.secondary).lineLimit(1)
                    }
                    if let micro {
                        Text(micro).font(.caption.monospacedDigit()).foregroundStyle(TomatoInk.tertiary).lineLimit(1)
                    }
                }
                Spacer(minLength: 6)
                trailing()
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .frame(minHeight: 56)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(wash ? AnyShapeStyle(TomatoGradient.softWash) : AnyShapeStyle(TomatoSurface.card))
            .clipShape(RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous)
                .strokeBorder(wash ? TomatoLine.brandSoft : TomatoLine.hairline, lineWidth: 1))
        }
        .buttonStyle(TomatoPressableStyle())
        .accessibilityIdentifier(identifier ?? "")
    }
}

extension DemoRow where Trailing == EmptyView {
    init(
        icon: String,
        neutral: Bool = false,
        wash: Bool = false,
        title: String,
        desc: String? = nil,
        micro: String? = nil,
        action: (() -> Void)? = nil
    ) {
        self.init(
            icon: icon,
            neutral: neutral,
            wash: wash,
            title: title,
            desc: desc,
            micro: micro,
            trailing: { EmptyView() },
            action: action
        )
    }
}

/// demo .plain: borderless history row with top divider.
struct DemoPlain: View {
    var icon: String = "checkmark"
    let title: String
    var desc: String?
    var when: String?
    /// Stable identity for VoiceOver and UI tests, applied to the row's own
    /// button: an identifier on the wrapper renames the container, which left
    /// the button unreachable by the identity a caller set.
    var identifier: String?
    var action: (() -> Void)?

    var body: some View {
        Button(action: { action?() }) {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: icon)
                    .font(.footnote)
                    .foregroundStyle(TomatoInk.tertiary)
                    .padding(.top, 2)
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(TomatoInk.primary)
                    if let desc {
                        Text(desc).font(.caption).foregroundStyle(TomatoInk.secondary).lineLimit(1)
                    }
                }
                Spacer(minLength: 6)
                if let when {
                    Text(when).font(.caption.monospacedDigit()).foregroundStyle(TomatoInk.tertiary).padding(.top, 2)
                }
            }
            .padding(.horizontal, 4)
            .padding(.vertical, 10)
            .frame(minHeight: 48)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier ?? "")
    }
}

/// demo .pill states.
enum DemoPillState { case run, ok, bad, warn, idle }

extension DemoPillState {
    /// The leading 12px icon demo `pill()` draws per state, mapped to SF
    /// Symbols. `idle` (the fallback pill) carries no icon in the demo.
    var demoIcon: String? {
        switch self {
        case .run: "bolt.fill"
        case .ok: "checkmark"
        case .bad: "xmark"
        case .warn: "pause.fill"
        case .idle: nil
        }
    }
}

struct DemoPill: View {
    let text: String
    var state: DemoPillState = .idle
    /// demo `pill()` leads with a 12px icon; `nil` keeps the text-only look
    /// existing call sites already use.
    var icon: String?

    var body: some View {
        HStack(spacing: 4) {
            if let icon {
                Image(systemName: icon)
                    .font(.system(size: 11, weight: .bold))
            }
            Text(text)
                .font(.caption.weight(.bold))
        }
        .foregroundStyle(fg)
        .padding(.horizontal, 9)
        .padding(.vertical, 3)
        .background(bg, in: Capsule())
        .overlay(Capsule().strokeBorder(border, lineWidth: 1))
    }

    private var fg: Color {
        switch state {
        case .run, .bad: TomatoBrand.deep
        case .ok: TomatoContainer.success.label
        case .warn: TomatoContainer.warning.label
        case .idle: TomatoInk.secondary
        }
    }

    private var bg: Color {
        switch state {
        case .run, .bad: TomatoBrand.soft
        case .ok: TomatoContainer.success.fill
        case .warn: TomatoContainer.warning.fill
        case .idle: TomatoSurface.page
        }
    }

    private var border: Color {
        switch state {
        case .run, .bad: TomatoLine.brandSoft
        case .ok, .warn: .clear
        case .idle: TomatoLine.hairline
        }
    }
}

/// demo .switch: capsule track + thumb; on = brand gradient.
struct DemoSwitch: View {
    let on: Bool
    let toggle: () -> Void

    var body: some View {
        Button(action: toggle) {
            ZStack(alignment: on ? .trailing : .leading) {
                Capsule()
                    .fill(on ? AnyShapeStyle(TomatoGradient.signature) : AnyShapeStyle(TomatoLine.strong))
                    .frame(width: 46, height: 28)
                Circle().fill(Color.white).frame(width: 24, height: 24).padding(.horizontal, 2)
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(on ? "开" : "关")
    }
}

// MARK: - Filters / search / empty / memory

/// demo .fchip row.
struct DemoFilters: View {
    let options: [String]
    let selected: String
    let onSelect: (String) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(options, id: \.self) { opt in
                    let on = opt == selected
                    Text(opt)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(on ? TomatoSurface.page : TomatoInk.secondary)
                        .padding(.horizontal, 14)
                        .frame(minHeight: 36)
                        .background(on ? TomatoInk.primary : TomatoSurface.card, in: Capsule())
                        .overlay(Capsule().strokeBorder(on ? TomatoInk.primary : TomatoLine.hairline, lineWidth: 1))
                        .onTapGesture { onSelect(opt) }
                }
            }
            .padding(.horizontal, 18)
        }
    }
}

/// demo .search.
struct DemoSearch: View {
    @Binding var text: String
    var placeholder: String
    var focused: FocusState<Bool>.Binding

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.footnote)
                .foregroundStyle(TomatoInk.tertiary)
            TextField(placeholder, text: $text)
                .font(.subheadline)
                .foregroundStyle(TomatoInk.primary)
                .focused(focused)
        }
        .padding(.horizontal, 12)
        .frame(minHeight: 44)
        .background(TomatoSurface.card, in: RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous).strokeBorder(TomatoLine.hairline, lineWidth: 1))
    }
}

/// demo .empty.
struct DemoEmpty: View {
    let icon: String
    let title: String
    let desc: String

    var body: some View {
        VStack(spacing: 10) {
            Image(systemName: icon)
                .font(.system(size: 22, weight: .medium))
                .foregroundStyle(TomatoInk.secondary)
                .frame(width: 54, height: 54)
                .background(TomatoSurface.variant, in: RoundedRectangle(cornerRadius: TomatoCorner.control, style: .continuous))
            Text(title).font(.headline).foregroundStyle(TomatoInk.primary)
            Text(desc).font(.footnote).foregroundStyle(TomatoInk.secondary).multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 28)
        .padding(.horizontal, 24)
    }
}

/// demo .mem.cand: wash card, kind + scope, val, confirm/ignore actions.
struct DemoMemCand: View {
    let scope: String
    let val: String
    let onConfirm: () -> Void
    let onIgnore: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Image(systemName: "brain.head.profile").font(.caption.weight(.bold))
                Text("Agent 想记住").font(.caption.weight(.bold))
                Spacer()
                Text(scope)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(TomatoInk.secondary)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 1)
                    .background(TomatoSurface.card, in: Capsule())
                    .overlay(Capsule().strokeBorder(TomatoLine.hairline, lineWidth: 1))
            }
            .foregroundStyle(TomatoBrand.deep)
            Text(val).font(.subheadline.weight(.semibold)).foregroundStyle(TomatoInk.primary).lineSpacing(3)
            HStack(spacing: 8) {
                Button(action: onConfirm) {
                    HStack(spacing: 5) {
                        Image(systemName: "checkmark").font(.caption.weight(.bold))
                        Text("确认").font(.caption.weight(.bold))
                    }
                    .foregroundStyle(Color.white)
                    .padding(.horizontal, 12)
                    .frame(minHeight: 36)
                    .background(TomatoContainer.success.label, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                }
                Button(action: onIgnore) {
                    Text("忽略").font(.caption.weight(.bold))
                        .foregroundStyle(TomatoInk.primary)
                        .padding(.horizontal, 12)
                        .frame(minHeight: 36)
                        .background(TomatoSurface.card, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 11, style: .continuous).strokeBorder(TomatoLine.hairline, lineWidth: 1))
                }
            }
            .padding(.top, 6)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(TomatoGradient.softWash)
        .clipShape(RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous).strokeBorder(TomatoLine.brandSoft, lineWidth: 1))
    }
}

// MARK: - Dock (demo fixed bottom 5-tab)

/// demo dock: fixed bottom bar, five tabs, selected carries brand + indicator.
struct DemoDock: View {
    struct Tab: Identifiable {
        let id: String
        let icon: String
        let label: String
    }

    let tabs: [Tab]
    let selected: String
    let onSelect: (String) -> Void

    var body: some View {
        HStack(spacing: 0) {
            ForEach(tabs) { tab in
                let on = tab.id == selected
                Button { onSelect(tab.id) } label: {
                    VStack(spacing: 3) {
                        Image(systemName: tab.icon)
                            .font(.system(size: 22, weight: on ? .semibold : .regular))
                        Text(tab.label)
                            .font(.system(size: 11, weight: on ? .heavy : .semibold))
                        // demo .tab .ind：选中态在 label 下方的 16x3 渐变高亮条。
                        RoundedRectangle(cornerRadius: 2, style: .continuous)
                            .fill(on ? AnyShapeStyle(TomatoGradient.signature) : AnyShapeStyle(Color.clear))
                            .frame(width: 16, height: 3)
                            .padding(.top, 1)
                    }
                    .foregroundStyle(on ? TomatoBrand.solid : TomatoInk.tertiary)
                    .frame(maxWidth: .infinity, minHeight: 52)
                    .padding(.top, 7)
                    .padding(.bottom, 5)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("app.tab.\(tab.id)")
                .accessibilityLabel(tab.label)
                .accessibilityAddTraits(on ? [.isSelected] : [])
            }
        }
        .padding(.horizontal, 6)
        .padding(.top, 6)
        .padding(.bottom, 6)
        // demo .dock padding:6px 6px calc(6px + env(safe-area-inset-bottom))：
        // 背景必须铺到物理底边（含 home indicator 安全区），否则安全区露出
        // page 色形成一条无背景空带。
        .background {
            LinearGradient(
                colors: [TomatoBrand.solid.opacity(0.08), Color.clear],
                startPoint: .top,
                endPoint: UnitPoint(x: 0.5, y: 0.46)
            )
            .ignoresSafeArea(edges: .bottom)
        }
        .background {
            TomatoSurface.card
                .ignoresSafeArea(edges: .bottom)
        }
        // demo .dock border-top：上层红色渐变描边（左亮右暗）。
        .overlay(alignment: .top) {
            Rectangle()
                .fill(LinearGradient(colors: [TomatoBrand.solid, TomatoLine.brandSoft], startPoint: .leading, endPoint: .trailing))
                .frame(height: 1)
        }
    }
}

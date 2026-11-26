//
//  PhoneGreetingChips.swift
//  Tomato Remote
//
//  Marketing scenario chips rendered in the empty chat greeting. Mirrors the
//  concept demo `.fchip` / `.ph-chips` (capsule, card fill, 1px hairline
//  outline, 13pt semibold mute copy, min-height 36, gap 8, whole-chip wrap).
//  `GreetingChipFlow` is a small wrapping Layout because DemoKit's flow row is
//  private and the existing `DemoFilters` strip scrolls horizontally instead
//  of wrapping.
//

import SwiftUI

/// Whole-chip wrapping flow: chips keep their intrinsic single-line width and
/// the row drops a chip to the next line instead of wrapping its text.
struct GreetingChipFlow: Layout {
    /// Row and column gap, matching the demo `.ph-chips{gap:8px}`.
    var spacing: CGFloat = 8

    func sizeThatFits(
        proposal: ProposedViewSize,
        subviews: Subviews,
        cache: inout Void
    ) -> CGSize {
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
        return CGSize(
            width: maxWidth == .infinity ? max(x - spacing, 0) : maxWidth,
            height: y + rowHeight
        )
    }

    func placeSubviews(
        in bounds: CGRect,
        proposal: ProposedViewSize,
        subviews: Subviews,
        cache: inout Void
    ) {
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

/// One marketing scenario chip. Tap fills the composer draft; it never sends.
struct GreetingChip: View {
    let title: String
    let prompt: String
    let identifier: String
    let onTap: (String) -> Void

    var body: some View {
        Button {
            onTap(prompt)
        } label: {
            Text(title)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(AgentTheme.mute)
                .frame(minHeight: 36)
                .padding(.horizontal, 14)
                .background(AgentTheme.surface, in: Capsule())
                .overlay(Capsule().strokeBorder(AgentTheme.border, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }
}

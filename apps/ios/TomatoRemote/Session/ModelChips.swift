//
//  ModelChips.swift
//  Tomato Remote
//
//  The composer's two model chips, drawn the way the demo composer draws its
//  `.cchip`: the soft wash fill with the wash-line outline, the brand glyph,
//  the name in use, and a quiet chevron.
//

import SwiftUI

/// Name of the model the next message uses.
struct ModelChoiceChip: View {
    /// Catalog name, or the model id before the catalog loads.
    let title: String
    /// Whether the Host is already recording another choice.
    var isBusy = false
    /// Accessibility identifier, so a screen with its own model source can be
    /// addressed without colliding with another composer's chip.
    var identifier = "composer.model"
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 6) {
                Image(systemName: "cpu")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(TomatoBrand.solid)
                Text(title)
                    .font(.system(size: 12, weight: .semibold))
                    .lineLimit(1)
                    .truncationMode(.middle)
                    // A long provider id truncates here; the sheet still reads
                    // the full name.
                    .frame(maxWidth: 190, alignment: .leading)
                if isBusy {
                    ProgressView()
                        .controlSize(.mini)
                } else {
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
        .accessibilityIdentifier(identifier)
        .accessibilityLabel("选择模型")
        .accessibilityValue(title)
    }
}

/// Reasoning level the next message uses.
struct EffortChoiceChip: View {
    /// Wording for the level, already resolved by the screen.
    let title: String
    /// Whether the model reasons at all at this level.
    var isActive = false
    /// Accessibility identifier, for the composer that owns this chip.
    var identifier = "composer.effort"
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 6) {
                Image(systemName: "brain")
                    .font(.system(size: 12, weight: .medium))
                Text(title)
                    .font(.system(size: 12, weight: .semibold))
                    .lineLimit(1)
            }
            .foregroundStyle(isActive ? TomatoBrand.deep : TomatoInk.secondary)
            .padding(.horizontal, 12)
            .frame(minHeight: 34)
            .background(
                isActive ? AnyShapeStyle(TomatoGradient.softWash) : AnyShapeStyle(TomatoSurface.card),
                in: Capsule()
            )
            .overlay(
                Capsule().strokeBorder(
                    isActive ? TomatoLine.brandSoft : TomatoLine.hairline,
                    lineWidth: 1
                )
            )
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
        .accessibilityLabel("推理等级")
        .accessibilityValue(title)
    }
}

# Agent Note: A wide markdown table keeps its horizontal scroll at rest, so a clipped table stays readable

Status: implemented

English | [中文](2026-12-07-markdown-wide-table-scroll-reachability.zh.md)

## Problem

A conversation reply whose table is wider than the message column showed the table cut off at the column's right edge — the last visible column's glyphs sliced mid-character — with no scrollbar and no way to read the hidden columns. The table was a `md-table-wide` wrapper (four or more columns), which on a hover-capable input rested at `overflow-x: hidden` and switched to `scroll` on hover or keyboard focus, because Chromium never repaints state-conditioned scrollbar styles and the reveal therefore toggled `overflow-x` itself (the archived [wide-table feature note](../../archived/feature/2026-08-19-web-markdown-wide-table-view.md)).

Two consequences of that resting state made the clipped part unreachable:

- An `overflow-x: hidden` box ignores the wheel and trackpad, so the hidden columns needed the pointer to rest on the table before anything could be scrolled; the clip itself looks like truncated text and offers no hint that more exists.
- The breakout that widens these tables uses container-query units and clamps to neutral when the transcript is no wider than the message column — an embedded conversation, or a column dragged to its maximum. There the wrapper is exactly the column and every column past it lives behind the wrapper's own scroll, which the resting state then denied.

The same wrapper styles every `MarkdownText` surface, not only the chat transcript's `.body`: tool cards, compaction bodies, plan previews, and detail documents render wide tables with no chat-scoped breakout at all, so the unreachable clip applied to each of them.

## Decision

A wide wrapper now scrolls at every input state: `overflow-x` stays `auto` from the base rule, the hover/focus toggle is gone, and the resting bottom padding reserves the themed bar's height (`--tomato-scrollbar-width`) so the bar an overflowing table paints fills that reservation instead of moving the content below. The bar is painted only while the table actually overflows, so a wide table that fits keeps the plain resting look it always had. The renderer's explicit `tabindex="0"` and the `:focus-visible` ring stay: they keep the keyboard entry stable whether or not the current content overflows.

## Alternatives considered

**Keep the hover reveal and add an edge fade as the affordance.** Rejected: a fade advertises the clip but leaves the hidden content unreachable — the resting box still ignores the wheel, so the table would only be readable by first finding the hover target.

**Measure each table's overflow in the renderer and paint the bar only when it lacks room.** Rejected: CSS already expresses it. `overflow-x: auto` with the themed WebKit bar paints a bar exactly when the scroll range is non-empty, and the archived note's reason to avoid per-table observers still holds.

**Pick the wide arm by measured overflow instead of the column count.** Rejected: the column-count discriminator was not the defect. A sub-four-column table fills the column and wraps by construction, so it cannot lose content to the clip; the missing affordance was in the wide arm's resting state.

## Consequences

A table that does not fit its column is reachable by wheel, trackpad, gesture, and arrow keys without hovering or focusing it first, and the bar is visible while it overflows. A wide table that fits is unchanged apart from the reserved bar height it already carried at rest. `apps/web/tests/markdown-wide-table.e2e.ts` replaces the hover-only scrollbar case with resting reachability (computed `overflow-x`, the reserved bar height, a wheel scroll, and the last column inside the wrapper once scrolled) and adds the no-spare-width arm where the breakout clamps to neutral; the touch lane keeps asserting the same properties without hover.

## Related

- [Web markdown wide tables fill the column by count, wide ones break out](../../archived/feature/2026-08-19-web-markdown-wide-table-view.md) — the arm split and breakout this change keeps.
- [Web markdown incremental AST renderer](../../archived/architecture/2026-08-06-web-markdown-incremental-ast-renderer.md) — the renderer that emits the wrapper.
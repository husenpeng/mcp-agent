// @vitest-environment jsdom
// The rail is the table's only horizontal scrollbar, so its geometry and drag
// mapping are asserted as behavior over stubbed scroll metrics: jsdom lays out
// nothing, and the numbers here are the values a real engine reports.
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  TableScroller, tableScrollTarget, tableThumbGeometry,
} from '../src/markdown/TableScroller.tsx'

afterEach(cleanup)

/** Scroll metrics jsdom cannot compute. */
interface Metrics {
  readonly scrollWidth: number
  readonly clientWidth: number
  readonly scrollLeft: number
}

/**
 * Pin one element's horizontal metrics.
 * @param element - element to stub.
 * @param metrics - values the engine would report.
 */
function stubMetrics(element: Element, metrics: Metrics): void {
  for (const [key, value] of Object.entries(metrics)) {
    Object.defineProperty(element, key, { value, configurable: true, writable: true })
  }
}

/**
 * Render the scroller around a fixed-size table.
 * @returns the frame's parts.
 */
function mount(): { scroller: HTMLElement; rail: HTMLElement; thumb: HTMLElement } {
  const { container } = render(
    <TableScroller>
      <table>
        <tbody>
          <tr><td>cell</td></tr>
        </tbody>
      </table>
    </TableScroller>,
  )
  const frame = container.firstElementChild!
  return {
    scroller: frame.children[0] as HTMLElement,
    rail: frame.children[1] as HTMLElement,
    thumb: frame.children[1]?.firstElementChild as HTMLElement,
  }
}

/**
 * Give the rail a measured width and a left edge for pointer math.
 * @param rail - the rail element.
 * @param width - its width in pixels.
 */
function stubRail(rail: HTMLElement, width: number): void {
  Object.defineProperty(rail, 'clientWidth', { value: width, configurable: true })
  Object.defineProperty(rail, 'getBoundingClientRect', {
    value: () => ({ left: 100, width, top: 0, right: 100 + width, bottom: 8, height: 8, x: 100, y: 0 }),
    configurable: true,
  })
}

/**
 * Give the thumb the width the sync pass last wrote, as layout would.
 * @param thumb - the thumb element.
 * @param width - its width in pixels.
 */
function stubThumb(thumb: HTMLElement, width: number): void {
  Object.defineProperty(thumb, 'offsetWidth', { value: width, configurable: true })
  Object.defineProperty(thumb, 'getBoundingClientRect', {
    value: () => ({ left: 100, width, top: 0, right: 100 + width, bottom: 8, height: 8, x: 100, y: 0 }),
    configurable: true,
  })
}

describe('tableThumbGeometry', () => {
  it('hides the bar when the table fits', () => {
    expect(tableThumbGeometry({ scrollWidth: 400, clientWidth: 400, scrollLeft: 0 }, 300)).toBeNull()
    // A one-pixel residual is the engine's rounding, not a scrollable column.
    expect(tableThumbGeometry({ scrollWidth: 401, clientWidth: 400, scrollLeft: 0 }, 300)).toBeNull()
  })

  it('hides the bar before layout gives the rail a width', () => {
    expect(tableThumbGeometry({ scrollWidth: 800, clientWidth: 400, scrollLeft: 0 }, 0)).toBeNull()
  })

  it('sizes the thumb by the visible fraction and offsets it by scroll position', () => {
    expect(tableThumbGeometry({ scrollWidth: 800, clientWidth: 400, scrollLeft: 0 }, 300))
      .toEqual({ width: 150, offset: 0 })
    expect(tableThumbGeometry({ scrollWidth: 800, clientWidth: 400, scrollLeft: 200 }, 300))
      .toEqual({ width: 150, offset: 75 })
    // Scrolled past the end (a stale metric) still parks at the track's end.
    expect(tableThumbGeometry({ scrollWidth: 800, clientWidth: 400, scrollLeft: 900 }, 300))
      .toEqual({ width: 150, offset: 150 })
    expect(tableThumbGeometry({ scrollWidth: 900, clientWidth: 400, scrollLeft: -20 }, 300))
      .toEqual({ width: 400 / 900 * 300, offset: 0 })
  })

  it('keeps a grabbable minimum thumb on a very long table', () => {
    // 20 000 columns worth of table: the proportional thumb is far below 24px.
    expect(tableThumbGeometry({ scrollWidth: 20_000, clientWidth: 400, scrollLeft: 0 }, 300))
      .toEqual({ width: 24, offset: 0 })
    // A rail narrower than the minimum never lets the thumb leave the track.
    expect(tableThumbGeometry({ scrollWidth: 20_000, clientWidth: 400, scrollLeft: 0 }, 12))
      .toEqual({ width: 12, offset: 0 })
  })
})

describe('tableScrollTarget', () => {
  const view = { scrollWidth: 1000, clientWidth: 400 }

  it('maps the track onto the scroll range', () => {
    expect(tableScrollTarget(view, 300, 120, 0)).toBe(0)
    expect(tableScrollTarget(view, 300, 120, 90)).toBe(300)
    expect(tableScrollTarget(view, 300, 120, 180)).toBe(600)
  })

  it('clamps a pointer past either end', () => {
    expect(tableScrollTarget(view, 300, 120, -50)).toBe(0)
    expect(tableScrollTarget(view, 300, 120, 999)).toBe(600)
  })

  it('stays put without a scroll range or thumb travel', () => {
    expect(tableScrollTarget({ scrollWidth: 400, clientWidth: 400 }, 300, 120, 90)).toBe(0)
    expect(tableScrollTarget(view, 120, 120, 90)).toBe(0)
  })
})

/** One stubbed observer instance the test drives by hand. */
interface ObserverStub {
  /** Re-run the observed change the engine would report. */
  refresh: () => void
  /** Targets handed to `observe`. */
  observed: Element[]
  /** Targets released through `unobserve`. */
  unobserved: Element[]
  /** Times disposal ran. */
  disconnects: number
}

/**
 * Install a stubbed ResizeObserver and keep every instance for assertions.
 * @returns the instances created from now on, in order.
 */
function stubObservers(): ObserverStub[] {
  const created: ObserverStub[] = []
  vi.stubGlobal('ResizeObserver', class {
    private readonly callback: () => void
    private readonly stub: ObserverStub
    constructor(callback: () => void) {
      this.callback = callback
      this.stub = {
        refresh: () => { this.callback() },
        observed: [],
        unobserved: [],
        disconnects: 0,
      }
      created.push(this.stub)
    }
    observe(target: Element): void { this.stub.observed.push(target) }
    unobserve(target: Element): void { this.stub.unobserved.push(target) }
    disconnect(): void { this.stub.disconnects += 1 }
  })
  return created
}

describe('TableScroller', () => {
  beforeEach(() => {
    stubObservers()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('renders the table in a focusable scroller with a hidden rail', () => {
    const { scroller, rail } = mount()
    expect(scroller.tabIndex).toBe(0)
    expect(scroller.getAttribute('class')).toContain('tableBreakout')
    expect(rail.hidden).toBe(true)
    expect(rail.getAttribute('aria-hidden')).toBe('true')
  })

  it('paints a thumb that follows the scroll position', () => {
    const { scroller, rail, thumb } = mount()
    // The rail spans the scroller's visible width, so the scroller measures the
    // track: the rail's own width is unavailable while it is hidden.
    stubMetrics(scroller, { scrollWidth: 800, clientWidth: 400, scrollLeft: 0 })
    fireEvent.scroll(scroller)
    expect(rail.hidden).toBe(false)
    expect(thumb.style.width).toBe('200px')
    expect(thumb.style.transform).toBe('translateX(0px)')

    stubMetrics(scroller, { scrollWidth: 800, clientWidth: 400, scrollLeft: 240 })
    fireEvent.scroll(scroller)
    expect(thumb.style.transform).toBe('translateX(120px)')

    stubMetrics(scroller, { scrollWidth: 400, clientWidth: 400, scrollLeft: 0 })
    fireEvent.scroll(scroller)
    expect(rail.hidden).toBe(true)
  })

  it('drops the thumb when the scroller has no width yet', () => {
    const { scroller, rail, thumb } = mount()
    stubMetrics(scroller, { scrollWidth: 800, clientWidth: 0, scrollLeft: 0 })
    fireEvent.scroll(scroller)
    expect(rail.hidden).toBe(true)
    expect(thumb.style.width).toBe('')
  })

  it('re-syncs on a resize report and on window resize', () => {
    const created = stubObservers()
    cleanup()
    const { scroller, rail, thumb } = mount()
    stubMetrics(scroller, { scrollWidth: 800, clientWidth: 400, scrollLeft: 0 })
    stubRail(rail, 300)
    // The scroller's own box is observed for width changes.
    expect(created[0]?.observed).toContain(scroller)
    created[0]?.refresh()
    expect(rail.hidden).toBe(false)
    expect(thumb.style.width).toBe('200px')

    stubMetrics(scroller, { scrollWidth: 1200, clientWidth: 400, scrollLeft: 0 })
    fireEvent(window, new Event('resize'))
    expect(thumb.style.width).toBe('133.33333333333331px')
  })

  it('follows a table node that a settled markdown pass replaces', () => {
    const created = stubObservers()
    const { scroller } = mount()
    stubMetrics(scroller, { scrollWidth: 800, clientWidth: 400, scrollLeft: 0 })
    fireEvent.scroll(scroller)
    const first = scroller.firstElementChild!
    const replacement = document.createElement('table')
    scroller.replaceChildren(replacement)
    fireEvent.scroll(scroller)
    expect(created[0]?.observed).toContain(replacement)
    expect(created[0]?.unobserved).toContain(first)
  })

  it('drags the table to the pressed track position', () => {
    const { scroller, rail, thumb } = mount()
    stubMetrics(scroller, { scrollWidth: 1000, clientWidth: 400, scrollLeft: 0 })
    stubRail(rail, 300)
    stubThumb(thumb, 120)
    fireEvent.scroll(scroller)
    // A press on the middle of the thumb keeps the grabbed point under the pointer.
    fireEvent.pointerDown(rail, { button: 0, clientX: 160 })
    expect(scroller.scrollLeft).toBe(0)
    fireEvent.pointerMove(window, { clientX: 250 })
    expect(scroller.scrollLeft).toBe(300)
    fireEvent.pointerUp(window)
    fireEvent.pointerMove(window, { clientX: 10 })
    expect(scroller.scrollLeft).toBe(300)
  })

  it('jumps to a pressed track position outside the thumb', () => {
    const { scroller, rail, thumb } = mount()
    stubMetrics(scroller, { scrollWidth: 1000, clientWidth: 400, scrollLeft: 0 })
    stubRail(rail, 300)
    stubThumb(thumb, 100)
    fireEvent.scroll(scroller)
    // Past the thumb's right edge: the press centers the thumb under the pointer.
    fireEvent.pointerDown(rail, { button: 0, clientX: 250 })
    expect(scroller.scrollLeft).toBe(300)
    fireEvent.pointerCancel(window)
  })

  it('ignores a secondary-button press', () => {
    const { scroller, rail, thumb } = mount()
    stubMetrics(scroller, { scrollWidth: 1000, clientWidth: 400, scrollLeft: 0 })
    stubRail(rail, 300)
    stubThumb(thumb, 120)
    fireEvent.pointerDown(rail, { button: 2, clientX: 250 })
    expect(scroller.scrollLeft).toBe(0)
  })

  it('leaves the scroll position alone when the rail cannot be measured', () => {
    const { scroller, rail, thumb } = mount()
    stubMetrics(scroller, { scrollWidth: 1000, clientWidth: 400, scrollLeft: 0 })
    stubRail(rail, 300)
    stubThumb(thumb, 300)
    fireEvent.pointerDown(rail, { button: 0, clientX: 250 })
    expect(scroller.scrollLeft).toBe(0)
  })

  it('keeps one drag when a second press lands mid-drag', () => {
    const { scroller, rail, thumb } = mount()
    stubMetrics(scroller, { scrollWidth: 1000, clientWidth: 400, scrollLeft: 0 })
    stubRail(rail, 300)
    stubThumb(thumb, 120)
    fireEvent.scroll(scroller)
    fireEvent.pointerDown(rail, { button: 0, clientX: 160 })
    // The second press is ignored: the first press still owns the pointer.
    fireEvent.pointerDown(rail, { button: 0, clientX: 250 })
    expect(scroller.scrollLeft).toBe(0)
    fireEvent.pointerMove(window, { clientX: 200 })
    expect(scroller.scrollLeft).toBe(40 / 180 * 600)
    fireEvent.pointerUp(window)
  })

  it('releases its listeners and observers on unmount', () => {
    const created = stubObservers()
    const { scroller } = mount()
    stubMetrics(scroller, { scrollWidth: 800, clientWidth: 400, scrollLeft: 0 })
    cleanup()
    expect(created[0]?.disconnects).toBe(1)
  })

  it('runs without a resize observer', () => {
    vi.stubGlobal('ResizeObserver', undefined)
    const { scroller, thumb } = mount()
    stubMetrics(scroller, { scrollWidth: 800, clientWidth: 400, scrollLeft: 0 })
    fireEvent.scroll(scroller)
    expect(thumb.style.width).toBe('200px')
    cleanup()
  })
})

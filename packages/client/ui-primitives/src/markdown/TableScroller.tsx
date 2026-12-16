/**
 * Horizontal scroller for a wide markdown table, with its own painted
 * scrollbar. The table keeps its natural width and clips at the transcript
 * edge, so the bar is the affordance saying the remaining columns exist; the
 * rail below the table is drawn here rather than left to the engine, because a
 * platform whose scrollbars are overlays paints its bar only while a gesture
 * is in flight, which leaves a resting table reading as truncated text.
 */

import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import css from './MarkdownText.module.css'

/** Narrowest thumb a reader can still grab, in pixels. */
const MIN_THUMB_PX = 24

/** One scroll position's thumb geometry. */
export interface TableThumbGeometry {
  /** Thumb width in pixels. */
  width: number
  /** Thumb offset from the track's start, in pixels. */
  offset: number
}

/**
 * Thumb geometry for a scrollbar rail over one scroll position.
 * @param view - the scroller's horizontal metrics.
 * @param trackWidth - the rail's width in pixels.
 * @returns the thumb's width and offset, or null when no bar belongs on screen.
 */
export function tableThumbGeometry(
  view: { readonly scrollWidth: number; readonly clientWidth: number; readonly scrollLeft: number },
  trackWidth: number,
): TableThumbGeometry | null {
  const overflow = view.scrollWidth - view.clientWidth
  if (overflow <= 1 || trackWidth <= 0) return null
  const width = Math.min(trackWidth, Math.max(view.clientWidth / view.scrollWidth * trackWidth, MIN_THUMB_PX))
  const travel = trackWidth - width
  return {
    width,
    offset: travel <= 0 ? 0 : travel * Math.min(Math.max(view.scrollLeft / overflow, 0), 1),
  }
}

/**
 * Horizontal scroll offset a rail pointer x asks for.
 * @param view - the scroller's horizontal metrics.
 * @param trackWidth - the rail's width in pixels.
 * @param thumbWidth - the thumb's width in pixels.
 * @param x - pointer x relative to the rail's start, minus the grabbed thumb offset.
 * @returns the scrollLeft to apply.
 */
export function tableScrollTarget(
  view: { readonly scrollWidth: number; readonly clientWidth: number },
  trackWidth: number,
  thumbWidth: number,
  x: number,
): number {
  const travel = trackWidth - thumbWidth
  const overflow = view.scrollWidth - view.clientWidth
  if (travel <= 0 || overflow <= 0) return 0
  return Math.min(Math.max(x, 0), travel) / travel * overflow
}

/** Props of one table's scroll frame. */
export interface TableScrollerProps {
  /** The rendered `table` element. */
  readonly children: ReactNode
}

/**
 * Render one table in its horizontal scroller and painted scrollbar.
 * @param props - the table element to scroll.
 * @returns the frame, its scroller, and the rail that mirrors the scroller.
 */
export function TableScroller({ children }: TableScrollerProps): ReactNode {
  const view = useRef<HTMLDivElement | null>(null)
  const rail = useRef<HTMLDivElement | null>(null)
  const thumb = useRef<HTMLSpanElement | null>(null)

  useEffect(() => {
    const scroller = view.current
    const track = rail.current
    const handle = thumb.current
    /* v8 ignore next 3 -- this component's own render attaches all three refs before the effect runs. */
    if (scroller === null || track === null || handle === null) return
    /** Table element the observer currently watches, across streaming renders. */
    let tracked: Element | null = null
    const sync = (): void => {
      // A settled markdown pass can replace the table node; the observer has to
      // follow the live one, or a wide table that grows afterwards keeps a
      // stale thumb until the next scroll or resize.
      const table = scroller.firstElementChild
      if (table !== null && table !== tracked) {
        if (tracked !== null) observer?.unobserve(tracked)
        observer?.observe(table)
        tracked = table
      }
      // The rail's own width is unusable while hidden, and the rail spans the
      // scroller's visible width exactly, so the scroller measures the track.
      const geometry = tableThumbGeometry(scroller, scroller.clientWidth)
      track.hidden = geometry === null
      if (geometry === null) return
      handle.style.width = `${String(geometry.width)}px`
      handle.style.transform = `translateX(${String(geometry.offset)}px)`
    }
    /** Grab offset inside the thumb for the press in flight. */
    let grab = 0
    /** Whether a press owns the window's pointer listeners. */
    let dragging = false
    const seek = (event: PointerEvent): void => {
      const left = event.clientX - track.getBoundingClientRect().left - grab
      scroller.scrollLeft = tableScrollTarget(scroller, track.clientWidth, handle.offsetWidth, left)
    }
    const move = (event: PointerEvent): void => { seek(event) }
    const release = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
      dragging = false
    }
    const press = (event: PointerEvent): void => {
      // A second press before the first release keeps the active drag.
      if (event.button !== 0 || dragging) return
      // Without this the drag paints a text selection across the table.
      event.preventDefault()
      const box = handle.getBoundingClientRect()
      const grabbed = event.clientX - box.left
      // A press on the track outside the thumb centers the thumb under it.
      grab = grabbed >= 0 && grabbed <= box.width ? grabbed : box.width / 2
      dragging = true
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', release)
      window.addEventListener('pointercancel', release)
      seek(event)
    }
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(sync)
    scroller.addEventListener('scroll', sync, { passive: true })
    track.addEventListener('pointerdown', press)
    window.addEventListener('resize', sync)
    observer?.observe(scroller)
    sync()
    return () => {
      release()
      scroller.removeEventListener('scroll', sync)
      track.removeEventListener('pointerdown', press)
      window.removeEventListener('resize', sync)
      observer?.disconnect()
    }
  }, [])

  return (
    <div className={clsx(css.tableFrame, 'md-table-wide')}>
      <div ref={view} className={clsx(css.tableScroll, css.tableBreakout)} tabIndex={0}>
        {children}
      </div>
      <div ref={rail} className={css.tableRail} aria-hidden="true" hidden>
        <span ref={thumb} className={css.tableThumb} />
      </div>
    </div>
  )
}

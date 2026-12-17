// Web e2e scenario: markdown tables in the message column. Tables under four
// columns (and long-cell tables) fill the message column and wrap; four-or-more
// column tables keep their natural width and scroll horizontally inside the
// column under their own painted scrollbar. Anything wider than the column
// stays inside the page: the chat row's `content-visibility: auto` clips paint
// at the column edge, so a table widened past it would read as truncated.
//
// Only a real engine lays out CSS tables, so the fill/scroll relations, the
// painted rail's thumb geometry, arrow-key scrolling, rail dragging, and the
// zoom/DPR arms are all measured in Chromium across viewport stops. The golden
// records relations and booleans, never pixels: absolute widths document the
// platform, not the behavior.
//
// Zero model calls: the transcript is a closed turn assembled through the
// Session API and seeded cold; a stray stream would fail loud with
// NO_ADAPTER.
import { fileURLToPath } from 'node:url'
import type { Browser, Page } from 'playwright'
import { chromium, webkit } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed, onTestFinished } from 'vitest'
import { createMessage, createUserMessage } from '@tomato/llm'
import {
  SESSION_FORMAT_VERSION,
  Session,
  SessionId,
} from '@tomato/session'
import type {} from '@tomato/session-title'
import {
  assertFixtureInventory,
  compareOrRefreshGolden,
  launchWebScaffold,
  seedSession,
  watchConsole,
  webSnapshotMode,
  type WebScaffold,
} from './scaffold.ts'
import { newEnglishPage, saveFailureShot } from './support.ts'

const SNAPSHOT_DIR = fileURLToPath(new URL('./expected/markdown-wide-table', import.meta.url))
const GEOMETRY_EXPECTED = fileURLToPath(
  new URL('./expected/markdown-wide-table/geometry.expected.md', import.meta.url),
)
const MODE = webSnapshotMode()
const SEED_ID = 'markdown-wide-table-web-e2e'
/** Painted into the final paragraph; the open barrier waits for it. */
const TAIL_MARKER = 'MWT_TABLES_DONE'

/**
 * First-header-cell markers identify each table without depending on CSS
 * module hashes or DOM order.
 */
const FILL_MARKER = 'MWT_FILL_C1'
const WIDE_MARKER = 'MWT_WIDE_C01'
const LONG_CELL_MARKER = 'MWT_LONGCELL_F1'
const SHORT_MARKER = 'MWT_SHORT_C1'
const MARKERS = [FILL_MARKER, WIDE_MARKER, LONG_CELL_MARKER]
/** Golden-facing names, in {@link MARKERS} order. */
const TABLE_NAMES = ['fill', 'wide', 'long-cell']

/**
 * Viewport sweep. The wide stops leave the transcript far wider than the
 * 748px message column, so the breakout relation holds with a fat margin on
 * every platform; the narrow stop drops the transcript below the message
 * column, which must clamp the breakout to neutral. The sidebar is collapsed
 * for the whole sweep (see beforeAll), so the transcript width follows the
 * viewport identically on overlay- and classic-scrollbar platforms.
 */
const WIDTHS = [1680, 1100, 640]

/** A sentence long enough that three of them cannot sit unwrapped in the 748px column. */
const SENTENCE = 'This cell carries one full sentence so the unwrapped table is far wider than the message column.'
/** Unbroken path-like token (no scheme, so GFM does not autolink it and no anchor joins the tab order). */
const LONG_TOKEN = 'workspace/deepseek-harness/packages/client/ui-primitives/src/markdown/render.tsx/'.repeat(3)
const CJK_SENTENCE = '这个单元格包含一段较长的中文说明，用来验证长内容在窄列宽下按最小可读宽度换行而不是把列压缩到无法阅读。'

/** The assistant markdown includes fitting and overflowing wide tables. */
function tablesMarkdown(): string {
  const wideHeader = [WIDE_MARKER, ...Array.from({ length: 11 }, (_, i) => `C${String(i + 2).padStart(2, '0')}`)]
  const wideRow = (row: number): string[] =>
    Array.from({ length: 12 }, (_, i) => `v${String(row)}${String(i + 1).padStart(2, '0')}`)
  return [
    'Markdown tables exercise the wide-table layout rules.',
    '',
    `| ${SHORT_MARKER} | C2 | C3 | C4 |`,
    '| --- | --- | --- | --- |',
    '| 1 | 2 | 3 | 4 |',
    '| 5 | 6 | 7 | 8 |',
    '',
    'The paragraph after the short table stays in place.',
    '',
    `| ${FILL_MARKER} | Current approach | Proposed approach |`,
    '| --- | --- | --- |',
    `| Rendering | ${SENTENCE} | ${SENTENCE} |`,
    `| Memory | ${SENTENCE} | ${SENTENCE} |`,
    '',
    `| ${wideHeader.join(' | ')} |`,
    `|${' --- |'.repeat(12)}`,
    `| ${wideRow(1).join(' | ')} |`,
    `| ${wideRow(2).join(' | ')} |`,
    '',
    `| ${LONG_CELL_MARKER} | Value |`,
    '| --- | --- |',
    `| path | ${LONG_TOKEN} |`,
    `| 说明 | ${CJK_SENTENCE} |`,
    '',
    TAIL_MARKER,
  ].join('\n')
}

/** Build one closed session fixture carrying the tables. */
function wideTableFixture(): string {
  const session = Session.create(SessionId('markdown-wide-table-source'))
  const eventTimeOrigin = new Date().setHours(12, 0, 0, 0)
  session.append('turn/start', { turn: 1 })
  const user = session.append('user/message', createUserMessage({
    content: [{ type: 'text', text: 'Show the wide-table layout scenarios.' }],
    source: { kind: 'user' },
  }), { surfaceOp: 'append' })
  session.append('session/title', {
    title: 'Markdown wide tables',
    messageSeqs: [user.seq],
    source: { kind: 'fallback' },
  })
  session.append('step/start', { turn: 1, step: 1 })
  session.append('assistant/message', {
    stream: [],
    turn: 1,
    step: 1,
    message: createMessage({
      role: 'assistant',
      content: [{ type: 'text', text: tablesMarkdown() }],
      source: { kind: 'model', provider: 'fixture', model: 'fixture' },
    }),
  }, { surfaceOp: 'append' })
  session.append('step/end', { turn: 1, step: 1 })
  session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  const header = {
    type: 'session',
    version: SESSION_FORMAT_VERSION,
    id: '{{sessionId}}',
    createdAt: 0,
    cwd: '{{cwd}}',
    isSeeded: false,
    delegationDepth: 0,
  }
  return [
    JSON.stringify(header),
    // Spaced event times, as the sibling markdown fixtures pin them.
    ...session.snapshotEvents().map(event => JSON.stringify({
      ...event,
      time: eventTimeOrigin + event.seq * 1_000,
    })),
    '',
  ].join('\n')
}

/** One table's layout relations at the current viewport. */
interface TableReading {
  /** Identifying first-header-cell marker. */
  marker: string
  /** `scrollWidth - clientWidth` of the scroller: the residual horizontal scroll. */
  overflow: number
  /** Scroller content width. */
  clientWidth: number
  /** Rendered frame height; wrapping shows up as growth when the column narrows. */
  height: number
  /** Renderer marked the table with the `md-table-wide` hook. */
  wideHook: boolean
  /** The frame's painted scrollbar is on screen. */
  railVisible: boolean
}

/** Read all three tables' relations in one pass. */
function readTables(page: Page): Promise<TableReading[]> {
  return page.evaluate((markers) => {
    const frames = [...document.querySelectorAll<HTMLElement>('[class*="tableFrame"], [class*="tableFill"]')]
    return markers.map((marker) => {
      // The fill arm has no frame: its wrapper is both frame and scroller.
      const frame = frames.find(candidate => candidate.textContent?.includes(marker) ?? false)
      if (frame === undefined) throw new Error(`table frame ${marker} not rendered`)
      const scroller = frame.querySelector<HTMLElement>('[class*="tableScroll"]') ?? frame
      const table = frame.querySelector('table')
      if (table === null) throw new Error(`table ${marker} not rendered`)
      const rail = frame.querySelector<HTMLElement>('[class*="tableRail"]')
      return {
        marker,
        overflow: scroller.scrollWidth - scroller.clientWidth,
        clientWidth: scroller.clientWidth,
        height: frame.getBoundingClientRect().height,
        wideHook: frame.classList.contains('md-table-wide'),
        railVisible: rail !== null && !rail.hidden,
      }
    })
  }, MARKERS)
}

/** A sweep stop: the three tables' readings at one viewport width. */
interface TableStop {
  width: number
  tables: TableReading[]
}

/**
 * Wait for collapsed columns, completed grid transitions, and the
 * ConversationRoot ResizeObserver's width publication before measuring tables.
 * @param target - the page whose frame to read.
 */
async function awaitTableLayout(target: Page): Promise<void> {
  await target.evaluate(async () => { await document.fonts.ready })
  await target.waitForFunction(() => {
    const element = document.querySelector('[data-sidebar-collapsed][data-rightbar-collapsed]')
    if (element === null) return false
    const tracks = getComputedStyle(element).gridTemplateColumns.split(' ').map(Number.parseFloat)
    const root = element.querySelector<HTMLElement>('div[data-phase]')
    // Desktop retains the rail; the mobile drawer leaves the whole width to the transcript.
    return tracks[0] === (element.hasAttribute('data-sidebar-drawer') ? 0 : 56) && tracks.at(-1) === 0
      && element.getAnimations().every(animation =>
        animation.playState === 'finished' || animation.playState === 'idle')
      && root !== null
      && root.style.getPropertyValue('--tomato-conversation-column-width') === `${String(root.offsetWidth)}px`
  }, undefined, { timeout: 10_000 })
}

/**
 * Render the golden body: relations only. `fills` is the wrap-first claim (the
 * scroller has no residual horizontal scroll), `scrolls` the many-column
 * fallback, and `rail` whether the painted scrollbar is on screen — the two
 * must agree, because the rail is the only bar a table gets.
 * @param stops - the measured stops, in sweep order.
 * @param wrapTighter - per table name, whether the block grew taller at the
 * narrowest stop than at the widest (the proof wrapping engaged).
 * @returns the golden body, without a trailing newline.
 */
function renderGeometry(stops: TableStop[], wrapTighter: Map<string, boolean>): string {
  return [
    '# Markdown wide-table relations',
    '',
    '| viewport | table | fills the column | scrolls | rail visible |',
    '| --- | --- | --- | --- | --- |',
    ...stops.flatMap(stop => stop.tables.map((table, index) =>
      `| ${String(stop.width)}px | ${TABLE_NAMES[index]} | ${String(table.overflow <= 1)} `
      + `| ${String(table.overflow > 1)} | ${String(table.railVisible)} |`)),
    '',
    'Wrap-first engagement (taller at the narrowest stop than at the widest):',
    '',
    ...[...wrapTighter.entries()].map(([name, tighter]) => `- ${name}: ${String(tighter)}`),
  ].join('\n')
}

describe('web e2e: markdown tables fill the column, wide ones scroll under their own bar', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>

  beforeAll(async () => {
    scaffold = await launchWebScaffold({})
    await seedSession(scaffold, wideTableFixture(), SEED_ID)
    // The geometry assertions include the space occupied by native scrollbars.
    browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] })
    page = await newEnglishPage(browser)
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    const groupRow = page.locator('[role="treeitem"]').first()
    await groupRow.waitFor({ timeout: 15_000 })
    await groupRow.click()
    const sessionRow = page.locator('[role="treeitem"]').nth(1)
    await sessionRow.waitFor({ timeout: 10_000 })
    await sessionRow.click()
    await page.getByText(TAIL_MARKER, { exact: true }).waitFor({ timeout: 15_000 })
    // Collapse the sidebar and keep the right column at its rail for the whole
    // sweep: classic-scrollbar platforms (Linux CI) lose ~15px of layout
    // width, which shifts how much of a narrow viewport the panes leave the
    // transcript and lands the narrow stop's readings far from the macOS
    // ones — and an expanded right column alone pins the transcript to
    // exactly the message column, which would make every breakout relation
    // vacuous. With both out of the equation the transcript follows the
    // viewport identically on every platform, which is what keeps one
    // committed golden true for all lanes.
    await page.getByRole('button', { name: 'Collapse sidebar', exact: true }).click()
    await awaitTableLayout(page)
  }, 180_000)

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
  })

  /**
   * Resize to a viewport and read the tables once layout settles (the frame
   * eases its column tracks, so a read straight after a resize can catch a
   * mid-transition width).
   * @param width - viewport width to settle at.
   * @returns the three tables' readings at that width.
   */
  const settleAt = async (width: number): Promise<TableReading[]> => {
    await page.setViewportSize({ width, height: 900 })
    await awaitTableLayout(page)
    return readTables(page)
  }

  /** Sweep once; every assertion reads the same measurement. */
  let swept: Promise<TableStop[]> | undefined
  const sweep = (): Promise<TableStop[]> => {
    swept ??= (async () => {
      const stops: TableStop[] = []
      for (const width of WIDTHS) stops.push({ width, tables: await settleAt(width) })
      return stops
    })()
    return swept
  }

  it('fills narrow tables, scrolls wide ones, and paints their scrollbar', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-markdown-wide-table'))
    const stops = await sweep()
    for (const stop of stops) {
      const [fill, wide, longCell] = stop.tables
      const columnWidth = fill!.clientWidth
      // #520: an ordinary wide table fills the message column and wraps…
      expect(fill!.overflow, `fill viewport ${String(stop.width)}`).toBeLessThanOrEqual(1)
      // …a long unbroken token and long CJK prose wrap instead of forcing a scroll…
      expect(longCell!.overflow, `long-cell viewport ${String(stop.width)}`).toBeLessThanOrEqual(1)
      // …and a many-column table keeps its natural width behind the scroll fallback.
      expect(wide!.overflow, `wide viewport ${String(stop.width)}`).toBeGreaterThan(1)
      // The hook is column-count static, present at every stop.
      expect(wide!.wideHook).toBe(true)
      expect(fill!.wideHook).toBe(false)
      expect(longCell!.wideHook).toBe(false)
      // The table never leaves the page — the frame is exactly the message
      // column at every stop — and its own rail is the bar that says how much
      // table is off screen.
      expect(Math.abs(wide!.clientWidth - columnWidth), `column width at ${String(stop.width)}`).toBeLessThan(1.5)
      expect(wide!.railVisible, `wide rail at ${String(stop.width)}`).toBe(true)
      expect(fill!.railVisible, `fill rail at ${String(stop.width)}`).toBe(false)
      expect(longCell!.railVisible, `long-cell rail at ${String(stop.width)}`).toBe(false)
    }
    // Wrap-first engaged for real: the filling tables grow taller as the
    // column narrows (the wide table only scrolls, so it is exempt).
    const widest = stops[0]!
    const narrowest = stops[stops.length - 1]!
    expect(narrowest.tables[0]!.height).toBeGreaterThan(widest.tables[0]!.height)
    expect(narrowest.tables[2]!.height).toBeGreaterThan(widest.tables[2]!.height)
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)

  it('keeps the wide table keyboard-scrollable', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-markdown-wide-table-keyboard'))
    await sweep()
    await settleAt(1680)
    const wide = page.locator('[class*="tableScroll"]', { hasText: WIDE_MARKER })
    // Chromium makes scrollable containers keyboard-focusable by default;
    // arrow keys then scroll the focused wrapper.
    await wide.focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => wide.evaluate(element => element.scrollLeft), { timeout: 5_000 })
      .toBeGreaterThan(0)
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)

  it.each(['chromium', 'webkit'] as const)('keeps wide tables horizontally scrollable without hover in %s', async (engine) => {
    const touchBrowser = await ({ chromium, webkit })[engine].launch()
    onTestFinished(() => touchBrowser.close())
    // Mobile WebKit has no wheel driver; touch emulation also disables hover in its desktop viewport.
    const context = await touchBrowser.newContext({
      viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: engine === 'chromium', locale: 'en-US',
    })
    const touchPage = await context.newPage()
    const touchConsole = watchConsole(touchPage)
    onTestFailed(() => saveFailureShot(touchPage, `markdown-wide-table-touch-${engine}`))
    await touchPage.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    const group = touchPage.getByRole('treeitem').first()
    await touchPage.getByRole('button', { name: 'Open sidebar', exact: true }).first().click()
    await group.click()
    await touchPage.getByRole('treeitem').filter({ hasText: 'Markdown wide tables' }).click()
    await touchPage.getByText(TAIL_MARKER, { exact: true }).waitFor()
    expect(await touchPage.evaluate(() => matchMedia('(hover: hover)').matches)).toBe(false)
    const wide = touchPage.locator('[class*="tableScroll"]', { hasText: WIDE_MARKER })
    await wide.scrollIntoViewIfNeeded()
    expect(await wide.evaluate(element => ({
      overflow: getComputedStyle(element).overflowX,
      overflowing: element.scrollWidth > element.clientWidth,
      focused: element.matches(':focus-visible'),
    }))).toEqual({ overflow: 'auto', overflowing: true, focused: false })
    const box = await wide.boundingBox()
    if (box === null) throw new Error('Wide table is not visible')
    // A wheel input must scroll the native overflow container without hover or focus.
    // Assigning scrollLeft would also work with overflow:hidden and miss this regression.
    await touchPage.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await touchPage.mouse.wheel(5_000, 0)
    await expect.poll(() => wide.evaluate(element => element.scrollLeft)).toBeGreaterThan(0)
    await expect.poll(() => wide.evaluate((element) => {
      const last = element.querySelector('thead th:last-child')!
      return last.getBoundingClientRect().right <= element.getBoundingClientRect().right + 1
    })).toBe(true)
    expect(touchConsole.pageErrors).toEqual([])
  })

  it('keeps an overflowing wide table reachable without hover', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-markdown-wide-table-scrollbar'))
    await sweep()
    await settleAt(1680)
    const frame = page.locator('[class*="tableFrame"]', { hasText: WIDE_MARKER })
    const wide = frame.locator('[class*="tableScroll"]')
    const rail = frame.locator('[class*="tableRail"]')
    await wide.evaluate((element) => { element.scrollIntoView({ block: 'center', behavior: 'instant' }) })
    // Park the pointer away and drop focus: the keyboard case above leaves the
    // scroller focused. A table wider than its column must stay scrollable from
    // this resting state, because the clip alone reads as truncated text.
    await page.mouse.move(4, 4)
    await wide.evaluate((element) => { element.blur() })
    const resting = () => rail.evaluate(element => ({
      hidden: (element as HTMLElement).hidden,
      scrollbarHeight: getComputedStyle(element).height,
    }))
    // The rail is the scroller's painted scrollbar: it is on screen at rest,
    // not only while a scroll gesture is in flight.
    await expect.poll(resting, { timeout: 5_000 }).toEqual({ hidden: false, scrollbarHeight: '8px' })
    // Its thumb covers the visible fraction of the table, so the bar says how
    // much table is off screen.
    const fractions = await frame.evaluate((element) => {
      const rail = element.querySelector<HTMLElement>('[class*="tableRail"]')!
      const scroller = element.querySelector<HTMLElement>('[class*="tableScroll"]')!
      return {
        thumbWidth: rail.firstElementChild!.getBoundingClientRect().width / rail.clientWidth,
        visible: scroller.clientWidth / scroller.scrollWidth,
      }
    })
    expect(fractions.thumbWidth).toBeCloseTo(fractions.visible, 2)
    const box = await wide.boundingBox()
    if (box === null) throw new Error('Wide table is not visible')
    // A wheel input scrolls the resting table; an `overflow-x` hidden wrapper
    // would ignore it and leave the clipped columns unreachable.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.wheel(5_000, 0)
    await expect.poll(() => wide.evaluate(element => element.scrollLeft), { timeout: 5_000 })
      .toBeGreaterThan(0)
    // Scrolled to the end, the last column sits inside the wrapper: the scroll
    // range covers the whole table.
    await expect.poll(() => wide.evaluate((element) => {
      const last = element.querySelector('thead th:last-child')!
      return last.getBoundingClientRect().right <= element.getBoundingClientRect().right + 1
    })).toBe(true)
    // Dragging the rail seeks the same range: the painted bar is a control,
    // not a picture of one.
    await wide.evaluate((element) => { element.scrollLeft = 0 })
    const railBox = await rail.boundingBox()
    if (railBox === null) throw new Error('Table rail is not visible')
    await page.mouse.move(railBox.x + railBox.width / 2, railBox.y + railBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(railBox.x + railBox.width - 2, railBox.y + railBox.height / 2)
    await page.mouse.up()
    await expect.poll(() => wide.evaluate((element) => {
      const last = element.querySelector('thead th:last-child')!
      return last.getBoundingClientRect().right <= element.getBoundingClientRect().right + 1
    })).toBe(true)
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)

  it('keeps a wide table reachable on a phone-sized viewport', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-markdown-wide-table-narrow-scrollbar'))
    await sweep()
    // Below the message column the whole transcript is the column, and the
    // table's remaining columns still live behind the same scroll.
    await settleAt(640)
    const wide = page.locator('[class*="tableScroll"]', { hasText: WIDE_MARKER })
    await wide.evaluate((element) => { element.scrollIntoView({ block: 'center', behavior: 'instant' }) })
    await page.mouse.move(4, 4)
    await wide.evaluate((element) => { element.blur() })
    expect(await wide.evaluate(element => ({
      overflow: getComputedStyle(element).overflowX,
      scrolling: element.scrollWidth > element.clientWidth,
    }))).toEqual({ overflow: 'auto', scrolling: true })
    const box = await wide.boundingBox()
    if (box === null) throw new Error('Wide table is not visible')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.wheel(5_000, 0)
    await expect.poll(() => wide.evaluate(element => element.scrollLeft)).toBeGreaterThan(0)
    await expect.poll(() => wide.evaluate((element) => {
      const last = element.querySelector('thead th:last-child')!
      return last.getBoundingClientRect().right <= element.getBoundingClientRect().right + 1
    })).toBe(true)
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)

  it('keeps a fitting wide table and its following paragraph stationary during interaction', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-markdown-short-table-height'))
    await settleAt(1680)
    const short = page.locator('[class*="tableScroll"]', { hasText: SHORT_MARKER })
    const shortFrame = page.locator('[class*="tableFrame"]', { hasText: SHORT_MARKER })
    await short.evaluate((element) => { element.scrollIntoView({ block: 'center', behavior: 'instant' }) })
    await page.mouse.move(4, 4)
    await short.evaluate((element) => { element.blur() })
    expect(await shortFrame.evaluate(element => element.classList.contains('md-table-wide'))).toBe(true)
    expect(await short.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
    // A wide table that fits shows no bar: the rail stays hidden rather than
    // painting an empty track under a table with nothing off screen.
    expect(await shortFrame.locator('[class*="tableRail"]').evaluate(element => (element as HTMLElement).hidden))
      .toBe(true)
    const position = () => shortFrame.evaluate((element) => {
      const following = element.nextElementSibling
      if (following === null) throw new Error('short table has no following paragraph')
      return {
        height: element.getBoundingClientRect().height,
        followingTop: following.getBoundingClientRect().top,
      }
    })
    const resting = await position()
    await short.hover()
    await expect.poll(position).toEqual(resting)
    await page.mouse.move(4, 4)
    await short.focus()
    expect(await short.evaluate(element => document.activeElement === element)).toBe(true)
    await expect.poll(position).toEqual(resting)
    await short.evaluate((element) => { element.blur() })
    await expect.poll(position).toEqual(resting)
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)

  it('leaves the width-handle gutter reachable beside a table', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-markdown-width-handle-hit'))
    await settleAt(1680)
    const hitAtHandle = async (marker: string) => {
      const scroller = page.locator('[class*="tableScroll"]', { hasText: marker })
      await scroller.evaluate((element) => {
        element.scrollIntoView({ block: 'center', behavior: 'instant' })
        // Earlier cases leave the table scrolled; the relation under test is
        // the resting one.
        element.scrollLeft = 0
      })
      return await page.evaluate((tableMarker) => {
        const handle = document.querySelector<HTMLElement>('[data-width-handle="right"]')
        const scroller = [...document.querySelectorAll<HTMLElement>('[class*="tableScroll"]')]
          .find(candidate => candidate.textContent?.includes(tableMarker) ?? false)
        if (handle === null || scroller === undefined) throw new Error(`missing hit-test geometry for ${tableMarker}`)
        const handleRect = handle.getBoundingClientRect()
        const tableRect = scroller.querySelector('table')!.getBoundingClientRect()
        const x = handleRect.left + handleRect.width / 2
        const y = tableRect.top + tableRect.height / 2
        const hit = document.elementFromPoint(x, y)
        return {
          // The table keeps its natural width, so its box reaches the handle…
          tableCoversHandle: tableRect.left <= x && tableRect.right >= x,
          // …but the scroller clips its paint at the column, so the gutter
          // stays a resize target instead of swallowing the press.
          hitTable: hit !== null && scroller.querySelector('table')!.contains(hit),
          hitHandle: hit !== null && handle.contains(hit),
        }
      }, marker)
    }

    expect(await hitAtHandle(WIDE_MARKER)).toEqual({
      tableCoversHandle: true,
      hitTable: false,
      hitHandle: true,
    })
    expect(await hitAtHandle(SHORT_MARKER)).toEqual({
      tableCoversHandle: false,
      hitTable: false,
      hitHandle: true,
    })
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)

  it('keeps the fill/scroll relations under page zoom', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-markdown-wide-table-zoom'))
    await sweep()
    await settleAt(1100)
    try {
      await page.evaluate(() => { document.documentElement.style.zoom = '1.25' })
      await expect.poll(async () => {
        const [fill, wide, longCell] = await readTables(page)
        return fill!.overflow <= 1 && longCell!.overflow <= 1 && wide!.overflow > 1
      }, { timeout: 10_000 }).toBe(true)
    } finally {
      await page.evaluate(() => { document.documentElement.style.zoom = '' })
    }
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)

  it('reports the same relations on a high-DPI page', async () => {
    const hidpiPage = await browser.newPage({
      viewport: { width: 1100, height: 900 },
      deviceScaleFactor: 2,
      locale: 'en-US',
    })
    const hidpiTripwire = watchConsole(hidpiPage)
    try {
      onTestFailed(() => saveFailureShot(hidpiPage, 'web-e2e-markdown-wide-table-hidpi'))
      await hidpiPage.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
      await hidpiPage.waitForSelector('[class*="frame"]', { timeout: 30_000 })
      const groupRow = hidpiPage.locator('[role="treeitem"]').first()
      await groupRow.waitFor({ timeout: 15_000 })
      await groupRow.click()
      const sessionRow = hidpiPage.locator('[role="treeitem"]').nth(1)
      await sessionRow.waitFor({ timeout: 10_000 })
      await sessionRow.click()
      await hidpiPage.getByText(TAIL_MARKER, { exact: true }).waitFor({ timeout: 15_000 })
      await hidpiPage.getByRole('button', { name: 'Collapse sidebar', exact: true }).click()
      await awaitTableLayout(hidpiPage)
      const readings = await readTables(hidpiPage)
      const baseline = (await sweep()).find(stop => stop.width === 1100)!
      const relations = (tables: TableReading[]) => tables.map(table => ({
        marker: table.marker,
        fills: table.overflow <= 1,
        breaksOut: table.clientWidth > tables[0]!.clientWidth + 8,
      }))
      expect(relations(readings)).toEqual(relations(baseline.tables))
      expect(hidpiTripwire.pageErrors).toEqual([])
    } finally {
      await hidpiPage.close()
    }
  }, 120_000)

  it('matches the committed geometry golden', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-markdown-wide-table-golden'))
    const stops = await sweep()
    const widest = stops[0]!
    const narrowest = stops[stops.length - 1]!
    const wrapTighter = new Map<string, boolean>([
      ['fill', narrowest.tables[0]!.height > widest.tables[0]!.height],
      ['long-cell', narrowest.tables[2]!.height > widest.tables[2]!.height],
    ])
    await compareOrRefreshGolden(GEOMETRY_EXPECTED, renderGeometry(stops, wrapTighter), MODE)
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)

  it('commits exactly the fixtures it reads', async () => {
    // No model calls, so no replay log: the golden is the whole inventory.
    await assertFixtureInventory(SNAPSHOT_DIR, ['geometry.expected.md'])
  })

  it.skipIf(MODE === 'record')('issued zero model calls and stayed clean', () => {
    expect(tripwire.warnings).toEqual([])
    expect(tripwire.pageErrors).toEqual([])
  })
})

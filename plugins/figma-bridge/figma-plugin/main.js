/**
 * Tomato Figma Bridge — plugin main thread.
 *
 * Receives envelopes from the UI iframe, drives `figma.*`, and posts one reply per request.
 * Ops run one at a time in arrival order. A timed-out op is cancelled by the relay: the build
 * stops at the next node, removes what it already created, and answers `CANCELLED`, so a slow
 * document never leaves a half-written tree behind.
 * Kept as plain script: Figma loads it without a module loader.
 */

figma.showUI(__html__, { width: 320, height: 420, themeColors: true })

const PROTOCOL_VERSION = 1
const PLUGIN_VERSION = '0.4.0'
const HEX = /^#([0-9a-f]{6}|[0-9a-f]{8})$/i
/** Upper bound on one design-system section or node read, so a large file cannot overflow one reply. */
const LIST_CAP = 2000
const READ_NODE_CAP = 1500
const TEXT_PREVIEW = 120
/** One retry absorbs the font load failure Figma reports right after a plugin restart. */
const FONT_RETRY_DELAY_MS = 400
/**
 * Milliseconds one op may spend inside Figma node lookups. A stalled lookup costs
 * `LOOKUP_TIMEOUT_MS` per attempt, so this cap stops a batch of stale ids from running the op
 * out of its relay deadline.
 */
const LOOKUP_OP_BUDGET_MS = 20_000
/**
 * Deadline for one `figma.getNodeByIdAsync`. Figma leaves an unresolved lookup pending and
 * answers only after ten seconds, with a message about the internet connection; the bridge
 * answers first instead of forwarding a reason that is not the cause.
 */
const LOOKUP_TIMEOUT_MS = 2_000
/** Lookup attempts per id; an instance subtree that stalled for Figma often resolves on the next. */
const LOOKUP_ATTEMPTS = 2
/** Backoff between those attempts. */
const LOOKUP_BACKOFF_MS = 300
/** Marker for a lookup that outlived its deadline, distinct from a lookup that found no node. */
const LOOKUP_STALLED = Symbol('lookup stalled')

/**
 * Build a typed failure the UI forwards to the relay.
 * @param {string} code - protocol error code.
 * @param {string} message - human-readable cause.
 * @param {object} [detail] - structured context.
 * @returns {Error} error carrying `code` and `detail`.
 */
function bridgeError(code, message, detail) {
  const error = new Error(message)
  error.code = code
  error.detail = detail
  return error
}

/**
 * Parse `#RRGGBB` or `#RRGGBBAA`.
 * @param {string} value - hex color.
 * @returns {{r: number, g: number, b: number, a: number}} channels in 0–1.
 */
function parseHex(value) {
  if (typeof value !== 'string' || !HEX.test(value)) {
    throw bridgeError('INTERNAL', `Invalid color ${JSON.stringify(value)}; use "#RRGGBB" or "#RRGGBBAA"`)
  }
  const hex = value.slice(1)
  return {
    r: parseInt(hex.slice(0, 2), 16) / 255,
    g: parseInt(hex.slice(2, 4), 16) / 255,
    b: parseInt(hex.slice(4, 6), 16) / 255,
    a: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1,
  }
}

/**
 * Round a channel to two hex digits.
 * @param {number} value - channel in 0–1.
 * @returns {string} two hex digits.
 */
function channel(value) {
  return Math.round(Math.min(1, Math.max(0, value)) * 255).toString(16).padStart(2, '0').toUpperCase()
}

/**
 * Format a color as hex, with alpha when it is not opaque.
 * @param {{r: number, g: number, b: number, a: number}} color - channels in 0–1.
 * @returns {string} `#RRGGBB` or `#RRGGBBAA`.
 */
function toHex(color) {
  const base = `#${channel(color.r)}${channel(color.g)}${channel(color.b)}`
  return color.a !== undefined && color.a < 1 ? `${base}${channel(color.a)}` : base
}

/**
 * Round to one decimal for compact read-backs.
 * @param {number} value - number.
 * @returns {number} rounded value.
 */
function round(value) {
  return Math.round(value * 10) / 10
}

/**
 * Run one node lookup with a deadline and a caught late rejection.
 * @param {string} id - node id.
 * @param {number} timeoutMs - deadline for this attempt.
 * @returns {Promise<BaseNode | null | typeof LOOKUP_STALLED>} the node, null when Figma reports
 * no such node, or the stall marker when the lookup outlived its deadline.
 */
async function lookupNode(id, timeoutMs) {
  const lookup = figma.getNodeByIdAsync ? figma.getNodeByIdAsync(id) : Promise.resolve(figma.getNodeById(id))
  lookup.catch(() => {})
  let timer
  const deadline = new Promise((resolve) => { timer = setTimeout(() => resolve(LOOKUP_STALLED), timeoutMs) })
  try {
    return await Promise.race([lookup, deadline])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Whether a rejected lookup carries Figma's report for a stalled one. The plugin sandbox has no
 * network of its own, so this text never describes the actual fault.
 * @param {string} message - rejection text.
 * @returns {boolean} true for Figma's connection wording.
 */
function isStalledLookup(message) {
  return /connection to figma/i.test(message)
}

/**
 * Resolve one node id inside the op's lookup budget, retrying a stalled lookup.
 *
 * Figma answers an unresolved async lookup only after ten seconds, and reports that stall as an
 * internet-connection error, so a caller cannot tell a stale id from a real network fault.
 * The bridge answers first, retries within its budget, and names the id it could not resolve.
 *
 * @param {string} id - node id.
 * @param {object} ctx - op context carrying the remaining lookup budget.
 * @returns {Promise<BaseNode>} the node.
 * @throws {Error} `NODE_NOT_FOUND` when Figma reports no such node; `NODE_UNRESOLVED` when the
 * lookups stalled or the budget ran out.
 */
async function nodeById(id, ctx) {
  if (typeof id !== 'string' || !id) throw bridgeError('NODE_NOT_FOUND', `No node ${JSON.stringify(id)}`)
  let figmaMessage = ''
  for (let attempt = 1; attempt <= LOOKUP_ATTEMPTS; attempt += 1) {
    const timeoutMs = Math.min(LOOKUP_TIMEOUT_MS, ctx.lookupBudgetMs)
    if (timeoutMs <= 0) break
    const started = Date.now()
    try {
      const node = await lookupNode(id, timeoutMs)
      if (node !== LOOKUP_STALLED) {
        if (!node) throw bridgeError('NODE_NOT_FOUND', `No node ${id}`)
        if (node.type === 'PAGE') await node.loadAsync()
        return node
      }
      figmaMessage = `Figma did not answer the lookup within ${timeoutMs} ms`
    } catch (error) {
      if (error.code === 'NODE_NOT_FOUND') throw error
      figmaMessage = typeof error?.message === 'string' ? error.message : String(error)
      if (!isStalledLookup(figmaMessage)) throw error
    } finally {
      ctx.lookupBudgetMs -= Date.now() - started
    }
    if (attempt < LOOKUP_ATTEMPTS) await new Promise((resolve) => setTimeout(resolve, LOOKUP_BACKOFF_MS))
  }
  throw bridgeError(
    'NODE_UNRESOLVED',
    `Node ${id} did not resolve in ${LOOKUP_ATTEMPTS} Figma lookups (${figmaMessage || 'the op spent its lookup budget'}). An instance child id such as "I<instance>;<source>" stops resolving when the instance is detached or its source changes, and Figma reports a stalled lookup as a connection error. Read the tree again (figma_nodes_read for canvas nodes, figma_design_system for components) and pass the ids it returns.`,
    { nodeId: id, attempts: LOOKUP_ATTEMPTS, lookupTimeoutMs: LOOKUP_TIMEOUT_MS, lookupBudgetMs: ctx.lookupBudgetMs, figmaMessage },
  )
}

/**
 * Whether a lookup failure makes one id unusable in this file, rather than the op broken.
 * @param {Error} error - lookup failure carrying a protocol code.
 * @returns {boolean} true for a missing or unresolved id.
 */
function isStaleNode(error) {
  return error.code === 'NODE_NOT_FOUND' || error.code === 'NODE_UNRESOLVED'
}

/** Per-op caches, the cancel flag the relay's `cancel` control message sets, and node-lookup budget. */
function createContext() {
  return {
    aborted: false,
    fonts: new Map(),
    textStyles: undefined,
    paintStyles: undefined,
    effectStyles: undefined,
    variables: undefined,
    collections: undefined,
    lookupBudgetMs: LOOKUP_OP_BUDGET_MS,
  }
}

/**
 * Stop a cancelled op before it touches the canvas again.
 * @param {{aborted: boolean}} ctx - op context.
 */
function throwIfAborted(ctx) {
  if (ctx.aborted) throw bridgeError('CANCELLED', 'The op was cancelled; nodes it had created were removed')
}

/**
 * Read local text styles once per op.
 * @param {object} ctx - op context.
 * @returns {Promise<TextStyle[]>} local text styles.
 */
async function textStyles(ctx) {
  ctx.textStyles ??= figma.getLocalTextStylesAsync ? figma.getLocalTextStylesAsync() : Promise.resolve(figma.getLocalTextStyles())
  return ctx.textStyles
}

/**
 * Read local paint styles once per op.
 * @param {object} ctx - op context.
 * @returns {Promise<PaintStyle[]>} local paint styles.
 */
async function paintStyles(ctx) {
  ctx.paintStyles ??= figma.getLocalPaintStylesAsync ? figma.getLocalPaintStylesAsync() : Promise.resolve(figma.getLocalPaintStyles())
  return ctx.paintStyles
}

/**
 * Read local effect styles once per op.
 * @param {object} ctx - op context.
 * @returns {Promise<EffectStyle[]>} local effect styles.
 */
async function effectStyles(ctx) {
  ctx.effectStyles ??= figma.getLocalEffectStylesAsync ? figma.getLocalEffectStylesAsync() : Promise.resolve(figma.getLocalEffectStyles())
  return ctx.effectStyles
}

/**
 * Read local variable collections once per op.
 * @param {object} ctx - op context.
 * @returns {Promise<VariableCollection[]>} local collections.
 */
async function variableCollections(ctx) {
  ctx.collections ??= figma.variables.getLocalVariableCollectionsAsync
    ? figma.variables.getLocalVariableCollectionsAsync()
    : Promise.resolve(figma.variables.getLocalVariableCollections())
  return ctx.collections
}

/**
 * Read local variables once per op.
 * @param {object} ctx - op context.
 * @returns {Promise<Variable[]>} local variables.
 */
async function localVariables(ctx) {
  ctx.variables ??= figma.variables.getLocalVariablesAsync
    ? figma.variables.getLocalVariablesAsync()
    : Promise.resolve(figma.variables.getLocalVariables())
  return ctx.variables
}

/**
 * Resolve `Collection/name` or a bare variable name.
 * @param {string} reference - path after the `var:` prefix.
 * @param {object} ctx - op context.
 * @returns {Promise<Variable>} matching variable.
 */
async function findVariable(reference, ctx) {
  if (typeof figma.variables === 'undefined') {
    throw bridgeError('CAPABILITY_MISSING', 'Variables are not available in this file')
  }
  const variables = await localVariables(ctx)
  const exact = variables.find((variable) => variable.name === reference)
  if (exact) return exact
  const [collectionName, ...rest] = reference.split('/')
  const name = rest.join('/')
  if (!name) throw bridgeError('CAPABILITY_MISSING', `No variable ${reference}; call figma_design_system to list variable names`)
  const collections = await variableCollections(ctx)
  const collection = collections.find((entry) => entry.name === collectionName)
  const found = variables.find((variable) => variable.name === name
    && (!collection || variable.variableCollectionId === collection.id))
  if (!found) throw bridgeError('CAPABILITY_MISSING', `No variable ${reference}; call figma_design_system to list variable names`)
  return found
}

/**
 * Name one text style or fail with the names that exist.
 * @param {object} ctx - op context.
 * @param {string} name - style name.
 * @returns {Promise<TextStyle>} the style.
 */
async function findTextStyle(ctx, name) {
  const styles = await textStyles(ctx)
  const style = styles.find((entry) => entry.name === name)
  if (!style) {
    throw bridgeError('CAPABILITY_MISSING', `No text style "${name}" in this file`, { available: styles.map((entry) => entry.name).slice(0, LIST_CAP) })
  }
  return style
}

/**
 * Name one paint style or fail with the names that exist.
 * @param {object} ctx - op context.
 * @param {string} name - style name.
 * @returns {Promise<PaintStyle>} the style.
 */
async function findPaintStyle(ctx, name) {
  const styles = await paintStyles(ctx)
  const style = styles.find((entry) => entry.name === name)
  if (!style) {
    throw bridgeError('CAPABILITY_MISSING', `No paint style "${name}" in this file`, { available: styles.map((entry) => entry.name).slice(0, LIST_CAP) })
  }
  return style
}

/**
 * Name one effect style or fail with the names that exist.
 * @param {object} ctx - op context.
 * @param {string} name - style name.
 * @returns {Promise<EffectStyle>} the style.
 */
async function findEffectStyle(ctx, name) {
  const styles = await effectStyles(ctx)
  const style = styles.find((entry) => entry.name === name)
  if (!style) {
    throw bridgeError('CAPABILITY_MISSING', `No effect style "${name}" in this file`, { available: styles.map((entry) => entry.name).slice(0, LIST_CAP) })
  }
  return style
}

/**
 * Named font styles for the families whose weights Figma spells out; other families must name
 * their style.
 * @param {string} family - font family.
 * @param {number} weight - CSS weight.
 * @returns {string} Figma style name.
 */
function weightStyle(family, weight) {
  const table = family === 'Inter'
    ? { 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'Semi Bold', 700: 'Bold', 800: 'Extra Bold' }
    : family === 'Roboto'
      ? { 300: 'Light', 400: 'Regular', 500: 'Medium', 700: 'Bold', 900: 'Black' }
      : undefined
  const style = table?.[weight]
  if (!style) throw bridgeError('INTERNAL', `font.weight ${weight} is not known for "${family}"; pass font.style, for example {family: "Inter", style: "Semi Bold"}`)
  return style
}

/**
 * The Figma font a text spec names: `font {family, style}`, with `style` required unless a
 * known numeric `weight` is given. Size is not part of a font and is read separately.
 * @param {object} spec - node spec.
 * @param {string} path - result path, for error detail.
 * @returns {{family: string, style: string} | null} font name, or null when the spec names none.
 */
function fontSpec(spec, path) {
  const font = spec.font
  if (font === undefined || font === null) return null
  if (typeof font !== 'object') throw bridgeError('INTERNAL', 'font must be an object such as {family: "Inter", style: "Semi Bold"}', { path })
  const family = typeof font.family === 'string' && font.family ? font.family : 'Inter'
  let style = font.style
  if (style === undefined && font.weight !== undefined) style = weightStyle(family, font.weight)
  if (style === undefined) style = 'Regular'
  if (typeof style !== 'string') {
    throw bridgeError('INTERNAL', 'font.style must be the Figma style name such as "Semi Bold"; the size belongs in `size`', { path })
  }
  for (const key of Object.keys(font)) {
    if (key !== 'family' && key !== 'style' && key !== 'weight' && key !== 'size') {
      throw bridgeError('INTERNAL', `Unknown font key "${key}"; font accepts family, style, weight, and size`, { path })
    }
  }
  return { family, style }
}

/**
 * The font size a text spec names: `size`, `fontSize`, or `font.size`.
 * @param {object} spec - node spec.
 * @returns {number | undefined} size in px.
 */
function fontSizeOf(spec) {
  for (const value of [spec.size, spec.fontSize, spec.font?.size]) {
    if (value === undefined) continue
    if (typeof value !== 'number' || value <= 0) throw bridgeError('INTERNAL', 'font size must be a positive number of pixels')
    return value
  }
  return undefined
}

/**
 * Load one font once per op; a load that fails twice is reported as unavailable.
 * @param {object} ctx - op context.
 * @param {FontName} font - family and style.
 * @param {string} [path] - result path, for error detail.
 * @returns {Promise<FontName>} the loaded font.
 */
async function loadFont(ctx, font, path) {
  const key = `${font.family}\u0000${font.style}`
  if (!ctx.fonts.has(key)) {
    ctx.fonts.set(key, (async () => {
      for (let attempt = 0; ; attempt++) {
        try {
          await figma.loadFontAsync({ family: font.family, style: font.style })
          return
        } catch (error) {
          if (attempt > 0) {
            throw bridgeError('FONT_UNAVAILABLE', `Font ${font.family}/${font.style} could not be loaded: ${error instanceof Error ? error.message : String(error)}`, { path })
          }
          await new Promise((resolve) => setTimeout(resolve, FONT_RETRY_DELAY_MS))
        }
      }
    })())
  }
  await ctx.fonts.get(key)
  return font
}

/**
 * Load the fonts an existing text node uses, so its text properties can be set.
 * @param {TextNode} node - text node.
 * @param {object} ctx - op context.
 * @returns {Promise<void>} resolves after every font in use is loaded.
 */
async function ensureNodeFont(node, ctx) {
  const names = node.fontName === figma.mixed ? node.getRangeAllFontNames(0, node.characters.length) : [node.fontName]
  for (const name of names) await loadFont(ctx, name)
}

/**
 * Apply text content: text style, font, characters, and size.
 * @param {TextNode} node - text node.
 * @param {object} spec - node spec.
 * @param {object} ctx - op context.
 * @param {string} path - result path, for error detail.
 * @returns {Promise<void>} resolves after the fonts are loaded and the text is set.
 */
async function applyTextContent(node, spec, ctx, path) {
  if (spec.style !== undefined) {
    if (typeof spec.style !== 'string') {
      throw bridgeError('INTERNAL', 'style must be the name of a text style in this file; for a custom text set font and size directly', { path })
    }
    const style = await findTextStyle(ctx, spec.style)
    if (style.fontName !== figma.mixed) await loadFont(ctx, style.fontName, path)
    await ensureNodeFont(node, ctx)
    await node.setTextStyleIdAsync(style.id)
  }
  const font = fontSpec(spec, path)
  if (font) {
    // Figma needs both the font in use and the new one loaded before a text node changes family.
    await ensureNodeFont(node, ctx)
    await loadFont(ctx, font, path)
    node.fontName = font
  } else if (spec.style === undefined) {
    await ensureNodeFont(node, ctx)
  }
  if (spec.text !== undefined) node.characters = String(spec.text)
  const size = fontSizeOf(spec)
  if (size !== undefined) node.fontSize = size
}

/**
 * Apply text properties that need no new font: alignment, line height, letter spacing, and case.
 * @param {TextNode} node - text node.
 * @param {object} spec - node spec.
 * @param {string} path - result path, for error detail.
 */
function applyTextProps(node, spec, path) {
  validateTextAlign(spec.textAlign, path)
  if (spec.textAlign !== undefined) node.textAlignHorizontal = spec.textAlign
  if (typeof spec.textAlignVertical === 'string') {
    const v = spec.textAlignVertical.toUpperCase()
    if (['TOP', 'CENTER', 'BOTTOM'].includes(v)) node.textAlignVertical = v
  }
  if (typeof spec.textTruncation === 'string') {
    const t = spec.textTruncation.toUpperCase()
    if (['DISABLED', 'ENDING'].includes(t) && 'textTruncation' in node) node.textTruncation = t
  }
  if (typeof spec.maxLines === 'number' && spec.maxLines >= 1 && 'maxLines' in node) {
    node.maxLines = Math.floor(spec.maxLines)
  }
  if (spec.lineHeight !== undefined) {
    node.lineHeight = typeof spec.lineHeight === 'number'
      ? { unit: 'PIXELS', value: spec.lineHeight }
      : { unit: spec.lineHeight.unit === 'PERCENT' ? 'PERCENT' : 'PIXELS', value: Number(spec.lineHeight.value) }
  }
  if (spec.letterSpacing !== undefined) {
    node.letterSpacing = typeof spec.letterSpacing === 'number'
      ? { unit: 'PIXELS', value: spec.letterSpacing }
      : { unit: 'PERCENT', value: Number(spec.letterSpacing.value) }
  }
  if (spec.textCase !== undefined) node.textCase = textCaseOf(spec.textCase, path)
}

/**
 * Normalize the text case accepted by both planning and writing.
 * @param {unknown} value - raw text case.
 * @param {string} path - spec path for errors.
 * @returns {string} Figma text case.
 */
function textCaseOf(value, path) {
  const word = String(value).toUpperCase()
  if (!['ORIGINAL', 'UPPER', 'LOWER', 'TITLE'].includes(word)) throw bridgeError('INTERNAL', `textCase must be ORIGINAL, UPPER, LOWER, or TITLE, got ${JSON.stringify(value)}`, { path })
  return word
}

/**
 * Normalize a padding value to the four sides it names.
 * @param {number | number[] | {top?: number, right?: number, bottom?: number, left?: number}} padding - one value, `[h, v]`, `[t, r, b, l]`, or an object.
 * @returns {{top?: number, right?: number, bottom?: number, left?: number}} the sides that were set.
 */
function paddingValues(padding) {
  if (typeof padding === 'number') return { top: padding, right: padding, bottom: padding, left: padding }
  if (Array.isArray(padding) && padding.length === 2) return { top: padding[1], bottom: padding[1], left: padding[0], right: padding[0] }
  if (Array.isArray(padding) && padding.length === 4) return { top: padding[0], right: padding[1], bottom: padding[2], left: padding[3] }
  if (padding && typeof padding === 'object' && !Array.isArray(padding)) {
    const out = {}
    for (const side of ['top', 'right', 'bottom', 'left']) {
      if (padding[side] === undefined) continue
      if (typeof padding[side] !== 'number') throw bridgeError('INTERNAL', `padding.${side} must be a number`)
      out[side] = padding[side]
    }
    return out
  }
  throw bridgeError('INTERNAL', 'padding must be a number, [h, v], [t, r, b, l], or {top, right, bottom, left}')
}

/**
 * Apply padding to an auto-layout frame.
 * @param {FrameNode} node - frame.
 * @param {number | number[] | {top?: number, right?: number, bottom?: number, left?: number}} padding - one value, `[h, v]`, `[t, r, b, l]`, or an object.
 */
function applyPadding(node, padding) {
  const sides = paddingValues(padding)
  if (sides.top !== undefined) node.paddingTop = sides.top
  if (sides.right !== undefined) node.paddingRight = sides.right
  if (sides.bottom !== undefined) node.paddingBottom = sides.bottom
  if (sides.left !== undefined) node.paddingLeft = sides.left
}

/**
 * Validate a layout mode word.
 * @param {unknown} mode - raw mode.
 * @returns {'NONE' | 'HORIZONTAL' | 'VERTICAL'} the mode.
 */
function layoutModeOf(mode) {
  const word = String(mode).toUpperCase()
  if (!['NONE', 'HORIZONTAL', 'VERTICAL'].includes(word)) throw bridgeError('INTERNAL', `layout.mode must be HORIZONTAL, VERTICAL, or NONE, got ${JSON.stringify(mode)}`)
  return word
}

/**
 * Normalize every alignment spelling to Figma's two axes.
 * @param {object} layout - layout block.
 * @returns {{primary?: string, counter?: string}} axis values.
 */
function normalizeAlign(layout) {
  const out = {}
  const single = (value, axis) => {
    if (value === undefined || value === null) return
    const name = typeof value === 'string' ? value.toUpperCase() : value
    if (!['MIN', 'MAX', 'CENTER', 'BASELINE', 'SPACE_BETWEEN'].includes(name)) {
      throw bridgeError('INTERNAL', `align ${axis} must be MIN, MAX, CENTER, BASELINE, or SPACE_BETWEEN, got ${JSON.stringify(value)}`)
    }
    out[axis] = name
  }
  if (layout.align !== undefined) {
    if (Array.isArray(layout.align)) {
      single(layout.align[0], 'primary')
      single(layout.align[1], 'counter')
    } else if (layout.align && typeof layout.align === 'object') {
      single(layout.align.primary, 'primary')
      single(layout.align.counter, 'counter')
    } else {
      single(layout.align, 'primary')
      single(layout.align, 'counter')
    }
  }
  single(layout.justify ?? layout.primaryAlign, 'primary')
  single(layout.alignItems ?? layout.counterAlign, 'counter')
  return out
}

/** Node types the spec vocabulary creates. */
const NODE_TYPES = ['FRAME', 'TEXT', 'RECTANGLE', 'ELLIPSE', 'LINE', 'COMPONENT', 'INSTANCE', 'CLONE', 'SVG']
/** Keys a layout block accepts; any other key is reported and ignored. */
const LAYOUT_KEYS = ['mode', 'gap', 'padding', 'align', 'justify', 'primaryAlign', 'alignItems', 'counterAlign', 'wrap']

/**
 * Validate a layout block without applying it.
 * @param {object} layout - layout block.
 * @returns {{mode?: string, gap?: number, padding?: object, align: object, unknown: string[]}} the normalized parts.
 */
function validateLayout(layout) {
  return {
    mode: layout.mode === undefined ? undefined : layoutModeOf(layout.mode),
    gap: typeof layout.gap === 'number' ? layout.gap : undefined,
    padding: layout.padding === undefined ? undefined : paddingValues(layout.padding),
    align: normalizeAlign(layout),
    unknown: Object.keys(layout).filter((key) => !LAYOUT_KEYS.includes(key)),
  }
}

/**
 * Validate a horizontal text alignment word.
 * @param {unknown} value - raw alignment.
 * @param {string} path - result path, for error detail.
 */
function validateTextAlign(value, path) {
  if (value === undefined) return
  if (!['LEFT', 'CENTER', 'RIGHT', 'JUSTIFIED'].includes(value)) {
    throw bridgeError('INTERNAL', `textAlign must be LEFT, CENTER, RIGHT, or JUSTIFIED, got ${JSON.stringify(value)}`, { path })
  }
}

/**
 * Apply the layout block to a frame.
 * @param {FrameNode} node - frame.
 * @param {object} layout - `{mode, gap, padding, align, justify, alignItems, wrap}`.
 * @param {string[]} warnings - collected non-fatal notes.
 */
function applyLayout(node, layout, warnings) {
  const { mode, gap, padding, align, unknown } = validateLayout(layout)
  for (const key of unknown) warnings.push(`${node.name}: unknown layout key "${key}"`)
  if (mode !== undefined) node.layoutMode = mode
  if (gap !== undefined) node.itemSpacing = gap
  if (padding !== undefined) applyPadding(node, padding)
  for (const [axis, property] of [['primary', 'primaryAxisAlignItems'], ['counter', 'counterAxisAlignItems']]) {
    if (align[axis] === undefined) continue
    try {
      node[property] = align[axis]
    } catch (error) {
      warnings.push(`${node.name}: ${axis} align ${align[axis]} does not apply to this layout (${error instanceof Error ? error.message : String(error)})`)
    }
  }
  if (layout.wrap === true && node.layoutMode !== 'NONE') {
    node.layoutWrap = 'WRAP'
    if (gap !== undefined) node.counterAxisSpacing = gap
  }
}

/**
 * Read a box side: a number, or the `FILL`/`HUG` sizing word.
 * @param {unknown} value - raw side.
 * @param {string} side - side name, for error detail.
 * @returns {number | 'FILL' | 'HUG' | undefined} normalized side.
 */
function boxSide(value, side) {
  if (value === undefined) return undefined
  if (typeof value === 'string') {
    const word = value.toUpperCase()
    if (word === 'FILL' || word === 'HUG') return word
    throw bridgeError('INTERNAL', `box.${side} must be a number, "FILL", or "HUG", got ${JSON.stringify(value)}`)
  }
  if (typeof value !== 'number' || Number.isNaN(value)) throw bridgeError('INTERNAL', `box.${side} must be a number, "FILL", or "HUG", got ${JSON.stringify(value)}`)
  return value
}

/**
 * Set one sizing word on a node; a word the current parent cannot satisfy is a warning.
 * @param {SceneNode} node - target node.
 * @param {'layoutSizingHorizontal' | 'layoutSizingVertical'} property - sizing property.
 * @param {'FILL' | 'HUG' | 'FIXED'} word - sizing word.
 * @param {string[]} warnings - collected non-fatal notes.
 */
function setSizing(node, property, word, warnings) {
  if (!(property in node)) {
    warnings.push(`${node.name}: ${word} sizing needs a frame, component, or instance`)
    return
  }
  try {
    node[property] = word
  } catch (error) {
    warnings.push(`${node.name}: ${word} on ${property === 'layoutSizingHorizontal' ? 'width' : 'height'} needs ${word === 'FILL' ? 'an auto-layout parent' : 'auto layout on the node'} (${error instanceof Error ? error.message : String(error)})`)
  }
}

/**
 * Apply geometry to a frame, component, or instance: position, size, and the `FILL`/`HUG`
 * sizing words. A numeric side also pins the matching axis of an auto-layout node to fixed.
 * @param {SceneNode} node - target node.
 * @param {number | 'FILL' | 'HUG' | undefined} width - normalized width.
 * @param {number | 'FILL' | 'HUG' | undefined} height - normalized height.
 * @param {string[]} warnings - collected non-fatal notes.
 */
function applyFrameBox(node, width, height, warnings) {
  if (typeof width === 'number' || typeof height === 'number') {
    node.resize(typeof width === 'number' ? width : node.width, typeof height === 'number' ? height : node.height)
    if ('layoutMode' in node && node.layoutMode !== 'NONE') {
      if (typeof width === 'number') setSizing(node, 'layoutSizingHorizontal', 'FIXED', warnings)
      if (typeof height === 'number') setSizing(node, 'layoutSizingVertical', 'FIXED', warnings)
    }
  }
  for (const [property, word] of [['layoutSizingHorizontal', width], ['layoutSizingVertical', height]]) {
    if (word === 'FILL' || word === 'HUG') setSizing(node, property, word, warnings)
  }
}

/**
 * Apply geometry to a text node through its auto-resize mode.
 * @param {TextNode} node - text node.
 * @param {number | 'FILL' | 'HUG' | undefined} width - normalized width.
 * @param {number | 'FILL' | 'HUG' | undefined} height - normalized height.
 * @param {string[]} warnings - collected non-fatal notes.
 */
function applyTextBox(node, width, height, warnings) {
  const hugHeight = height === 'HUG' || height === undefined
  if (width === 'HUG' && hugHeight) node.textAutoResize = 'WIDTH_AND_HEIGHT'
  else if (width === 'HUG' || typeof width === 'number' || width === 'FILL') node.textAutoResize = hugHeight ? 'HEIGHT' : 'NONE'
  else if (typeof height === 'number') node.textAutoResize = 'NONE'
  if (typeof width === 'number' || typeof height === 'number') {
    node.resize(typeof width === 'number' ? width : node.width, typeof height === 'number' ? height : node.height)
  }
  if (width === 'FILL') setSizing(node, 'layoutSizingHorizontal', 'FILL', warnings)
  if (height === 'FILL') setSizing(node, 'layoutSizingVertical', 'FILL', warnings)
}

/**
 * Apply geometry. Numeric sizes resize; `FILL`/`HUG` drive auto-layout sizing.
 * @param {SceneNode} node - target node.
 * @param {object} box - `{x, y, w, h}`; `width`/`height` are accepted aliases of `w`/`h`.
 * @param {string[]} warnings - collected non-fatal notes.
 */
function applyBox(node, box, warnings) {
  if (typeof box.x === 'number') node.x = box.x
  if (typeof box.y === 'number') node.y = box.y
  const width = boxSide(box.w ?? box.width, 'w')
  const height = boxSide(box.h ?? box.height, 'h')
  if (node.type === 'TEXT') applyTextBox(node, width, height, warnings)
  else applyFrameBox(node, width, height, warnings)
}

/**
 * Build a linear gradient paint from `{gradient: [{at, color}], angle}`; plain hex stops are
 * spread evenly. The angle turns clockwise from left-to-right, matching Figma's fill picker.
 * @param {object} value - gradient spec.
 * @returns {GradientPaint} the paint.
 */
function gradientPaint(value) {
  const stops = (Array.isArray(value.gradient) ? value.gradient : []).map((stop, index, all) => {
    const at = typeof stop === 'string' ? (all.length === 1 ? 0 : index / (all.length - 1)) : Number(stop.at)
    const color = parseHex(typeof stop === 'string' ? stop : stop.color)
    if (Number.isNaN(at) || at < 0 || at > 1) throw bridgeError('INTERNAL', 'gradient stops need at in 0..1 and a hex color')
    return { position: at, color }
  })
  if (stops.length < 2) throw bridgeError('INTERNAL', 'gradient needs at least two stops such as {gradient: [{at: 0, color: "#FF0000"}, {at: 1, color: "#FF5E00"}], angle: 45}')
  const angle = ((Number(value.angle ?? 90) * Math.PI) / 180 + Math.PI * 4) % (2 * Math.PI)
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  return {
    type: value.type === 'RADIAL' ? 'GRADIENT_RADIAL' : value.type === 'DIAMOND' ? 'GRADIENT_DIAMOND' : 'GRADIENT_LINEAR',
    gradientTransform: [[cos, -sin, 0.5 - 0.5 * cos + 0.5 * sin], [sin, cos, 0.5 - 0.5 * sin - 0.5 * cos]],
    gradientStops: stops,
  }
}

/**
 * Resolve a COLOR variable's concrete RGBA (following VARIABLE_ALIAS chains) so
 * `setBoundVariableForPaint` carries the real RGB rather than `{0,0,0}`. Re-binding
 * the same variable with `{0,0,0}` leaves Figma's cached paint color black.
 * @param {Variable} variable - color variable.
 * @param {object} ctx - op context.
 * @returns {Promise<{r: number, g: number, b: number, a?: number}>} resolved color.
 */
async function resolveColorVariable(variable, ctx) {
  let current = variable
  const seen = new Set()
  for (let hop = 0; hop < 8 && current && !seen.has(current.id); hop++) {
    seen.add(current.id)
    const values = Object.values(current.valuesByMode ?? {})
    const first = values[0]
    if (!first || typeof first !== 'object') break
    if (first.type === 'VARIABLE_ALIAS' && first.id) {
      current = await figma.variables.getVariableByIdAsync(first.id)
      continue
    }
    if ('r' in first && 'g' in first && 'b' in first) {
      return { r: first.r, g: first.g, b: first.b, a: first.a ?? 1 }
    }
    break
  }
  return { r: 0, g: 0, b: 0, a: 1 }
}

/**
 * Convert a fill value into a paint.
 * @param {string | object} value - hex color, `var:` reference, or gradient spec.
 * @param {object} ctx - op context.
 * @returns {Promise<Paint>} the paint, bound to a variable when referenced.
 */
async function toPaint(value, ctx) {
  if (typeof value === 'string') {
    if (value.startsWith('var:')) {
      const variable = await findVariable(value.slice(4), ctx)
      if (variable.resolvedType !== 'COLOR') throw bridgeError('CAPABILITY_MISSING', `Variable ${value.slice(4)} is ${variable.resolvedType}, not COLOR`)
      const resolved = await resolveColorVariable(variable, ctx)
      return figma.variables.setBoundVariableForPaint(
        { type: 'SOLID', color: { r: resolved.r, g: resolved.g, b: resolved.b }, opacity: resolved.a ?? 1 },
        'color',
        variable,
      )
    }
    const { r, g, b, a } = parseHex(value)
    return { type: 'SOLID', color: { r, g, b }, opacity: a }
  }
  if (value && typeof value === 'object' && 'gradient' in value) return gradientPaint(value)
  throw bridgeError('INTERNAL', `fill must be a hex string, "var:<name>", "style:<name>", "none", {gradient, angle}, or an array of those, got ${JSON.stringify(value)}`)
}

/**
 * Validate an imageFill spec without allocating an image. The relay materializes local paths,
 * URLs and data URIs into base64 before the op reaches the plugin sandbox.
 * @param {unknown} value - imageFill spec.
 * @param {string} [path] - result path, for error detail.
 * @returns {{scaleMode: string, imageHash?: string, base64?: string}} normalized parts.
 */
function validateImageFill(value, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw bridgeError('INTERNAL', 'imageFill must be {image: "<workspace path|https URL|data URI>"} or {base64, scaleMode}', { path })
  }
  const scaleMode = String(value.scaleMode ?? 'FILL').toUpperCase()
  if (!['FILL', 'FIT', 'CROP', 'TILE'].includes(scaleMode)) {
    throw bridgeError('INTERNAL', `imageFill.scaleMode must be FILL, FIT, CROP, or TILE, got ${JSON.stringify(value.scaleMode)}`, { path })
  }
  if (typeof value.imageHash === 'string' && value.imageHash) {
    return { scaleMode, imageHash: value.imageHash }
  }
  if (typeof value.base64 !== 'string' || !value.base64) {
    throw bridgeError('INTERNAL', 'imageFill needs base64 bytes (resolved by the relay from an image path, URL or data URI) or imageHash', { path })
  }
  return { scaleMode, base64: value.base64 }
}

/**
 * Convert a materialized imageFill spec into an IMAGE paint.
 * @param {object} value - imageFill spec carrying base64 bytes or an existing imageHash.
 * @param {string} [path] - result path, for error detail.
 * @returns {object} IMAGE paint.
 */
function imagePaint(value, path) {
  const { scaleMode, imageHash, base64 } = validateImageFill(value, path)
  if (imageHash) return { type: 'IMAGE', imageHash, scaleMode }
  if (typeof figma.createImage !== 'function' || typeof figma.base64Decode !== 'function') {
    throw bridgeError('CAPABILITY_MISSING', 'This Figma host cannot create images (figma.createImage is unavailable)', { path })
  }
  let bytes
  try {
    bytes = figma.base64Decode(base64)
  } catch (error) {
    throw bridgeError('INTERNAL', `imageFill base64 could not be decoded: ${error instanceof Error ? error.message : String(error)}`, { path })
  }
  const image = figma.createImage(bytes)
  return { type: 'IMAGE', imageHash: image.hash, scaleMode }
}

/**
 * Apply one or many fills, or a paint style by name.
 * @param {SceneNode} node - target node.
 * @param {string | string[] | object} value - fill values.
 * @param {object} ctx - op context.
 * @param {string} property - `fills` or `strokes`.
 * @returns {Promise<void>} resolves after every paint resolves.
 */
async function applyPaints(node, value, ctx, property) {
  const styleId = property === 'fills' ? 'fillStyleId' : 'strokeStyleId'
  if (typeof value === 'string' && value.startsWith('style:')) {
    const style = await findPaintStyle(ctx, value.slice(6))
    if (!(styleId in node)) throw bridgeError('CAPABILITY_MISSING', `${node.type} nodes cannot take a ${property} style`)
    const setter = property === 'fills' ? 'setFillStyleIdAsync' : 'setStrokeStyleIdAsync'
    await node[setter](style.id)
    return
  }
  const values = Array.isArray(value) ? value : [value]
  if (values.length === 1 && (values[0] === 'none' || values[0] === 'transparent')) {
    node[property] = []
    return
  }
  const paints = []
  for (const item of values) paints.push(await toPaint(item, ctx))
  node[property] = paints
}

/**
 * Validate a shadow or blur effect list into Figma effects.
 * @param {object[]} effects - effect specs.
 * @returns {Effect[]} normalized effects.
 */
function normalizeEffects(effects) {
  if (!Array.isArray(effects)) throw bridgeError('INTERNAL', 'effects must be an array')
  return effects.map((effect) => {
    const type = String(effect?.type ?? '').toUpperCase()
    if (!['DROP_SHADOW', 'INNER_SHADOW', 'LAYER_BLUR', 'BACKGROUND_BLUR'].includes(type)) {
      throw bridgeError('INTERNAL', `effect type must be DROP_SHADOW, INNER_SHADOW, LAYER_BLUR, or BACKGROUND_BLUR, got ${JSON.stringify(effect?.type)}`)
    }
    const shadow = type === 'DROP_SHADOW' || type === 'INNER_SHADOW'
    return {
      type,
      ...(shadow
        ? {
            color: parseHex(typeof effect.color === 'string' ? effect.color : '#00000040'),
            offset: { x: Number(effect.offset?.x ?? 0), y: Number(effect.offset?.y ?? 0) },
            radius: Number(effect.radius ?? 0),
            spread: Number(effect.spread ?? 0),
            blendMode: 'NORMAL',
          }
        : { radius: Number(effect.radius ?? 0) }),
      visible: effect.visible !== false,
    }
  })
}

/**
 * Apply every non-creation property of a spec: layout, then box, then paints and effects, then
 * text properties. Layout precedes box because entering auto-layout resets a frame's sizing.
 * @param {SceneNode} node - created node.
 * @param {object} spec - node spec.
 * @param {string[]} warnings - collected non-fatal notes.
 * @param {object} ctx - op context.
 * @param {string} path - result path, for error detail.
 * @returns {Promise<void>} resolves after async fills.
 */
async function applyProperties(node, spec, warnings, ctx, path) {
  // A fresh TEXT node carries the default font (Inter Regular) unloaded, so the
  // auto-resize write in applyBox throws until that font is loaded. Load what the
  // node already uses before any geometry is applied.
  if (node.type === 'TEXT') await ensureNodeFont(node, ctx)
  const wantsSwap = spec.swapComponentId !== undefined || spec.swapComponent !== undefined
  if (wantsSwap) {
    if (node.type !== 'INSTANCE') throw bridgeError('CAPABILITY_MISSING', 'swapComponentId / swapComponent only applies to INSTANCE nodes', { path })
    const target = await resolveComponent({
      ...(spec.swapComponentId !== undefined ? { componentId: spec.swapComponentId } : {}),
      ...(spec.swapComponent !== undefined ? { component: spec.swapComponent } : {}),
    }, ctx)
    if (typeof node.swapComponent !== 'function') {
      throw bridgeError('CAPABILITY_MISSING', `${node.type} nodes cannot swap components in this Figma host`, { path })
    }
    node.swapComponent(target)
  }
  if (spec.layout !== undefined) {
    if (!('layoutMode' in node)) throw bridgeError('CAPABILITY_MISSING', `${node.type} nodes have no auto layout; wrap the content in a FRAME`, { path })
    applyLayout(node, spec.layout, warnings)
  }
  if (spec.box) applyBox(node, spec.box, warnings)
  if (spec.fill !== undefined) {
    if (!('fills' in node)) throw bridgeError('CAPABILITY_MISSING', `${node.type} nodes have no fills`, { path })
    await applyPaints(node, spec.fill, ctx, 'fills')
  }
  if (spec.imageFill !== undefined) {
    if (!('fills' in node)) throw bridgeError('CAPABILITY_MISSING', `${node.type} nodes have no fills`, { path })
    node.fills = [imagePaint(spec.imageFill, path)]
  }
  if (spec.stroke !== undefined) {
    if (!('strokes' in node)) throw bridgeError('CAPABILITY_MISSING', `${node.type} nodes have no strokes`, { path })
    await applyPaints(node, spec.stroke, ctx, 'strokes')
    if (typeof spec.strokeWidth === 'number') node.strokeWeight = spec.strokeWidth
    if (typeof spec.strokeAlign === 'string') node.strokeAlign = spec.strokeAlign.toUpperCase()
    if (Array.isArray(spec.dashPattern) && 'dashPattern' in node) node.dashPattern = spec.dashPattern.map(Number)
  }
  if (spec.dashPattern !== undefined && spec.stroke === undefined && 'dashPattern' in node) {
    node.dashPattern = Array.isArray(spec.dashPattern) ? spec.dashPattern.map(Number) : []
  }
  if (spec.vectorFill !== undefined) {
    if (!('findAll' in node)) throw bridgeError('CAPABILITY_MISSING', `${node.type} nodes cannot hold vectors`, { path })
    for (const vector of node.findAll((child) => child.type === 'VECTOR' || child.type === 'BOOLEAN_OPERATION')) {
      await applyPaints(vector, spec.vectorFill, ctx, 'fills')
    }
  }
  if (spec.vectorStroke !== undefined) {
    if (!('findAll' in node)) throw bridgeError('CAPABILITY_MISSING', `${node.type} nodes cannot hold vectors`, { path })
    for (const vector of node.findAll((child) => child.type === 'VECTOR' || child.type === 'BOOLEAN_OPERATION' || child.type === 'LINE')) {
      await applyPaints(vector, spec.vectorStroke, ctx, 'strokes')
    }
  }
  if (spec.svgColorBind !== undefined) {
    if (!('findAll' in node)) throw bridgeError('CAPABILITY_MISSING', `${node.type} nodes cannot hold SVG vectors`, { path })
    if (!spec.svgColorBind || typeof spec.svgColorBind !== 'object' || Array.isArray(spec.svgColorBind)) {
      throw bridgeError('INTERNAL', 'svgColorBind must be an object mapping source hex colors to "var:<name>" or hex targets', { path })
    }
    const bindings = Object.entries(spec.svgColorBind).map(([from, to]) => [String(from).toUpperCase(), to])
    for (const shape of node.findAll((child) => 'fills' in child || 'strokes' in child)) {
      for (const property of ['fills', 'strokes']) {
        if (!(property in shape) || !Array.isArray(shape[property])) continue
        let changed = false
        const next = []
        for (const paint of shape[property]) {
          if (paint.type !== 'SOLID') { next.push(paint); continue }
          const hex = toHex({ ...paint.color, a: (paint.color.a ?? 1) * (paint.opacity ?? 1) }).toUpperCase()
          const hit = bindings.find(([from]) => hex === from || (hex.length === 9 && hex.endsWith('FF') && hex.slice(0, 7) === from))
          if (!hit) { next.push(paint); continue }
          next.push(await toPaint(hit[1], ctx))
          changed = true
        }
        if (changed) shape[property] = next
      }
    }
  }
  if (spec.childFills !== undefined && 'findAll' in node) {
    for (const child of node.findAll((c) => c.type === 'VECTOR' || c.type === 'BOOLEAN_OPERATION' || c.type === 'ELLIPSE' || c.type === 'RECTANGLE')) {
      if (child.name === spec.childFills.match || !spec.childFills.match) {
        await applyPaints(child, spec.childFills.fill, ctx, 'fills')
      }
    }
  }
  if (typeof spec.moveTo === 'string') {
    const target = await nodeById(spec.moveTo, ctx)
    if (!('appendChild' in target)) throw bridgeError('CAPABILITY_MISSING', `moveTo target ${spec.moveTo} is not a container`, { path })
    target.appendChild(node)
  }
  if (spec.radius !== undefined) {
    if (!('cornerRadius' in node)) throw bridgeError('CAPABILITY_MISSING', `${node.type} nodes have no corner radius`, { path })
    node.cornerRadius = Array.isArray(spec.radius)
      ? { topLeft: spec.radius[0], topRight: spec.radius[1], bottomRight: spec.radius[2], bottomLeft: spec.radius[3] }
      : spec.radius
  }
  if (typeof spec.opacity === 'number') node.opacity = Math.min(1, Math.max(0, spec.opacity))
  if (typeof spec.clipsContent === 'boolean' && 'clipsContent' in node) node.clipsContent = spec.clipsContent
  if (spec.effectStyle !== undefined) {
    const style = await findEffectStyle(ctx, spec.effectStyle)
    if (!('effectStyleId' in node)) throw bridgeError('CAPABILITY_MISSING', `${node.type} nodes cannot take an effect style`, { path })
    await node.setEffectStyleIdAsync(style.id)
  }
  if (spec.variableModes && typeof spec.variableModes === 'object' && 'setExplicitVariableModeForCollection' in node) {
    const collections = await variableCollections(ctx)
    for (const [colRef, modeRef] of Object.entries(spec.variableModes)) {
      const col = collections.find((c) => c.name === colRef || c.id === colRef)
      if (!col) throw bridgeError('VARIABLE_CONFLICT', `Unknown variable collection ${colRef}`, { path })
      const mode = col.modes.find((m) => m.name === modeRef || m.modeId === modeRef)
      if (!mode) throw bridgeError('VARIABLE_CONFLICT', `Unknown mode ${modeRef} in ${col.name}`, { path })
      node.setExplicitVariableModeForCollection(col, mode.modeId)
    }
  }
  if (spec.effects !== undefined) node.effects = normalizeEffects(spec.effects)
  if (spec.constraints && 'constraints' in node) {
    node.constraints = {
      horizontal: String(spec.constraints.horizontal ?? node.constraints.horizontal).toUpperCase(),
      vertical: String(spec.constraints.vertical ?? node.constraints.vertical).toUpperCase(),
    }
  }
  if (node.type === 'TEXT') {
    if (spec.text !== undefined || spec.style !== undefined || spec.font !== undefined || fontSizeOf(spec) !== undefined) {
      await applyTextContent(node, spec, ctx, path)
    }
    applyTextProps(node, spec, path)
    if (spec.box) applyBox(node, spec.box, warnings)
  }
  if (spec.componentProperties !== undefined) {
    if (node.type !== 'INSTANCE') throw bridgeError('CAPABILITY_MISSING', 'componentProperties only applies to INSTANCE nodes', { path })
    if (!spec.componentProperties || typeof spec.componentProperties !== 'object' || Array.isArray(spec.componentProperties)) {
      throw bridgeError('INTERNAL', 'componentProperties must be an object of {propertyName: value}', { path })
    }
    if (typeof node.setProperties !== 'function') {
      throw bridgeError('CAPABILITY_MISSING', `${node.type} nodes cannot set component properties in this Figma host`, { path })
    }
    node.setProperties(spec.componentProperties)
  }
}

/**
 * Read local components after loading every page; loading does not change the selected page.
 * @param {object} ctx - op context.
 * @returns {Promise<Array<ComponentNode | ComponentSetNode>>} local components and sets.
 */
async function localComponents(ctx) {
  const nodes = []
  for (const page of figma.root.children) {
    throwIfAborted(ctx)
    await page.loadAsync()
    throwIfAborted(ctx)
    nodes.push(...page.findAll((node) => node.type === 'COMPONENT' || node.type === 'COMPONENT_SET'))
  }
  return nodes
}

/**
 * Resolve the local component an INSTANCE spec names. Component sets require a variant id.
 * @param {object} spec - node spec with `componentId` or `component`.
 * @param {object} ctx - op context.
 * @returns {Promise<ComponentNode>} the main component.
 */
async function resolveComponent(spec, ctx) {
  if (typeof spec.componentId === 'string' && spec.componentId) {
    const reference = spec.componentId
    let node = null
    try {
      node = await nodeById(reference, ctx)
    } catch (error) {
      if (error.code !== 'NODE_NOT_FOUND') throw error
    }
    if (!node) {
      node = (await localComponents(ctx)).find((candidate) => candidate.key === reference)
    }
    return requireComponent(node, reference)
  }
  if (typeof spec.component === 'string' && spec.component) {
    const matches = (await localComponents(ctx)).filter((candidate) => candidate.name === spec.component)
    if (matches.length === 0) throw bridgeError('CAPABILITY_MISSING', `No component named "${spec.component}" in this file; call figma_design_system to list components`, { component: spec.component })
    if (matches.length > 1) {
      throw bridgeError('CAPABILITY_MISSING', `Component name "${spec.component}" matches ${matches.length} components; pass componentId`, { candidates: matches.map((match) => ({ id: match.id, key: match.key, name: match.name })) })
    }
    return requireComponent(matches[0], spec.component)
  }
  throw bridgeError('INTERNAL', 'An INSTANCE needs componentId (node id or component key) or component (exact name)')
}

/**
 * Narrow a resolved node to a main component.
 * @param {BaseNode | null} node - resolved node.
 * @param {string} reference - what the spec named.
 * @returns {ComponentNode} the component.
 */
function requireComponent(node, reference) {
  if (!node) throw bridgeError('CAPABILITY_MISSING', `No component ${reference} in this file; call figma_design_system to list components`)
  if (node.type === 'COMPONENT_SET') {
    throw bridgeError('CAPABILITY_MISSING', `"${node.name}" is a component set; instantiate one of its variants by componentId`, { variants: node.children.map((child) => ({ id: child.id, key: child.key, name: child.name })) })
  }
  if (node.type !== 'COMPONENT') throw bridgeError('CAPABILITY_MISSING', `${reference} is a ${node.type}, not a component`)
  return node
}

/**
 * Duplicate an existing node: `sourceId` names the node, `detach` turns a library
 * instance into plain frames/vectors, and `asComponent` promotes the copy to a local
 * main component so it can own variable-bound paints.
 * @param {object} spec - node spec with sourceId.
 * @param {object} ctx - op context.
 * @param {string} path - result path, for error detail.
 * @returns {Promise<SceneNode>} the duplicate.
 */
async function cloneFromSpec(spec, ctx, path) {
  if (typeof spec.sourceId !== 'string' || !spec.sourceId) {
    throw bridgeError('INTERNAL', 'CLONE needs sourceId: the id of the node to duplicate', { path })
  }
  const source = await nodeById(spec.sourceId, ctx)
  if (!('clone' in source)) throw bridgeError('CAPABILITY_MISSING', `${source.type} nodes cannot be cloned`, { path })
  let node = source.clone()
  if (spec.detach === true && node.type === 'INSTANCE') node = node.detachInstance()
  if (spec.asComponent === true) node = figma.createComponentFromNode(node)
  return node
}

/**
 * Create or update a local style. Styles are document-level, not canvas nodes, so they
 * take `parentId` only to satisfy the tool signature and are never appended anywhere.
 * A spec is `{type:'STYLE', kind:'PAINT'|'TEXT'|'EFFECT', name, ...}`.
 * @param {object} spec - style spec.
 * @param {object} ctx - op context.
 * @param {string} path - result path, for error detail.
 * @param {Array<{path: string, nodeId: string}>} created - accumulator.
 * @returns {Promise<BaseStyle>} the style.
 */
async function createStyleFromSpec(spec, ctx, path, created) {
  const kind = String(spec.kind || '').toUpperCase()
  const name = typeof spec.name === 'string' && spec.name ? spec.name : 'Style'
  let style
  if (kind === 'PAINT') {
    const styles = await figma.getLocalPaintStylesAsync()
    style = styles.find((candidate) => candidate.name === name) ?? figma.createPaintStyle()
    style.name = name
    const values = Array.isArray(spec.fill) ? spec.fill : [spec.fill]
    if (values.some((item) => item === undefined)) throw bridgeError('INTERNAL', 'PAINT style needs fill', { path })
    const paints = []
    for (const item of values) paints.push(await toPaint(item, ctx))
    style.paints = paints
  } else if (kind === 'TEXT') {
    const styles = await figma.getLocalTextStylesAsync()
    style = styles.find((candidate) => candidate.name === name) ?? figma.createTextStyle()
    style.name = name
    const font = fontSpec(spec, path) ?? { family: 'Noto Sans SC', style: 'Regular' }
    await loadFont(ctx, font, path)
    style.fontName = font
    const size = fontSizeOf(spec)
    if (size !== undefined) style.fontSize = size
    if (typeof spec.lineHeight === 'number') style.lineHeight = { unit: 'PIXELS', value: spec.lineHeight }
    else if (spec.lineHeight && typeof spec.lineHeight.value === 'number') style.lineHeight = { unit: String(spec.lineHeight.unit ?? 'PERCENT').toUpperCase(), value: spec.lineHeight.value }
    if (typeof spec.letterSpacing === 'number') style.letterSpacing = { unit: 'PIXELS', value: spec.letterSpacing }
    if (typeof spec.textCase === 'string') style.textCase = spec.textCase.toUpperCase()
  } else if (kind === 'EFFECT') {
    const styles = await figma.getLocalEffectStylesAsync()
    style = styles.find((candidate) => candidate.name === name) ?? figma.createEffectStyle()
    style.name = name
    style.effects = normalizeEffects(Array.isArray(spec.effects) ? spec.effects : [])
  } else {
    throw bridgeError('CAPABILITY_MISSING', `Unsupported style kind ${JSON.stringify(spec.kind)}; use PAINT, TEXT, or EFFECT`, { path })
  }
  created.push({ path, nodeId: style.id })
  return style
}

/**
 * Create a node for one spec.
 * @param {object} spec - node spec.
 * @param {object} ctx - op context.
 * @param {string} path - result path, for error detail.
 * @returns {Promise<SceneNode>} unbound node.
 */
async function instantiate(spec, ctx, path) {
  switch (spec.type) {
    case 'FRAME': return figma.createFrame()
    case 'RECTANGLE': return figma.createRectangle()
    case 'ELLIPSE': return figma.createEllipse()
    case 'LINE': return figma.createLine()
    case 'COMPONENT': return figma.createComponent()
    case 'INSTANCE': return (await resolveComponent(spec, ctx)).createInstance()
    case 'TEXT': return figma.createText()
    case 'CLONE': return cloneFromSpec(spec, ctx, path)
    case 'SVG': {
      if (typeof spec.svg !== 'string' || !spec.svg.trim()) throw bridgeError('INTERNAL', 'SVG needs svg markup string', { path })
      let node = figma.createNodeFromSvg(spec.svg)
      if (spec.asComponent === true) node = figma.createComponentFromNode(node)
      return node
    }
    default:
      throw bridgeError('CAPABILITY_MISSING', `Unsupported node type ${JSON.stringify(spec.type)}; use ${NODE_TYPES.join(', ')}`, { path, type: spec.type })
  }
}

/**
 * Attach a freshly built node to its parent, optionally at an exact child index.
 * Without an index this is the historical append; with one it inserts in place so existing
 * siblings keep their identity, order and overrides.
 * @param {BaseNode} parent - container receiving the node.
 * @param {SceneNode} node - node to attach.
 * @param {number | undefined} insertIndex - zero-based child position, or undefined to append.
 */
function attachChild(parent, node, insertIndex) {
  if (!Number.isInteger(insertIndex)) {
    parent.appendChild(node)
    return
  }
  if (typeof parent.insertChild !== 'function') {
    throw bridgeError('CAPABILITY_MISSING', `${parent.type} nodes cannot insert at an index; omit insertIndex or use a page/frame/component parent`)
  }
  if (!('children' in parent)) {
    throw bridgeError('CAPABILITY_MISSING', `${parent.type} nodes have no indexed children`)
  }
  const count = parent.children.length
  if (insertIndex < 0 || insertIndex > count) {
    throw bridgeError('INTERNAL', `insertIndex ${insertIndex} is out of range 0..${count} for ${parent.type} ${parent.id}`)
  }
  parent.insertChild(insertIndex, node)
}

/**
 * Create one spec subtree, recording every created node by path.
 * @param {object} spec - node spec.
 * @param {BaseNode} parent - container to append under.
 * @param {string} path - result path for this node.
 * @param {Array<{path: string, nodeId: string}>} created - accumulator.
 * @param {string[]} warnings - collected non-fatal notes.
 * @param {object} ctx - op context.
 * @param {number} [insertIndex] - exact child index for a root node; omitted appends.
 * @returns {Promise<SceneNode>} created node.
 */
async function buildNode(spec, parent, path, created, warnings, ctx, insertIndex) {
  throwIfAborted(ctx)
  if (!spec || typeof spec !== 'object') throw bridgeError('INTERNAL', 'Each node spec must be an object with a type', { path })
  validateSpecStructure(spec, path)
  const node = await instantiate(spec, ctx, path)
  created.push({ path, nodeId: node.id })
  node.name = typeof spec.name === 'string' && spec.name ? spec.name : node.type
  attachChild(parent, node, insertIndex)
  await applyProperties(node, spec, warnings, ctx, path)
  if (Array.isArray(spec.children)) {
    for (let index = 0; index < spec.children.length; index++) {
      const childPath = `${path === '/' ? '' : path}/children/${index}`
      await buildNode(spec.children[index], node, childPath, created, warnings, ctx)
    }
  }
  return node
}

/**
 * Reject structure that the node type cannot support in both planning and writing.
 * @param {object} spec - node spec.
 * @param {string} path - spec path for errors.
 */
function validateSpecStructure(spec, path) {
  const container = ['FRAME', 'COMPONENT', 'INSTANCE'].includes(spec.type)
  if (spec.layout !== undefined && !container) {
    throw bridgeError('CAPABILITY_MISSING', `${spec.type} nodes have no auto layout; wrap the content in a FRAME`, { path })
  }
  if (spec.children !== undefined && !Array.isArray(spec.children)) {
    throw bridgeError('INTERNAL', 'children must be an array of node specs', { path })
  }
  if (spec.children?.length > 0 && !container) {
    throw bridgeError('CAPABILITY_MISSING', `${spec.type} nodes cannot contain children; wrap the content in a FRAME`, { path })
  }
}

/**
 * Resolve every reference a spec names without touching the canvas.
 * @param {object} spec - node spec.
 * @param {string} path - planned path.
 * @param {Array<{path: string, type: string}>} plan - accumulator.
 * @param {string[]} warnings - collected non-fatal notes.
 * @param {object} ctx - op context.
 * @returns {Promise<void>} resolves after every reference resolves.
 */
async function planNode(spec, path, plan, warnings, ctx) {
  try {
    await planNodeReferences(spec, path, plan, warnings, ctx)
  } catch (error) {
    error.detail = { path, ...error.detail }
    throw error
  }
}

/**
 * Validate spec references and supported structure without allocating nodes.
 * @param {object} spec - node spec.
 * @param {string} path - planned path.
 * @param {object[]} plan - accumulator.
 * @param {string[]} warnings - non-fatal diagnostics.
 * @param {object} ctx - op context.
 * @returns {Promise<void>} resolves after reference validation.
 */
async function planNodeReferences(spec, path, plan, warnings, ctx) {
  throwIfAborted(ctx)
  if (!spec || typeof spec !== 'object' || typeof spec.type !== 'string') throw bridgeError('INTERNAL', 'Each node spec needs a type', { path })
  if (!NODE_TYPES.includes(spec.type)) {
    throw bridgeError('CAPABILITY_MISSING', `Unsupported node type ${JSON.stringify(spec.type)}; use ${NODE_TYPES.join(', ')}`, { path, type: spec.type })
  }
  validateSpecStructure(spec, path)
  if (spec.type === 'INSTANCE') {
    await resolveComponent(spec, ctx)
    if (spec.swapComponentId !== undefined || spec.swapComponent !== undefined) {
      await resolveComponent({
        ...(spec.swapComponentId !== undefined ? { componentId: spec.swapComponentId } : {}),
        ...(spec.swapComponent !== undefined ? { component: spec.swapComponent } : {}),
      }, ctx)
    }
    if (spec.componentProperties !== undefined && (!spec.componentProperties || typeof spec.componentProperties !== 'object' || Array.isArray(spec.componentProperties))) {
      throw bridgeError('INTERNAL', 'componentProperties must be an object of {propertyName: value}', { path })
    }
  } else if (spec.swapComponentId !== undefined || spec.swapComponent !== undefined || spec.componentProperties !== undefined) {
    throw bridgeError('CAPABILITY_MISSING', 'swapComponentId / swapComponent / componentProperties only apply to INSTANCE nodes', { path })
  }
  if (spec.type === 'TEXT') {
    if (spec.style !== undefined) {
      if (typeof spec.style !== 'string') throw bridgeError('INTERNAL', 'style must be the name of a text style in this file; for a custom text set font and size directly', { path })
      const style = await findTextStyle(ctx, spec.style)
      if (style.fontName !== figma.mixed) await loadFont(ctx, style.fontName, path)
    }
    const font = fontSpec(spec, path)
    if (font) await loadFont(ctx, font, path)
    fontSizeOf(spec)
    validateTextAlign(spec.textAlign, path)
    if (spec.textCase !== undefined) textCaseOf(spec.textCase, path)
  }
  for (const value of [spec.fill, spec.stroke, spec.vectorFill, spec.vectorStroke]) {
    if (value === undefined) continue
    if (typeof value === 'string' && value.startsWith('style:')) {
      await findPaintStyle(ctx, value.slice(6))
      continue
    }
    const values = Array.isArray(value) ? value : [value]
    if (values.length === 1 && (values[0] === 'none' || values[0] === 'transparent')) continue
    for (const item of values) await toPaint(item, ctx)
  }
  if (spec.imageFill !== undefined) validateImageFill(spec.imageFill, path)
  if (spec.svgColorBind !== undefined) {
    if (!spec.svgColorBind || typeof spec.svgColorBind !== 'object' || Array.isArray(spec.svgColorBind)) {
      throw bridgeError('INTERNAL', 'svgColorBind must be an object mapping source hex colors to "var:<name>" or hex targets', { path })
    }
    for (const [from, to] of Object.entries(spec.svgColorBind)) {
      if (!HEX.test(from)) throw bridgeError('INTERNAL', `svgColorBind key "${from}" must be #RRGGBB or #RRGGBBAA`, { path })
      await toPaint(to, ctx)
    }
  }
  if (spec.effectStyle !== undefined) await findEffectStyle(ctx, spec.effectStyle)
  if (spec.effects !== undefined) normalizeEffects(spec.effects)
  if (spec.box) {
    for (const [side, alias] of [['w', 'width'], ['h', 'height']]) boxSide(spec.box[side] ?? spec.box[alias], side)
  }
  if (spec.layout) {
    const { unknown } = validateLayout(spec.layout)
    for (const key of unknown) warnings.push(`${spec.name || spec.type}: unknown layout key "${key}"`)
  }
  plan.push({ path, type: spec.type })
  if (Array.isArray(spec.children)) {
    for (let index = 0; index < spec.children.length; index++) {
      const childPath = `${path === '/' ? '' : path}/children/${index}`
      await planNode(spec.children[index], childPath, plan, warnings, ctx)
    }
  }
}

/**
 * Refuse a write op from a read-only editor surface.
 * @param {string} op - op name for the error detail.
 */
function requireWritable(op) {
  if (figma.editorType === 'dev') {
    throw bridgeError(
      'CAPABILITY_MISSING',
      'Dev Mode is read-only; switch the file to Design mode to run write ops',
      { editorType: 'dev', op },
    )
  }
}

/**
 * `file.bind` / `hello`: report local document metadata and capabilities, not a cloud binding.
 * The public Plugin API cannot determine the cloud file key for a development plugin.
 * @returns {object} local metadata, nullable file key with source, and diagnostics.
 */
function fileInfo() {
  const fileKey = figma.fileKey ?? null
  return {
    fileKey,
    fileKeySource: fileKey === null ? 'unavailable' : 'plugin-api',
    diagnostics: fileKey === null
      ? ['The public Plugin API does not expose the cloud file key to this development plugin. Access requires an authorized private or Figma-owned plugin; saving the file to the cloud does not grant access. Local bridge operations use page/node ids. Provide the file URL separately to tools that require a cloud file key.']
      : [],
    fileName: figma.root.name,
    currentPageId: figma.currentPage.id,
    pages: figma.root.children.map((page) => ({ id: page.id, name: page.name })),
    capabilities: {
      variables: typeof figma.variables !== 'undefined',
      editorType: figma.editorType,
      writable: figma.editorType !== 'dev',
      pageCount: figma.root.children.length,
      pluginVersion: PLUGIN_VERSION,
      dynamicPageApi: true,
      features: {
        insertIndex: true,
        nodePatch: true,
        swapComponent: true,
        componentProperties: true,
        imageFill: typeof figma.createImage === 'function',
        svg: true,
        snapshotPaging: true,
      },
    },
  }
}

/**
 * `design.system`: list variables, styles, and components the spec vocabulary can reference.
 * @param {object} args - `{include?, query?}`.
 * @param {object} ctx - op context.
 * @returns {Promise<object>} the sections that were requested.
 */
async function designSystem(args, ctx) {
  const requested = Array.isArray(args.include) && args.include.length > 0 ? args.include : ['variables', 'textStyles', 'paintStyles', 'effectStyles', 'components']
  const query = typeof args.query === 'string' ? args.query.toLowerCase() : ''
  const matches = (name) => !query || String(name).toLowerCase().includes(query)
  const cap = (list) => list.length > LIST_CAP ? { items: list.slice(0, LIST_CAP), truncated: true, total: list.length } : { items: list, truncated: false, total: list.length }
  const out = {}
  if (requested.includes('variables')) {
    if (typeof figma.variables === 'undefined') out.variables = { items: [], truncated: false, total: 0, unavailable: true }
    else {
      const variables = await localVariables(ctx)
      const collections = await variableCollections(ctx)
      const items = []
      for (const collection of collections) {
        const members = variables.filter((variable) => variable.variableCollectionId === collection.id && matches(variable.name))
        if (!query && !matches(collection.name) && members.length === 0) continue
        items.push({
          id: collection.id,
          name: collection.name,
          modes: collection.modes.map((mode) => ({ modeId: mode.modeId, name: mode.name })),
          variables: members.slice(0, LIST_CAP).map((variable) => ({
            id: variable.id,
            name: variable.name,
            type: variable.resolvedType,
            values: Object.fromEntries(collection.modes.map((mode) => [mode.name, variableValue(variable.valuesByMode?.[mode.modeId])])),
          })),
          truncated: members.length > LIST_CAP,
        })
      }
      out.variables = cap(items)
    }
  }
  if (requested.includes('textStyles')) {
    const items = (await textStyles(ctx)).filter((style) => matches(style.name)).map((style) => ({
      id: style.id,
      name: style.name,
      font: style.fontName === figma.mixed ? 'mixed' : style.fontName,
      size: style.fontSize,
      lineHeight: style.lineHeight,
      letterSpacing: style.letterSpacing,
    }))
    out.textStyles = cap(items)
  }
  if (requested.includes('paintStyles')) {
    const items = (await paintStyles(ctx)).filter((style) => matches(style.name)).map((style) => ({ id: style.id, name: style.name, paints: style.paints.map(paintSummary) }))
    out.paintStyles = cap(items)
  }
  if (requested.includes('effectStyles')) {
    const items = (await effectStyles(ctx)).filter((style) => matches(style.name)).map((style) => ({ id: style.id, name: style.name, effects: style.effects }))
    out.effectStyles = cap(items)
  }
  if (requested.includes('components')) {
    const nodes = (await localComponents(ctx)).filter((candidate) => matches(candidate.name))
    const components = nodes.filter((node) => node.type === 'COMPONENT').map((node) => ({ id: node.id, key: node.key, name: node.name, ...(node.description ? { description: node.description } : {}) }))
    const componentSets = nodes.filter((node) => node.type === 'COMPONENT_SET').map((node) => ({
      id: node.id,
      key: node.key,
      name: node.name,
      variants: node.children.map((child) => ({ id: child.id, key: child.key, name: child.name })),
    }))
    out.components = cap(components)
    out.componentSets = cap(componentSets)
  }
  return out
}

/**
 * `design.snapshot`: compact, paged inventory for the full DS snapshot cache.
 * Unlike `design.system`, the component list is not capped at LIST_CAP: callers page
 * through every COMPONENT (id, key, name) without descriptions, while page 0 also
 * carries variable collections, text styles, and compact component-set names.
 * @param {object} args - `{offset?, limit?}`.
 * @param {object} ctx - op context.
 * @returns {Promise<object>} paged inventory.
 */
async function designSnapshot(args, ctx) {
  const offset = Number.isInteger(args.offset) && args.offset >= 0 ? args.offset : 0
  const limit = Number.isInteger(args.limit) && args.limit > 0 ? Math.min(args.limit, 2000) : 1000
  const nodes = await localComponents(ctx)
  const components = nodes.filter((node) => node.type === 'COMPONENT')
  const sets = nodes.filter((node) => node.type === 'COMPONENT_SET')
  const page = components.slice(offset, offset + limit).map((node) => ({ id: node.id, key: node.key, name: node.name }))
  const out = {
    fileName: figma.root.name,
    components: { items: page, total: components.length, offset, limit, truncated: offset + page.length < components.length },
  }
  if (offset === 0) {
    const sections = await designSystem({ include: ['variables', 'textStyles'] }, ctx)
    Object.assign(out, sections)
    out.componentSets = {
      items: sets.map((node) => ({ id: node.id, key: node.key, name: node.name })),
      total: sets.length,
      truncated: false,
    }
  }
  return out
}

/**
 * Describe a variable value for JSON: colors become hex, aliases name their target.
 * @param {unknown} value - raw value from `valuesByMode`.
 * @returns {string | number | boolean | object} JSON-safe value.
 */
function variableValue(value) {
  if (value && typeof value === 'object') {
    if ('r' in value) return toHex(value)
    if ('type' in value && value.type === 'VARIABLE_ALIAS') return { alias: String(value.id) }
    if ('type' in value) return { type: String(value.type) }
  }
  return value
}

/**
 * List the variable ids bound to a paint's color, so a read can prove a fill comes
 * from a token rather than from a literal hex.
 * @param {Paint | Paint[] | symbol} paints - node fills or strokes.
 * @returns {string[] | undefined} bound variable ids, if any.
 */
function paintVars(paints) {
  if (!Array.isArray(paints)) return undefined
  const ids = paints
    .map((paint) => paint.boundVariables && paint.boundVariables.color && paint.boundVariables.color.id)
    .filter((id) => typeof id === 'string')
  return ids.length ? ids : undefined
}

/**
 * Describe paints for JSON: solids become hex, gradients keep their stops.
 * @param {Paint | Paint[] | symbol} paints - node fills or style paints.
 * @returns {string | object | object[] | null} JSON-safe description.
 */
function paintSummary(paints) {
  if (paints === figma.mixed) return 'mixed'
  const one = (paint) => {
    if (paint.type === 'SOLID') return toHex({ ...paint.color, a: (paint.color.a ?? 1) * (paint.opacity ?? 1) })
    if ('gradientStops' in paint) return { type: paint.type, stops: paint.gradientStops.map((stop) => ({ at: round(stop.position), color: toHex(stop.color) })) }
    return { type: paint.type }
  }
  return Array.isArray(paints) ? paints.map(one) : one(paints)
}

/**
 * `node.read`: a compact tree of existing nodes for audits.
 * @param {object} args - `{nodeIds, depth}`.
 * @param {object} ctx - op context.
 * @returns {Promise<object>} `{roots}`.
 */
async function readNodes(args, ctx) {
  const depth = Number.isInteger(args.depth) && args.depth >= 0 ? args.depth : 2
  let budget = READ_NODE_CAP
  const roots = []
  const walk = async (node, level) => {
    throwIfAborted(ctx)
    if (budget-- <= 0) return null
    const entry = { id: node.id, name: node.name, type: node.type }
    if ('x' in node) entry.box = { x: round(node.x), y: round(node.y), w: round(node.width), h: round(node.height) }
    if (node.type === 'TEXT') {
      entry.text = node.characters.slice(0, TEXT_PREVIEW)
      entry.size = node.fontSize === figma.mixed ? 'mixed' : node.fontSize
      entry.autoResize = node.textAutoResize
    }
    if (node.type === 'INSTANCE') {
      let main = null
      if (typeof node.getMainComponentAsync === 'function') {
        try { main = await node.getMainComponentAsync() } catch { main = null }
      } else {
        main = node.mainComponent ?? null
      }
      if (main && typeof main === 'object') {
        entry.componentId = main.id
        if (typeof main.name === 'string') entry.componentName = main.name
      } else if (typeof node.mainComponentId === 'string') {
        entry.componentId = node.mainComponentId
      }
      if (node.componentProperties && typeof node.componentProperties === 'object') {
        const props = {}
        for (const [key, value] of Object.entries(node.componentProperties)) {
          props[key] = value && typeof value === 'object' && 'value' in value ? value.value : value
        }
        if (Object.keys(props).length > 0) entry.componentProperties = props
      }
    }
    if ('fills' in node) {
      const fill = paintSummary(node.fills)
      if (fill !== null && !(Array.isArray(fill) && fill.length === 0)) entry.fill = fill
      const fillVars = paintVars(node.fills)
      if (fillVars) entry.fillVars = fillVars
    }
    if ('cornerRadius' in node && node.cornerRadius !== figma.mixed && node.cornerRadius !== 0) entry.radius = node.cornerRadius
    if ('layoutMode' in node && node.layoutMode !== 'NONE') {
      entry.layout = {
        mode: node.layoutMode,
        gap: node.itemSpacing,
        padding: [node.paddingTop, node.paddingRight, node.paddingBottom, node.paddingLeft],
        align: [node.primaryAxisAlignItems, node.counterAxisAlignItems],
      }
    }
    if ('opacity' in node && node.opacity !== 1) entry.opacity = node.opacity
    if (level < depth && 'children' in node) {
      entry.children = []
      for (const child of node.children) {
        const summarized = await walk(child, level + 1)
        if (summarized) entry.children.push(summarized)
      }
    } else if ('children' in node && node.children.length > 0) {
      entry.children = node.children.length
    }
    return entry
  }
  const missing = []
  for (const id of args.nodeIds ?? []) {
    throwIfAborted(ctx)
    try {
      roots.push(await walk(await nodeById(id, ctx), 0))
    } catch (error) {
      if (!isStaleNode(error)) throw error
      missing.push(id)
    }
  }
  return { roots, truncated: budget <= 0, missing }
}

/**
 * `node.export`: render nodes to PNG for visual review.
 * @param {object} args - `{nodeIds, scale}`.
 * @param {object} ctx - op context.
 * @returns {Promise<object>} `{exports, images}`; the relay keeps `images` out of the text result.
 */
async function exportNodes(args, ctx) {
  const scale = typeof args.scale === 'number' && args.scale > 0 ? Math.min(args.scale, 4) : 1
  const exports = []
  const images = []
  for (const id of args.nodeIds ?? []) {
    throwIfAborted(ctx)
    const node = await nodeById(id, ctx)
    if (!('exportAsync' in node)) throw bridgeError('CAPABILITY_MISSING', `${node.type} nodes cannot be exported`, { nodeId: id })
    const bytes = await node.exportAsync({ format: 'PNG', constraint: { type: 'SCALE', value: scale }, contentsOnly: true })
    images.push({ mimeType: 'image/png', data: figma.base64Encode(bytes) })
    exports.push({ nodeId: id, name: node.name, width: round(node.width * scale), height: round(node.height * scale) })
  }
  return { exports, images }
}

/**
 * `page.create`: add a page and optionally position it.
 * @param {object} args - `{name, index}`.
 * @returns {object} created page identity.
 */
function createPage(args) {
  requireWritable('page.create')
  if (typeof args?.name !== 'string' || !args.name) throw bridgeError('INTERNAL', 'page name is required')
  const page = figma.createPage()
  page.name = args.name
  if (Number.isInteger(args.index)) figma.root.insertChild(args.index, page)
  return { pageId: page.id, name: page.name }
}

/**
 * `node.create`: build one or more sibling trees, rolling back on failure or cancel.
 * @param {object} args - `{parentId, spec}`; `spec` is one tree or an array of trees.
 * @param {object} envelope - request envelope, for `dryRun`.
 * @param {object} ctx - op context.
 * @returns {Promise<object>} created node ids, or `{plan, warnings, validation: 'references-only'}`.
 */
async function createNodes(args, envelope, ctx) {
  const parent = await nodeById(args.parentId, ctx)
  if (parent.type === 'DOCUMENT' || typeof parent.appendChild !== 'function') {
    throw bridgeError('CAPABILITY_MISSING', `${parent.type} is not a node container; use a page or frame id`, { parentId: args.parentId })
  }
  const specs = Array.isArray(args.spec) ? args.spec : [args.spec]
  if (specs.length === 0) throw bridgeError('INTERNAL', 'spec must hold at least one node')
  const baseIndex = args.insertIndex
  if (baseIndex !== undefined) {
    if (!Number.isInteger(baseIndex) || baseIndex < 0) {
      throw bridgeError('INTERNAL', `insertIndex must be a non-negative integer, got ${JSON.stringify(baseIndex)}`)
    }
    if (typeof parent.insertChild !== 'function' || !('children' in parent)) {
      throw bridgeError('CAPABILITY_MISSING', `${parent.type} nodes do not support insertIndex; use a page, frame, component, or section parent`, { parentId: args.parentId })
    }
  }
  const pathOf = (index) => Array.isArray(args.spec) ? `/${index}` : '/'
  const warnings = []
  const created = []
  if (envelope.dryRun) {
    const plan = []
    for (let index = 0; index < specs.length; index++) await planNode(specs[index], pathOf(index), plan, warnings, ctx)
    return { plan, warnings, validation: 'references-only' }
  }
  requireWritable('node.create')
  try {
    const roots = []
    let nodeOffset = 0
    for (let index = 0; index < specs.length; index++) {
      if (specs[index].type === 'STYLE') {
        roots.push(await createStyleFromSpec(specs[index], ctx, pathOf(index), created))
      } else {
        const insertAt = Number.isInteger(baseIndex) ? baseIndex + nodeOffset : undefined
        nodeOffset += 1
        roots.push(await buildNode(specs[index], parent, pathOf(index), created, warnings, ctx, insertAt))
      }
    }
    return {
      rootId: roots[0].id,
      rootIds: roots.map((root) => root.id),
      created,
      warnings,
      ...(Number.isInteger(baseIndex) ? { insertIndex: baseIndex } : {}),
    }
  } catch (error) {
    let rollbackBudgetMs = LOOKUP_OP_BUDGET_MS
    for (const entry of created.reverse()) {
      const started = Date.now()
      try {
        // Rollback must not wait out a stalled lookup: a node this op created is already loaded.
        const node = await lookupNode(entry.nodeId, Math.min(LOOKUP_TIMEOUT_MS, rollbackBudgetMs))
        if (node && node !== LOOKUP_STALLED && 'remove' in node) node.remove()
      } catch {
        warnings.push(`Could not remove ${entry.nodeId} during rollback`)
      } finally {
        rollbackBudgetMs -= Date.now() - started
      }
    }
    if (created.length > 0) warnings.push(`Rolled back ${created.length} node(s)`)
    throw error
  }
}

/**
 * `node.update`: patch one node or apply the same patch to many.
 * @param {object} args - `{nodeIds, props}`.
 * @param {object} ctx - op context.
 * @returns {Promise<object>} `{updated, missing, warnings}`; `missing` lists the ids Figma
 * could not resolve, which the patch did not touch.
 */
async function updateNodes(args, ctx) {
  requireWritable('node.update')
  const ids = Array.isArray(args.nodeIds) ? args.nodeIds : []
  if (ids.length === 0) throw bridgeError('INTERNAL', 'nodeIds is required')
  const warnings = []
  const updated = []
  const missing = []
  let staleError
  for (const id of ids) {
    throwIfAborted(ctx)
    let node
    try {
      node = await nodeById(id, ctx)
    } catch (error) {
      // A stale instance child must not discard the nodes this call already patched.
      if (!isStaleNode(error)) throw error
      staleError ??= error
      missing.push(id)
      warnings.push(`${id}: ${error.message}`)
      continue
    }
    if (typeof args.props?.name === 'string') node.name = args.props.name
    if (node.type === 'TEXT') await ensureNodeFont(node, ctx)
    await applyProperties(node, args.props ?? {}, warnings, ctx, `/${id}`)
    updated.push(id)
  }
  // A call that patched nothing is a failure, not a partial success with an empty list.
  if (updated.length === 0 && staleError !== undefined) {
    staleError.detail = { ...staleError.detail, missing }
    throw staleError
  }
  return { updated, missing, warnings }
}

/**
 * `node.patch`: apply a different props patch to each node in one transaction.
 * Each entry is `{nodeId, props}`; props accepts the same keys as node.update, including
 * `swapComponentId`, `swapComponent`, `componentProperties`, and `imageFill`.
 * Entries Figma cannot resolve are listed in `missing`; the remaining entries still apply.
 * @param {object} args - `{patches: [{nodeId, props}]}`.
 * @param {object} ctx - op context.
 * @returns {Promise<object>} `{updated, missing, warnings}`.
 */
async function patchNodes(args, ctx) {
  requireWritable('node.patch')
  const patches = Array.isArray(args?.patches) ? args.patches : []
  if (patches.length === 0) throw bridgeError('INTERNAL', 'patches must be a non-empty array of {nodeId, props}')
  const warnings = []
  const updated = []
  const missing = []
  let staleError
  for (const entry of patches) {
    throwIfAborted(ctx)
    if (!entry || typeof entry.nodeId !== 'string' || !entry.nodeId) {
      throw bridgeError('INTERNAL', 'Every patch needs a nodeId string')
    }
    if (!entry.props || typeof entry.props !== 'object' || Array.isArray(entry.props)) {
      throw bridgeError('INTERNAL', 'Every patch needs a props object', { nodeId: entry.nodeId })
    }
    let node
    try {
      node = await nodeById(entry.nodeId, ctx)
    } catch (error) {
      if (!isStaleNode(error)) throw error
      staleError ??= error
      missing.push(entry.nodeId)
      warnings.push(`${entry.nodeId}: ${error.message}`)
      continue
    }
    if (typeof entry.props.name === 'string') node.name = entry.props.name
    if (node.type === 'TEXT') await ensureNodeFont(node, ctx)
    await applyProperties(node, entry.props, warnings, ctx, `/${entry.nodeId}`)
    updated.push(entry.nodeId)
  }
  if (updated.length === 0 && staleError !== undefined) {
    staleError.detail = { ...staleError.detail, missing }
    throw staleError
  }
  return { updated, missing, warnings }
}

/**
 * `node.delete`: remove nodes by id. Pages and the document cannot be deleted.
 * @param {object} args - `{nodeIds}`.
 * @param {object} ctx - op context.
 * @returns {Promise<object>} `{deleted, missing, warnings}`.
 */
async function deleteNodes(args, ctx) {
  requireWritable('node.delete')
  const ids = Array.isArray(args?.nodeIds) ? args.nodeIds : []
  if (ids.length === 0) throw bridgeError('INTERNAL', 'nodeIds is required')
  const deleted = []
  const missing = []
  const warnings = []
  for (const id of ids) {
    throwIfAborted(ctx)
    let node
    try {
      node = await nodeById(id, ctx)
    } catch (error) {
      if (!isStaleNode(error)) throw error
      missing.push(id)
      warnings.push(`${id}: ${error.message}`)
      continue
    }
    if (node.type === 'PAGE' || node.type === 'DOCUMENT') {
      throw bridgeError('CAPABILITY_MISSING', `The plugin API cannot delete ${String(node.type).toLowerCase()} nodes`, { nodeId: id })
    }
    if ('remove' in node) node.remove()
    deleted.push(id)
  }
  return { deleted, missing, warnings }
}

/**
 * `variable.upsert`: bulk collections, modes, variables, and per-mode values.
 * @param {object} args - `{collections, variables, values}`.
 * @param {object} envelope - request envelope.
 * @param {object} ctx - op context.
 * @returns {Promise<object>} `{tmpIdToId, created, updated}`.
 */
async function upsertVariables(args, envelope, ctx) {
  requireWritable('variable.upsert')
  if (typeof figma.variables === 'undefined') {
    throw bridgeError('CAPABILITY_MISSING', 'Variables are not available in this file')
  }
  const report = { tmpIdToId: {}, created: 0, updated: 0 }
  const collectionsByName = new Map((await variableCollections(ctx)).map((collection) => [collection.name, collection]))
  const collectionById = new Map()
  const collectionByRef = new Map()

  for (const entry of args.collections ?? []) {
    let collection = collectionsByName.get(entry.name)
    if (!collection) {
      collection = figma.variables.createVariableCollection(entry.name)
      collectionsByName.set(entry.name, collection)
      report.created++
    } else {
      report.updated++
    }
    collectionById.set(collection.id, collection)
    collectionByRef.set(entry.tmpId ?? entry.name, collection)
    report.tmpIdToId[entry.tmpId ?? entry.name] = collection.id

    const wanted = Array.isArray(entry.modes) ? entry.modes : []
    if (wanted.length > 0 && collection.modes.length === 1 && collection.modes[0].name.startsWith('Mode ')) {
      collection.renameMode(collection.modes[0].modeId, wanted[0])
    }
    for (const mode of wanted) {
      if (!collection.modes.some((candidate) => candidate.name === mode)) collection.addMode(mode)
    }
  }

  const variablesByName = new Map((await localVariables(ctx)).map((variable) => [variable.name, variable]))
  const variableByRef = new Map()

  for (const entry of args.variables ?? []) {
    if (entry.id) {
      const existing = await figma.variables.getVariableByIdAsync(entry.id)
      if (!existing) throw bridgeError('VARIABLE_CONFLICT', `Unknown variable id ${entry.id}`)
      if (typeof entry.name === 'string' && entry.name && entry.name !== existing.name) existing.name = entry.name
      variableByRef.set(entry.id, existing)
      report.tmpIdToId[entry.id] = existing.id
      report.updated++
      continue
    }
    const collection = collectionByRef.get(entry.collection)
      ?? collectionById.get(entry.collection)
      ?? collectionsByName.get(entry.collection)
    if (!collection) throw bridgeError('VARIABLE_CONFLICT', `Unknown collection ${entry.collection}`)
    let variable = variablesByName.get(entry.name)
    if (!variable) {
      variable = figma.variables.createVariable(entry.name, collection, entry.type)
      variablesByName.set(entry.name, variable)
      report.created++
    } else {
      report.updated++
    }
    variableByRef.set(entry.tmpId ?? entry.name, variable)
    report.tmpIdToId[entry.tmpId ?? entry.name] = variable.id
  }

  for (const entry of args.values ?? []) {
    const variable = variableByRef.get(entry.variable)
      ?? (await localVariables(ctx)).find((candidate) => candidate.id === entry.variable)
    if (!variable) throw bridgeError('VARIABLE_CONFLICT', `Unknown variable ${entry.variable}`)
    const collection = collectionById.get(variable.variableCollectionId)
      ?? (await variableCollections(ctx)).find((candidate) => candidate.id === variable.variableCollectionId)
    const mode = collection?.modes.find((candidate) => candidate.name === entry.mode)
    if (!mode) throw bridgeError('VARIABLE_CONFLICT', `Unknown mode ${entry.mode}`, { variable: entry.variable })
    const alias = typeof entry.value === 'string' && entry.value.startsWith('alias:')
      ? entry.value.slice(6).trim()
      : null
    if (alias) {
      const target = variablesByName.get(alias)
        ?? (await localVariables(ctx)).find((candidate) => candidate.id === alias || candidate.name === alias)
      if (!target) throw bridgeError('VARIABLE_CONFLICT', `Unknown alias target ${alias}`, { variable: entry.variable })
      variable.setValueForMode(mode.modeId, figma.variables.createVariableAlias(target))
    } else {
      variable.setValueForMode(mode.modeId, coerceValue(variable.resolvedType, entry.value))
    }
  }

  return report
}

/**
 * Coerce a JSON value to a Figma variable value.
 * @param {string} type - `COLOR`, `FLOAT`, `STRING`, or `BOOLEAN`.
 * @param {unknown} value - JSON value.
 * @returns {unknown} value accepted by `setValueForMode`.
 */
function coerceValue(type, value) {
  if (type === 'COLOR') {
    if (typeof value !== 'string') throw bridgeError('VARIABLE_CONFLICT', 'COLOR values are hex strings')
    const { r, g, b, a } = parseHex(value)
    return { r, g, b, a }
  }
  if (type === 'FLOAT') return Number(value)
  if (type === 'BOOLEAN') return Boolean(value)
  return String(value)
}

const HANDLERS = {
  'hello': () => fileInfo(),
  'file.bind': () => fileInfo(),
  'design.system': (args, envelope, ctx) => designSystem(args, ctx),
  'design.snapshot': (args, envelope, ctx) => designSnapshot(args, ctx),
  'page.create': (args) => createPage(args),
  'node.create': (args, envelope, ctx) => createNodes(args, envelope, ctx),
  'node.update': (args, envelope, ctx) => updateNodes(args, ctx),
  'node.patch': (args, envelope, ctx) => patchNodes(args, ctx),
  'node.delete': (args, envelope, ctx) => deleteNodes(args, ctx),
  'node.read': (args, envelope, ctx) => readNodes(args, ctx),
  'node.export': (args, envelope, ctx) => exportNodes(args, ctx),
  'variable.upsert': (args, envelope, ctx) => upsertVariables(args, envelope, ctx),
}

/** Ops in flight, by envelope id; a cancel or reset marks their context aborted. */
const running = new Map()
/** Ops run one at a time in arrival order, so a cancelled build never overlaps its successor. */
let chain = Promise.resolve()

/**
 * Run one op to completion and post exactly one reply.
 * @param {object} envelope - request envelope.
 * @returns {Promise<void>} resolves after the reply is posted.
 */
async function run(envelope) {
  const ctx = createContext()
  running.set(envelope.id, ctx)
  try {
    const handler = HANDLERS[envelope.op]
    if (!handler) throw bridgeError('INTERNAL', `Unknown op ${envelope.op}`)
    const result = await handler(envelope.args ?? {}, envelope, ctx)
    figma.ui.postMessage({
      type: 'reply',
      envelope: { v: PROTOCOL_VERSION, id: envelope.id, ok: true, result, warnings: result.warnings ?? [] },
    })
  } catch (error) {
    figma.ui.postMessage({
      type: 'reply',
      envelope: {
        v: PROTOCOL_VERSION,
        id: envelope.id,
        ok: false,
        error: {
          code: error.code ?? 'INTERNAL',
          message: error.message ?? String(error),
          retryable: error.code === 'FONT_UNAVAILABLE' || error.code === 'CANCELLED',
          ...(error.detail === undefined ? {} : { detail: error.detail }),
        },
        warnings: [],
      },
    })
  } finally {
    running.delete(envelope.id)
  }
}

figma.ui.onmessage = (message) => {
  if (!message) return
  if (message.type === 'token-get') {
    figma.clientStorage.getAsync('token')
      .catch(() => '')
      .then((value) => figma.ui.postMessage({ type: 'token', value: typeof value === 'string' ? value : '' }))
    // A development manifest without a plugin id has no client storage; the UI then asks once.
    return
  }
  if (message.type === 'token-set') {
    // Same no-plugin-id case; the token still works for this run.
    if (typeof message.value === 'string') figma.clientStorage.setAsync('token', message.value).catch(() => {})
    return
  }
  if (message.type === 'reset') {
    // A new relay connection: every op the previous connection sent is cancelled and rolled back.
    for (const ctx of running.values()) ctx.aborted = true
    return
  }
  if (message.type === 'cancel') {
    const ctx = running.get(message.id)
    if (ctx) ctx.aborted = true
    return
  }
  if (message.type !== 'op') return
  const envelope = message.envelope
  if (!envelope || typeof envelope.id !== 'string') return
  if (envelope.op === 'probe') {
    // Health probe: answer from the main thread before the op chain, so a queued build cannot
    // hide a wedged thread and a wedged thread cannot hide behind the UI's socket ping.
    figma.ui.postMessage({
      type: 'reply',
      envelope: { v: PROTOCOL_VERSION, id: envelope.id, ok: true, result: { pong: Date.now() }, warnings: [] },
    })
    return
  }
  chain = chain.then(() => run(envelope))
}

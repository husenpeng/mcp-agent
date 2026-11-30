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
const PLUGIN_VERSION = '0.2.0'
const HEX = /^#([0-9a-f]{6}|[0-9a-f]{8})$/i
/** Upper bound on one design-system section or node read, so a large file cannot overflow one reply. */
const LIST_CAP = 400
const READ_NODE_CAP = 1500
const TEXT_PREVIEW = 120
/** One retry absorbs the font load failure Figma reports right after a plugin restart. */
const FONT_RETRY_DELAY_MS = 400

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
 * Resolve a node id on the loaded document.
 * @param {string} id - node id.
 * @returns {Promise<BaseNode>} the node.
 */
async function nodeById(id) {
  if (typeof id !== 'string' || !id) throw bridgeError('NODE_NOT_FOUND', `No node ${JSON.stringify(id)}`)
  const node = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(id) : figma.getNodeById(id)
  if (!node) throw bridgeError('NODE_NOT_FOUND', `No node ${id}`)
  return node
}

/** Per-op caches and the cancel flag the relay's `cancel` control message sets. */
function createContext() {
  return {
    aborted: false,
    fonts: new Map(),
    textStyles: undefined,
    paintStyles: undefined,
    effectStyles: undefined,
    variables: undefined,
    collections: undefined,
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
  const names = node.fontName === figma.mixed ? (await node.getRangeAllFontNamesAsync(0, node.characters.length)) : [node.fontName]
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
    node.textStyleId = style.id
  }
  const font = fontSpec(spec, path)
  if (font) {
    // Figma needs both the font in use and the new one loaded before a text node changes family.
    if (node.fontName !== figma.mixed) await loadFont(ctx, node.fontName, path)
    await loadFont(ctx, font, path)
    node.fontName = font
  } else if (spec.style === undefined) {
    await loadFont(ctx, node.fontName === figma.mixed ? { family: 'Inter', style: 'Regular' } : node.fontName, path)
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
  if (spec.textCase !== undefined) {
    const word = String(spec.textCase).toUpperCase()
    if (!['ORIGINAL', 'UPPER', 'LOWER', 'TITLE'].includes(word)) throw bridgeError('INTERNAL', `textCase must be ORIGINAL, UPPER, LOWER, or TITLE, got ${JSON.stringify(spec.textCase)}`, { path })
    node.textCase = word
  }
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
const NODE_TYPES = ['FRAME', 'TEXT', 'RECTANGLE', 'ELLIPSE', 'LINE', 'COMPONENT', 'INSTANCE']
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
  if (layout.wrap === true && node.layoutMode !== 'NONE') node.layoutWrap = 'WRAP'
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
 * Convert a fill value into a paint.
 * @param {string | object} value - hex color, `var:` reference, or gradient spec.
 * @param {object} ctx - op context.
 * @returns {Promise<Paint>} the paint, bound to a variable when referenced.
 */
async function toPaint(value, ctx) {
  if (typeof value === 'string') {
    if (value.startsWith('var:')) {
      const variable = await findVariable(value.slice(4), ctx)
      return figma.variables.setBoundVariableForPaint(
        { type: 'SOLID', color: { r: 0, g: 0, b: 0 } },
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
    node[styleId] = style.id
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
  if (spec.layout !== undefined) {
    if (!('layoutMode' in node)) throw bridgeError('CAPABILITY_MISSING', `${node.type} nodes have no auto layout; wrap the content in a FRAME`, { path })
    applyLayout(node, spec.layout, warnings)
  }
  if (spec.box) applyBox(node, spec.box, warnings)
  if (spec.fill !== undefined) {
    if (!('fills' in node)) throw bridgeError('CAPABILITY_MISSING', `${node.type} nodes have no fills`, { path })
    await applyPaints(node, spec.fill, ctx, 'fills')
  }
  if (spec.stroke !== undefined) {
    if (!('strokes' in node)) throw bridgeError('CAPABILITY_MISSING', `${node.type} nodes have no strokes`, { path })
    await applyPaints(node, spec.stroke, ctx, 'strokes')
    if (typeof spec.strokeWidth === 'number') node.strokeWeight = spec.strokeWidth
    if (typeof spec.strokeAlign === 'string') node.strokeAlign = spec.strokeAlign.toUpperCase()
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
    node.effectStyleId = style.id
  }
  if (spec.effects !== undefined) node.effects = normalizeEffects(spec.effects)
  if (node.type === 'TEXT') {
    if (spec.text !== undefined || spec.style !== undefined || spec.font !== undefined || fontSizeOf(spec) !== undefined) {
      await applyTextContent(node, spec, ctx, path)
    }
    applyTextProps(node, spec, path)
  }
}

/**
 * Resolve the component an INSTANCE spec names.
 * @param {object} spec - node spec with `componentId` or `component`.
 * @returns {Promise<ComponentNode>} the main component.
 */
async function resolveComponent(spec) {
  if (typeof spec.componentId === 'string' && spec.componentId) {
    const reference = spec.componentId
    let node = await figma.getNodeByIdAsync(reference)
    if (!node) {
      node = await figma.root.findOneAsync((candidate) => 'key' in candidate && candidate.key === reference)
    }
    return requireComponent(node, reference)
  }
  if (typeof spec.component === 'string' && spec.component) {
    const matches = await figma.root.findAllAsync((candidate) => (candidate.type === 'COMPONENT' || candidate.type === 'COMPONENT_SET') && candidate.name === spec.component)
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
    case 'INSTANCE': return (await resolveComponent(spec)).createInstance()
    case 'TEXT': {
      const node = figma.createText()
      await applyTextContent(node, spec, ctx, path)
      return node
    }
    default:
      throw bridgeError('CAPABILITY_MISSING', `Unsupported node type ${JSON.stringify(spec.type)}; use ${NODE_TYPES.join(', ')}`, { path, type: spec.type })
  }
}

/**
 * Create one spec subtree, recording every created node by path.
 * @param {object} spec - node spec.
 * @param {BaseNode} parent - container to append under.
 * @param {string} path - result path for this node.
 * @param {Array<{path: string, nodeId: string}>} created - accumulator.
 * @param {string[]} warnings - collected non-fatal notes.
 * @param {object} ctx - op context.
 * @returns {Promise<SceneNode>} created node.
 */
async function buildNode(spec, parent, path, created, warnings, ctx) {
  throwIfAborted(ctx)
  if (!spec || typeof spec !== 'object') throw bridgeError('INTERNAL', 'Each node spec must be an object with a type', { path })
  const node = await instantiate(spec, ctx, path)
  node.name = typeof spec.name === 'string' && spec.name ? spec.name : node.type
  parent.appendChild(node)
  created.push({ path, nodeId: node.id })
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
 * Resolve every reference a spec names without touching the canvas.
 * @param {object} spec - node spec.
 * @param {string} path - planned path.
 * @param {Array<{path: string, type: string}>} plan - accumulator.
 * @param {string[]} warnings - collected non-fatal notes.
 * @param {object} ctx - op context.
 * @returns {Promise<void>} resolves after every reference resolves.
 */
async function planNode(spec, path, plan, warnings, ctx) {
  throwIfAborted(ctx)
  if (!spec || typeof spec !== 'object' || typeof spec.type !== 'string') throw bridgeError('INTERNAL', 'Each node spec needs a type', { path })
  if (!NODE_TYPES.includes(spec.type)) {
    throw bridgeError('CAPABILITY_MISSING', `Unsupported node type ${JSON.stringify(spec.type)}; use ${NODE_TYPES.join(', ')}`, { path, type: spec.type })
  }
  if (spec.type === 'INSTANCE') await resolveComponent(spec)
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
  }
  for (const value of [spec.fill, spec.stroke]) {
    if (value === undefined) continue
    if (typeof value === 'string' && value.startsWith('style:')) {
      await findPaintStyle(ctx, value.slice(6))
      continue
    }
    for (const item of Array.isArray(value) ? value : [value]) {
      if (typeof item === 'string' && item.startsWith('var:')) await findVariable(item.slice(4), ctx)
      else if (item && typeof item === 'object') gradientPaint(item)
      else if (typeof item === 'string' && item !== 'none' && item !== 'transparent') parseHex(item)
    }
  }
  if (spec.effectStyle !== undefined) await findEffectStyle(ctx, spec.effectStyle)
  if (spec.effects !== undefined) normalizeEffects(spec.effects)
  if (spec.box) {
    for (const [side, alias] of [['w', 'width'], ['h', 'height']]) boxSide(spec.box[side] ?? spec.box[alias], side)
  }
  if (spec.layout) validateLayout(spec.layout)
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
 * `file.bind` / `hello`: report the open file and what the plugin can do.
 * @returns {object} file identity and capabilities.
 */
function fileInfo() {
  return {
    fileKey: figma.fileKey ?? null,
    fileName: figma.root.name,
    currentPageId: figma.currentPage.id,
    pages: figma.root.children.map((page) => ({ id: page.id, name: page.name })),
    capabilities: {
      variables: typeof figma.variables !== 'undefined',
      editorType: figma.editorType,
      writable: figma.editorType !== 'dev',
      pageCount: figma.root.children.length,
      pluginVersion: PLUGIN_VERSION,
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
    const nodes = await figma.root.findAllAsync((candidate) => (candidate.type === 'COMPONENT' || candidate.type === 'COMPONENT_SET') && matches(candidate.name))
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
 * Describe paints for JSON: solids become hex, gradients keep their stops.
 * @param {Paint | Paint[] | symbol} paints - node fills or style paints.
 * @returns {string | object | object[] | null} JSON-safe description.
 */
function paintSummary(paints) {
  if (paints === figma.mixed) return 'mixed'
  const one = (paint) => {
    if (paint.type === 'SOLID') return toHex({ ...paint.color, a: paint.color.a * (paint.opacity ?? 1) })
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
    if ('fills' in node) {
      const fill = paintSummary(node.fills)
      if (fill !== null && !(Array.isArray(fill) && fill.length === 0)) entry.fill = fill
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
  for (const id of args.nodeIds ?? []) {
    roots.push(await walk(await nodeById(id), 0))
  }
  return { roots, truncated: budget <= 0 }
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
    const node = await nodeById(id)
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
 * @returns {Promise<object>} `{rootId, rootIds, created, warnings}` or `{plan, warnings}`.
 */
async function createNodes(args, envelope, ctx) {
  const parent = await nodeById(args.parentId)
  const specs = Array.isArray(args.spec) ? args.spec : [args.spec]
  if (specs.length === 0) throw bridgeError('INTERNAL', 'spec must hold at least one node')
  const pathOf = (index) => Array.isArray(args.spec) ? `/${index}` : '/'
  const warnings = []
  const created = []
  if (envelope.dryRun) {
    const plan = []
    for (let index = 0; index < specs.length; index++) await planNode(specs[index], pathOf(index), plan, warnings, ctx)
    return { plan, warnings }
  }
  requireWritable('node.create')
  try {
    const roots = []
    for (let index = 0; index < specs.length; index++) {
      roots.push(await buildNode(specs[index], parent, pathOf(index), created, warnings, ctx))
    }
    return {
      rootId: roots[0].id,
      rootIds: roots.map((root) => root.id),
      created,
      warnings,
    }
  } catch (error) {
    for (const entry of created.reverse()) {
      try {
        const node = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(entry.nodeId) : figma.getNodeById(entry.nodeId)
        if (node && 'remove' in node) node.remove()
      } catch {
        warnings.push(`Could not remove ${entry.nodeId} during rollback`)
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
 * @returns {Promise<object>} `{updated, warnings}`.
 */
async function updateNodes(args, ctx) {
  requireWritable('node.update')
  const ids = Array.isArray(args.nodeIds) ? args.nodeIds : []
  if (ids.length === 0) throw bridgeError('INTERNAL', 'nodeIds is required')
  const warnings = []
  const updated = []
  for (const id of ids) {
    throwIfAborted(ctx)
    const node = await nodeById(id)
    if (typeof args.props?.name === 'string') node.name = args.props.name
    if (node.type === 'TEXT') await ensureNodeFont(node, ctx)
    await applyProperties(node, args.props ?? {}, warnings, ctx, `/${id}`)
    updated.push(id)
  }
  return { updated, warnings }
}

/**
 * `node.delete`: remove nodes by id. Pages and the document cannot be deleted.
 * @param {object} args - `{nodeIds}`.
 * @returns {Promise<object>} `{deleted, missing}`.
 */
async function deleteNodes(args) {
  requireWritable('node.delete')
  const ids = Array.isArray(args?.nodeIds) ? args.nodeIds : []
  if (ids.length === 0) throw bridgeError('INTERNAL', 'nodeIds is required')
  const deleted = []
  const missing = []
  for (const id of ids) {
    const node = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(id) : figma.getNodeById(id)
    if (!node) {
      missing.push(id)
      continue
    }
    if (node.type === 'PAGE' || node.type === 'DOCUMENT') {
      throw bridgeError('CAPABILITY_MISSING', `The plugin API cannot delete ${String(node.type).toLowerCase()} nodes`, { nodeId: id })
    }
    if ('remove' in node) node.remove()
    deleted.push(id)
  }
  return { deleted, missing }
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
    variable.setValueForMode(mode.modeId, coerceValue(variable.resolvedType, entry.value))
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
  'page.create': (args) => createPage(args),
  'node.create': (args, envelope, ctx) => createNodes(args, envelope, ctx),
  'node.update': (args, envelope, ctx) => updateNodes(args, ctx),
  'node.delete': (args) => deleteNodes(args),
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
  chain = chain.then(() => run(envelope))
}

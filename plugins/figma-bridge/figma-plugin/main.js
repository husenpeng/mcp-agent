/**
 * Tomato Figma Bridge — plugin main thread.
 *
 * Receives envelopes from the UI iframe, drives `figma.*`, and posts one reply per request.
 * Kept as plain script: Figma loads it without a module loader.
 */

figma.showUI(__html__, { width: 320, height: 420, themeColors: true })

const PROTOCOL_VERSION = 1
const HEX = /^#([0-9a-f]{6}|[0-9a-f]{8})$/i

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
  if (!HEX.test(value)) throw bridgeError('INTERNAL', `Invalid color ${value}`)
  const hex = value.slice(1)
  return {
    r: parseInt(hex.slice(0, 2), 16) / 255,
    g: parseInt(hex.slice(2, 4), 16) / 255,
    b: parseInt(hex.slice(4, 6), 16) / 255,
    a: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1,
  }
}

/**
 * Resolve a node id on the loaded page.
 * @param {string} id - node id.
 * @returns {Promise<BaseNode>} the node.
 */
async function nodeById(id) {
  const node = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(id) : figma.getNodeById(id)
  if (!node) throw bridgeError('NODE_NOT_FOUND', `No node ${id}`)
  return node
}

/**
 * Read local text styles through the dynamic-page API when available.
 * @returns {Promise<TextStyle[]>} local text styles.
 */
async function textStyles() {
  return figma.getLocalTextStylesAsync ? figma.getLocalTextStylesAsync() : figma.getLocalTextStyles()
}

/**
 * Read local variable collections.
 * @returns {Promise<VariableCollection[]>} local collections.
 */
async function variableCollections() {
  return figma.variables.getLocalVariableCollectionsAsync
    ? figma.variables.getLocalVariableCollectionsAsync()
    : figma.variables.getLocalVariableCollections()
}

/**
 * Read local variables.
 * @returns {Promise<Variable[]>} local variables.
 */
async function localVariables() {
  return figma.variables.getLocalVariablesAsync
    ? figma.variables.getLocalVariablesAsync()
    : figma.variables.getLocalVariables()
}

/**
 * Resolve `Collection/name` or a bare variable name.
 * @param {string} reference - path after the `var:` prefix.
 * @returns {Promise<Variable>} matching variable.
 */
async function findVariable(reference) {
  if (typeof figma.variables === 'undefined') {
    throw bridgeError('CAPABILITY_MISSING', 'Variables are not available in this file')
  }
  const variables = await localVariables()
  const exact = variables.find((variable) => variable.name === reference)
  if (exact) return exact
  const [collectionName, ...rest] = reference.split('/')
  const name = rest.join('/')
  if (!name) throw bridgeError('CAPABILITY_MISSING', `No variable ${reference}`)
  const collections = await variableCollections()
  const collection = collections.find((entry) => entry.name === collectionName)
  const found = variables.find((variable) => variable.name === name
    && (!collection || variable.variableCollectionId === collection.id))
  if (!found) throw bridgeError('CAPABILITY_MISSING', `No variable ${reference}`)
  return found
}

/**
 * Convert a fill value into a paint.
 * @param {string} value - hex color or `var:` reference.
 * @returns {Promise<Paint>} solid paint, bound to a variable when referenced.
 */
async function toPaint(value) {
  if (typeof value !== 'string') throw bridgeError('INTERNAL', 'fill must be a string')
  if (value.startsWith('var:')) {
    const variable = await findVariable(value.slice(4))
    return figma.variables.setBoundVariableForPaint(
      { type: 'SOLID', color: { r: 0, g: 0, b: 0 } },
      'color',
      variable,
    )
  }
  const { r, g, b, a } = parseHex(value)
  return { type: 'SOLID', color: { r, g, b }, opacity: a }
}

/**
 * Apply one or many fills.
 * @param {SceneNode} node - target node.
 * @param {string | string[]} value - fill values.
 * @returns {Promise<void>} resolves after every paint resolves.
 */
async function applyFills(node, value) {
  const values = Array.isArray(value) ? value : [value]
  const paints = []
  for (const item of values) paints.push(await toPaint(item))
  node.fills = paints
}

/**
 * Apply padding to an auto-layout frame.
 * @param {FrameNode} node - frame.
 * @param {number | number[]} padding - `number`, `[h, v]`, or `[t, r, b, l]`.
 */
function applyPadding(node, padding) {
  if (typeof padding === 'number') {
    node.paddingTop = padding
    node.paddingRight = padding
    node.paddingBottom = padding
    node.paddingLeft = padding
    return
  }
  if (padding.length === 2) {
    node.paddingTop = padding[1]
    node.paddingBottom = padding[1]
    node.paddingLeft = padding[0]
    node.paddingRight = padding[0]
    return
  }
  node.paddingTop = padding[0]
  node.paddingRight = padding[1]
  node.paddingBottom = padding[2]
  node.paddingLeft = padding[3]
}

/**
 * Apply the layout block to a frame.
 * @param {FrameNode} node - frame.
 * @param {object} layout - `{mode, gap, padding, align}`.
 */
function applyLayout(node, layout) {
  if (layout.mode) node.layoutMode = layout.mode
  if (typeof layout.gap === 'number') node.itemSpacing = layout.gap
  if (layout.padding !== undefined) applyPadding(node, layout.padding)
  if (Array.isArray(layout.align)) {
    if (layout.align[0]) node.primaryAxisAlignItems = layout.align[0]
    if (layout.align[1]) node.counterAxisAlignItems = layout.align[1]
  }
}

/**
 * Apply geometry. Numeric sizes resize; `FILL`/`HUG` drive auto-layout sizing.
 * @param {SceneNode} node - target node.
 * @param {object} box - `{x, y, w, h}`.
 * @param {string[]} warnings - collected non-fatal notes.
 */
function applyBox(node, box, warnings) {
  if (typeof box.x === 'number') node.x = box.x
  if (typeof box.y === 'number') node.y = box.y
  const width = typeof box.w === 'string' ? box.w : typeof box.w === 'number' ? box.w : null
  const height = typeof box.h === 'string' ? box.h : typeof box.h === 'number' ? box.h : null
  if (typeof width === 'number' || typeof height === 'number') {
    node.resize(typeof width === 'number' ? width : node.width, typeof height === 'number' ? height : node.height)
  }
  for (const [axis, value] of [['layoutSizingHorizontal', width], ['layoutSizingVertical', height]]) {
    if (value !== 'FILL' && value !== 'HUG') continue
    try {
      node[axis] = value
    } catch {
      warnings.push(`${node.name}: ${value} sizing needs an auto-layout parent`)
    }
  }
}

/**
 * Load the font a text style or spec needs.
 * @param {TextNode} node - text node.
 * @param {object} spec - node spec carrying `text`, `style`, `font`, `size`.
 */
async function applyText(node, spec) {
  if (spec.style) {
    const styles = await textStyles()
    const style = styles.find((entry) => entry.name === spec.style)
    if (!style) throw bridgeError('FONT_UNAVAILABLE', `Text style "${spec.style}" is not in this file`, { style: spec.style })
    await figma.loadFontAsync(style.fontName)
    node.textStyleId = style.id
  } else {
    const font = { family: 'Inter', style: 'Regular', ...(spec.font ?? {}) }
    await figma.loadFontAsync(font)
    node.fontName = font
  }
  if (spec.text !== undefined) node.characters = String(spec.text)
  if (typeof spec.size === 'number') node.fontSize = spec.size
}

/**
 * Create a node for one spec.
 * @param {object} spec - node spec.
 * @returns {Promise<SceneNode>} unbound node.
 */
async function instantiate(spec) {
  switch (spec.type) {
    case 'FRAME': return figma.createFrame()
    case 'RECTANGLE': return figma.createRectangle()
    case 'ELLIPSE': return figma.createEllipse()
    case 'LINE': return figma.createLine()
    case 'COMPONENT': return figma.createComponent()
    case 'TEXT': {
      const node = figma.createText()
      await applyText(node, spec)
      return node
    }
    default:
      throw bridgeError('CAPABILITY_MISSING', `Unsupported node type ${spec.type}`, { type: spec.type })
  }
}

/**
 * Apply every non-creation property of a spec.
 * @param {SceneNode} node - created node.
 * @param {object} spec - node spec.
 * @param {string[]} warnings - collected non-fatal notes.
 * @returns {Promise<void>} resolves after async fills.
 */
async function applyProperties(node, spec, warnings) {
  if (spec.box) applyBox(node, spec.box, warnings)
  if (spec.layout && 'layoutMode' in node) applyLayout(node, spec.layout)
  if (spec.fill !== undefined && 'fills' in node) await applyFills(node, spec.fill)
  if (spec.stroke !== undefined && 'strokes' in node) {
    const paints = []
    for (const item of Array.isArray(spec.stroke) ? spec.stroke : [spec.stroke]) paints.push(await toPaint(item))
    node.strokes = paints
    if (typeof spec.strokeWidth === 'number') node.strokeWeight = spec.strokeWidth
  }
  if (spec.radius !== undefined && 'cornerRadius' in node) {
    node.cornerRadius = Array.isArray(spec.radius)
      ? { topLeft: spec.radius[0], topRight: spec.radius[1], bottomRight: spec.radius[2], bottomLeft: spec.radius[3] }
      : spec.radius
  }
  if (node.type === 'TEXT' && (spec.text !== undefined || spec.style || spec.font || spec.size !== undefined)) {
    await applyText(node, spec)
  }
}

/**
 * Create one spec subtree, recording every created node by path.
 * @param {object} spec - node spec.
 * @param {BaseNode} parent - container to append under.
 * @param {string} path - result path for this node.
 * @param {Array<{path: string, nodeId: string}>} created - accumulator.
 * @param {string[]} warnings - collected non-fatal notes.
 * @returns {Promise<SceneNode>} created node.
 */
async function buildNode(spec, parent, path, created, warnings) {
  const node = await instantiate(spec)
  node.name = typeof spec.name === 'string' && spec.name ? spec.name : node.type
  parent.appendChild(node)
  created.push({ path, nodeId: node.id })
  await applyProperties(node, spec, warnings)
  if (Array.isArray(spec.children)) {
    for (let index = 0; index < spec.children.length; index++) {
      const childPath = `${path === '/' ? '' : path}/children/${index}`
      await buildNode(spec.children[index], node, childPath, created, warnings)
    }
  }
  return node
}

/**
 * Resolve a spec without creating anything.
 * @param {object} spec - node spec.
 * @param {string} path - planned path.
 * @param {Array<{path: string, type: string}>} plan - accumulator.
 * @param {string[]} warnings - collected non-fatal notes.
 * @returns {Promise<void>} resolves after every reference resolves.
 */
async function planNode(spec, path, plan, warnings) {
  if (!spec || typeof spec.type !== 'string') throw bridgeError('INTERNAL', 'spec.type is required', { path })
  plan.push({ path, type: spec.type })
  if (spec.type === 'TEXT' && spec.style) {
    const styles = await textStyles()
    if (!styles.some((entry) => entry.name === spec.style)) {
      throw bridgeError('FONT_UNAVAILABLE', `Text style "${spec.style}" is not in this file`, { path })
    }
  }
  if (spec.type === 'TEXT' && spec.font) {
    try {
      await figma.loadFontAsync({ family: 'Inter', style: 'Regular', ...spec.font })
    } catch {
      throw bridgeError('FONT_UNAVAILABLE', `Font ${spec.font.family}/${spec.font.style} is not available`, { path })
    }
  }
  for (const value of [].concat(spec.fill ?? [], spec.stroke ?? [])) {
    if (typeof value === 'string' && value.startsWith('var:')) await findVariable(value.slice(4))
  }
  if (Array.isArray(spec.children)) {
    for (let index = 0; index < spec.children.length; index++) {
      const childPath = `${path === '/' ? '' : path}/children/${index}`
      await planNode(spec.children[index], childPath, plan, warnings)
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
    },
  }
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
 * `node.create`: build a tree, roll back on failure.
 * @param {object} args - `{parentId, spec}`.
 * @param {object} envelope - request envelope, for `dryRun`.
 * @returns {Promise<object>} `{rootId, created}` or `{plan}` for a dry run.
 */
async function createNodes(args, envelope) {
  const parent = await nodeById(args.parentId)
  const warnings = []
  const created = []
  if (envelope.dryRun) {
    const plan = []
    await planNode(args.spec, '/', plan, warnings)
    return { plan, warnings }
  }
  requireWritable('node.create')
  try {
    const root = await buildNode(args.spec, parent, '/', created, warnings)
    return { rootId: root.id, created, warnings }
  } catch (error) {
    for (const entry of created.reverse()) {
      try {
        const node = figma.getNodeById(entry.nodeId)
        if (node?.remove) node.remove()
      } catch {
        warnings.push(`Could not remove ${entry.nodeId} during rollback`)
      }
    }
    throw error
  }
}

/**
 * `node.update`: patch one node.
 * @param {object} args - `{nodeId, props}`.
 * @returns {Promise<object>} `{nodeId}`.
 */
async function updateNode(args) {
  requireWritable('node.update')
  const node = await nodeById(args.nodeId)
  const warnings = []
  if (typeof args.props?.name === 'string') node.name = args.props.name
  await applyProperties(node, args.props ?? {}, warnings)
  return { nodeId: node.id, warnings }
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
    node.remove()
    deleted.push(id)
  }
  return { deleted, missing }
}

/**
 * `variable.upsert`: bulk collections, modes, variables, and per-mode values.
 * @param {object} args - `{collections, variables, values}`.
 * @returns {Promise<object>} `{tmpIdToId, created, updated}`.
 */
async function upsertVariables(args) {
  requireWritable('variable.upsert')
  if (typeof figma.variables === 'undefined') {
    throw bridgeError('CAPABILITY_MISSING', 'Variables are not available in this file')
  }
  const report = { tmpIdToId: {}, created: 0, updated: 0 }
  const collectionsByName = new Map((await variableCollections()).map((collection) => [collection.name, collection]))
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

  const variablesByName = new Map((await localVariables()).map((variable) => [variable.name, variable]))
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
      ?? (await localVariables()).find((candidate) => candidate.id === entry.variable)
    if (!variable) throw bridgeError('VARIABLE_CONFLICT', `Unknown variable ${entry.variable}`)
    const collection = collectionById.get(variable.variableCollectionId)
      ?? (await variableCollections()).find((candidate) => candidate.id === variable.variableCollectionId)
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
  'hello': (args, envelope) => fileInfo(envelope),
  'file.bind': () => fileInfo(),
  'page.create': (args) => createPage(args),
  'node.create': (args, envelope) => createNodes(args, envelope),
  'node.update': (args) => updateNode(args),
  'node.delete': (args) => deleteNodes(args),
  'variable.upsert': (args) => upsertVariables(args),
}

figma.ui.onmessage = async (message) => {
  if (!message) return
  if (message.type === 'token-get') {
    let value = ''
    try {
      value = await figma.clientStorage.getAsync('token')
    } catch {
      // A development manifest without a plugin id has no client storage; the UI then asks once.
    }
    figma.ui.postMessage({ type: 'token', value: typeof value === 'string' ? value : '' })
    return
  }
  if (message.type === 'token-set') {
    try {
      if (typeof message.value === 'string') await figma.clientStorage.setAsync('token', message.value)
    } catch {
      // Same no-plugin-id case; the token still works for this run.
    }
    return
  }
  if (message.type !== 'op') return
  const envelope = message.envelope
  if (!envelope || typeof envelope.id !== 'string') return
  try {
    const handler = HANDLERS[envelope.op]
    if (!handler) throw bridgeError('INTERNAL', `Unknown op ${envelope.op}`)
    const result = await handler(envelope.args ?? {}, envelope)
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
          retryable: false,
          ...(error.detail === undefined ? {} : { detail: error.detail }),
        },
      },
    })
  }
}
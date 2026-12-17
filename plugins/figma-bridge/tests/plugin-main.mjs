#!/usr/bin/env node
/**
 * Execute the shipped plain plugin main script through its UI message entry point.
 * Only the Figma host is simulated: forbidden dynamic-page APIs fail instead of passing through.
 * Run: node --test plugins/figma-bridge/tests/plugin-main.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'
import { setImmediate } from 'node:timers/promises'

const main = readFileSync(new URL('../figma-plugin/main.js', import.meta.url), 'utf8')
const manifest = JSON.parse(readFileSync(new URL('../figma-plugin/manifest.json', import.meta.url), 'utf8'))
const regular = { family: 'Roboto', style: 'Regular' }
const styled = { family: 'Inter', style: 'Semi Bold' }
const solid = { type: 'SOLID', color: { r: 1, g: 0, b: 0 }, opacity: 0.5 }
const shadow = { type: 'DROP_SHADOW', color: { r: 0, g: 0, b: 0, a: 0.25 }, offset: { x: 0, y: 2 }, radius: 4, spread: 0, blendMode: 'NORMAL', visible: true }

/** Create one isolated Figma host with unloaded pages and async-only style setters. */
function harness(options = {}) {
  let sequence = 10
  let request = 0
  const nodes = new Map()
  const calls = []
  const waiting = new Map()
  const loadedFonts = new Set()
  const mixed = Symbol('mixed')
  const textStyles = [{ id: 'S:text', name: 'Heading', fontName: styled, fontSize: 24, lineHeight: { unit: 'AUTO' }, letterSpacing: { unit: 'PIXELS', value: 0 } }]
  const paintStyles = [{ id: 'S:paint', name: 'Brand', paints: [solid] }]
  const effectStyles = [{ id: 'S:effect', name: 'Elevation', effects: [shadow] }]
  const fontKey = (font) => `${font.family}/${font.style}`
  const requireFont = (font) => assert.ok(loadedFonts.has(fontKey(font)), `font must be loaded: ${fontKey(font)}`)

  function makeNode(type, id = `1:${sequence++}`, name = type) {
    const state = { fills: [], strokes: [], effects: [], textStyleId: '', fillStyleId: '', strokeStyleId: '', effectStyleId: '', fontName: regular, characters: '' }
    const node = { id, name, type, parent: null, x: 0, y: 0, width: 100, height: 100, opacity: 1 }
    nodes.set(id, node)
    if (['PAGE', 'FRAME', 'COMPONENT', 'COMPONENT_SET'].includes(type)) {
      let children = []
      node.loaded = type !== 'PAGE'
      Object.defineProperty(node, 'children', {
        get() {
          assert.ok(node.loaded, `${id} children read before loadAsync`)
          return children
        },
      })
      node.appendChild = (child) => {
        assert.ok(node.loaded, `${id} append before loadAsync`)
        if (options.rejectAppend) throw new Error('appendChild rejected')
        if (child.parent) child.parent.detach(child)
        child.parent = node
        children.push(child)
      }
      node.insertChild = (index, child) => {
        assert.ok(node.loaded, `${id} insertChild before loadAsync`)
        if (child.parent) child.parent.detach(child)
        child.parent = node
        children.splice(index, 0, child)
      }
      node.detach = (child) => { children = children.filter((entry) => entry !== child) }
      node.findAll = (predicate) => {
        assert.ok(node.loaded, `${id} traversal before loadAsync`)
        calls.push(['findAll', id])
        const result = []
        const walk = (parent) => {
          for (const child of parent.children) {
            if (predicate(child)) result.push(child)
            if ('children' in child) walk(child)
          }
        }
        walk(node)
        return result
      }
      node.loadAsync = async () => {
        calls.push(['loadAsync', id])
        if (options.pageLoad) await options.pageLoad(id)
        node.loaded = true
      }
      node.seed = (child) => { child.parent = node; children.push(child) }
    }
    if (type !== 'PAGE') {
      node.remove = () => {
        if ('children' in node) for (const child of [...node.children]) child.remove()
        node.parent?.detach(node)
        node.parent = null
        nodes.delete(id)
      }
      node.resize = (width, height) => { node.width = width; node.height = height }
      node.cornerRadius = 0
      for (const property of ['fills', 'strokes', 'effects']) {
        const styleProperty = { fills: 'fillStyleId', strokes: 'strokeStyleId', effects: 'effectStyleId' }[property]
        Object.defineProperty(node, property, {
          get: () => state[property],
          set: (value) => { state[property] = value; state[styleProperty] = '' },
        })
      }
      for (const [property, setter, styles, valueProperty] of [
        ['fillStyleId', 'setFillStyleIdAsync', paintStyles, 'fills'],
        ['strokeStyleId', 'setStrokeStyleIdAsync', paintStyles, 'strokes'],
        ['effectStyleId', 'setEffectStyleIdAsync', effectStyles, 'effects'],
      ]) {
        Object.defineProperty(node, property, {
          get: () => state[property],
          set() { throw new Error(`${property} setter forbidden with dynamic-page`) },
        })
        node[setter] = async (styleId) => {
          calls.push([setter, id, styleId])
          if (options.styleApply) await options.styleApply(setter)
          await Promise.resolve()
          if (options.rejectStyle === setter) throw new Error(`${setter} rejected`)
          const style = styles.find((entry) => entry.id === styleId)
          assert.ok(style)
          state[property] = styleId
          state[valueProperty] = style.paints ?? style.effects
        }
      }
    }
    if (['FRAME', 'COMPONENT', 'INSTANCE'].includes(type)) {
      Object.assign(node, { layoutMode: 'NONE', layoutSizingHorizontal: 'FIXED', layoutSizingVertical: 'FIXED', itemSpacing: 0, paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0, primaryAxisAlignItems: 'MIN', counterAxisAlignItems: 'MIN' })
    }
    if (type === 'TEXT') {
      Object.defineProperty(node, 'textStyleId', {
        get: () => state.textStyleId,
        set() { throw new Error('textStyleId setter forbidden with dynamic-page') },
      })
      Object.defineProperty(node, 'fontName', {
        get: () => state.fontName,
        set: (font) => { requireFont(font); state.fontName = font },
      })
      Object.defineProperty(node, 'characters', {
        get: () => state.characters,
        set: (text) => {
          for (const font of state.fontName === mixed ? [regular, styled] : [state.fontName]) requireFont(font)
          state.characters = text
        },
      })
      node.getRangeAllFontNames = () => [regular, styled]
      node.setTextStyleIdAsync = async (styleId) => {
        calls.push(['setTextStyleIdAsync', id, styleId])
        if (options.styleApply) await options.styleApply('setTextStyleIdAsync')
        await Promise.resolve()
        if (options.rejectStyle === 'setTextStyleIdAsync') throw new Error('setTextStyleIdAsync rejected')
        const style = textStyles.find((entry) => entry.id === styleId)
        requireFont(style.fontName)
        state.fontName = style.fontName
        node.fontSize = style.fontSize
        state.textStyleId = styleId
      }
      node.fontSize = 12
      node.textAutoResize = 'WIDTH_AND_HEIGHT'
      node.seedMixedText = () => { state.fontName = mixed; state.characters = 'mixed' }
    }
    if (type === 'COMPONENT') {
      node.key = `key-${id}`
      node.description = 'Local component'
      node.createInstance = () => {
        calls.push(['createInstance', id])
        const instance = makeNode('INSTANCE')
        instance.mainComponentId = id
        instance.mainComponent = node
        page.seed(instance)
        return instance
      }
    }
    if (type === 'INSTANCE') {
      node.mainComponent = nodes.get(node.mainComponentId) ?? null
      node.componentProperties = {}
      node.swapComponent = (target) => {
        calls.push(['swapComponent', id, target.id])
        assert.equal(target.type, 'COMPONENT')
        node.mainComponent = target
        node.mainComponentId = target.id
      }
      node.setProperties = (props) => {
        calls.push(['setProperties', id, props])
        for (const [key, value] of Object.entries(props)) node.componentProperties[key] = { type: 'TEXT', value }
      }
    }
    if (type === 'COMPONENT_SET') node.key = `key-${id}`
    return node
  }

  const page = makeNode('PAGE', '0:1', 'Canvas')
  const library = makeNode('PAGE', '0:2', 'Library')
  const button = makeNode('COMPONENT', '2:1', 'Button')
  const set = makeNode('COMPONENT_SET', '2:2', 'Control')
  const variant = makeNode('COMPONENT', '2:3', 'State=Default')
  set.seed(variant)
  library.seed(button)
  library.seed(set)
  const root = { id: '0:0', name: 'Cloud-saved document', type: 'DOCUMENT', children: [page, library] }
  nodes.set(root.id, root)
  page.parent = root
  library.parent = root
  const figma = {
    root, currentPage: page, mixed, editorType: options.editorType ?? 'figma', fileKey: options.fileKey,
    showUI: () => {},
    ui: { postMessage(message) {
      const envelope = message.envelope
      assert.ok(waiting.has(envelope.id), 'one reply per request')
      waiting.get(envelope.id)(JSON.parse(JSON.stringify(envelope)))
      waiting.delete(envelope.id)
    } },
    getNodeByIdAsync: async (id) => {
      if ((options.lookupStall ?? []).includes(id)) return new Promise(() => {})
      const rejection = (options.lookupRejects ?? {})[id]
      if (rejection) throw new Error(rejection)
      return nodes.get(id) ?? null
    },
    getLocalTextStylesAsync: async () => textStyles,
    getLocalPaintStylesAsync: async () => paintStyles,
    getLocalEffectStylesAsync: async () => effectStyles,
    loadFontAsync: async (font) => {
      calls.push(['loadFontAsync', fontKey(font)])
      if (options.failFont === fontKey(font)) throw new Error('Font unavailable')
      loadedFonts.add(fontKey(font))
    },
    base64Decode: (value) => new Uint8Array(Buffer.from(value, 'base64')),
    createImage: (bytes) => {
      const hash = `img-${Buffer.from(bytes).toString('hex')}`
      calls.push(['createImage', hash])
      return { hash }
    },
    createNodeFromSvg: (svg) => {
      calls.push(['createNodeFromSvg'])
      const frame = makeNode('FRAME')
      frame.seededSvg = svg
      const vector = makeNode('VECTOR', `1:${sequence++}`, 'Vector')
      vector.fills = [{ type: 'SOLID', color: { r: 0.1, g: 0.1, b: 0.1 }, opacity: 1 }]
      vector.strokes = [{ type: 'SOLID', color: { r: 0.1, g: 0.1, b: 0.1 }, opacity: 1 }]
      frame.seed(vector)
      page.seed(frame)
      return frame
    },
    variables: {
      getLocalVariablesAsync: async () => [{ id: 'V:color', name: 'Accent', resolvedType: 'COLOR' }, { id: 'V:float', name: 'Spacing', resolvedType: 'FLOAT' }],
      getLocalVariableCollectionsAsync: async () => [],
      setBoundVariableForPaint: (paint, field, variable) => ({ ...paint, boundVariables: { [field]: { type: 'VARIABLE_ALIAS', id: variable.id } } }),
    },
  }
  for (const [method, type] of [['createFrame', 'FRAME'], ['createRectangle', 'RECTANGLE'], ['createEllipse', 'ELLIPSE'], ['createLine', 'LINE'], ['createComponent', 'COMPONENT'], ['createText', 'TEXT']]) {
    figma[method] = () => {
      calls.push([method])
      const node = makeNode(type)
      page.seed(node)
      return node
    }
  }
  for (const method of ['getNodeById', 'getLocalTextStyles', 'getLocalPaintStyles', 'getLocalEffectStyles']) {
    figma[method] = () => { throw new Error(`${method} forbidden with dynamic-page`) }
  }
  vm.runInNewContext(main, { figma, __html__: '', setTimeout, clearTimeout }, { filename: 'figma-plugin/main.js' })
  return {
    figma, nodes, calls, page, library, button, set, variant, makeNode,
    async op(op, args = {}, dryRun = false, timeoutMs = 3000) {
      const id = `request-${++request}`
      let timer
      try {
        return await new Promise((resolve, reject) => {
          timer = setTimeout(() => reject(new Error(`${op} did not reply`)), timeoutMs)
          waiting.set(id, resolve)
          figma.ui.onmessage({ type: 'op', envelope: { v: 1, id, op, args, dryRun } })
        })
      } finally {
        clearTimeout(timer)
        waiting.delete(id)
      }
    },
  }
}

test('development manifest keeps dynamic-page without private API permission', () => {
  assert.equal(manifest.documentAccess, 'dynamic-page')
  assert.equal(manifest.enablePrivatePluginApi, undefined)
})

test('file.bind reports local metadata and unavailable cloud identity without inferring save state', async () => {
  const host = harness()
  const reply = await host.op('file.bind')
  assert.deepEqual(reply.result, {
    fileKey: null,
    fileKeySource: 'unavailable',
    diagnostics: ['The public Plugin API does not expose the cloud file key to this development plugin. Access requires an authorized private or Figma-owned plugin; saving the file to the cloud does not grant access. Local bridge operations use page/node ids. Provide the file URL separately to tools that require a cloud file key.'],
    fileName: 'Cloud-saved document', currentPageId: '0:1',
    pages: [{ id: '0:1', name: 'Canvas' }, { id: '0:2', name: 'Library' }],
    capabilities: {
      variables: true, editorType: 'figma', writable: true, pageCount: 2, pluginVersion: '0.4.0', dynamicPageApi: true,
      features: { insertIndex: true, nodePatch: true, swapComponent: true, componentProperties: true, imageFill: true, svg: true, snapshotPaging: true },
    },
  })
  assert.deepEqual(host.calls, [])
  const authorized = await harness({ fileKey: 'authorized-file' }).op('hello')
  assert.equal(authorized.result.fileKey, 'authorized-file')
  assert.equal(authorized.result.fileKeySource, 'plugin-api')
  assert.deepEqual(authorized.result.diagnostics, [])
})

test('create and update await text, effect, fill and stroke style application', async () => {
  const host = harness()
  const spec = { type: 'TEXT', name: 'Title', text: 'Hello', style: 'Heading', fill: 'style:Brand', stroke: 'style:Brand', effectStyle: 'Elevation' }
  const created = await host.op('node.create', { parentId: '0:1', spec })
  assert.equal(created.ok, true, JSON.stringify(created))
  assert.deepEqual(created.result, { rootId: '1:10', rootIds: ['1:10'], created: [{ path: '/', nodeId: '1:10' }], warnings: [] })
  const node = host.nodes.get(created.result.rootId)
  assert.equal(node.characters, 'Hello')
  assert.equal(node.fontSize, 24)
  assert.deepEqual(node.fills, [solid])
  assert.deepEqual(node.strokes, [solid])
  assert.deepEqual(node.effects, [shadow])
  const read = await host.op('node.read', { nodeIds: [node.id], depth: 0 })
  assert.deepEqual(read.result.roots[0], { id: '1:10', name: 'Title', type: 'TEXT', box: { x: 0, y: 0, w: 100, h: 100 }, text: 'Hello', size: 24, autoResize: 'WIDTH_AND_HEIGHT', fill: ['#FF000080'] })
  for (const [property, expected] of [['textStyleId', 'S:text'], ['effectStyleId', 'S:effect'], ['fillStyleId', 'S:paint'], ['strokeStyleId', 'S:paint']]) assert.equal(node[property], expected)
  const setters = host.calls.filter(([method]) => method.startsWith('set'))
  assert.deepEqual(setters, [
    ['setFillStyleIdAsync', '1:10', 'S:paint'], ['setStrokeStyleIdAsync', '1:10', 'S:paint'],
    ['setEffectStyleIdAsync', '1:10', 'S:effect'], ['setTextStyleIdAsync', '1:10', 'S:text'],
  ])
  const updated = await host.op('node.update', { nodeIds: [node.id], props: { ...spec, text: 'Updated', font: { family: 'Inter', style: 'Bold' }, size: 30 } })
  assert.deepEqual(updated.result, { updated: ['1:10'], missing: [], warnings: [] })
  assert.equal(node.characters, 'Updated')
  assert.equal(node.fontName.style, 'Bold')
  assert.equal(node.fontSize, 30)
  assert.equal(host.calls.filter(([method]) => method.startsWith('set')).length, 8)
})

test('design.system reads local text, paint and effect styles with their resolved values', async () => {
  const host = harness()
  const reply = await host.op('design.system', { include: ['textStyles', 'paintStyles', 'effectStyles'] })
  assert.deepEqual(reply.result, {
    textStyles: { items: [{ id: 'S:text', name: 'Heading', font: styled, size: 24, lineHeight: { unit: 'AUTO' }, letterSpacing: { unit: 'PIXELS', value: 0 } }], truncated: false, total: 1 },
    paintStyles: { items: [{ id: 'S:paint', name: 'Brand', paints: ['#FF000080'] }], truncated: false, total: 1 },
    effectStyles: { items: [{ id: 'S:effect', name: 'Elevation', effects: [shadow] }], truncated: false, total: 1 },
  })
  assert.deepEqual(host.calls, [])
})

test('component enumeration loads pages before synchronous traversal and leaves the selected page unchanged', async () => {
  const host = harness()
  const result = (await host.op('design.system', { include: ['components'] })).result
  assert.deepEqual(result, {
    components: { items: [{ id: '2:1', key: 'key-2:1', name: 'Button', description: 'Local component' }, { id: '2:3', key: 'key-2:3', name: 'State=Default', description: 'Local component' }], truncated: false, total: 2 },
    componentSets: { items: [{ id: '2:2', key: 'key-2:2', name: 'Control', variants: [{ id: '2:3', key: 'key-2:3', name: 'State=Default' }] }], truncated: false, total: 1 },
  })
  assert.deepEqual(host.calls, [['loadAsync', '0:1'], ['findAll', '0:1'], ['loadAsync', '0:2'], ['findAll', '0:2']])
  assert.equal(host.figma.currentPage.id, '0:1')
  assert.equal((await host.op('design.system', { include: ['components'], query: 'bUtToN' })).result.components.total, 1)
})

test('design.snapshot pages every COMPONENT without the 2000 cap and repeats only lightweight pages', async () => {
  const host = harness()
  const first = await host.op('design.snapshot', { offset: 0, limit: 1 })
  assert.equal(first.ok, true, JSON.stringify(first))
  assert.equal(first.result.fileName, 'Cloud-saved document')
  assert.equal(first.result.components.total, 2)
  assert.equal(first.result.components.truncated, true)
  assert.deepEqual(first.result.components.items, [{ id: '2:1', key: 'key-2:1', name: 'Button' }])
  assert.equal(first.result.componentSets.items.length, 1)
  assert.equal(first.result.textStyles.total, 1)
  assert.ok(first.result.variables)
  const second = await host.op('design.snapshot', { offset: 1, limit: 1 })
  assert.equal(second.ok, true, JSON.stringify(second))
  assert.equal(second.result.components.truncated, false)
  assert.deepEqual(second.result.components.items, [{ id: '2:3', key: 'key-2:3', name: 'State=Default' }])
  assert.equal(second.result.variables, undefined, 'later pages omit variables')
  assert.equal(second.result.componentSets, undefined, 'later pages omit component sets')
  const beyond = await host.op('design.snapshot', { offset: 5, limit: 10 })
  assert.deepEqual(beyond.result.components.items, [])
  assert.equal(beyond.result.components.truncated, false)
})

test('instances resolve exact local names, node ids and keys on unloaded pages', async () => {
  for (const reference of [{ component: 'Button' }, { componentId: '2:1' }, { componentId: 'key-2:1' }]) {
    const host = harness()
    const reply = await host.op('node.create', { parentId: '0:2', spec: { type: 'INSTANCE', ...reference } })
    assert.equal(reply.ok, true, JSON.stringify(reply))
    const instance = host.nodes.get(reply.result.rootId)
    assert.equal(instance.mainComponentId, '2:1')
    assert.equal(instance.parent.id, '0:2')
    assert.equal(host.figma.currentPage.id, '0:1')
  }
})

test('ambiguous, missing and component-set references return actionable diagnostics in planning and creation', async () => {
  for (const dryRun of [true, false]) {
    const host = harness()
    host.page.seed(host.makeNode('COMPONENT', '3:1', 'Button'))
    const ambiguous = await host.op('node.create', { parentId: '0:1', spec: { type: 'INSTANCE', component: 'Button' } }, dryRun)
    assert.equal(ambiguous.error.code, 'CAPABILITY_MISSING')
    assert.deepEqual(ambiguous.error.detail.candidates.map(({ id }) => id), ['3:1', '2:1'])
    const missing = await host.op('node.create', { parentId: '0:1', spec: { type: 'INSTANCE', component: 'Absent' } }, dryRun)
    assert.match(missing.error.message, /No component named "Absent"/)
    const set = await host.op('node.create', { parentId: '0:1', spec: { type: 'INSTANCE', component: 'Control' } }, dryRun)
    assert.equal(set.error.code, 'CAPABILITY_MISSING')
    assert.deepEqual(set.error.detail.variants, [{ id: '2:3', key: 'key-2:3', name: 'State=Default' }])
    assert.equal(host.calls.some(([method]) => method === 'createInstance'), false)
  }
})

test('dryRun resolves styles and local components without invoking creation or style setters', async () => {
  const host = harness()
  const reply = await host.op('node.create', { parentId: '0:1', spec: { type: 'FRAME', name: 'Preview', fill: 'style:Brand', stroke: 'style:Brand', effectStyle: 'Elevation', layout: { mode: 'VERTICAL', mystery: 1 }, children: [{ type: 'TEXT', text: 'Hello', style: 'Heading', textCase: 'upper' }, { type: 'INSTANCE', component: 'Button' }] } }, true)
  assert.deepEqual(reply.result, { plan: [{ path: '/', type: 'FRAME' }, { path: '/children/0', type: 'TEXT' }, { path: '/children/1', type: 'INSTANCE' }], warnings: ['Preview: unknown layout key "mystery"'], validation: 'references-only' })
  assert.equal(host.calls.some(([method]) => method.startsWith('create') || method.startsWith('set')), false)
  assert.equal(host.page.children.length, 0)
})

test('dryRun rejects the same invalid paints, references and structure with the offending path', async () => {
  const invalid = [
    [{ type: 'TEXT', style: 'Absent' }, 'CAPABILITY_MISSING', /No text style/],
    [{ type: 'RECTANGLE', fill: 'style:Absent' }, 'CAPABILITY_MISSING', /No paint style/],
    [{ type: 'RECTANGLE', effectStyle: 'Absent' }, 'CAPABILITY_MISSING', /No effect style/],
    [{ type: 'RECTANGLE', fill: 'var:Absent' }, 'CAPABILITY_MISSING', /No variable/],
    [{ type: 'RECTANGLE', fill: 'var:Spacing' }, 'CAPABILITY_MISSING', /not COLOR/],
    [{ type: 'RECTANGLE', fill: 42 }, 'INTERNAL', /fill must be/],
    [{ type: 'RECTANGLE', stroke: null }, 'INTERNAL', /fill must be/],
    [{ type: 'RECTANGLE', fill: ['none', '#FF0000'] }, 'INTERNAL', /Invalid color/],
    [{ type: 'RECTANGLE', fill: { nope: true } }, 'INTERNAL', /fill must be/],
    [{ type: 'TEXT', textCase: 'invalid' }, 'INTERNAL', /textCase must be/],
    [{ type: 'TEXT', layout: { mode: 'VERTICAL' } }, 'CAPABILITY_MISSING', /no auto layout/],
    [{ type: 'RECTANGLE', children: [{ type: 'TEXT' }] }, 'CAPABILITY_MISSING', /cannot contain children/],
  ]
  for (const [spec, code, message] of invalid) {
    for (const dryRun of [true, false]) {
      const host = harness()
      const reply = await host.op('node.create', { parentId: '0:1', spec: { type: 'FRAME', children: [spec] } }, dryRun)
      assert.equal(reply.ok, false, JSON.stringify(spec))
      assert.equal(reply.error.code, code)
      assert.match(reply.error.message, message)
      if (dryRun) assert.equal(reply.error.detail.path, '/children/0')
      assert.equal(host.page.children.length, 0, 'no allocated nodes survive a rejected tree')
    }
  }
})

test('async style setter rejection removes the newly allocated text and its parent', async () => {
  for (const setter of ['setTextStyleIdAsync', 'setEffectStyleIdAsync', 'setFillStyleIdAsync', 'setStrokeStyleIdAsync']) {
    const host = harness({ rejectStyle: setter })
    const reply = await host.op('node.create', { parentId: '0:1', spec: { type: 'FRAME', children: [{ type: 'TEXT', text: 'Failure', style: 'Heading', fill: 'style:Brand', stroke: 'style:Brand', effectStyle: 'Elevation' }] } })
    assert.equal(reply.ok, false)
    assert.equal(reply.error.message, `${setter} rejected`)
    assert.equal(host.page.children.length, 0)
    assert.equal(host.nodes.has('1:10'), false)
    assert.equal(host.nodes.has('1:11'), false)
  }
})

test('appendChild rejection removes a node allocated before attachment', async () => {
  for (const spec of [{ type: 'FRAME' }, { type: 'TEXT', text: 'Rejected', style: 'Heading' }, { type: 'INSTANCE', component: 'Button' }]) {
    const host = harness({ rejectAppend: true })
    const reply = await host.op('node.create', { parentId: '0:1', spec })
    assert.equal(reply.ok, false)
    assert.equal(reply.error.message, 'appendChild rejected')
    assert.equal(host.page.children.length, 0)
    assert.equal(host.nodes.has('1:10'), false)
    assert.equal(host.nodes.size, 6)
  }
})

test('mixed text uses the supported synchronous font-range reader before editing', async () => {
  const host = harness()
  const text = host.makeNode('TEXT', '4:1')
  text.seedMixedText()
  host.page.seed(text)
  const reply = await host.op('node.update', { nodeIds: ['4:1'], props: { text: 'Edited' } })
  assert.equal(reply.ok, true, JSON.stringify(reply))
  assert.equal(text.characters, 'Edited')
  assert.deepEqual(host.calls.filter(([method]) => method === 'loadFontAsync'), [['loadFontAsync', 'Roboto/Regular'], ['loadFontAsync', 'Inter/Semi Bold']])
})

test('Dev Mode reports read-only capabilities and rejects writes but permits dryRun', async () => {
  const host = harness({ editorType: 'dev' })
  assert.equal((await host.op('file.bind')).result.capabilities.writable, false)
  const args = { parentId: '0:1', spec: { type: 'TEXT', style: 'Heading' } }
  assert.equal((await host.op('node.create', args)).error.code, 'CAPABILITY_MISSING')
  assert.equal((await host.op('node.create', args, true)).ok, true)
  assert.equal(host.page.children.length, 0)
})

test('a pending style setter blocks the success reply and subsequent queued operations', async () => {
  for (const [setter, spec] of [
    ['setTextStyleIdAsync', { type: 'TEXT', text: 'Waiting', style: 'Heading' }],
    ['setEffectStyleIdAsync', { type: 'RECTANGLE', effectStyle: 'Elevation' }],
    ['setFillStyleIdAsync', { type: 'RECTANGLE', fill: 'style:Brand' }],
    ['setStrokeStyleIdAsync', { type: 'RECTANGLE', stroke: 'style:Brand' }],
  ]) {
    const entered = Promise.withResolvers()
    const release = Promise.withResolvers()
    const host = harness({ styleApply: async (method) => {
      assert.equal(method, setter)
      entered.resolve()
      await release.promise
    } })
    let settled = false
    const pending = host.op('node.create', { parentId: '0:1', spec }).then((reply) => { settled = true; return reply })
    const queued = host.op('file.bind')
    try {
      await entered.promise
      await setImmediate()
      assert.equal(settled, false, `${setter} must settle before the op replies`)
    } finally {
      release.resolve()
    }
    assert.equal((await pending).ok, true)
    assert.equal((await queued).ok, true)
  }
})

test('a pending page load blocks traversal and does not change the selected page', async () => {
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  const host = harness({ pageLoad: async (id) => {
    if (id === '0:2') { entered.resolve(); await release.promise }
  } })
  const pending = host.op('design.system', { include: ['components'] })
  try {
    await entered.promise
    assert.equal(host.calls.some(([method, id]) => method === 'findAll' && id === '0:2'), false)
    assert.equal(host.figma.currentPage.id, '0:1')
  } finally {
    release.resolve()
  }
  assert.equal((await pending).result.components.total, 2)
})

test('reading an unloaded page loads it before accessing its children', async () => {
  const host = harness()
  const reply = await host.op('node.read', { nodeIds: ['0:2'], depth: 1 })
  assert.equal(reply.ok, true, JSON.stringify(reply))
  assert.deepEqual(host.calls, [['loadAsync', '0:2']])
  assert.deepEqual(reply.result.roots[0].children.map(({ id }) => id), ['2:1', '2:2'])
})

test('font loading failure removes text allocated before loading its style', async () => {
  const host = harness({ failFont: 'Inter/Semi Bold' })
  const reply = await host.op('node.create', { parentId: '0:1', spec: { type: 'TEXT', text: 'Unavailable', style: 'Heading' } })
  assert.equal(reply.error.code, 'FONT_UNAVAILABLE')
  assert.equal(host.calls.filter(([method, font]) => method === 'loadFontAsync' && font === 'Inter/Semi Bold').length, 2)
  assert.equal(host.page.children.length, 0)
  assert.equal(host.nodes.has('1:10'), false)
})

test('a stale instance id is reported as missing while the rest of the batch is patched', async () => {
  const stale = 'I1:2;3:4'
  const host = harness({ lookupRejects: { [stale]: 'Unable to establish connection to Figma after 10 seconds. Please check your internet connection.' } })
  const first = host.makeNode('FRAME', '1:20', 'First')
  const second = host.makeNode('FRAME', '1:21', 'Second')
  const reply = await host.op('node.update', { nodeIds: [first.id, stale, second.id], props: { radius: 4 } })
  assert.equal(reply.ok, true, JSON.stringify(reply))
  assert.deepEqual(reply.result.updated, [first.id, second.id])
  assert.deepEqual(reply.result.missing, [stale])
  assert.equal(first.cornerRadius, 4)
  assert.equal(second.cornerRadius, 4)
  assert.equal(reply.result.warnings.length, 1)
  assert.match(reply.result.warnings[0], /did not resolve/)
  assert.match(reply.result.warnings[0], /figma_nodes_read/)
  // Figma's own wording is kept as the recorded cause, not as the diagnosis.
  assert.match(reply.result.warnings[0], /Unable to establish connection to Figma after 10 seconds/)
})

test('a lookup that never settles is bounded by its deadline and keeps the batch moving', async () => {
  const stalled = 'I9:9;9:8'
  const host = harness({ lookupStall: [stalled] })
  const frame = host.makeNode('FRAME', '1:30', 'Solo')
  const started = Date.now()
  const reply = await host.op('node.update', { nodeIds: [frame.id, stalled], props: { radius: 2 } }, false, 10_000)
  const elapsed = Date.now() - started
  assert.equal(reply.ok, true, JSON.stringify(reply))
  assert.deepEqual(reply.result.updated, [frame.id])
  assert.deepEqual(reply.result.missing, [stalled])
  assert.ok(elapsed >= 4_000, `two lookup deadlines must elapse, took ${elapsed} ms`)
  assert.ok(elapsed < 8_000, `the wait must stay below Figma's own ten seconds, took ${elapsed} ms`)
})

test('a read names an id it could not resolve and still returns the others', async () => {
  const stale = 'I5:5;5:4'
  const host = harness({ lookupRejects: { [stale]: 'Unable to establish connection to Figma after 10 seconds. Please check your internet connection.' } })
  const frame = host.makeNode('FRAME', '1:40', 'Readable')
  const reply = await host.op('node.read', { nodeIds: [frame.id, stale], depth: 0 })
  assert.equal(reply.ok, true, JSON.stringify(reply))
  assert.deepEqual(reply.result.missing, [stale])
  assert.deepEqual(reply.result.roots.map((root) => root.id), [frame.id])
})

test('a delete removes the ids it resolved and names the ones it did not', async () => {
  const stale = 'I7:7;7:6'
  const host = harness({ lookupRejects: { [stale]: 'Unable to establish connection to Figma after 10 seconds. Please check your internet connection.' } })
  const frame = host.makeNode('FRAME', '1:50', 'Doomed')
  const reply = await host.op('node.delete', { nodeIds: [frame.id, '9:99', stale] })
  assert.equal(reply.ok, true, JSON.stringify(reply))
  assert.deepEqual(reply.result.deleted, [frame.id])
  assert.deepEqual(reply.result.missing, ['9:99', stale])
  assert.equal(host.nodes.has(frame.id), false)
  assert.equal(reply.result.warnings.length, 2)
})

test('an update that resolved none of its ids fails with the unresolved reason', async () => {
  const stale = 'I3:3;3:2'
  const host = harness({ lookupRejects: { [stale]: 'Unable to establish connection to Figma after 10 seconds. Please check your internet connection.' } })
  const frame = host.makeNode('FRAME', '1:60', 'Untouched')
  const reply = await host.op('node.update', { nodeIds: [stale], props: { radius: 8 } })
  assert.equal(reply.ok, false, JSON.stringify(reply))
  assert.equal(reply.error.code, 'NODE_UNRESOLVED')
  assert.match(reply.error.message, /figma_nodes_read/)
  assert.equal(frame.cornerRadius, 0)
  assert.equal(host.calls.some(([method]) => method.startsWith('set')), false)
})

test('insertIndex places new roots in place while existing siblings keep identity and order', async () => {
  const host = harness()
  const first = await host.op('node.create', { parentId: '0:1', spec: [{ type: 'FRAME', name: 'A' }, { type: 'FRAME', name: 'B' }] })
  assert.equal(first.ok, true, JSON.stringify(first))
  const inserted = await host.op('node.create', { parentId: '0:1', insertIndex: 1, spec: { type: 'FRAME', name: 'MID' } })
  assert.equal(inserted.ok, true, JSON.stringify(inserted))
  assert.equal(inserted.result.insertIndex, 1)
  assert.deepEqual(host.page.children.map((child) => child.name), ['A', 'MID', 'B'])
  assert.equal(host.page.children[0].id, first.result.rootIds[0])
  assert.equal(host.page.children[2].id, first.result.rootIds[1])
  const tooFar = await host.op('node.create', { parentId: '0:1', insertIndex: 99, spec: { type: 'FRAME', name: 'Out' } })
  assert.equal(tooFar.ok, false)
  assert.equal(tooFar.error.code, 'INTERNAL')
  assert.match(tooFar.error.message, /out of range/)
  assert.deepEqual(host.page.children.map((child) => child.name), ['A', 'MID', 'B'])
})

test('node.patch applies distinct props per node including componentProperties and swapComponentId', async () => {
  const host = harness()
  const a = await host.op('node.create', { parentId: '0:1', spec: { type: 'INSTANCE', component: 'Button' } })
  const b = await host.op('node.create', { parentId: '0:1', spec: { type: 'INSTANCE', componentId: '2:3' } })
  assert.equal(a.ok && b.ok, true)
  const reply = await host.op('node.patch', {
    patches: [
      { nodeId: a.result.rootId, props: { name: 'Primary Action', box: { w: 160 }, componentProperties: { Label: '发布' } } },
      { nodeId: b.result.rootId, props: { swapComponentId: '2:1', radius: 8 } },
    ],
  })
  assert.equal(reply.ok, true, JSON.stringify(reply))
  assert.deepEqual(reply.result.updated, [a.result.rootId, b.result.rootId])
  assert.deepEqual(reply.result.missing, [])
  const first = host.nodes.get(a.result.rootId)
  const second = host.nodes.get(b.result.rootId)
  assert.equal(first.name, 'Primary Action')
  assert.equal(first.width, 160)
  assert.deepEqual(first.componentProperties.Label, { type: 'TEXT', value: '发布' })
  assert.equal(second.mainComponentId, '2:1')
  assert.equal(second.cornerRadius, 8)
  const read = await host.op('node.read', { nodeIds: [first.id, second.id], depth: 0 })
  assert.equal(read.result.roots[0].componentId, '2:1')
  assert.deepEqual(read.result.roots[0].componentProperties, { Label: '发布' })
  assert.equal(read.result.roots[1].componentId, '2:1')
  const stale = await host.op('node.patch', {
    patches: [{ nodeId: '9:99', props: { radius: 4 } }, { nodeId: first.id, props: { radius: 6 } }],
  })
  assert.equal(stale.ok, true, JSON.stringify(stale))
  assert.deepEqual(stale.result.updated, [first.id])
  assert.deepEqual(stale.result.missing, ['9:99'])
  assert.equal(first.cornerRadius, 6)
})

test('imageFill decodes base64 bytes and writes an IMAGE paint with the requested scaleMode', async () => {
  const host = harness()
  const reply = await host.op('node.create', { parentId: '0:1', spec: { type: 'RECTANGLE', name: 'Cover', imageFill: { base64: 'aGVsbG8=', scaleMode: 'FIT' } } })
  assert.equal(reply.ok, true, JSON.stringify(reply))
  const node = host.nodes.get(reply.result.rootId)
  assert.deepEqual(JSON.parse(JSON.stringify(node.fills)), [{ type: 'IMAGE', imageHash: 'img-68656c6c6f', scaleMode: 'FIT' }])
  assert.equal(host.calls.some(([method]) => method === 'createImage'), true)
  const bad = await host.op('node.create', { parentId: '0:1', spec: { type: 'RECTANGLE', imageFill: { base64: 'aGVsbG8=', scaleMode: 'ZOOM' } } })
  assert.equal(bad.ok, false)
  assert.match(bad.error.message, /scaleMode must be/)
})

test('SVG creates editable vectors and binds source colors to variables', async () => {
  const host = harness()
  const reply = await host.op('node.create', {
    parentId: '0:1',
    spec: {
      type: 'SVG', name: 'Icon/Empty', svg: '<svg width="24" height="24" viewBox="0 0 24 24"><path stroke="#1A1A1A" d="M0 0h24"/></svg>',
      box: { w: 24, h: 24 }, svgColorBind: { '#1A1A1A': 'var:Accent' }, vectorStroke: 'var:Accent',
    },
  })
  assert.equal(reply.ok, true, JSON.stringify(reply))
  const frame = host.nodes.get(reply.result.rootId)
  assert.equal(frame.width, 24)
  assert.equal(frame.height, 24)
  const vector = frame.children[0]
  assert.equal(vector.fills[0].boundVariables.color.id, 'V:color')
  assert.equal(vector.strokes[0].boundVariables.color.id, 'V:color')
  const dry = await host.op('node.create', { parentId: '0:1', spec: { type: 'SVG', svg: '<svg/>', svgColorBind: { '#1A1A1A': 'var:Accent' } } }, true)
  assert.equal(dry.ok, true, JSON.stringify(dry))
})

// Guard: a host-owned plugin client bundle is served as-is, so the framework's
// locale-owned-copy gate never sees it. Localize here by hand: only the plugin's own
// zh/en dictionaries may hold shipped copy.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { DESCRIPTORS, descriptorSummary } from '../descriptors.mjs'

const root = path.resolve(import.meta.dirname, '..')
const source = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
const hostSource = fs.readFileSync(path.join(root, 'index.js'), 'utf8')
/** CSS declarations are not copy. */
const STYLE = /^\s*(\.[\w-]+|--wb-|@|\}|[\w-]+:\s*\{)/

/** Bounds of the `const zh = {...};` / `const en = {...};` dictionary bodies. */
function dictionarySpans(text) {
  return ['zh', 'en'].map(name => {
    const start = text.indexOf(`const ${name} = {`)
    assert.ok(start >= 0, `missing ${name} dictionary`)
    const end = text.indexOf('\n    };', start)
    assert.ok(end > start, `${name} dictionary is not terminated`)
    return [start, end + '\n    };'.length]
  })
}

test('client bundle ships no copy outside its zh/en dictionaries', () => {
  const spans = dictionarySpans(source)
  const lines = source.split('\n')
  let offset = 0
  const outside = lines.flatMap((line, index) => {
    const at = offset
    offset += line.length + 1
    const inside = spans.some(([start, end]) => at >= start && at < end)
    return !inside && /[\u4e00-\u9fa5]/.test(line) && !STYLE.test(line) ? [`${index + 1}: ${line.trim()}`] : []
  })
  assert.deepEqual(outside, [], `hardcoded copy:\n${outside.join('\n')}`)
})

test('zh and en declare the same keys', () => {
  const keys = name => {
    const start = source.indexOf(`const ${name} = {`)
    const end = source.indexOf('\n    };', start)
    return [...source.slice(start, end).matchAll(/^\s+["']([^"']+)["']:/gm)].map(match => match[1]).sort()
  }
  assert.ok(keys('zh').length > 0, 'zh dictionary is empty')
  assert.deepEqual(keys('en'), keys('zh'))
})

test('every t() key exists in both dictionaries', () => {
  const keys = name => new Set([
    ...source.slice(source.indexOf(`const ${name} = {`), source.indexOf('\n    };', source.indexOf(`const ${name} = {`)))
      .matchAll(/^\s+["']([^"']+)["']:/gm),
  ].map(match => match[1]))
  const zh = keys('zh')
  const en = keys('en')
  const literal = [...source.matchAll(/\bt\('([^']+)'\)/g)].map(match => match[1])
  const missing = literal.filter(key => !zh.has(key) || !en.has(key))
  assert.deepEqual(missing, [], `keys missing from a dictionary: ${missing.join(', ')}`)
})

test('roster metadata exposes official login actions without Host authentication settings', () => {
  for (const descriptor of DESCRIPTORS.filter(item => item.transport === 'cli')) {
    const summary = descriptorSummary(descriptor)
    assert.deepEqual(summary.login, descriptor.login, `${descriptor.id} lost its login action`)
    assert.equal(summary.auth, undefined, `${descriptor.id} exposed authentication settings`)
    assert.equal(summary.detect, undefined, `${descriptor.id} exposed detection settings`)
  }
})

test('narrow account layouts override the wider installation grid', () => {
  const narrowRule = source.split('\n').find(line => line.startsWith('@media(max-width:860px)'))
  assert.ok(narrowRule, 'missing narrow layout rule')
  assert.match(narrowRule, /\.wb-body\.install-mode:not\(\.roster-collapsed\)/)
  assert.match(narrowRule, /grid-template-columns:minmax\(0,1fr\)/)
  assert.match(narrowRule, /\.wb-mobile-work\{[^}]*min-width:120px/)
})

test('settings field rules precede the equal-specificity area overrides', () => {
  const baseInput = source.indexOf('.wb-settings .wb-field-input{')
  const areaInput = source.indexOf('.wb-settings .wb-field-area{')
  assert.ok(baseInput >= 0 && areaInput >= 0, 'missing settings field rules')
  assert.ok(baseInput < areaInput, 'the fixed-height input rule must not clobber the textarea container')
  const areaRule = source.slice(areaInput, source.indexOf('}', areaInput))
  assert.match(areaRule, /height:auto/)
  assert.match(areaRule, /padding:8px 10px/)
})

test('every CLI descriptor declares installation, verification, and official login commands', () => {
  for (const descriptor of DESCRIPTORS.filter(item => item.transport === 'cli')) {
    assert.ok(descriptor.install, `${descriptor.id} has no installation guide`)
    assert.match(descriptor.install.command, /^npm install -g \S+$/, descriptor.id)
    assert.match(descriptor.install.verify, /^\S+ --version$/, descriptor.id)
    assert.ok(URL.canParse(descriptor.install.docs), `${descriptor.id} has an invalid documentation URL`)
    assert.ok(descriptor.login, `${descriptor.id} has no login guide`)
    assert.ok(descriptor.login.command.startsWith(descriptor.detect.bin), descriptor.id)
    assert.ok(Array.isArray(descriptor.login.args), descriptor.id)
    assert.ok(URL.canParse(descriptor.login.docs), `${descriptor.id} has an invalid login documentation URL`)
    assert.ok(URL.canParse(descriptor.login.keyUrl), `${descriptor.id} has an invalid API Key URL`)
  }
})

test('unconfigured HTTP works use the same prerequisite connection view', () => {
  assert.ok(source.includes("['not-logged-in', 'absent'].includes(app?.status) && curDesc.transport === 'http'"))
  assert.match(source, /const needsEndpoint = desc\.transport === 'http' && desc\.auth\?\.type === 'bearer'/)
  assert.match(source, /body: JSON\.stringify\(\{ id, \[field\]: value, \.\.\.\(baseUrl \? \{ baseUrl \} : \{\}\) \}\)/)
  assert.match(source, /h\(AuthGuide, \{ key: work,/)
  assert.match(source, /if \(workRef\.current !== id\) return r/)
  assert.match(source, /workLoading \|\| workError \? h\('section'/)
  assert.match(source, /transport === 'http' \? t\('status.notConfigured'\)/)
})

test('connection loading uses a centered branded card and the empty glyph stays white', () => {
  assert.match(source, /\.wb-loading-page\{display:grid;place-items:center;background:#fff\}/)
  assert.match(source, /\.wb-loading-card\{[^}]*border-radius:20px;background:#fff/)
  assert.match(source, /\.wb-empty \.eg\{[^}]*background:#fff/)
  assert.match(source, /t\('work\.loadingTitle', \{ name: curDesc\.name \}\)/)
  assert.match(source, /\.\.\.\(desc\?\.id === work \? desc : \{\}\)/)
})

test('work loading stays isolated and event streams close with their request', () => {
  const workRoute = hostSource.slice(hostSource.indexOf("reg('/api/workbridge/work'"), hostSource.indexOf("reg('/api/workbridge/config'"))
  assert.match(workRoute, /detectWork\(getDescriptor\(id\), config\[id\]\)/)
  assert.doesNotMatch(workRoute, /DESCRIPTORS\.map/)
  const eventsRoute = hostSource.slice(hostSource.indexOf("reg('/api/workbridge/events'"), hostSource.indexOf("reg('/api/workbridge/ilink'"))
  assert.match(eventsRoute, /req\.signal\.addEventListener\('abort', \(\) => leaveSse\(client\)/)
  assert.match(eventsRoute, /cancel\(\) \{ leaveSse\(client\) \}/)
  assert.doesNotMatch(eventsRoute, /ctx\.effect|connection: 'keep-alive'/)
  assert.match(hostSource, /'work-bridge: close event streams'/)
})

test('GUI works use an official-app handoff until confirmed, then the ticket board', () => {
  assert.match(source, /const showGui = !workLoading && !workError && curDesc\.transport === 'gui' && \(app\?\.status !== 'gui-confirmed' \|\| guiManage\)/)
  assert.match(source, /showInstall \|\| showAuth \|\| showGui \? ' install-mode'/)
  assert.match(source, /showGui \? h\(GuiGuide, \{ key: work/)
  assert.match(source, /onConfirm: confirmed => confirmGui\(work, confirmed\)/)
  assert.match(source, /onBack: \(\) => setGuiManage\(false\)/)
  assert.match(source, /curDesc\.transport === 'gui' \? h\('button', \{ className: 'wb-btn wb-btn-outline wb-btn-block', onClick: \(\) => setGuiManage\(true\) \}, t\('gui\.manage'\)\)/)
  assert.match(source, /status === 'gui-confirmed' \? t\('status\.guiConfirmed'\)/)
})

test('every work references a packaged SVG icon instead of an initial', () => {
  for (const descriptor of DESCRIPTORS) {
    assert.match(descriptor.icon, /^[a-z0-9-]+$/, `${descriptor.id} has an invalid icon name`)
    const file = path.join(root, 'assets', 'icons', `${descriptor.icon}.svg`)
    assert.ok(fs.existsSync(file), `${descriptor.id} is missing ${file}`)
    const svg = fs.readFileSync(file, 'utf8')
    assert.match(svg, /<svg\b/)
    assert.doesNotMatch(svg, /<script\b/i)
  }
})

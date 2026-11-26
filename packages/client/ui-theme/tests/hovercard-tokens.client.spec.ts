/**
 * Hover-card aliases must exist in both palettes: an alias the theme never defines
 * leaves the portalled card with no background, so the list underneath shows through
 * its text. The surface is dark in both palettes by design.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import { parseRules, varReferences } from './stylesheet-scan.ts'

const theme = readFileSync(resolve(import.meta.dirname, '../src/styles/design-platform.css'), 'utf8')
const CONSUMERS = [
  '../../ui-primitives/src/HoverCard.module.css',
  '../../ui-workspace/src/client/rows/Rows.module.css',
  '../../ui-schedule/src/client/SessionScheduleMark.module.css',
].map(name => readFileSync(resolve(import.meta.dirname, name), 'utf8'))

const rules = parseRules(theme)
const PREFIX = '--dsw-alias-hovercard-'

/** Declared custom properties for one palette, later rules overriding earlier ones. */
function palette(selector: string): Map<string, string> {
  return new Map(rules
    .filter(rule => rule.selectors.includes(selector))
    .flatMap(rule => rule.declarations)
    .filter(([property]) => property.startsWith('--')))
}

/**
 * Follow `var()` chains to the rgb literal a token resolves to.
 * @param declared - one palette's declared properties.
 * @param name - token to resolve.
 * @returns the resolved channels.
 */
function resolveColor(declared: Map<string, string>, name: string): [number, number, number] {
  const seen = new Set<string>()
  let current = name
  let value = declared.get(current)
  expect(value, `undeclared ${current}`).toBeDefined()
  const chain: string[] = [current]
  while (value !== undefined && seen.size < 16) {
    seen.add(current)
    const [reference] = varReferences(value)
    if (reference === undefined) break
    current = reference
    chain.push(current)
    value = declared.get(current)
    expect(value, `${chain.join(' -> ')} is undeclared`).toBeDefined()
  }
  const rgb = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(value ?? '')
  expect(rgb, `${chain.join(' -> ')} = ${String(value)}`).not.toBeNull()
  return [Number(rgb![1]), Number(rgb![2]), Number(rgb![3])]
}

/** WCAG relative luminance for the contrast check. */
function luminance([red, green, blue]: [number, number, number]): number {
  const linear = (channel: number): number => {
    const value = channel / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
}

/** WCAG contrast ratio between two colors. */
function contrast(left: [number, number, number], right: [number, number, number]): number {
  const [lighter, darker] = [luminance(left), luminance(right)].sort((a, b) => b - a)
  return (lighter! + 0.05) / (darker! + 0.05)
}

it('defines every hover-card alias the consumers read in both palettes', () => {
  const aliases = [...new Set(CONSUMERS
    .flatMap(css => parseRules(css))
    .flatMap(rule => rule.declarations.flatMap(([, value]) => varReferences(value)))
    .filter(name => name.startsWith(PREFIX)))]
  expect(aliases).toContain(`${PREFIX}bg`)
  expect(aliases).toContain(`${PREFIX}label-primary`)
  for (const [selector, label] of [['body', 'light'], ['body[data-ds-dark-theme]', 'dark']] as const) {
    const declared = palette(selector)
    for (const alias of aliases) expect(declared.has(alias), `${label} ${alias}`).toBe(true)
  }
})

it('keeps the hover-card surface raised above the sidebar with readable ink in both palettes', () => {
  const light = palette('body')
  const dark = palette('body[data-ds-dark-theme]')
  // Light: a white card on the sidebar's surface, separated by its hairline.
  // Dark: the raised surface sits lighter than the dark sidebar fill.
  expect(resolveColor(light, `${PREFIX}bg`)).toEqual(resolveColor(light, '--dsw-static-tomato-gray-100'))
  expect(luminance(resolveColor(dark, `${PREFIX}bg`))).toBeGreaterThan(luminance(resolveColor(dark, '--dsw-specific-sidebar-fill')))
  for (const declared of [light, dark]) {
    const surface = resolveColor(declared, `${PREFIX}bg`)
    // 12px card copy needs the 4.5:1 body-text ratio; the tertiary step is a
    // de-emphasized 12px line, so it only has to clear the 3:1 large-text floor.
    expect(contrast(resolveColor(declared, `${PREFIX}label-primary`), surface)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(resolveColor(declared, `${PREFIX}label-secondary`), surface)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(resolveColor(declared, `${PREFIX}label-tertiary`), surface)).toBeGreaterThanOrEqual(3)
    expect(declared.has(`${PREFIX}border`)).toBe(true)
  }
})

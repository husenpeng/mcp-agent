// The Mermaid loader is the one place that touches the diagram library, so
// these cases pin its caching, its initialization options, and its recovery
// from a failed module setup against a stubbed library.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** Options mermaid received, one entry per initialization. */
const initialized: Record<string, unknown>[] = []
/** Sources `render` was asked for, in call order. */
const rendered: string[] = []
/** Returned diagram bodies, keyed by source; missing keys reject. */
const bodies = new Map<string, string>()

/** The library stub this spec resolves `mermaid` to. */
function stubMermaid(): {
  default: { initialize: (options: Record<string, unknown>) => void; render: (id: string, code: string) => Promise<{ svg: string }> }
} {
  return {
    default: {
      initialize: (options) => { initialized.push(options) },
      render: async (id, code) => {
        expect(id).toMatch(/^tomato-recap-mermaid-\d+$/u)
        rendered.push(code)
        const svg = bodies.get(code)
        if (svg === undefined) throw new Error(`cannot parse ${code}`)
        return { svg }
      },
    },
  }
}

beforeEach(() => {
  initialized.length = 0
  rendered.length = 0
  bodies.clear()
  vi.resetModules()
  vi.doMock('mermaid', stubMermaid)
})

afterEach(() => {
  vi.doUnmock('mermaid')
  vi.resetModules()
})

/** Import the loader under the current module registry. */
async function loader(): Promise<typeof import('../src/client/mermaid.ts')> {
  return await import('../src/client/mermaid.ts')
}

describe('renderMermaidDiagram', () => {
  it('configures the library once and renders the fence', async () => {
    bodies.set('graph TD; A-->B', '<svg id="one"/>')
    const { renderMermaidDiagram } = await loader()
    expect(await renderMermaidDiagram('graph TD; A-->B')).toBe('<svg id="one"/>')
    await expect(renderMermaidDiagram('graph TD; A-->C')).rejects.toThrow()
    expect(initialized).toHaveLength(1)
    expect(initialized[0]).toMatchObject({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      theme: 'neutral',
    })
  })

  it('reuses the rendering of an unchanged fence', async () => {
    bodies.set('flowchart LR; A-->B', '<svg id="cached"/>')
    const { renderMermaidDiagram } = await loader()
    await renderMermaidDiagram('flowchart LR; A-->B')
    await renderMermaidDiagram('flowchart LR; A-->B')
    expect(rendered).toEqual(['flowchart LR; A-->B'])
  })

  it('keeps only the most recent renderings', async () => {
    const { renderMermaidDiagram } = await loader()
    for (let index = 0; index < 17; index++) {
      bodies.set(`diagram ${String(index)}`, `<svg id="${String(index)}"/>`)
      await renderMermaidDiagram(`diagram ${String(index)}`)
    }
    await renderMermaidDiagram('diagram 0')
    await renderMermaidDiagram('diagram 16')
    expect(rendered.filter(source => source === 'diagram 0')).toHaveLength(2)
    expect(rendered.filter(source => source === 'diagram 16')).toHaveLength(1)
  })

  it('does not cache a fence the library rejects', async () => {
    const { renderMermaidDiagram } = await loader()
    await expect(renderMermaidDiagram('broken')).rejects.toThrow()
    bodies.set('broken', '<svg id="second"/>')
    expect(await renderMermaidDiagram('broken')).toBe('<svg id="second"/>')
    expect(rendered).toEqual(['broken', 'broken'])
  })

  it('retries after a failed module setup', async () => {
    vi.doMock('mermaid', () => ({
      default: {
        initialize: () => { throw new Error('chunk unavailable') },
        render: async () => ({ svg: '<svg id="unused"/>' }),
      },
    }))
    const { renderMermaidDiagram } = await loader()
    await expect(renderMermaidDiagram('graph TD; A-->B')).rejects.toThrow()
    vi.doMock('mermaid', stubMermaid)
    bodies.set('graph TD; A-->B', '<svg id="retry"/>')
    expect(await renderMermaidDiagram('graph TD; A-->B')).toBe('<svg id="retry"/>')
    expect(initialized).toHaveLength(1)
  })
})

// @vitest-environment jsdom
// A summary diagram is asynchronous: the fence shows its code block until the
// library answers, then either the drawing or — for source mermaid cannot
// parse — the code block again.
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** Pending renderers, in call order. */
const pending: { code: string; resolve: (svg: string) => void; reject: (error: Error) => void }[] = []

vi.mock('../src/client/mermaid.ts', () => ({
  renderMermaidDiagram: (code: string) => new Promise<string>((resolve, reject) => {
    pending.push({ code, resolve, reject })
  }),
}))

const { MermaidDiagram } = await import('../src/client/MermaidDiagram.tsx')

const labels = { copyLabel: 'Copy', copiedLabel: 'Copied' }

beforeEach(() => {
  pending.length = 0
})

afterEach(cleanup)

describe('MermaidDiagram', () => {
  it('shows the fence source until the diagram arrives', async () => {
    const { container } = render(<MermaidDiagram code="graph TD; A-->B" lang="mermaid" labels={labels} />)
    expect(screen.getByText(/graph TD; A-->B/u)).toBeDefined()
    expect(pending).toHaveLength(1)
    pending[0]?.resolve('<svg data-diagram="one"></svg>')
    await waitFor(() => { expect(container.querySelector('svg[data-diagram="one"]')).not.toBeNull() })
    expect(screen.queryByText(/graph TD; A-->B/u)).toBeNull()
  })

  it('keeps the source when mermaid cannot parse it', async () => {
    const { container } = render(<MermaidDiagram code="not a diagram" lang="mermaid" labels={labels} />)
    pending[0]?.reject(new Error('parse error'))
    await waitFor(() => { expect(pending).toHaveLength(1) })
    expect(container.querySelector('figure')).toBeNull()
    expect(screen.getByText(/not a diagram/u)).toBeDefined()
  })

  it('ignores a diagram that resolves after unmount', async () => {
    const { unmount } = render(<MermaidDiagram code="graph TD; A-->B" lang="mmd" labels={labels} />)
    unmount()
    expect(() => { pending[0]?.resolve('<svg data-diagram="late"></svg>') }).not.toThrow()
  })
})

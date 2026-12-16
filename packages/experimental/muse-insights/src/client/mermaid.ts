/**
 * Mermaid diagrams for the recap's Session summaries. The browser-only library
 * loads on first use, so a recap without diagrams never pays for it; each
 * diagram parses independently and the most recent renderings are kept,
 * because a refreshed recap re-renders the same excerpt.
 */

/** Diagrams kept for reuse, newest last. */
const MAX_CACHED_DIAGRAMS = 16

/** Mermaid's rendering surface, as this module uses it. */
interface MermaidApi {
  render: (id: string, code: string) => Promise<{ svg: string }>
}

/** Diagram source to rendered SVG markup. */
const rendered = new Map<string, string>()

/** Pending or settled module load; null until the first diagram asks for one. */
let api: Promise<MermaidApi> | null = null

/** Render ids must be valid CSS identifiers, and mermaid reuses them in its DOM. */
let sequence = 0

/**
 * Load and configure mermaid once.
 * @returns the configured mermaid surface.
 */
function loadMermaid(): Promise<MermaidApi> {
  if (api !== null) return api
  const attempt = import('mermaid').then((module) => {
    const mermaid = module.default
    mermaid.initialize({
      startOnLoad: false,
      // Strict drops authored HTML labels and click handlers, so an excerpt can
      // add a diagram but never script.
      securityLevel: 'strict',
      // A failed parse falls back to the excerpt's source instead of mermaid
      // appending its own error graphic to the page.
      suppressErrorRendering: true,
      theme: 'neutral',
      fontFamily: 'inherit',
    })
    return mermaid
  })
  // A rejected chunk load must not poison later attempts: the next diagram is
  // free to retry after a transient failure.
  api = attempt.catch((error: unknown) => {
    api = null
    throw error
  })
  return api
}

/**
 * Render one Mermaid fence as SVG markup.
 * @param code - the fence body.
 * @returns the diagram's SVG markup, or a rejected promise when mermaid cannot parse it.
 */
export async function renderMermaidDiagram(code: string): Promise<string> {
  const cached = rendered.get(code)
  if (cached !== undefined) return cached
  const mermaid = await loadMermaid()
  sequence += 1
  const { svg } = await mermaid.render(`tomato-recap-mermaid-${String(sequence)}`, code)
  rendered.set(code, svg)
  if (rendered.size > MAX_CACHED_DIAGRAMS) {
    // A Map iterates in insertion order, so its first key is the oldest diagram.
    for (const oldest of rendered.keys()) {
      rendered.delete(oldest)
      break
    }
  }
  return svg
}

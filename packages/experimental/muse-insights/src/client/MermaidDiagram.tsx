/**
 * One Mermaid fence from a Session summary as a diagram. The excerpt's own
 * code block stands in until the diagram library answers, and stays when it
 * cannot parse the source — which is what an excerpt cut mid-diagram looks
 * like.
 */
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { FenceCodeBlock } from '@tomato/client-ui-primitives'
import type { MarkdownCodeLabels } from '@tomato/client-ui-primitives'
import { renderMermaidDiagram } from './mermaid.ts'
import css from './Insights.module.css'

/** Props of one summary diagram. */
export interface MermaidDiagramProps {
  /** The fence body. */
  readonly code: string
  /** The fence's language, carried onto the stand-in code block. */
  readonly lang: string
  /** Localized copy chrome for the stand-in code block. */
  readonly labels: MarkdownCodeLabels
}

/**
 * Render a summary's Mermaid fence as an SVG diagram.
 * @param props - fence body, language, and code labels.
 * @returns the diagram, or the fence's code block while it is pending or impossible.
 */
export function MermaidDiagram({ code, lang, labels }: MermaidDiagramProps): ReactNode {
  const [svg, setSvg] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    setSvg(null)
    renderMermaidDiagram(code).then((markup) => {
      if (live) setSvg(markup)
    }, () => {
      // The fence stays readable source: a diagram that cannot parse is not an
      // error worth a message of its own in a recap.
    })
    return () => {
      live = false
    }
  }, [code])
  if (svg === null) return <FenceCodeBlock lang={lang} code={code} streaming={false} labels={labels} />
  return (
    <figure className={css.diagram}>
      <div className={css.diagramBody} dangerouslySetInnerHTML={{ __html: svg }} />
    </figure>
  )
}

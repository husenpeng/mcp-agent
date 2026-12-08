/** Dream prompt: an agent namespace tells consolidation whose memory this is. */
import { describe, expect, it } from 'vitest'
import { buildDreamSystemPrompt } from '../src/prompt.ts'

const base = {
  today: '2026-12-08',
  applyMode: 'full' as const,
  pinnedBudget: 20,
  maxSteps: 12,
  hasWorkspaceTools: false,
}

describe('dream system prompt', () => {
  it('names the agent purpose and narrows consolidation to it', () => {
    const narrowed = buildDreamSystemPrompt({ ...base, purpose: '抓取站点并更新中文条目' })
    expect(narrowed).toContain('抓取站点并更新中文条目')
    expect(narrowed).toContain('Keep only what serves that purpose')
  })

  it('stays a plain project prompt when no purpose is supplied', () => {
    expect(buildDreamSystemPrompt(base)).not.toContain('belongs to an agent that exists to do this')
  })
})

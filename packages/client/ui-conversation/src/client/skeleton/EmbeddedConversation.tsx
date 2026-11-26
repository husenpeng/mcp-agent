/** Reusable embedded Conversation host: the standard chat body and composer inside another surface. */
import type { ReactNode } from 'react'
import type { FactoryComponentPropsOf } from '@tomato/client-ui-slots'
import type { ConversationViewsProps } from '../contract/slots.ts'

/** Fixed Chat selection used by an embedded Conversation occurrence. */
function FixedChatConversationView(props: ConversationViewsProps): ReactNode {
  return <>{props.renderSlot('conversation.session', { view: 'chat' })}</>
}

/**
 * Render the standard Conversation body and composer for the current Session.
 * The caller supplies only the occurrence input; the factory occurrence itself
 * carries the Session binding, the standard hooks, and the content renderer.
 * @param props - `hero` override plus the factory occurrence's standard seats.
 * @returns the embedded Conversation body and composer.
 */
export function EmbeddedConversation(props: FactoryComponentPropsOf<'conversation.embedded'>): ReactNode {
  const { sessionId, hero: heroOverride, useSession, useConversation, useSessions, renderFactorySlot } = props
  const session = useSession(value => value)
  const conversation = useConversation(value => value)
  const active = conversation.activeTargets.size > 0
    || (!session.blank && !session.awaitingFirstTurn)
    || session.running
  const shellPhase = active ? 'active' : session.promptAttempted ? 'engaging' : 'blank'
  const summaryBlank = useSessions(state => state.byId[sessionId]?.blank)
  const settling = shellPhase === 'blank' && session.openState === 'loading' && summaryBlank !== true
  const hero = heroOverride ?? (shellPhase === 'blank' && (session.openState === 'open' || summaryBlank === true))
  const phase = settling ? 'settling' : hero ? 'hero' : 'active'
  return renderFactorySlot('conversation.content', { variant: 'embedded', phase, hero }, {
    slots: { views: FixedChatConversationView },
  })
}

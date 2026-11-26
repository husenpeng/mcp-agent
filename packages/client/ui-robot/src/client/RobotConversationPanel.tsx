/** One robot conversation: the standard Conversation body bound to the selected Session. */
import type { ReactNode } from 'react'
import type { PropsLocale, PropsRenderFactories, PropsRuntime } from '@tomato/client-ui-slots'
import type {} from '@tomato/client-ui-conversation/client'
import { NS } from './locales.ts'
import css from './RobotPage.module.css'

/** Props of the conversation occupant: owner robot identity, legacy marker, and standard seats. */
export type RobotConversationPanelProps =
  PropsRuntime<'robots.conversation'>
  & PropsRenderFactories
  & PropsLocale<typeof NS>

/**
 * Render one robot conversation through the shared embedded Conversation host.
 * The composer is the standard Session composer, so model selection, attachments,
 * queueing, steering, commands, and stop all behave exactly as in workspace chat.
 * @param props - owner robot identity, legacy marker, factory renderer, and copy.
 * @returns the conversation body and composer.
 */
export function RobotConversationPanel({
  robot, legacy, renderFactorySlot, t,
}: RobotConversationPanelProps): ReactNode {
  return (
    <section
      className={css.conversation}
      aria-label={t('conversation.label', { name: robot.name })}
      data-robot={robot.name}
      data-legacy={legacy ? '' : undefined}
    >
      {renderFactorySlot('conversation.embedded', { hero: false })}
    </section>
  )
}

/** Ordered Chat rows, local echoes, and running status share the flow slot's parent. */
import { memo, type ReactElement } from 'react'
import type { PendingSubmission } from '@tomato/api-session-controller/client'
import { assertNever } from '@tomato/util-values'
import type { ChatFlowSlotProps } from '../contract/slots.ts'
import type { ChatConversationViewNode, ChatNode } from '../contract/chat-nodes.ts'
import { ChatNodeSeat } from './ChatNodeSeat.tsx'
import { ChatGroupSeat } from './ChatGroupSeat.tsx'
import { PendingSteeringBubble, PendingSubmissionBubble } from './MessageItem.tsx'
import { chatRenderKey } from './render-entry.ts'
import { RunningStatus } from './RunningStatus.tsx'

/** A local submission echo, or a Host-pending steering item without a local submission. */
type PendingInput = ChatFlowSlotProps['pendingInputs'][number]

/** Whether the echo is a local submission rather than a Host-pending steering item. */
function isLocalSubmission(item: PendingInput): item is PendingSubmission {
  return 'requestId' in item
}

/** Whether the echo is a local submission that opens a new Turn. */
function isTranscriptEcho(item: PendingInput): boolean {
  return isLocalSubmission(item) && item.placement === 'transcript'
}

/** Narrow registered live-output Nodes without weakening the generic Node Store contract. */
function isLiveOutputNode(node: ChatConversationViewNode): node is ChatNode<'assistant-step' | 'tool-call'> {
  return node.kind === 'assistant-step' || node.kind === 'tool-call'
}

/** Active Assistant or Tool output already shows progress; only model waits need the bottom indicator. */
function hasActiveTurnOutput(nodes: readonly ChatConversationViewNode[], turn: number): boolean {
  let latest: ChatNode<'assistant-step' | 'tool-call'> | undefined
  for (const node of nodes) {
    const location = node.location
    if ((location.kind !== 'turn' && location.kind !== 'step') || location.turn.turn !== turn) continue
    if (!isLiveOutputNode(node)) continue
    if (latest === undefined || node.anchorSeq > latest.anchorSeq) latest = node
  }
  if (latest?.kind === 'assistant-step') return latest.data.status === 'running'
  if (latest?.kind === 'tool-call') return !('kind' in latest.data)
  return false
}

/** Render the flow without adding a DOM parent or changing keyed row positions. */
export const ChatFlow = memo(function ChatFlow({
  entries, pendingInputs, lastInputTurn, deferCollapse,
  useSession, useChat, useChatNode, useChatNodeBottom, useChatNodeProcess, useChatGroup, usePresentation, useConnectionState,
  useStore, actions, renderSlot, renderFactorySlot, t, useGroupAction, useGroupHeaderAction,
  cwd, openFile, inspectCall, forkAt, loadImage,
}: ChatFlowSlotProps) {
  const nodeStore = useChat(snapshot => snapshot.nodes)
  const running = useSession(snapshot => snapshot.running)
  const disconnected = useConnectionState(state => state === 'disconnected' || state === 'connecting')
  const latestTurnAnchor = useChat(snapshot => snapshot.navigation.items().at(-1)?.anchorKey)
  const latestTurnOpen = useChatNode(latestTurnAnchor ?? '', (node) => {
    const location = node?.location
    return (location?.kind === 'turn' || location?.kind === 'step') && location.turn.status === 'open'
  })
  const latestTurnNumber = useChatNode(latestTurnAnchor ?? '', (node) => {
    const location = node?.location
    return location?.kind === 'turn' || location?.kind === 'step' ? location.turn.turn : undefined
  })
  const holding = !running && latestTurnOpen
  const activeOutput = latestTurnOpen && latestTurnNumber !== undefined
    && hasActiveTurnOutput(nodeStore.values(), latestTurnNumber)
  const seatProps = {
    nodeStore, useChatNode, useChatNodeBottom, useChatNodeProcess, usePresentation,
    useStore, actions, renderSlot, t, useGroupAction, deferCollapse, processPaused: disconnected,
    cwd, openFile, inspectCall, forkAt, loadImage,
  }
  const nextTurnEntry = lastInputTurn === undefined ? -1 : entries.findIndex((entry) => {
    if (entry.kind !== 'node') return false
    const location = nodeStore.get(entry.key)?.location
    return (location?.kind === 'turn' || location?.kind === 'step') && location.turn.turn > lastInputTurn
  })
  const rows = entries.map((entry) => {
    switch (entry.kind) {
      case 'node':
        return <ChatNodeSeat {...seatProps} key={chatRenderKey(entry)} nodeKey={entry.key}
          {...entry.groupPart === undefined ? {} : { groupPart: entry.groupPart }} />
      case 'group':
        return <ChatGroupSeat {...seatProps} key={chatRenderKey(entry)} groupKey={entry.key}
          useChatGroup={useChatGroup} useGroupHeaderAction={useGroupHeaderAction} />
      default:
        return assertNever(entry)
    }
  })
  // Transcript echoes open the running Turn and precede the status; steering
  // and Inbox echoes follow it, so the status stays on the running Turn's tail.
  // The first transcript echo opens the next Turn, whose first claim takes the
  // steering already pending ahead of it before that prompt; those echoes lead
  // the same Turn in claim order.
  const firstTranscript = pendingInputs.findIndex(isTranscriptEcho)
  const leadingRows: ReactElement[] = []
  const openingRows: ReactElement[] = []
  const pendingRows: ReactElement[] = []
  for (const [index, item] of pendingInputs.entries()) {
    const row = isLocalSubmission(item)
      ? <PendingSubmissionBubble key={item.requestId} submission={item}
        loadImage={loadImage} renderFactorySlot={renderFactorySlot} t={t} />
      : <PendingSteeringBubble key={item.id} content={item.content}
        loadImage={loadImage} renderFactorySlot={renderFactorySlot} t={t} />
    if (index <= firstTranscript) leadingRows.push(row)
    else if (isTranscriptEcho(item)) openingRows.push(row)
    else pendingRows.push(row)
  }
  // Assistant output can reach the projection before its opening User is admitted.
  // Keep the local opening echo at that next Turn's boundary instead of after its reply.
  if (leadingRows.length > 0 && nextTurnEntry >= 0) rows.splice(nextTurnEntry, 0, ...leadingRows.splice(0))
  const tail = entries.at(-1)
  const node = tail?.kind === 'node' ? nodeStore.get(tail.key) : undefined
  // An empty opening control follows the echoes that lead its Turn.
  // All rows share this keyed list so inserting the control keeps the echoes mounted.
  if (node?.kind === 'turn-process' && node.location.kind === 'turn'
    && node.location.turn.status === 'open' && node.location.turn.turn !== lastInputTurn) {
    rows.splice(rows.length - 1, 0, ...leadingRows.splice(0))
  }
  // Rows enter before the keyed status and echoes after it, so React never moves its DOM node. The
  // running bit and the Turn's end arrive separately: after the bit clears, an open latest Turn keeps
  // the status slot (hidden) until its actions row takes the slot in the same commit.
  return [
    ...rows, ...leadingRows, ...openingRows,
    ...holding || running && !activeOutput ? [<RunningStatus key="running" holding={holding} t={t} />] : [],
    ...pendingRows,
  ]
})

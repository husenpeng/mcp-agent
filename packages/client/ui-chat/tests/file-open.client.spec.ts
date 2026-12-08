/**
 * What a Chat file gesture does: the right Sidebar beside the Session that
 * produced the reference, revealing that Conversation when the column draws no
 * Session at all.
 */
import { describe, expect, it, vi } from 'vitest'
import type { SessionId } from '@tomato/session/types'
import type { FileOpenServices } from '../src/client/file-open.ts'
import { openChatFile } from '../src/client/file-open.ts'

const SESSION = 'session-1' as SessionId
const BESIDE = 'session-2' as SessionId

function face(onScreen: SessionId | undefined) {
  const revealSession = vi.fn<(sessionId: SessionId) => void>()
  const openResource = vi.fn<FileOpenServices['openResource']>()
  const openInSidebar = vi.fn<FileOpenServices['openInSidebar']>()
  const services: FileOpenServices = { onScreenSession: () => onScreen, revealSession, openResource, openInSidebar }
  return { services, revealSession, openResource, openInSidebar }
}

describe('openChatFile', () => {
  it('reveals the Conversation when the Sidebar draws no Session, then hands the file to that Session', () => {
    const h = face(undefined)
    openChatFile(h.services, SESSION, 'a.ts', { cwd: '/workspace', workingDirectory: '/workspace/src' })
    expect(h.revealSession).toHaveBeenCalledWith(SESSION)
    expect(h.openInSidebar).toHaveBeenCalledWith(SESSION, 'tomato-resource://file/session/session-1/src/a.ts')
    expect(h.openResource).not.toHaveBeenCalled()
  })

  it('opens beside another Conversation without revealing anything', () => {
    // A subagent chat in a Sidebar tab: the column draws its own Session, and the
    // file lands there under this Chat's Session scope.
    const h = face(BESIDE)
    openChatFile(h.services, SESSION, 'a.ts', { cwd: '/workspace', workingDirectory: '/workspace/src' })
    expect(h.revealSession).not.toHaveBeenCalled()
    expect(h.openResource).toHaveBeenCalledWith('tomato-resource://file/session/session-1/src/a.ts')
    expect(h.openInSidebar).not.toHaveBeenCalled()
  })

  it('opens on its own Conversation when the column draws this Session', () => {
    const h = face(SESSION)
    openChatFile(h.services, SESSION, 'a.ts', { cwd: '/workspace', workingDirectory: '/workspace/src' })
    expect(h.revealSession).not.toHaveBeenCalled()
    expect(h.openResource).toHaveBeenCalledWith('tomato-resource://file/session/session-1/src/a.ts')
  })

  it('falls back to the workspace root when the Session has no working directory yet', () => {
    const h = face(SESSION)
    openChatFile(h.services, SESSION, 'src/a.ts', { cwd: '/workspace' })
    expect(h.openResource).toHaveBeenCalledWith('tomato-resource://file/session/session-1/src/a.ts')
  })

  it('carries the line across the hand-off when the gesture revealed the Session', () => {
    const h = face(undefined)
    openChatFile(h.services, SESSION, 'a.ts', { cwd: '/workspace', workingDirectory: '/workspace/src' }, 400)
    expect(h.openInSidebar).toHaveBeenCalledWith(
      SESSION, 'tomato-resource://file/session/session-1/src/a.ts', { params: { line: 400 } },
    )
  })

  it('passes a line as navigation parameters rather than as part of the address', () => {
    const h = face(SESSION)
    openChatFile(h.services, SESSION, 'a.ts', { cwd: '/workspace', workingDirectory: '/workspace/src' }, 400)
    expect(h.openResource).toHaveBeenCalledWith(
      'tomato-resource://file/session/session-1/src/a.ts', { params: { line: 400 } },
    )
  })
})

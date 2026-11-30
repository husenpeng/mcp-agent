/** Failure signatures, failure lessons, and the pitfall groups they justify. */
import { describe, expect, it } from 'vitest'
import {
  CHANGED_ARGUMENTS_RECOVERY,
  failureSignatureOf,
  failureLesson,
  failureLessonsOf,
  groupFailureLessons,
  normalizeFailure,
  recoveryOf,
  recoveryToolsOf,
  switchedRecoveryOf,
} from '@tomato/experimental-tool-memory'

describe('normalizeFailure', () => {
  it('keeps one signature for the same fault on different paths', () => {
    const one = normalizeFailure('cannot modify "/repo/apps/web/a.tsx": file has not been read — read the file, then retry')
    const two = normalizeFailure('cannot modify "/repo/packages/b/c.py": file has not been read — read the file, then retry')
    expect(one).toBe(two)
    expect(one).toContain('file has not been read')
    expect(one).not.toContain('/repo')
  })

  it('normalizes windows paths, urls, ids, and counts', () => {
    expect(normalizeFailure('ENOENT: C:\\work\\src\\a.ts and D:/x/b.ts')).toBe('ENOENT: <path> and <path>')
    expect(normalizeFailure('fetch failed for https://api.example.com/v1/x?y=1 after 3 tries'))
      .toBe('fetch failed for <url> after <n> tries')
    expect(normalizeFailure('commit 9fceb02c1d is unknown')).toBe('commit <id> is unknown')
    expect(normalizeFailure('  spaced   out\nlines  ')).toBe('spaced out lines')
  })

  it('keeps the line number and bounds the result', () => {
    expect(normalizeFailure('src/app.ts:42:7 error')).toBe('<path>:42 error')
    expect(normalizeFailure('x'.repeat(400))).toHaveLength(200)
  })

  it('leaves a message without paths or numbers alone', () => {
    expect(normalizeFailure('old_string matched twice')).toBe('old_string matched twice')
  })
})

describe('failureSignatureOf', () => {
  it('keys the same error code as one signature across wordings', () => {
    const wording = failureSignatureOf({ tool: 'edit', message: 'edit requires reading "/a.ts" first', code: 'FS_NOT_OBSERVED' })
    const other = failureSignatureOf({ tool: 'edit', message: 'cannot modify "/b.py": file has not been read', code: 'FS_NOT_OBSERVED' })
    expect(wording.id).toBe('code:FS_NOT_OBSERVED')
    expect(wording.tag).toBe(other.tag)
    expect(wording.key).toBe(other.key)
    expect(wording.key).toMatch(/^pitfall-[0-9a-f]{8}$/u)
    expect(wording.tag).toMatch(/^sig-[0-9a-f]{8}$/u)
  })

  it('separates tools and falls back to normalized text', () => {
    const edit = failureSignatureOf({ tool: 'edit', message: 'cannot write "a.ts"' })
    const other = failureSignatureOf({ tool: 'edit', message: 'cannot write "b.ts"' })
    const write = failureSignatureOf({ tool: 'write', message: 'cannot write "a.ts"' })
    expect(edit.id).toBe('text:cannot write "<path>"')
    expect(edit.tag).toBe(other.tag)
    expect(edit.tag).not.toBe(write.tag)
    expect(failureSignatureOf({ tool: 'bash', message: 'boom', code: '' }).id).toBe('text:boom')
  })
})

describe('recoveryOf', () => {
  it('names the tools that fixed the failure', () => {
    expect(recoveryOf(['read'])).toEqual({ id: 'read', tools: ['read'], kind: 'retried' })
    expect(recoveryOf(['read', 'grep', 'read'])).toEqual({ id: 'read-grep', tools: ['read', 'grep'], kind: 'retried' })
    expect(recoveryOf([])).toEqual({ id: CHANGED_ARGUMENTS_RECOVERY, tools: [], kind: 'retried' })
    expect(recoveryToolsOf('When edit fails with "x" (recovery: read-grep).')).toEqual(['read', 'grep'])
    expect(recoveryToolsOf(`When edit fails with "x" (recovery: ${CHANGED_ARGUMENTS_RECOVERY}).`)).toEqual([])
    expect(recoveryToolsOf('no recovery stated')).toEqual([])
  })
})

describe('failureLesson', () => {
  const signature = failureSignatureOf({ tool: 'edit', message: 'file has not been read', code: 'FS_NOT_OBSERVED' })

  it('states the recovery the retry proved and tags it for grouping', () => {
    const lesson = failureLesson({ tool: 'edit', signature, recovery: recoveryOf(['read']), sessionId: 's1' })
    expect(lesson.title).toBe('edit fails with FS_NOT_OBSERVED; read first')
    expect(lesson.facts).toEqual(['When edit fails with "code:FS_NOT_OBSERVED" (recovery: read), read the same target first, then retry.'])
    expect(lesson.concepts).toEqual([signature.tag, 'recover-read', 'edit', 'failure', 'retry'])
    expect(lesson.fingerprint).toHaveLength(64)
  })

  it('names an argument change and keeps one lesson per Session and signature', () => {
    const changed = failureLesson({ tool: 'edit', signature, recovery: recoveryOf([]), sessionId: 's1' })
    expect(changed.facts[0]).toContain('change the arguments before retrying')
    expect(changed.concepts).toContain(`recover-${CHANGED_ARGUMENTS_RECOVERY}`)
    const once = failureLesson({ tool: 'edit', signature, recovery: recoveryOf(['read']), sessionId: 's1' })
    const again = failureLesson({ tool: 'edit', signature, recovery: recoveryOf(['read']), sessionId: 's1' })
    const elsewhere = failureLesson({ tool: 'edit', signature, recovery: recoveryOf(['read']), sessionId: 's2' })
    expect(once.fingerprint).toBe(again.fingerprint)
    expect(once.fingerprint).not.toBe(elsewhere.fingerprint)
  })

  it('bounds a long signature in the title', () => {
    const long = failureLesson({
      tool: 'bash',
      signature: failureSignatureOf({ tool: 'bash', message: `report ${'y'.repeat(300)}` }),
      recovery: recoveryOf(['read']),
      sessionId: 's1',
    })
    expect(long.title.length).toBeLessThanOrEqual(80)
  })
})

describe('failureLessonsOf', () => {
  const signature = failureSignatureOf({ tool: 'edit', message: 'file has not been read', code: 'FS_NOT_OBSERVED' })
  const call = (tool: string, target: string, failed: boolean) => ({
    tool, target, failed, ...failed ? { signature } : {},
  })

  it('keeps one lesson per signature in a Session', () => {
    const lessons = failureLessonsOf([
      call('edit', 'a.ts', true),
      call('read', 'a.ts', false),
      call('edit', 'a.ts', false),
      call('edit', 'b.ts', true),
      call('read', 'b.ts', false),
      call('edit', 'b.ts', false),
    ], 's1', 5)
    expect(lessons).toHaveLength(1)
    expect(lessons[0]?.facts[0]).toContain('(recovery: read)')
  })

  it('skips a failure with no later success on the target, a lone success, and a capped Session', () => {
    expect(failureLessonsOf([call('edit', 'a.ts', true), call('read', 'b.ts', false)], 's1', 5)).toEqual([])
    expect(failureLessonsOf([call('read', 'a.ts', false)], 's1', 5)).toEqual([])
    expect(failureLessonsOf([
      call('edit', 'a.ts', true), call('read', 'a.ts', false), call('edit', 'a.ts', false),
    ], 's1', 0)).toEqual([])
  })

  it('reads the recovery from the tools that ran on the target between both calls', () => {
    const lessons = failureLessonsOf([
      call('edit', 'a.ts', true),
      call('read', 'other.ts', false),
      call('grep', 'a.ts', false),
      call('read', 'a.ts', false),
      call('edit', 'a.ts', false),
    ], 's1', 5)
    expect(lessons[0]?.facts[0]).toContain('(recovery: grep-read)')
  })

  it('records a switched recovery when another tool succeeded on the target and the failed tool never did', () => {
    const lessons = failureLessonsOf([
      call('edit', 'a.ts', true),
      call('read', 'a.ts', false),
      call('edit', 'b.ts', false),
    ], 's1', 5)
    expect(lessons).toHaveLength(1)
    expect(lessons[0]?.facts[0]).toContain('(recovery: switched:read)')
    expect(lessons[0]?.facts[0]).toContain('use read on the same target instead')
    expect(lessons[0]?.title).toBe('edit fails with FS_NOT_OBSERVED; read succeeded instead')
    expect(lessons[0]?.concepts).toContain('recover-switched:read')
  })

  it('prefers the same-tool retry over a switch when both happened', () => {
    const lessons = failureLessonsOf([
      call('edit', 'a.ts', true),
      call('read', 'a.ts', false),
      call('edit', 'a.ts', false),
    ], 's1', 5)
    expect(lessons).toHaveLength(1)
    expect(lessons[0]?.facts[0]).toContain('(recovery: read)')
    expect(lessons[0]?.facts[0]).not.toContain('switched')
  })
})

describe('recoveryToolsOf', () => {
  it('names the switched tool from a switched recovery id', () => {
    const lesson = failureLesson({
      tool: 'edit',
      signature: failureSignatureOf({ tool: 'edit', message: 'x' }),
      recovery: switchedRecoveryOf('Grep'),
      sessionId: 's1',
    })
    expect(recoveryToolsOf(lesson.facts[0] ?? '')).toEqual(['grep'])
  })

  it('keeps a tool name with namespace punctuation in a switched recovery', () => {
    const lesson = failureLesson({
      tool: 'fill',
      signature: failureSignatureOf({ tool: 'fill', message: 'y' }),
      recovery: switchedRecoveryOf('mcp__rea-chrome__evaluate_script'),
      sessionId: 's1',
    })
    expect(recoveryToolsOf(lesson.facts[0] ?? '')).toEqual(['mcp__rea-chrome__evaluate_script'])
  })
})

describe('groupFailureLessons', () => {
  const signature = failureSignatureOf({ tool: 'edit', message: 'unread', code: 'FS_NOT_OBSERVED' })
  const member = (sessionId: string, recovery: readonly string[], overrides: object = {}) => ({
    id: `episode-${sessionId}`,
    sessionId,
    concepts: [signature.tag, `recover-${recoveryOf(recovery).id}`],
    facts: [failureLesson({ tool: 'edit', signature, recovery: recoveryOf(recovery), sessionId }).facts[0] as string],
    createdAt: 1,
    ...overrides,
  })

  it('groups one signature stated by enough different Sessions', () => {
    const groups = groupFailureLessons([member('s1', ['read']), member('s2', ['read']), member('s3', ['read'])], 3)
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({
      key: signature.key,
      recovery: ['read'],
      sessions: 3,
      value: 'When edit fails with "code:FS_NOT_OBSERVED" (recovery: read), read the same target first, then retry.',
    })
  })

  it('repeats from one Session are not a group and neither is a disagreement about the fix', () => {
    expect(groupFailureLessons([member('s1', ['read']), member('s1', ['read'], { id: 'episode-s1-b' })], 2)).toEqual([])
    const split = groupFailureLessons([member('s1', ['read']), member('s2', ['grep']), member('s3', ['read'])], 3)
    expect(split).toEqual([])
  })

  it('keeps the newest statement and ignores an untagged episode', () => {
    const groups = groupFailureLessons([
      member('s1', ['read']),
      member('s2', ['read'], { createdAt: 9, facts: ['When edit fails with "code:FS_NOT_OBSERVED" (recovery: read), read it first.'] }),
      member('s3', ['read'], { concepts: ['retry'] }),
    ], 2)
    expect(groups[0]?.value).toBe('When edit fails with "code:FS_NOT_OBSERVED" (recovery: read), read it first.')
    expect(groups[0]?.sessions).toBe(2)
  })

  it('groups nothing below one Session', () => {
    expect(groupFailureLessons([member('s1', ['read'])], 0)).toEqual([])
  })

  it('ignores a Session without an identity and a member without a fact', () => {
    expect(groupFailureLessons([
      member('s1', ['read'], { sessionId: '' }),
      member('s1', ['read'], { sessionId: '' }),
    ], 1)).toEqual([])
    expect(groupFailureLessons([
      member('s1', ['read'], { facts: [] }),
      member('s2', ['read'], { facts: [] }),
    ], 1)).toEqual([])
  })
})

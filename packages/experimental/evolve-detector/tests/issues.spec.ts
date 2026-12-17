/** Issue identity, lifecycle, and rendering rules — pure over plain values. */
import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import {
  anomalyMessage, applyIssueEvent, issueSignatureOf, issueVisible, normalizeIssueDetail, renderFixPrompt, renderIssueLine,
  renderIssueNarrativeInput, renderIssuePromptLines, renderIssues, renderScan, renderSkillTotals, turnAnomalyOf,
} from '@tomato/evolve-detector'
import type { IssueEvent, IssueRow, SkillTurnOutcome, UnresolvedRow } from '@tomato/evolve-detector'

const HOUR = 3_600_000
const WINDOW = 14 * 24 * HOUR

function event(overrides: Partial<IssueEvent> = {}): IssueEvent {
  return {
    tool: 'figma_node_create',
    code: 'MALFORMED_RESPONSE',
    message: 'Tool call "x": Expected \'}\' after property value in JSON at position 4180',
    source: 'tool',
    sessionId: 'session-a',
    turn: 3,
    workspacePath: '/workspace/design',
    at: 1_000,
    anomaly: false,
    ...overrides,
  }
}

function row(overrides: Partial<IssueRow> = {}): IssueRow {
  return {
    signature: 'tool:figma_node_create:MALFORMED_RESPONSE:detail',
    source: 'tool',
    tool: 'figma_node_create',
    code: 'MALFORMED_RESPONSE',
    detail: 'detail',
    state: 'open',
    count: 1,
    sessions: ['session-a'],
    refs: ['session-a#1'],
    workspaces: ['/workspace/design'],
    lastMessage: 'boom',
    firstSeen: 1_000,
    lastSeen: 1_000,
    ...overrides,
  }
}

describe('normalizeIssueDetail', () => {
  it('keeps only the first line', () => {
    assert.equal(normalizeIssueDetail('first\nsecond'), 'first')
  })

  it('keeps an empty message empty', () => {
    assert.equal(normalizeIssueDetail(''), '')
  })

  it('parameterizes a missing font family', () => {
    assert.equal(
      normalizeIssueDetail('Font PingFang SC/Regular could not be loaded: The font "PingFang SC" is missing'),
      'Font <font> could not be loaded: The font <name> is missing',
    )
  })

  it('parameterizes one Figma style setter so the same fix groups together', () => {
    assert.equal(
      normalizeIssueDetail('in set_textStyleId: Cannot call with documentAccess: dynamic-page'),
      'in set_<setter>: Cannot call with documentAccess: dynamic-page',
    )
  })

  it('parameterizes quoted names, paths, and numbers', () => {
    assert.equal(
      normalizeIssueDetail('Component name "Navigation Bar" matches 2 components at /Users/me/a.ts'),
      'Component name <name> matches <n> components at <path>',
    )
  })

  it('bounds the result', () => {
    assert.equal(normalizeIssueDetail('x'.repeat(50), 10), 'x'.repeat(10))
  })
})

describe('issueSignatureOf', () => {
  it('keeps the tool name and the structured code', () => {
    assert.equal(
      issueSignatureOf(event()),
      'tool:figma_node_create:MALFORMED_RESPONSE:Tool call <name>: Expected <name> after property value in JSON at position <n>',
    )
  })

  it('falls back to the text marker when the failure carries no code', () => {
    assert.equal(issueSignatureOf(event({ code: '' })).split(':')[2], 'text')
  })

  it('scopes a turn anomaly under `turn` and ignores the tool field', () => {
    assert.equal(issueSignatureOf(event({ source: 'turn', tool: 'ignored', code: 'MAX_TOKENS' })).split(':')[1], 'turn')
  })
})

describe('applyIssueEvent', () => {
  it('starts a tracking row for one tool failure', () => {
    const next = applyIssueEvent(undefined, event(), 'sig', WINDOW)
    assert.equal(next.state, 'tracking')
    assert.equal(next.count, 1)
    assert.deepEqual(next.sessions, ['session-a'])
    assert.deepEqual(next.refs, ['session-a#3'])
    assert.deepEqual(next.workspaces, ['/workspace/design'])
    assert.equal(next.firstSeen, 1_000)
  })

  it('opens an anomaly on its first occurrence', () => {
    const next = applyIssueEvent(undefined, event({ source: 'turn', anomaly: true, code: 'MAX_TOKENS' }), 'sig', WINDOW)
    assert.equal(next.state, 'open')
  })

  it('opens a tracking row on its second failure in one Session', () => {
    const first = applyIssueEvent(undefined, event(), 'sig', WINDOW)
    const second = applyIssueEvent(first, event({ at: 2_000, turn: 4 }), 'sig', WINDOW)
    assert.equal(second.state, 'open')
    assert.equal(second.count, 2)
    assert.deepEqual(second.refs, ['session-a#3', 'session-a#4'])
  })

  it('opens a tracking row when a second Session hits the same signature', () => {
    const first = applyIssueEvent(undefined, event(), 'sig', WINDOW)
    const second = applyIssueEvent(first, event({ at: 2_000, sessionId: 'session-b', turn: 1 }), 'sig', WINDOW)
    assert.equal(second.state, 'open')
    assert.deepEqual(second.sessions, ['session-a', 'session-b'])
  })

  it('turns a fixed row into a regression', () => {
    const fixed = row({ state: 'fixed', count: 4 })
    const next = applyIssueEvent(fixed, event({ at: 2_000 }), 'sig', WINDOW)
    assert.equal(next.state, 'regression')
    assert.equal(next.count, 5)
  })

  it('keeps an ignored row ignored while the recurrence still counts', () => {
    const ignored = row({ state: 'ignored', count: 2 })
    const next = applyIssueEvent(ignored, event({ at: 2_000, turn: 4 }), 'sig', WINDOW)
    assert.equal(next.state, 'ignored')
    assert.equal(next.count, 3)
    assert.deepEqual(next.refs, ['session-a#1', 'session-a#4'])
    assert.equal(next.lastSeen, 2_000)
  })

  it('starts an ignored row over as tracking once the window has passed', () => {
    const stale = row({ state: 'ignored', lastSeen: 0, count: 9 })
    const next = applyIssueEvent(stale, event({ at: WINDOW + 1 }), 'sig', WINDOW)
    assert.equal(next.state, 'tracking')
    assert.equal(next.count, 1)
  })

  it('keeps an open row open', () => {
    const next = applyIssueEvent(row(), event({ at: 2_000 }), 'sig', WINDOW)
    assert.equal(next.state, 'open')
  })

  it('starts over after the window passes', () => {
    const stale = row({ lastSeen: 0, count: 9 })
    const next = applyIssueEvent(stale, event({ at: WINDOW + 1 }), 'sig', WINDOW)
    assert.equal(next.count, 1)
    assert.equal(next.state, 'tracking')
    assert.equal(next.firstSeen, WINDOW + 1)
  })

  it('keeps the newest references, sessions, and workspaces inside their bounds', () => {
    let next = applyIssueEvent(undefined, event(), 'sig', WINDOW, {
      maxSessions: 2, maxRefs: 2, maxWorkspaces: 2, maxMessageChars: 5, maxDetailChars: 5,
    })
    next = applyIssueEvent(next, event({ at: 2_000, turn: 4 }), 'sig', WINDOW, {
      maxSessions: 2, maxRefs: 2, maxWorkspaces: 2, maxMessageChars: 5, maxDetailChars: 5,
    })
    next = applyIssueEvent(next, event({ at: 3_000, turn: 5, sessionId: 'session-b', workspacePath: '/other' }), 'sig', WINDOW, {
      maxSessions: 2, maxRefs: 2, maxWorkspaces: 2, maxMessageChars: 5, maxDetailChars: 5,
    })
    next = applyIssueEvent(next, event({ at: 4_000, turn: 6, sessionId: 'session-c', workspacePath: '/third' }), 'sig', WINDOW, {
      maxSessions: 2, maxRefs: 2, maxWorkspaces: 2, maxMessageChars: 5, maxDetailChars: 5,
    })
    assert.deepEqual(next.sessions, ['session-b', 'session-c'])
    assert.deepEqual(next.refs, ['session-b#5', 'session-c#6'])
    assert.deepEqual(next.workspaces, ['/other', '/third'])
    assert.equal(next.lastMessage.length, 5)
  })

  it('does not append a repeated reference', () => {
    const first = applyIssueEvent(undefined, event(), 'sig', WINDOW)
    const again = applyIssueEvent(first, event({ at: 2_000 }), 'sig', WINDOW)
    assert.deepEqual(again.refs, ['session-a#3'])
  })
})

describe('turnAnomalyOf', () => {
  it('reports a structured turn error', () => {
    assert.deepEqual(turnAnomalyOf({ kind: 'error', error: { code: 'MALFORMED_RESPONSE', message: 'truncated' } }), {
      code: 'MALFORMED_RESPONSE', message: 'truncated',
    })
  })

  it('falls back to the kind text when the error carries no message', () => {
    assert.deepEqual(turnAnomalyOf({ kind: 'error' }), { code: '', message: 'turn ended: error' })
  })

  it('keeps an empty code when the error carries none', () => {
    assert.deepEqual(turnAnomalyOf({ kind: 'error', error: { message: 'boom' } }), { code: '', message: 'boom' })
  })

  it('reports max-tokens and orphaned turns', () => {
    assert.equal(turnAnomalyOf({ kind: 'max-tokens' })?.code, 'MAX_TOKENS')
    assert.equal(turnAnomalyOf({ kind: 'orphaned' })?.code, 'ORPHANED')
  })

  it('reports a hook cancellation with its reason', () => {
    assert.deepEqual(turnAnomalyOf({ kind: 'aborted', reason: { kind: 'hook', reason: 'guard timeout' } }), {
      code: 'ABORTED', message: 'guard timeout',
    })
  })

  it('falls back to the kind text for a hook cancellation without a reason', () => {
    assert.deepEqual(turnAnomalyOf({ kind: 'aborted', reason: { kind: 'hook' } }), { code: 'ABORTED', message: 'turn ended: aborted' })
  })

  it('ignores a person cancellation and a completed turn', () => {
    assert.equal(turnAnomalyOf({ kind: 'aborted', reason: { kind: 'user' } }), undefined)
    assert.equal(turnAnomalyOf({ kind: 'completed' }), undefined)
  })
})

describe('anomalyMessage', () => {
  it('prefers the provider message and otherwise names the kind', () => {
    assert.equal(anomalyMessage('error', { message: 'boom' }), 'boom')
    assert.equal(anomalyMessage('max-tokens', undefined), 'turn ended: max-tokens')
  })
})

describe('issue rendering', () => {
  it('marks only open and regression rows visible', () => {
    assert.equal(issueVisible('open'), true)
    assert.equal(issueVisible('regression'), true)
    assert.equal(issueVisible('fixed'), false)
    assert.equal(issueVisible('tracking'), false)
    assert.equal(issueVisible('ignored'), false)
  })

  it('renders a tool line with code, detail, and recurrence', () => {
    assert.equal(
      renderIssueLine(row({ count: 3, sessions: ['a', 'b'], lastMessage: 'boom' })),
      'figma_node_create · MALFORMED_RESPONSE · detail · 3 次 / 2 个会话',
    )
  })

  it('renders a turn line without a code', () => {
    assert.equal(
      renderIssueLine(row({ source: 'turn', tool: '', code: '', detail: 'ceiling' })),
      'turn · ceiling · 1 次 / 1 个会话',
    )
  })

  it('renders a turn line and marks a regression', () => {
    assert.equal(
      renderIssueLine(row({ source: 'turn', tool: '', code: 'MAX_TOKENS', state: 'regression', detail: 'ceiling' })),
      'turn · MAX_TOKENS · ceiling · 1 次 / 1 个会话 · 复发',
    )
  })

  it('lists visible rows newest first, filtered by workspace and bounded', () => {
    const rows = [
      row({ signature: 'a', lastSeen: 1, detail: 'oldest', workspaces: ['/w'] }),
      row({ signature: 'b', lastSeen: 3, detail: 'newest', workspaces: ['/w'] }),
      row({ signature: 'c', lastSeen: 2, detail: 'elsewhere', workspaces: ['/other'] }),
      row({ signature: 'd', lastSeen: 4, state: 'tracking', detail: 'hidden', workspaces: ['/w'] }),
      row({ signature: 'e', lastSeen: 5, state: 'ignored', detail: 'ignored too', workspaces: ['/w'] }),
    ]
    const text = renderIssues(rows, '/w', 5)
    assert.match(text, /待修复 issue（工作区 \/w）：/u)
    assert.ok(text.indexOf('newest') < text.indexOf('oldest'))
    assert.doesNotMatch(text, /elsewhere/u)
    assert.doesNotMatch(text, /hidden/u)
    assert.doesNotMatch(text, /ignored too/u)
    assert.equal(renderIssues(rows, '/w', 1).split('\n').length, 2)
    assert.equal(renderIssues(rows, '', 1).split('\n').length, 2)
    assert.match(renderIssues(rows, '', 1), /待修复 issue（全部工作区）：/u)
  })

  it('reports an empty list', () => {
    assert.equal(renderIssues([row({ state: 'tracking' })], '/w'), '暂无待修复 issue。')
    assert.equal(renderIssues([row({ state: 'ignored' })], '/w'), '暂无待修复 issue。')
  })
})

describe('runtime failures', () => {
  const event = (overrides: Partial<IssueEvent> = {}): IssueEvent => ({
    tool: '', code: 'RUN_FAILED', message: 'idle run failed', source: 'runtime',
    sessionId: 'session-a', turn: 3, anomaly: true, at: 0, workspacePath: '/w/tomatoHarness',
    ...overrides,
  })

  it('keeps its own signature space, apart from turn anomalies', () => {
    assert.equal(issueSignatureOf(event()), 'runtime:runtime:RUN_FAILED:idle run failed')
    assert.notEqual(
      issueSignatureOf(event({ source: 'turn' })),
      issueSignatureOf(event()),
    )
  })

  it('opens on one failure and reads as a plugin run', () => {
    const stored = applyIssueEvent(undefined, event(), issueSignatureOf(event()), WINDOW)
    assert.equal(stored.state, 'open')
    assert.match(renderIssueLine(stored), /^runtime · RUN_FAILED/u)
  })
})

describe('fix prompt', () => {
  it('describes a narrated tool issue and asks for a fix in its workspace', () => {
    const text = renderFixPrompt(row({
      signature: 'tool:read:FS_NOT_FOUND:cannot read <name>: not found',
      tool: 'read',
      code: 'FS_NOT_FOUND',
      detail: 'cannot read <name>: not found',
      count: 2,
      refs: ['session-a#11', 'session-b#2'],
      workspaces: ['/w/client-monorepo'],
      lastMessage: 'cannot read "x": not found',
      title: '读取打进 app.asar 的路径',
      suspectedCause: '该路径在 asar 包内，不是普通目录',
      suggestedFix: '命中 .asar 时改读 unpacked 目录',
    }))
    assert.equal(text, [
      '这是一条由系统自动整理的待修复 issue，请在它所属的工作区内定位根因并修复。',
      '',
      '签名：tool:read:FS_NOT_FOUND:cannot read <name>: not found',
      '来源工具：read',
      '错误码：FS_NOT_FOUND',
      '归一化详情：cannot read <name>: not found',
      '最近一次错误消息：cannot read "x": not found',
      '出现次数与会话数：2 次 / 1 个会话',
      '记录引用：session-a#11, session-b#2',
      '标题：读取打进 app.asar 的路径',
      '疑似原因：该路径在 asar 包内，不是普通目录',
      '建议修复：命中 .asar 时改读 unpacked 目录',
      '',
      '请在该 issue 所属的工作区（/w/client-monorepo）定位根因并修复；修复后简述改动内容与验证方式。若以上信息不足以定位问题，请先说明还缺少哪些信息。',
    ].join('\n'))
  })

  it('names the attributed repository instead of the observed workspace', () => {
    const text = renderFixPrompt(
      row({ source: 'runtime', tool: '', code: 'RUN_FAILED', detail: 'idle run failed', refs: [], workspaces: ['/w/client-monorepo'] }),
      '/w/tomatoHarness',
    )
    assert.match(text, /来源工具：插件运行期/u)
    assert.match(text, /工作区（\/w\/tomatoHarness）/u)
  })

  it('describes a turn anomaly without a narrative, code, or workspace', () => {
    const text = renderFixPrompt(row({ source: 'turn', tool: '', code: '', detail: 'ceiling', refs: [], workspaces: [] }))
    assert.match(text, /来源工具：轮次中断/u)
    assert.match(text, /错误码：-/u)
    assert.match(text, /记录引用：\n/u)
    assert.match(text, /工作区（未知）/u)
    assert.doesNotMatch(text, /标题：|疑似原因：|建议修复：/u)
  })
})

describe('scan and skill rendering', () => {
  const unresolved = (overrides: Partial<UnresolvedRow> = {}): UnresolvedRow => ({
    sessionId: 'session-a', workspacePath: '/w', signature: 'code:X', tool: 'read', targets: ['/w/a'], count: 2,
    lastMessage: 'first', recordedAt: 1, ...overrides,
  })

  it('merges rows of one signature across Sessions, sorts by failures, and names the workspace', () => {
    const text = renderScan([
      unresolved(),
      unresolved({ sessionId: 'session-b', count: 3, lastMessage: 'newest', recordedAt: 2 }),
      unresolved({ signature: 'code:Y', tool: 'fill', count: 9, lastMessage: 'biggest' }),
    ], '/w')
    assert.equal(text, [
      '工作区 /w 的重复失败（会话数 · 失败次数）：',
      '- fill · code:Y · 1 个会话 · 9 次失败',
      '  最近：biggest',
      '- read · code:X · 2 个会话 · 5 次失败',
      '  最近：newest',
    ].join('\n'))
    assert.match(renderScan([unresolved()], ''), /^全部工作区的重复失败（会话数 · 失败次数）：/u)
  })

  it('sums skill outcomes per skill, busiest first', () => {
    const outcome = (skill: string, toolCalls: number, failures: number, aborted: boolean): SkillTurnOutcome =>
      ({ skill, sessionId: 's', turn: 1, toolCalls, failures, aborted })
    assert.equal(renderSkillTotals([
      outcome('beta', 2, 1, false),
      outcome('alpha', 5, 0, true),
      outcome('alpha', 1, 1, false),
    ]), [
      'skill 效果总计（加载次数 · 工具调用数 · 失败次数 · 中断轮次数）：',
      '- alpha: 2 · 6 · 1 · 1',
      '- beta: 1 · 2 · 1 · 0',
    ].join('\n'))
    assert.equal(renderSkillTotals([]), '暂无 skill 加载记录。')
  })
})

describe('issue narrative input', () => {
  it('renders the visible rows a model request carries', () => {
    const text = renderIssueNarrativeInput([
      row({ signature: 's1', count: 3 }),
      row({ signature: 's2', state: 'tracking' }),
    ], 5)
    assert.match(text, /signature: s1/u)
    assert.match(text, /occurrences: 3 in 1 session\(s\)/u)
    assert.doesNotMatch(text, /s2/u)
  })

  it('renders a turn row and an absent code', () => {
    const text = renderIssueNarrativeInput([row({ source: 'turn', tool: '', code: '' })], 5)
    assert.match(text, /source: turn · tool: turn · code: -/u)
  })

  it('renders nothing when no row is visible and bounds the batch', () => {
    assert.equal(renderIssueNarrativeInput([row({ state: 'fixed' })], 5), '')
    const text = renderIssueNarrativeInput([
      row({ signature: 'a', count: 1 }),
      row({ signature: 'b', count: 5 }),
    ], 1)
    assert.match(text, /signature: b/u)
    assert.doesNotMatch(text, /signature: a/u)
  })
})

describe('issue prompt lines', () => {
  it('tags each line with the workspace directory name and the suggested fix', () => {
    const text = renderIssuePromptLines([
      row({ detail: 'boom', count: 2, workspaces: ['/w/design'], suggestedFix: 'back off' }),
    ], 10)
    assert.equal(text, '- [design] figma_node_create · MALFORMED_RESPONSE · boom · 2 次 / 1 个会话 → back off')
  })

  it('falls back when a row names no workspace and renders without a fix', () => {
    const text = renderIssuePromptLines([row({ detail: 'quiet', workspaces: [], suggestedFix: undefined })], 10)
    assert.equal(text, '- [-] figma_node_create · MALFORMED_RESPONSE · quiet · 1 次 / 1 个会话')
  })

  it('handles a workspace path with a trailing separator and renders nothing when empty', () => {
    assert.match(renderIssuePromptLines([row({ workspaces: ['/w/design/'] })], 10), /\[design\]/u)
    assert.equal(renderIssuePromptLines([row({ state: 'tracking' })], 10), '')
  })

  it('labels a bare directory name and an empty path', () => {
    assert.match(renderIssuePromptLines([row({ workspaces: ['design'] })], 10), /\[design\]/u)
    assert.match(renderIssuePromptLines([row({ workspaces: ['///'] })], 10), /\[-\]/u)
  })

  it('bounds the number of lines', () => {
    const text = renderIssuePromptLines([row({ signature: 'a', detail: 'first' }), row({ signature: 'b', detail: 'second', count: 9 })], 1)
    assert.equal(text.split('\n').length, 1)
    assert.match(text, /second/u)
  })
})

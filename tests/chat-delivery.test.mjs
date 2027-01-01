import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'
import { transformSync } from 'esbuild'
import * as vue from 'vue'

function compile(name) {
  const source = readFileSync(new URL('../src/lib/' + name + '.ts', import.meta.url), 'utf8')
  return transformSync(source, { loader: 'ts', format: 'cjs' }).code
}
const outbox = compile('chatOutbox')
const chat = compile('useChat')
const message = (id, body, senderId = 'me') => ({ id, senderId, body, type: 'text', createdAt: Date.now() })
const gatewayError = () => Object.assign(new Error('Bad Gateway'), { status: 502 })

async function fixture(
  t,
  kind,
  history,
  { unread = 0, legacy = false, onCheck, onRead, firstUnreadId } = {},
) {
  const targetId = kind === 'direct' ? 'peer' : 'coffee'
  const members = ['me', 'peer'].map((id) => ({ id, active: true }))
  const state = vue.reactive({
    me: members[0],
    members,
    blockedIds: [],
    unavailableDirectIds: [],
    entries: [{ kind: 'event', id: 'coffee', authorId: 'me', attendees: ['peer'] }],
    chats: [{ kind, targetId, unread, joinVersion: 1, memberCount: 2, lastId: history.at(-1).id }],
  })
  const sends = []
  const reads = []
  let draft = ''
  const store = {
    chatDraft: () => draft,
    saveChatDraft: t.mock.fn((_, value) => {
      draft = value
    }),
    state,
    phase: vue.ref('ready'),
    isShared: vue.ref(true),
    chatSession: () => 1,
    trackPendingDirect: t.mock.fn(),
    member: (id) => members.find((m) => m.id === id),
    refresh: async () => true,
    toast: t.mock.fn(),
    async chatRequest(input) {
      if (input.op === 'send' || input.op === 'sendContext') {
        const { promise, resolve, reject } = Promise.withResolvers()
        sends.push({ input, resolve, reject })
        return promise
      }
      if (input.op === 'read') {
        reads.push(input.through)
        if (onRead) return onRead(input)
        return {}
      }
      assert.equal(input.op, 'list')
      const matches = input.pendingIds?.length && onCheck ? await onCheck(input) : undefined
      const rows = history.filter((row) => row.id > (input.after ?? 0) && row.id < (input.before ?? Infinity))
      return {
        ...(input.context && { firstUnreadId }),
        messages: input.after ? rows.slice(0, 30) : rows.slice(-30),
        hasMore: rows.length > 30,
        lastId: history.at(-1).id,
        since: 0,
        joinVersion: 1,
        memberIds: ['me', 'peer'],
        ...(!legacy && input.pendingIds && { matchedIds: Array.isArray(matches) ? matches : [] }),
      }
    },
  }
  const hooks = {}
  const modules = {
    vue: { ...vue, onUnmounted: vue.onScopeDispose },
    './store': store,
    '@dcloudio/uni-app': {
      onLoad: (fn) => (hooks.load = fn),
      onShow: (fn) => (hooks.show = fn),
      onHide: (fn) => (hooks.hide = fn),
    },
  }
  function load(code) {
    const module = {}
    runInNewContext(code, {
      module,
      require: (name) => modules[name],
      uni: { setNavigationBarTitle() {} },
      document: { hidden: false },
      setTimeout,
      clearTimeout,
      clearInterval,
    })
    return module.exports
  }
  const scope = vue.effectScope()
  t.after(() => scope.stop())
  const room = scope.run(() => {
    modules['./chatOutbox'] = load(outbox)
    return load(chat).useChat()
  })
  hooks.load({ kind, id: targetId })
  async function show() {
    hooks.show()
    await tick()
    assert.equal(room.error.value, '')
    assert.ok(room.initialized.value)
  }
  await show()
  return {
    room,
    reads,
    sends,
    show,
    hide: hooks.hide,
    summary: state.chats[0],
    state,
    saveDraft: store.saveChatDraft,
  }
}

const olderUnreadPage = () => [
  message(1, '较早的消息', 'peer'),
  ...Array.from({ length: 30 }, (_, i) => message(i + 2, '回复')),
]

const sticker = '[表情·营宝儿·搞定啦]'
function submit(room, body) {
  if (body === sticker) assert.ok(room.send(body))
  else {
    room.draft.value = body
    assert.ok(room.send())
  }
  return room.messages.value.at(-1).id
}

for (const kind of ['direct', 'event']) {
  for (const [order, body, { pushFirst, away, extra, modern } = {}] of [
    ['文字推送先到', '收到', { pushFirst: true }],
    ['文字回执先到', '收到'],
    ['表情推送先到', sticker, { pushFirst: true }],
    ['表情回执先到', sticker],
    ['离页后成功再跨页加载', '收到', { away: true }],
    ['连续两次确认', sticker, { extra: true }],
    ['现代接口按编号确认', '收到', { modern: true }],
  ]) {
    test(kind + ' ' + order + '，移除后发成功的同文消息不阻止先发失败项重试', async (t) => {
      const history = [message(1, '原有消息')]
      const { room, sends, summary, hide, show } = await fixture(t, kind, history, { legacy: !modern })
      async function confirm(send, push = false) {
        const id = history.length + 1
        assert.equal(send.input.body, body)
        const sent = message(id, body)
        if (modern) sent.clientId = send.input.clientId
        history.push(sent)
        if (push) await room.reload()
        send.resolve(modern ? { id, message: sent } : { id })
        await tick()
      }
      const first = submit(room, body)
      submit(room, body)
      sends[0].reject(gatewayError())
      await tick()
      assert.notEqual(sends[0].input.clientId, sends[1].input.clientId)
      if (away) {
        hide()
        await tick()
      }
      await confirm(sends[1], pushFirst)
      if (extra) {
        submit(room, body)
        await confirm(sends[2], true)
      }
      if (away) {
        for (let id = 3; id <= 32; id++) history.push(message(id, '其他消息', 'peer'))
        await show()
        assert.ok(room.hasMore.value)
        await room.loadOlder()
      }
      summary.removedIds = [2]
      await tick()
      const count = extra ? 3 : 2
      assert.equal(sends.length, count)
      assert.ok(room.messages.value.some((row) => row.id === 2 && row.removed))
      assert.ok(
        [...room.messages.value, ...room.pendingChecks.value].some((row) => row.id === first && !row.removed),
        '第一条失败消息仍应提供手动重试入口',
      )
      assert.ok(room.retrySend(first), '移除已确认的同文消息不能阻止重试第一条')
      assert.equal(sends.length, count + 1)
      assert.deepEqual(sends.at(-1).input, sends[0].input)
      await confirm(sends.at(-1))
      assert.deepEqual(
        Array.from(room.messages.value, (row) => row.id),
        history.map((row) => row.id),
      )
      assert.equal(room.messages.value.filter((row) => row.body === body).length, count - 1)
      assert.equal(room.pendingChecks.value.length, 0)
    })
  }

  test(kind + ' 旧接口首条已写入但回执丢失，后发同文未写入时不抢占历史记录', async (t) => {
    const history = [message(1, '原有消息')]
    const { room, sends, summary } = await fixture(t, kind, history, { legacy: true })
    const first = submit(room, '你好')
    const second = submit(room, '你好')
    history.push(message(2, '你好'))
    sends[0].reject(gatewayError())
    await tick()
    sends[1].reject(gatewayError())
    await tick()
    summary.removedIds = [2]
    await tick()
    assert.equal(room.retrySend(first), false)
    assert.ok(room.retrySend(second))
    assert.equal(sends.length, 3)
    assert.deepEqual(sends[2].input, sends[1].input)
    history.push(message(3, '你好'))
    sends[2].resolve({ id: 3 })
    await tick()
    assert.deepEqual(
      Array.from(room.messages.value, (row) => row.id),
      [1, 2, 3],
    )
    assert.ok(room.messages.value[1].removed)
    assert.equal(room.pendingChecks.value[0].id, first)
  })

  test(kind + ' 旧接口限流后手动重试超时，重进不认领同文成功项', async (t) => {
    const history = [message(1, '原有消息')]
    const { room, sends, summary, hide, show } = await fixture(t, kind, history, { legacy: true })
    const id = submit(room, '收到')
    sends[0].reject(Object.assign(new Error('限流'), { status: 429 }))
    await tick()
    submit(room, '收到')
    history.push(message(2, '收到'))
    sends[1].resolve({ id: 2 })
    await tick()
    assert.ok(room.retrySend(id))
    sends[2].reject(gatewayError())
    await tick()
    hide()
    await tick()
    await show()
    summary.removedIds = [2]
    await tick()
    assert.ok(room.retrySend(id))
    assert.equal(sends.length, 4)
    assert.deepEqual(sends[3].input, sends[0].input)
    history.push(message(3, '收到'))
    sends[3].resolve({ id: 3 })
    await tick()
    assert.deepEqual(
      Array.from(room.messages.value, (row) => row.id),
      [1, 2, 3],
    )
    assert.equal(room.messages.value[1].removed, true)
    assert.equal(room.pendingChecks.value.length, 0)
  })

  for (const removed of [0, 1]) {
    test(kind + ' 旧接口同文两次丢回执，移除第' + (removed + 1) + '条后仅另一条可按原编号重试', async (t) => {
      const history = [message(1, '原有消息')]
      const { room, sends, summary } = await fixture(t, kind, history, { legacy: true })
      const ids = [submit(room, sticker), submit(room, sticker)]
      for (let i = 0; i < ids.length; i++) {
        history.push(message(i + 2, sticker))
        sends[i].reject(gatewayError())
        await tick()
      }
      const unresolved = () =>
        [...room.messages.value, ...room.pendingChecks.value].filter((row) => ids.includes(row.id))
      const unresolvedIds = () => new Set(unresolved().map((row) => row.id))
      assert.deepEqual(unresolvedIds(), new Set(ids))
      summary.removedIds = [2 + removed]
      await tick()
      assert.equal(sends.length, 2)
      assert.deepEqual(unresolvedIds(), new Set(ids))
      assert.equal(room.retrySend(ids[removed]), false)
      assert.ok(room.retrySend(ids[1 - removed]))
      assert.equal(sends.length, 3)
      assert.deepEqual(sends[2].input, sends[1 - removed].input)
      sends[2].resolve({ id: 3 - removed })
      await tick()
      assert.deepEqual(
        unresolved().map((row) => row.id),
        [ids[removed]],
      )
      assert.deepEqual(
        Array.from(room.messages.value, (row) => row.id).filter((id) => id > 0),
        [1, 2, 3],
      )
    })
  }

  for (const status of [408, 200]) {
    test(kind + ' 旧接口回执异常 ' + status + '，疑似匹配被移除后不恢复原文', async (t) => {
      const history = [message(1, '原有消息')]
      const onCheck = t.mock.fn()
      const { room, sends, summary } = await fixture(t, kind, history, { legacy: true, onCheck })
      room.draft.value = '被移除的内容'
      assert.ok(room.send())
      history.push(message(2, '被移除的内容'))
      await room.reload()
      const before = onCheck.mock.callCount()
      sends[0].reject(Object.assign(new Error('无有效回执'), { status }))
      await tick()
      assert.ok(onCheck.mock.callCount() > before)
      assert.equal(room.messages.value.length, 2)
      assert.equal(room.pendingChecks.value.length, 1)
      summary.removedIds = [2]
      await tick()
      assert.ok(room.messages.value.every((row) => row.body !== '被移除的内容'))
      const check = room.pendingChecks.value[0]
      assert.equal(check.body, '该消息已移除')
      assert.equal(room.retrySend(check.id), false)
      room.dismissCheck(check.id)
      assert.equal(room.pendingChecks.value.length, 0)
      assert.equal(sends.length, 1)
    })
  }

  test(kind + ' 旧接口离页期间跨页的回显，翻页后仍只显示服务器记录', async (t) => {
    const history = [message(1, '原有消息')]
    const { room, sends, summary, hide, show } = await fixture(t, kind, history, { legacy: true })
    room.draft.value = '刚才发出的内容'
    assert.ok(room.send())
    hide()
    await tick()
    history.push(message(2, '刚才发出的内容'))
    for (let id = 3; id <= 32; id++) history.push(message(id, '其他消息', 'peer'))
    sends[0].reject(gatewayError())
    await tick()
    await show()
    assert.equal(room.pendingChecks.value.length, 1)
    await room.loadOlder()
    assert.equal(room.messages.value.length, 32)
    assert.equal(room.pendingChecks.value.length, 1)
    summary.removedIds = [2]
    await tick()
    assert.equal(room.pendingChecks.value[0].body, '该消息已移除')
    assert.equal(room.messages.value[1].removed, true)
    assert.equal(sends.length, 1)
  })

  test(kind + ' 旧接口发送已落库但回执丢失，列表补回唯一一条服务端消息', async (t) => {
    const history = [message(1, '已有历史')]
    const { room, sends } = await fixture(t, kind, history, { legacy: true })
    const body = kind === 'event' ? '[表情·营宝儿·搞定啦]' : '确认参加'
    room.draft.value = '确认参加'
    assert.ok(room.send(kind === 'event' ? body : undefined))
    assert.equal(sends[0].input.body, body)
    history.push(message(2, body))
    sends[0].reject(gatewayError())
    await tick()
    assert.deepEqual(Array.from(room.messages.value, vue.toRaw), history)
    assert.equal(sends.length, 1)
    assert.equal(room.pendingChecks.value.length, 1)
    assert.ok(room.retrySend(room.pendingChecks.value[0].id))
    assert.equal(sends.length, 2)
    assert.ok(sends[0].input.clientId)
    assert.deepEqual(sends[1].input, sends[0].input)
    // The old server acknowledges the original write by ID alone, without echo.
    sends[1].resolve({ id: 2 })
    await tick()
    assert.equal(room.pendingChecks.value.length, 0)
    assert.deepEqual(Array.from(room.messages.value, vue.toRaw), history)
  })

  for (const success of [true, false]) {
    const result = success ? '成功' : '丢失后手动忽略'
    test(kind + ' 旧接口推送先到，回执' + result + '，全程只显示一份正文', async (t) => {
      const history = [message(1, '已有历史')]
      const { room, sends } = await fixture(t, kind, history, { legacy: true })
      room.draft.value = '先到的推送'
      assert.ok(room.send())
      const id = room.messages.value.at(-1).id
      history.push(message(2, '先到的推送'))
      await room.reload()
      assert.deepEqual(Array.from(room.messages.value, vue.toRaw), history)
      assert.equal(room.retrySend(id), false)
      if (success) sends[0].resolve({ id: 2 })
      else sends[0].reject(gatewayError())
      await tick()
      assert.deepEqual(Array.from(room.messages.value, vue.toRaw), history)
      if (!success) {
        assert.deepEqual(
          Array.from(room.pendingChecks.value, (row) => row.id),
          [id],
        )
        room.dismissCheck(id)
        assert.equal(room.retrySend(id), false)
      }
      assert.equal(room.pendingChecks.value.length, 0)
      assert.deepEqual(Array.from(room.messages.value, vue.toRaw), history)
      assert.equal(sends.length, 1)
    })
  }

  test(kind + ' 旧接口他人的匿名移除占位不能核销失败项', async (t) => {
    const history = [message(1, '已有历史')]
    const { room, sends } = await fixture(t, kind, history, { legacy: true })
    room.draft.value = '未送达'
    assert.ok(room.send())
    history.push({ ...message(2, '该消息已移除', ''), removed: true })
    sends[0].reject(gatewayError())
    await tick()
    assert.ok(room.messages.value.some((row) => row.id === 2 && row.removed))
    const failed = room.messages.value.find((row) => row.clientId === sends[0].input.clientId)
    assert.equal(failed?.delivery, 'failed')
    assert.equal(room.pendingChecks.value.length, 0)
    assert.equal(sends.length, 1)
  })

  test(kind + ' 回执补查期间不能重试，查无匹配后可按原编号重试', async (t) => {
    const gate = Promise.withResolvers()
    const onCheck = t.mock.fn(() => gate.promise)
    const { room, sends } = await fixture(t, kind, [message(1, '已有历史')], { onCheck })
    room.draft.value = '等待补查'
    assert.ok(room.send())
    const id = room.messages.value.at(-1).id
    sends[0].reject(gatewayError())
    await tick()
    assert.equal(onCheck.mock.callCount(), 1)
    assert.equal(room.retrySend(id), false)
    assert.equal(sends.length, 1)
    gate.resolve()
    await tick()
    assert.ok(room.retrySend(id))
    assert.equal(sends.length, 2)
    assert.deepEqual(sends[1].input, sends[0].input)
    sends[1].resolve({ id: 2, message: message(2, '等待补查') })
    await tick()
    assert.equal(room.messages.value.at(-1).id, 2)
  })

  for (const legacy of [true, false]) {
    const scenario = legacy ? '旧接口不误认原有同文和他人消息' : 'matchedIds 为空时不按同文核销'
    test(kind + ' ' + scenario, async (t) => {
      const history = [message(1, '收到')]
      const { room, sends, hide, show } = await fixture(t, kind, history, { legacy })
      room.draft.value = '收到'
      assert.ok(room.send())
      history.push(message(2, '收到', legacy ? 'peer' : 'me'))
      sends[0].reject(gatewayError())
      await tick()
      hide()
      await tick()
      await show()
      const rows = room.messages.value
      assert.deepEqual(
        Array.from(rows, (row) => row.id).filter((id) => id > 0),
        [1, 2],
      )
      assert.equal(rows.length, 3)
      assert.equal(rows.find((row) => row.clientId === sends[0].input.clientId)?.delivery, 'failed')
      assert.equal(sends.length, 1)
    })
  }

  for (const unread of [1, 0]) {
    test(kind + ' 最新 30 条均为本人，较早未读数为 ' + unread + ' 时按可见末条确认', async (t) => {
      const { room, reads } = await fixture(t, kind, olderUnreadPage(), { unread })
      assert.equal(room.messages.value.length, 30)
      assert.ok(room.hasMore.value)
      assert.deepEqual(reads, [])
      room.markVisible()
      room.markVisible()
      await tick()
      room.markVisible()
      await tick()
      assert.deepEqual(reads, unread ? [31] : [])
    })
  }

  test(kind + ' 未读摘要迟到，再次触底时确认较早未读', async (t) => {
    const { room, reads, summary } = await fixture(t, kind, olderUnreadPage())
    room.markVisible()
    await tick()
    assert.deepEqual(reads, [])
    summary.unread = 1
    await tick()
    room.markVisible()
    await tick()
    assert.deepEqual(reads, [31])
  })

  test(kind + ' 离页后排队消息失败，重进时位于历史底部，手动重试复用编号', async (t) => {
    const history = [message(1, '已有历史', 'peer')]
    const { room, sends, hide, show } = await fixture(t, kind, history)
    for (const body of ['队首', '排队']) {
      room.draft.value = body
      assert.ok(room.send())
    }
    assert.equal(sends.length, 1)
    hide()
    await tick()
    history.push(message(2, '队首'))
    sends[0].resolve({ id: 2, message: history[1] })
    await tick()
    sends[1].reject(gatewayError())
    await tick()
    await show()
    const rows = room.messages.value
    assert.deepEqual(
      Array.from(rows, (row) => row.body),
      ['已有历史', '队首', '排队'],
    )
    assert.equal(rows.at(-1).delivery, 'failed')
    assert.equal(sends.length, 2)
    assert.ok(room.retrySend(rows.at(-1).id))
    assert.equal(sends.length, 3)
    assert.ok(sends[1].input.clientId)
    assert.deepEqual(sends[2].input, sends[1].input)
    sends[2].resolve({ id: 3, message: message(3, '排队') })
    await tick()
    assert.deepEqual(
      Array.from(room.messages.value, (row) => row.id),
      [1, 2, 3],
    )
  })
}

test('打开时保留未读分隔，已读回执不移动它，隐藏后清空上下文但恢复纯文本草稿', async (t) => {
  const history = [message(1, '集合地点', 'peer'), message(2, '南门', 'peer')]
  const { room, summary, hide, show } = await fixture(t, 'event', history, { unread: 2 })
  hide()
  summary.firstUnreadId = 1
  await show()
  assert.equal(room.firstUnreadId.value, 1)
  room.markVisible()
  summary.firstUnreadId = undefined
  summary.unread = 0
  await tick()
  assert.equal(room.firstUnreadId.value, 1)
  room.draft.value = '还在路上'
  room.reply.value = room.messages.value[0]
  room.mentionId.value = 'peer'
  hide()
  await tick()
  await show()
  assert.equal(room.reply.value, undefined)
  assert.equal(room.mentionId.value, '')
  assert.equal(room.firstUnreadId.value, 0)
  assert.equal(room.draft.value, '还在路上')
})

test('消息引用和单人提醒绑定同一发送意图，断网重试仍用同一编号且不上传原文', async (t) => {
  const first = message(1, '只在服务器补全的原文', 'peer')
  const { room, sends } = await fixture(t, 'event', [first])
  room.reply.value = first
  room.mentionId.value = 'peer'
  const id = submit(room, '好的')
  assert.equal(room.reply.value, undefined)
  assert.equal(room.mentionId.value, '')
  assert.equal(room.messages.value.at(-1).reply.body, first.body)
  assert.equal(sends[0].input.op, 'sendContext')
  assert.equal(sends[0].input.replyTo, first.id)
  assert.equal(sends[0].input.mentionId, 'peer')
  assert.equal(JSON.stringify(sends[0].input).includes(first.body), false)
  sends[0].reject(gatewayError())
  await tick()
  assert.ok(room.retrySend(id))
  assert.equal(room.retrySend(id), false)
  await tick()
  assert.deepEqual(sends[1].input, sends[0].input)
  sends[1].resolve({ id: 2, message: { ...message(2, '好的'), reply: first, mentionId: 'peer' } })
  await tick()
  assert.equal(room.messages.value.length, 2)
  assert.equal(room.messages.value[1].reply.id, 1)
})

test('原消息移除后，历史、输入栏、待发送气泡及迟到的回执均不保留引用原文', async (t) => {
  const first = message(1, '不再可见', 'peer')
  const history = [first, { ...message(2, '一条引用'), reply: first }]
  const { room, summary, sends } = await fixture(t, 'direct', history)
  room.reply.value = first
  submit(room, '再确认一下')
  room.reply.value = first
  summary.removedIds = [1]
  await tick()
  assert.equal(room.reply.value, undefined)
  assert.equal(JSON.stringify(room.messages.value).includes(first.body), false)
  sends[0].resolve({ id: 3, message: { ...message(3, '再确认一下'), reply: first } })
  await tick()
  assert.equal(room.messages.value.length, 3)
  assert.equal(JSON.stringify(room.messages.value).includes(first.body), false)
  assert.ok(room.mayRead.value)
})

test('引用或提醒失效后只允许重新编辑，不重试空引用和覆盖草稿，仍可继续聊天', async (t) => {
  const { room, sends } = await fixture(t, 'event', [message(1, '问题', 'peer')])
  room.mentionId.value = 'peer'
  const id = submit(room, '答案')
  sends[0].reject(Object.assign(new Error('无法提醒该成员'), { status: 422 }))
  await tick()
  assert.equal(room.messages.value.at(-1).invalidContext, true)
  room.draft.value = '另一条'
  assert.equal(room.retrySend(id), false)
  assert.equal(room.draft.value, '另一条')
  room.draft.value = ''
  assert.ok(room.retrySend(id))
  assert.equal(sends.length, 1)
  assert.equal(room.messages.value.length, 1)
  assert.equal(room.draft.value, '答案')
  assert.ok(room.send())
  assert.notEqual(sends[1].input.clientId, sends[0].input.clientId)
  assert.equal(sends[1].input.mentionId, undefined)
  sends[1].resolve({ id: 2, message: message(2, '答案') })
  await tick()
})

test('上一页先收到移除标记，摘要延迟时也立即清除所有现存的引用', async (t) => {
  const first = message(1, '原文必须消失', 'peer')
  const history = [first, ...Array.from({ length: 29 }, (_, i) => message(i + 2, '普通文字'))]
  history.push({ ...message(31, '最新回复'), reply: first })
  const { room, summary } = await fixture(t, 'event', history)
  assert.ok(room.hasMore.value)
  assert.ok(room.messages.value.at(-1).reply)
  room.reply.value = room.messages.value.at(-1)
  history[0] = { ...message(1, '该消息已移除', ''), removed: true }
  await room.loadOlder()
  await tick()
  assert.equal(summary.removedIds, undefined)
  assert.ok(room.messages.value[0].removed)
  assert.equal(room.messages.value.at(-1).reply, undefined)
  assert.equal(room.reply.value.body, '最新回复')
  assert.equal(room.reply.value.reply, undefined)
  assert.equal(JSON.stringify(room.messages.value).includes(first.body), false)
})

test('历史页比摘要先返回，使用同一事务的未读起点，旧成员期已读冲突立即失权', async (t) => {
  const { room, reads } = await fixture(t, 'event', [message(1, '上一期内容', 'peer')], {
    firstUnreadId: 1,
    onRead: ({ joinVersion }) => {
      assert.equal(joinVersion, 1)
      throw Object.assign(new Error('入群状态已更新'), { status: 409 })
    },
  })
  assert.equal(room.firstUnreadId.value, 1)
  room.draft.value = '活动草稿'
  room.markVisible()
  await tick()
  assert.deepEqual(reads, [1])
  assert.match(room.denied.value, /入群状态/)
  assert.equal(room.messages.value.length, 0)
  assert.equal(room.draft.value, '')
  assert.equal(room.send('不能再发'), false)
})

test('重进会话后清空草稿，无需离开即可解除更新保护', async (t) => {
  const { room, hide, show, saveDraft } = await fixture(t, 'direct', [message(1, '你好', 'peer')])
  room.draft.value = '留到下次'
  hide()
  await show()
  assert.equal(room.draft.value, '留到下次')
  room.draft.value = ''
  await tick()
  assert.equal(saveDraft.mock.calls.at(-1).arguments[1], '')
})

test('连续输入不逐字刷新后台会话预览，离开时只保存最终文本，发出后清空', async (t) => {
  const { room, hide, show, saveDraft, sends } = await fixture(t, 'direct', [message(1, '你好', 'peer')])
  for (let i = 0; i < 500; i++) room.draft.value += '字'
  await tick()
  assert.equal(saveDraft.mock.callCount(), 0)
  hide()
  assert.equal(saveDraft.mock.callCount(), 1)
  assert.equal(saveDraft.mock.calls[0].arguments[1].length, 500)
  await show()
  assert.equal(room.draft.value.length, 500)
  assert.ok(room.send())
  assert.equal(saveDraft.mock.calls.at(-1).arguments[1], '')
  sends[0].resolve({ id: 2, message: message(2, '字'.repeat(500)) })
  await tick()
})

test('发送回执先追加本行，增量页返回相同编号的移除标记时仍应打码', async (t) => {
  const held = Promise.withResolvers()
  const history = [message(1, '早安', 'peer')]
  const { room, sends, summary } = await fixture(t, 'event', history, { onCheck: () => held.promise })
  submit(room, '不可保留的文字')
  const loading = room.reload()
  sends[0].resolve({ id: 2, message: message(2, '不可保留的文字') })
  await tick()
  room.reply.value = room.messages.value.at(-1)
  assert.equal(room.reply.value.id, 2)
  history.push({ ...message(2, '该消息已移除', ''), removed: true })
  held.resolve()
  await loading
  await tick()
  assert.equal(summary.removedIds, undefined)
  assert.ok(room.messages.value.at(-1).removed)
  assert.equal(room.reply.value, undefined)
  assert.equal(JSON.stringify(room.messages.value).includes('不可保留的文字'), false)
})

test('同一成员期并发已读，较早请求的失权结果不能被更新的请求吞掉', async (t) => {
  const marks = [Promise.withResolvers(), Promise.withResolvers()]
  const { room, reads } = await fixture(t, 'event', [message(1, '一', 'peer'), message(2, '二', 'peer')], {
    onRead: ({ through }) => marks[through - 1].promise,
  })
  room.draft.value = '旧会话'
  room.markVisible(1)
  room.markVisible(2)
  assert.deepEqual(reads, [1, 2])
  marks[0].reject(Object.assign(new Error('旧成员期'), { status: 409 }))
  await tick()
  assert.match(room.denied.value, /入群状态/)
  assert.equal(room.messages.value.length, 0)
  assert.equal(room.draft.value, '')
  marks[1].resolve({ read: true })
  await tick()
  assert.equal(room.messages.value.length, 0)
})

test('提醒对象注销后重试前核对已送达的编号，不重发已清理的提醒', async (t) => {
  const history = [message(1, '原有消息', 'peer')]
  let checks = 0
  const { room, sends } = await fixture(t, 'event', history, {
    onCheck: ({ pendingIds }) => (++checks === 1 ? [] : pendingIds),
  })
  room.mentionId.value = 'peer'
  const id = submit(room, '一起出发')
  sends[0].reject(gatewayError())
  await tick()
  assert.equal(checks, 1)
  assert.equal(room.messages.value.at(-1).delivery, 'failed')
  // The late commit is now visible without the deleted member's mention.
  history.push(message(2, '一起出发'))
  assert.ok(room.retrySend(id))
  await tick()
  assert.equal(checks, 2)
  assert.equal(sends.length, 1)
  assert.equal(room.messages.value.length, 2)
  assert.equal(room.messages.value.at(-1).id, 2)
  assert.equal(room.messages.value.at(-1).mentionId, undefined)
  assert.equal(room.verifying.value, false)
})

test('提醒补查尚未返回时离开，旧页面不可在后台自动重发', async (t) => {
  const gate = Promise.withResolvers()
  let checks = 0
  const { room, sends, hide } = await fixture(t, 'event', [message(1, '集合地点', 'peer')], {
    onCheck: () => (++checks === 1 ? [] : gate.promise),
  })
  room.mentionId.value = 'peer'
  const id = submit(room, '收到')
  sends[0].reject(gatewayError())
  await tick()
  assert.ok(room.retrySend(id))
  assert.equal(checks, 2)
  hide()
  gate.resolve([])
  await tick()
  assert.equal(sends.length, 1)
})

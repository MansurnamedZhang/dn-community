import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'
import { transformSync } from 'esbuild'
import * as vue from 'vue'

const source = readFileSync(new URL('../src/lib/chatOutbox.ts', import.meta.url), 'utf8')
const { code } = transformSync(source, { loader: 'ts', format: 'cjs' })
const group = { kind: 'event', targetId: 'coffee', joinVersion: 1 }

function observe(t, box) {
  const accepted = t.mock.fn()
  const uncertain = t.mock.fn()
  const denied = t.mock.fn()
  const stop = box.listen({ accepted, uncertain, denied })
  return { accepted, uncertain, denied, stop }
}

function fixture(t) {
  const state = vue.reactive({
    me: { id: 'member', active: true },
    members: [{ id: 'other', active: true }],
    blockedIds: [],
    unavailableDirectIds: [],
    entries: [{ kind: 'event', id: 'coffee', cancelled: false }],
    chats: [{ ...group }],
  })
  const sends = []
  let epoch = 1
  const store = {
    state,
    phase: vue.ref('ready'),
    chatSession: () => epoch,
    trackPendingDirect: t.mock.fn(),
    refresh: t.mock.fn(),
    toast: t.mock.fn(),
    chatRequest(input) {
      const { promise, resolve, reject } = Promise.withResolvers()
      const { body, clientId } = input
      const senderId = state.me.id
      const message = (id) => ({ id, body, clientId, senderId, type: 'text', createdAt: 1000 + id })
      sends.push({ input, reject, message, accept: (id) => resolve({ id, message: message(id) }) })
      return promise
    },
  }
  // Each module instance owns its room map and its real Vue watcher.
  const module = {}
  const scope = vue.effectScope()
  t.after(() => scope.stop())
  const modules = { vue, './store': store }
  scope.run(() => runInNewContext(code, { module, require: (name) => modules[name] }))
  const { roomOutbox } = module.exports
  return {
    hasPendingChatJobs: module.exports.hasPendingChatJobs,
    state,
    sends,
    direct: () => roomOutbox('direct', 'other'),
    event: () => roomOutbox('event', group.targetId, state.chats[0]?.joinVersion),
    login(id) {
      epoch++
      state.me = { id, active: true }
    },
  }
}

test('网页更新保护跨会话排队、发送和失败的消息，收到回执后无需等待历史同步', async (t) => {
  const { direct, event, hasPendingChatJobs, sends } = fixture(t)
  const room = direct()
  observe(t, room)
  assert.equal(hasPendingChatJobs(), false)
  room.enqueue('第一条')
  assert.equal(hasPendingChatJobs(), true)
  room.enqueue('第二条')
  room.reconcile([sends[0].message(1)])
  assert.equal(room.rows.value[0].delivery, 'queued')
  assert.equal(hasPendingChatJobs(), true)
  sends[0].accept(1)
  await tick()
  sends[1].accept(2)
  await tick()
  assert.equal(room.rows.value[0].delivery, 'accepted')
  assert.equal(hasPendingChatJobs(), false)
  const group = event()
  group.enqueue('待重试')
  sends[2].reject(new Error('断网'))
  await tick()
  assert.equal(hasPendingChatJobs(), true)
  group.dismiss(group.rows.value[0].id)
  assert.equal(hasPendingChatJobs(), false)
})

test('连续点击相同文本各有独立编号，前一条确认后才按序发送下一条', async (t) => {
  const { direct, sends } = fixture(t)
  const box = direct()
  const view = observe(t, box)
  for (const body of ['重复', '重复', '最后']) assert.ok(box.enqueue(body))
  const keys = Array.from(box.rows.value, (row) => row.clientId)
  assert.equal(new Set(keys).size, 3)
  assert.deepEqual(
    Array.from(box.rows.value, (row) => row.delivery),
    ['sending', 'queued', 'queued'],
  )
  for (let i = 0; i < keys.length; i++) {
    assert.equal(sends.length, i + 1)
    assert.equal(sends[i].input.clientId, keys[i])
    assert.equal(sends[i].input.op, 'send')
    assert.equal(sends[i].input.echo, true)
    sends[i].accept(i + 1)
    await tick()
    assert.deepEqual([...view.accepted.mock.calls[i].arguments], [sends[i].message(i + 1), i + 1])
    box.reconcile([sends[i].message(i + 1)])
    assert.equal(box.rows.value.length, 2 - i)
  }
  assert.deepEqual(
    sends.map((send) => send.input.body),
    ['重复', '重复', '最后'],
  )
})

test('切屏重开同一会话继续原队列，仅当前页面接收回执', async (t) => {
  const { direct, sends } = fixture(t)
  const box = direct()
  const previous = observe(t, box)
  box.enqueue('第一条')
  box.enqueue('第二条')
  previous.stop()
  await tick()
  const reopened = direct()
  assert.equal(reopened, box)
  const current = observe(t, reopened)
  assert.equal(sends.length, 1)
  sends[0].accept(11)
  await tick()
  assert.equal(sends.length, 2)
  sends[1].accept(12)
  await tick()
  assert.equal(previous.accepted.mock.callCount(), 0)
  assert.deepEqual(
    current.accepted.mock.calls.map((call) => call.arguments[1]),
    [11, 12],
  )
  reopened.reconcile([{ id: 11 }, { id: 12 }])
  assert.equal(reopened.rows.value.length, 0)
})

for (const change of ['退群重入', '入群版本变化', '切换账号', '同账号重新登录', '对方拉黑', '本人拉黑']) {
  test(change + ' 清空旧队列，迟到回执不影响同名新会话', async (t) => {
    const { direct, event, sends, state, login } = fixture(t)
    const open = change === '退群重入' || change === '入群版本变化' ? event : direct
    const old = open()
    const previous = observe(t, old)
    old.enqueue('旧的在途消息')
    old.enqueue('不应再发送')
    if (change === '退群重入') state.chats = []
    if (change === '入群版本变化') state.chats = [{ ...group, joinVersion: 2 }]
    if (change === '切换账号') login('third')
    if (change === '同账号重新登录') login('member')
    if (change === '对方拉黑') state.unavailableDirectIds = ['other']
    if (change === '本人拉黑') state.blockedIds = ['other']
    await vue.nextTick()
    assert.equal(old.rows.value.length, 0)
    assert.equal(old.enqueue('过期'), false)
    if (change === '退群重入') state.chats = [{ ...group, joinVersion: 2 }]
    state.unavailableDirectIds = []
    state.blockedIds = []
    await vue.nextTick()

    const fresh = open()
    const current = observe(t, fresh)
    assert.notEqual(fresh, old)
    assert.ok(fresh.enqueue('新会话'))
    old.close()
    assert.equal(open(), fresh)
    assert.equal(sends.length, 2)
    if (open === event)
      assert.deepEqual(
        sends.map((send) => send.input.joinVersion),
        [1, 2],
      )
    sends[0].accept(1)
    await tick()
    assert.equal(previous.accepted.mock.callCount(), 0)
    assert.equal(current.accepted.mock.callCount(), 0)
    assert.equal(open(), fresh)
    assert.equal(fresh.rows.value[0].delivery, 'sending')
    sends[1].accept(2)
    await tick()
    assert.equal(current.accepted.mock.callCount(), 1)
    assert.deepEqual(
      sends.map((send) => send.input.body),
      ['旧的在途消息', '新会话'],
    )
  })
}

test('已移除的旧消息重试冲突不应误判退群，其他消息照常发送', async (t) => {
  const { event, sends } = fixture(t)
  const box = event()
  const view = observe(t, box)
  box.enqueue('此前已移除')
  box.enqueue('仍需发送')
  sends[0].reject(Object.assign(new Error('消息标识已使用，请重新发送'), { status: 409 }))
  await tick()
  assert.equal(view.denied.mock.callCount(), 0)
  assert.equal(box.valid(), true)
  assert.equal(sends[1].input.body, '仍需发送')
  sends[1].accept(33)
  await tick()
  assert.equal(view.accepted.mock.callCount(), 1)
  assert.equal(box.rows.value.length, 1)
})

test('重入时能核销历史窗口之前已提交的消息，不重发也不保留原文', async (t) => {
  const { direct, sends } = fixture(t)
  const box = direct()
  const view = observe(t, box)
  box.enqueue('历史消息')
  sends[0].reject(new Error('连接中断'))
  await tick()
  view.stop()
  const restored = direct()
  assert.equal(restored.rows.value.length, 1)
  restored.reconcile([], [sends[0].input.clientId])
  assert.equal(restored.rows.value.length, 0)
  assert.equal(sends.length, 1)
})

test('重试排在另一条消息之后，重开时仍会核销已移除的旧消息', async (t) => {
  const { event, sends } = fixture(t)
  const box = event()
  const old = observe(t, box)
  box.enqueue('已在服务端移除')
  const { clientId, id } = box.rows.value[0]
  sends[0].reject(new Error('回执丢失'))
  await tick()
  box.enqueue('队首消息')
  assert.ok(box.retry(id))
  old.stop()
  const reopened = event()
  observe(t, reopened)
  assert.ok(reopened.pendingIds().includes(clientId))
  reopened.reconcile([], [clientId])
  sends[1].reject(Object.assign(new Error('稍后再试'), { status: 429 }))
  await tick()
  assert.equal(sends.length, 2)
  assert.equal(reopened.rows.value.length, 1)
  assert.equal(reopened.rows.value[0].body, '队首消息')
  assert.equal(reopened.rows.value[0].delivery, 'failed')
})

test('服务器拒绝旧入群版本后取消后续发送并通知页面', async (t) => {
  const { event, sends } = fixture(t)
  const box = event()
  const view = observe(t, box)
  box.enqueue('在途')
  box.enqueue('不再发送')
  const reason = Object.assign(new Error('入群状态已更新'), { status: 409 })
  sends[0].reject(reason)
  await tick()
  assert.equal(view.denied.mock.callCount(), 1)
  assert.equal(view.denied.mock.calls[0].arguments[0], reason)
  assert.equal(view.uncertain.mock.callCount(), 0)
  assert.equal(box.rows.value.length, 0)
  assert.equal(sends.length, 1)
  assert.equal(box.valid(), false)
})

test('丢失回执不自动重发，跨页手动重试复用原编号且只发一次', async (t) => {
  const { direct, sends } = fixture(t)
  const box = direct()
  const view = observe(t, box)
  box.enqueue('待确认')
  const id = box.rows.value[0].id
  sends[0].reject(new Error('连接中断'))
  await tick()
  assert.equal(view.uncertain.mock.callCount(), 1)
  assert.equal(box.rows.value[0].delivery, 'failed')
  view.stop()
  const reopened = direct()
  observe(t, reopened)
  assert.equal(sends.length, 1)
  assert.equal(reopened.retry(id), true)
  assert.equal(reopened.retry(id), false)
  assert.equal(sends.length, 2)
  assert.deepEqual(sends[1].input, sends[0].input)
  sends[1].accept(8)
  await tick()
  reopened.reconcile([sends[0].message(8)])
  assert.equal(reopened.rows.value.length, 0)
})

test('历史对账只认本人编号，已移除占位先到时迟到的原文回执不能恢复消息', async (t) => {
  const { direct, sends } = fixture(t)
  const box = direct()
  const view = observe(t, box)
  box.enqueue('已发送')
  box.enqueue('被移除')
  sends[0].reject(new Error('丢失回执'))
  await tick()
  box.reconcile([{ ...sends[0].message(1), senderId: 'other' }])
  assert.equal(box.rows.value.length, 2)
  box.reconcile([sends[0].message(2)])
  assert.equal(box.rows.value.length, 1)
  box.reconcile([{ ...sends[1].message(3), removed: true, senderId: '', body: '该消息已移除' }])
  sends[1].accept(3)
  await tick()
  assert.equal(view.accepted.mock.callCount(), 0)
  assert.equal(box.rows.value.length, 0)
  assert.equal(sends.length, 2)
})

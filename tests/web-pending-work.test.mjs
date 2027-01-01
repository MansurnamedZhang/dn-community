import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { compileScript, parse } from '@vue/compiler-sfc'
import { transformSync } from 'esbuild'
import * as vue from 'vue'

const source = readFileSync(new URL('../src/lib/store.ts', import.meta.url), 'utf8')
const { code } = transformSync(source.replace(/\/\/ #ifdef MP-WEIXIN[\s\S]*?\/\/ #endif/g, ''), {
  loader: 'ts',
  format: 'cjs',
  define: { 'import.meta.env.VITE_DN_MODE': '"shared"' },
})
const room = { kind: 'direct', targetId: 'other' }

function fixture(fetch) {
  const requests = []
  const modules = {
    vue,
    './live': { createLiveSync: () => ({ stop() {} }) },
    './imageCache': { clearImageCache() {} },
  }
  const module = {}
  runInNewContext(code, {
    module,
    fetch,
    AbortController,
    setTimeout,
    clearTimeout,
    getCurrentPages: () => [{ route: 'pages/index' }],
    require: (name) => modules[name] ?? {},
    uni: {
      getStorageSync: (key) => (key === 'dn-hz-shared-session-v1' ? 'test' : ''),
      removeStorageSync() {},
      setStorageSync() {},
      request: (request) => requests.push(request),
      showToast() {},
    },
  })
  const store = module.exports
  store.phase.value = 'ready'
  store.state.me = { id: 'me', active: true }
  store.setForeground(false)
  return { store, requests, pending: store.hasPendingWebWork }
}

test('退出立即清除本机会话，通知服务端成功或失败后才解除保护', () => {
  for (const fail of [true, false]) {
    const { store, requests, pending } = fixture()
    store.logout()
    assert.equal(store.phase.value, 'login')
    assert.equal(pending(), true)
    const request = requests.shift()
    assert.equal(request.url, '/api/logout')
    if (fail) request.fail({})
    request.complete()
    assert.equal(pending(), false)
  }
})

function pageDraft(t, name, props, dependencies) {
  const source = readFileSync(new URL('../src/' + name + '.vue', import.meta.url), 'utf8')
  const script = compileScript(parse(source).descriptor, { id: 'test' })
  const { code } = transformSync(script.content, { loader: 'ts', format: 'cjs' })
  const guards = []
  const modules = {
    vue,
    '@/lib/pageRecovery': { protectPageDraft: (guard) => guards.push(guard) },
    '@/lib/store': fixture().store,
    '@/lib/webLayout': { useDesktop: () => vue.ref(false) },
    ...dependencies,
  }
  const module = {}
  runInNewContext(code, {
    module,
    window: {},
    document: { addEventListener() {} },
    require: (key) => modules[key] ?? {},
  })
  const scope = vue.effectScope()
  t.after(() => scope.stop())
  const page = scope.run(() => module.exports.default.setup(props, { emit() {}, expose() {} }))
  return { page, pending: () => guards.some((guard) => guard()) }
}

test('报名角色、选项及收起的答卷受保护，历史申请、清空内容和已提交答卷放行', (t) => {
  const entry = vue.reactive({
    id: 'event',
    authorId: 'me',
    attendees: [],
    startsAt: Date.now() + 60000,
    program: { rules: { roles: [{ name: '嘉宾' }], questions: [{ type: 'single' }, { type: 'text' }] } },
    admission: { mine: { id: 'old', status: 'rejected', role: '嘉宾', answers: [['选项']] } },
  })
  const { page, pending } = pageDraft(
    t,
    'components/EventEnrollment',
    { entry },
    {
      '@/lib/events': { advancedSignup: () => true },
    },
  )
  assert.equal(pending(), false)
  page.hostForm.value = true
  page.role.value = '嘉宾'
  assert.equal(pending(), true)
  page.role.value = ''
  page.select(0, '选项')
  assert.equal(pending(), true)
  page.select(0, '选项')
  page.answer(1, { detail: { value: '' } })
  assert.equal(pending(), false)
  page.answer(1, { detail: { value: '答卷' } })
  page.hostForm.value = false
  assert.equal(pending(), true)
  entry.admission.mine.status = 'pending'
  assert.equal(pending(), false)
})

test('举报表单替换聊天输入框时仍保护本页草稿', (t) => {
  const draft = vue.ref('')
  const { page, pending } = pageDraft(
    t,
    'room/chat',
    {},
    {
      vue: { ...vue, watch() {}, onUnmounted() {}, getCurrentInstance: () => ({ proxy: {} }) },
      '@dcloudio/uni-app': { onHide() {}, onResize() {}, onShow() {} },
      '@/lib/useChat': { useChat: () => ({ draft }) },
    },
  )
  draft.value = '未发出的消息'
  page.startReport(7)
  assert.equal(pending(), true)
  draft.value = ''
  assert.equal(pending(), false)
})

test('跨会话聊天草稿和已排队的写操作阻止刷新，失败后释放保护', async () => {
  const { store, requests, pending } = fixture()
  assert.equal(pending(), false)
  store.saveChatDraft(room, '草稿')
  assert.equal(pending(), true)
  store.saveChatDraft(room, '')
  assert.equal(pending(), false)
  const write = store.act('comment')
  assert.equal(pending(), true)
  await Promise.resolve()
  requests.shift().fail({})
  assert.equal(await write, null)
  assert.equal(pending(), false)
})

test('聊天已读位置尚未写完时暂缓更新', async () => {
  const { store, requests, pending } = fixture()
  const read = store.chatRequest({ ...room, op: 'read', through: 1 })
  assert.equal(pending(), true)
  requests.shift().success({ statusCode: 200, data: { chat: { read: 1 } } })
  await read
  assert.equal(pending(), false)
})

test('后台查询不阻止刷新，多个并行写请求全部完成后才放行', async () => {
  const { store, requests, pending } = fixture()
  const reads = [
    store.refresh(true),
    store.identityRpc('venueList', {}),
    store.chatRequest({ ...room, op: 'list' }),
    store.webAccountRpc('info', {}),
  ]
  assert.equal(pending(), false)
  const queries = requests.splice(0)
  const chat = store.chatRequest({ ...room, op: 'prefs' })
  const account = store.webAccountRpc('rotate', {})
  assert.equal(pending(), true)
  requests.shift().fail({})
  await assert.rejects(chat)
  assert.equal(pending(), true)
  requests.shift().success({ statusCode: 200, data: {} })
  await account
  assert.equal(pending(), false)
  for (const query of queries) query.fail({})
  await Promise.allSettled(reads)
})

test('手动登录、入驻审核和授权变更保护到请求结束，授权列表读取放行', async () => {
  const reply = Promise.withResolvers()
  const { store, requests, pending } = fixture(() => reply.promise)
  const login = store.login({})
  assert.equal(pending(), true)
  requests.shift().fail({})
  assert.equal(await login, false)
  assert.equal(pending(), false)
  const review = store.identityRpc('venueReview', {})
  assert.equal(pending(), true)
  requests.shift().success({ statusCode: 200, data: {} })
  await review
  assert.equal(pending(), false)
  store.state.agentAccess = true
  const list = store.agentKeys('list')
  assert.equal(pending(), false)
  const revoke = store.agentKeys('revoke')
  assert.equal(pending(), true)
  reply.resolve({ status: 200, json: async () => ({ keys: [], history: [] }) })
  await Promise.all([list, revoke])
  assert.equal(pending(), false)
})

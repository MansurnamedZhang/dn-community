import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'
import { compileScript, parse } from '@vue/compiler-sfc'
import { transformSync } from 'esbuild'
import * as vue from 'vue'
import { policies } from '../src/lib/policy.ts'

// Exercise the actual setup functions without a browser, live account or build output.
function fixture(t, file, props = {}) {
  const source = readFileSync(new URL('../src/' + file + '.vue', import.meta.url), 'utf8')
  const script = compileScript(parse(source).descriptor, { id: 'test' })
  const { code } = transformSync(script.content, { loader: 'ts', format: 'cjs' })
  const store = {
    phase: vue.ref('login'),
    isShared: vue.ref(true),
    now: vue.ref(Date.now()),
    state: vue.reactive({ me: { id: '', active: false } }),
    policyAccepted: vue.ref(true),
    acceptPolicy: t.mock.fn(),
    withdrawPolicy: t.mock.fn(),
    closeAccount: t.mock.fn(async () => true),
    confirm: async () => true,
    login: t.mock.fn(async () => false),
  }
  const identity = {
    hasPriorLogin: () => false,
    pendingPaths: () => [],
    isWeixinClient: true,
  }
  const noop = () => {}
  const guards = []
  const modules = {
    vue,
    '@/lib/pageRecovery': { protectPageDraft: (guard) => guards.push(guard) },
    '@/lib/store': store,
    '@/lib/identity': identity,
    '@/lib/policy': { policies },
    '@/lib/webLayout': { useDesktop: () => vue.ref(false) },
    '@dcloudio/uni-app': { onShow: noop, onHide: noop, onReady: noop, onLoad: noop, onUnload: noop },
  }
  const module = {}
  runInNewContext(code, {
    module,
    require: (name) => modules[name] ?? {},
    setTimeout,
    clearTimeout,
    uni: { getMenuButtonBoundingClientRect: () => ({ top: 30 }) },
  })
  const scope = vue.effectScope()
  const page = scope.run(() => module.exports.default.setup(props, { emit: noop, expose: noop }))
  t.after(() => {
    page.dispose?.()
    scope.stop()
  })
  return { store, identity, page, hasDraft: () => guards.some((guard) => guard()) }
}

test('一次性备用码仍在展示时阻止更新', (t) => {
  const props = { code: 'test-only' }
  const { hasDraft } = fixture(t, 'components/RecoveryReceipt', props)
  assert.equal(hasDraft(), true)
  props.code = ''
  assert.equal(hasDraft(), false)
})

test('切换登录、收起详情或提交状态未确定时保护入驻草稿，待审核后放行', (t) => {
  const { page, hasDraft } = fixture(t, 'pages/access')
  page.step.value = 'form'
  assert.equal(hasDraft(), false)
  page.form.bio = '介绍'
  assert.equal(page.detailsOpen.value, false)
  assert.equal(hasDraft(), true)
  page.form.bio = ''
  page.form.kind = '常驻'
  page.recoverAccount()
  assert.equal(page.recovering.value, true)
  assert.equal(hasDraft(), true)
  page.step.value = 'processing'
  assert.equal(hasDraft(), true)
  page.step.value = 'pending'
  assert.equal(hasDraft(), false)
})

test('切换到临时码登录仍保护未提交的入驻信息，清空后可更新', (t) => {
  const { page, hasDraft } = fixture(t, 'components/Gate')
  assert.equal(hasDraft(), false)
  page.name.value = '新成员'
  page.code.value = 'test-invite'
  page.pairing.value = true
  assert.equal(hasDraft(), true)
  page.code.value = ''
  assert.equal(hasDraft(), true)
  page.name.value = ''
  assert.equal(hasDraft(), false)
})

test('新入驻不继承本机同意，拒绝或失败不记录，原账号可用登录码找回', async (t) => {
  const { store, page } = fixture(t, 'components/Gate')
  page.code.value = 'abababababab'
  page.name.value = '新成员'
  assert.equal(page.agreed.value, false)
  await page.enter()
  assert.match(page.error.value, /勾选/)
  assert.equal(store.login.mock.callCount(), 0)
  page.toggleConsent()
  await page.enter()
  assert.equal(store.login.mock.callCount(), 1)
  assert.equal(store.acceptPolicy.mock.callCount(), 0)
  store.login.mock.mockImplementation(async () => true)
  await page.enter()
  assert.equal(store.acceptPolicy.mock.callCount(), 1)
  page.setMode(true)
  assert.equal(page.agreed.value, false)
  page.code.value = 'abababababab'
  await page.enter()
  assert.equal(store.login.mock.callCount(), 3)
  assert.equal(store.acceptPolicy.mock.callCount(), 1)
})

for (const status of ['pending', 'joined']) {
  test('扫码提交需明确同意，微信绑定需独立选择 · ' + status, async (t) => {
    const { store, identity, page } = fixture(t, 'pages/access')
    identity.identityRequest = t.mock.fn(async () => {
      // The store installs a new session before returning the successful reply.
      if (status === 'joined') store.phase.value = 'ready'
      return { status }
    })
    page.step.value = 'form'
    page.info.value = { wechatEnabled: true, expiresAt: Date.now() + 60_000 }
    Object.assign(page.form, { name: '新成员', kind: '常驻' })
    await vue.nextTick()
    assert.equal(page.form.bindWechat, false)
    page.submit()
    assert.match(page.error.value, /勾选/)
    assert.equal(identity.identityRequest.mock.callCount(), 0)
    const bind = status === 'joined'
    page.form.bindWechat = bind
    page.form.agreed = true
    page.submit()
    await setImmediate()
    assert.equal(identity.identityRequest.mock.calls[0].arguments[4], bind)
    assert.equal(identity.identityRequest.mock.calls[0].arguments[5], true)
    if (status === 'pending') {
      await page.request('venuePoll', {})
      assert.equal(identity.identityRequest.mock.calls[1].arguments[5], false)
    }
  })
}

test('账号变化使旧确认失效，注销只接受完整确认词并拦截重复提交', async (t) => {
  const { store, page } = fixture(t, 'pages/legal')
  store.phase.value = 'ready'
  Object.assign(store.state.me, { id: 'one', active: true })
  page.closing.value = 'one'
  page.phrase.value = '确认注销 '
  await page.submit()
  assert.equal(store.closeAccount.mock.callCount(), 0)
  page.phrase.value = '确认注销'
  const stale = page.withdraw()
  store.state.me.id = 'two'
  await stale
  assert.equal(store.withdrawPolicy.mock.callCount(), 0)
  assert.equal(page.phrase.value, '')
  await page.submit()
  assert.equal(store.closeAccount.mock.callCount(), 0)
  page.closing.value = 'two'
  page.phrase.value = '确认注销'
  await Promise.all([page.submit(), page.submit()])
  assert.equal(store.closeAccount.mock.callCount(), 1)
})

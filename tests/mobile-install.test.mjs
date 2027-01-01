import assert from 'node:assert/strict'
import test from 'node:test'
import { createWebInstall } from '../src/lib/webInstall.ts'

function fixture({ userAgent = 'Android', standalone = false, blocked = false } = {}) {
  const mode = Object.assign(new EventTarget(), { matches: false })
  const storage = new Map()
  const browser = Object.assign(new EventTarget(), {
    location: new URL('https://community.test/page?from=example#route'),
    navigator: { userAgent, standalone },
    matchMedia: () => mode,
    sessionStorage: {
      getItem(key) {
        if (blocked) throw Error('storage disabled')
        return storage.get(key)
      },
      setItem(key, value) {
        if (blocked) throw Error('storage disabled')
        storage.set(key, value)
      },
    },
  })
  function offer(prompt, outcome = 'dismissed') {
    const event = new Event('beforeinstallprompt', { cancelable: true })
    browser.dispatchEvent(Object.assign(event, { prompt, userChoice: Promise.resolve({ outcome }) }))
    return event.defaultPrevented
  }
  return { ...createWebInstall(browser), browser, mode, storage, offer }
}

test('安装由用户触发且每次事件仅使用一次，取消或失败后可再次接收提示', async () => {
  const { state, install, offer } = fixture()
  let calls = 0
  assert.equal(
    offer(() => calls++),
    true,
  )
  assert.equal(calls, 0)
  assert.equal(state.available, true)
  const first = install()
  assert.equal(calls, 1)
  assert.equal(state.busy, true)
  await Promise.all([first, install()])
  assert.equal(calls, 1)
  assert.match(state.message, /取消/)
  assert.equal(state.available, false)
  offer(() => Promise.reject(Error('unavailable')))
  await install()
  assert.match(state.message, /浏览器菜单/)
  assert.equal(state.busy, false)
  offer(() => {}, 'accepted')
  await install()
  assert.equal(state.installed, false)
  assert.match(state.message, /确认安装/)
})

test('安装完成或转到独立窗口时丢弃过期事件和提示', async () => {
  const { state, install, offer, browser, mode } = fixture()
  offer(() => browser.dispatchEvent(new Event('appinstalled')), 'accepted')
  await install()
  assert.equal(state.installed, true)
  assert.equal(state.message, '')
  let calls = 0
  offer(() => calls++)
  mode.matches = true
  mode.dispatchEvent(new Event('change'))
  assert.equal(state.standalone, true)
  assert.equal(state.available, false)
  await install()
  assert.equal(calls, 0)
})

test('微信和独立启动不接管安装事件，关闭提示只存标签页标志，站点链接不含路由或参数', () => {
  for (const options of [{ userAgent: 'iPhone MicroMessenger' }, { standalone: true, blocked: true }]) {
    const { state, dismiss, offer, storage } = fixture(options)
    assert.equal(
      offer(() => {}),
      false,
    )
    assert.equal(state.site, 'https://community.test/')
    assert.deepEqual([...storage.values()], [])
    dismiss()
    assert.equal(state.dismissed, true)
    assert.deepEqual([...storage.values()], options.blocked ? [] : ['1'])
  }
})

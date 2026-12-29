// Shared H5 + the emitted WeChat store, paired on one disposable loopback Worker.
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { Response } from 'miniflare'
import { chromium } from 'playwright-core'
import { runtimeSite } from './runtime.mjs'
import { weixinFixture } from './weixin-fixture.mjs'

const site = await runtimeSite({ outboundService: () => new Response(null, { status: 403 }) })
const groups = ['classic', 'people', 'animals', 'city']
const errors = []
const timeout = 8000
let browser, mp

async function open(mobile) {
  const page = await browser.newPage({
    viewport: mobile ? { width: 320, height: 720 } : { width: 1366, height: 900 },
    isMobile: mobile,
    hasTouch: mobile,
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(timeout)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === site.origin ? route.continue() : route.abort(),
  )
  await page.routeWebSocket(
    (url) => url.href !== site.origin.replace('http:', 'ws:') + '/api/live',
    (ws) => ws.close(),
  )
  const { invite } = await mp.store.act('deviceCode')
  await page.goto(site.origin, { waitUntil: 'domcontentloaded' })
  await page.locator('.login-mode').click()
  await page.locator('.gate-code input').fill(invite)
  await page.locator('.gate-submit').click()
  await page.locator('.sync-state.live').waitFor()
  await page
    .locator('.nav-item')
    .filter({ hasText: mobile ? '我的' : '我的空间' })
    .click()
  return page
}

async function gallery(page, index) {
  const ids = Array.from({ length: 10 }, (_, i) => index * 10 + i + 1)
  await page.waitForFunction((first) => {
    const options = document.querySelectorAll('.editor .option[data-avatar]')
    return (
      options.length === 10 &&
      Number(options[0].dataset.avatar) === first &&
      [...options].every((el) => el.querySelector('.picture img')?.naturalWidth)
    )
  }, ids[0])
  const actual = await page.locator('.editor .option[data-avatar]').evaluateAll((options) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 16
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    return options.map((el) => {
      const img = el.querySelector('.picture img')
      ctx.clearRect(0, 0, 16, 16)
      ctx.drawImage(img, 0, 0, 16, 16)
      const pixels = ctx.getImageData(0, 0, 16, 16).data
      const colors = new Set()
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] > 128) colors.add(pixels.slice(i, i + 3).join(','))
      }
      return [
        Number(el.dataset.avatar),
        new URL(img.src).pathname,
        img.naturalWidth,
        img.naturalHeight,
        colors.size > 4,
      ]
    })
  })
  assert.deepEqual(
    actual,
    ids.map((id) => [id, '/static/art/avatar-' + id + '.png', 144, 144, true]),
  )
  const overflow = await page.evaluate(() => {
    const controls =
      '.editor, .avatar-group, .avatar-current, .avatar-shuffle, .editor .option, .editor .picture'
    return [document.documentElement, ...document.querySelectorAll(controls)]
      .filter((el) => {
        const { left, right, width } = el.getBoundingClientRect()
        return !width || left < -1 || right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1
      })
      .map((el) => el.className)
  })
  assert.deepEqual(overflow, [], groups[index] + ' hidden or overflowing controls')
}

async function exercise(mobile, fromMP) {
  const { store } = mp
  const page = await open(mobile)
  const label = mobile ? 'narrow' : 'desktop'
  const name = mobile ? '湖畔小伙伴' : '桂花小伙伴'
  const edit = page.locator('.account .edit').filter({ hasText: '编辑资料' })
  const nickname = page.locator('.editor input').first()
  let saves = 0
  page.on('request', (req) => {
    if (req.url() === site.origin + '/api/action' && req.postDataJSON()?.type === 'profile') saves++
  })
  async function keyboardAction(action, key) {
    const before = saves
    const actions = page.locator('.editor .actions')
    await actions.evaluate((row) => {
      document.documentElement.dataset.actionClicks = '0'
      row.addEventListener(
        'click',
        () => {
          const data = document.documentElement.dataset
          data.actionClicks = String(Number(data.actionClicks) + 1)
        },
        true,
      )
    })
    await page.locator('.editor .seek textarea').focus()
    for (const button of ['secondary', 'save']) {
      await page.keyboard.press('Tab')
      const target = actions.locator('.' + button)
      assert.ok(
        await target.evaluate((el) => {
          const style = getComputedStyle(el)
          return (
            el === document.activeElement &&
            style.outlineStyle !== 'none' &&
            parseFloat(style.outlineWidth) >= 2
          )
        }),
        button + ' keyboard focus',
      )
      if (button === action) break
    }
    await page.keyboard.press(key)
    await actions.waitFor({ state: 'hidden' })
    await edit.waitFor()
    assert.equal(
      await page.evaluate(() => document.documentElement.dataset.actionClicks),
      '1',
      action + ' ' + key,
    )
    assert.equal(saves - before, Number(action === 'save'), action + ' profile writes')
  }
  const pick = (id) => page.locator(`.editor .option[data-avatar="${id}"]`).click()
  // uni-image appends its internal img only after loading the displayed background.
  const picture = (selector, id) =>
    page.locator(`${selector} img[src$="/static/art/avatar-${id}.png"]`).waitFor({ state: 'attached' })
  async function selected(id, index = Math.floor((id - 1) / 10)) {
    await picture(`.avatar-current[data-avatar="${id}"]`, id)
    if (!mobile) await picture('.card-preview .picture', id)
    const active = page.locator('.avatar-group[aria-pressed="true"]')
    assert.equal(await active.getAttribute('data-group'), groups[index])
    const pressed = page.locator('.editor .option[aria-pressed="true"]')
    assert.deepEqual(
      await pressed.evaluateAll((els) => els.map((el) => Number(el.dataset.avatar))),
      Math.floor((id - 1) / 10) === index ? [id] : [],
    )
  }

  let current = store.state.me.avatar
  if (!mobile) {
    for (const key of ['Enter', 'Space']) {
      await edit.click()
      await selected(current)
      await nickname.fill('取消时不保存')
      await keyboardAction('secondary', key)
    }
  }
  await edit.click()
  await selected(current)
  await nickname.fill(name)
  assert.equal(await page.locator('.avatar-group').count(), 4)
  if (!mobile) {
    // This device starts on the animals set. Block a not-yet-rendered set.
    const galleryButton = page.locator('.avatar-group[data-group="people"]')
    const pattern = '**/static/art/avatar-15.png'
    await page.route(pattern, (route) => route.abort())
    await galleryButton.press('Enter')
    const retry = page.locator('.option[data-avatar="15"]')
    await retry.locator('.avatar-retry').waitFor()
    await selected(current, 1)
    await page.unroute(pattern)
    await retry.click()
    await picture('.option[data-avatar="15"]', 15)
    await selected(current, 1)
    await retry.press('Space')
    await selected(15)
    current = 15
  }
  for (const [index, group] of groups.entries()) {
    await page.locator(`.avatar-group[data-group="${group}"]`).click()
    await gallery(page, index)
    await selected(current, index)
    current = (index + 1) * 10
    await pick(current)
    await selected(current)
    assert.equal(await nickname.inputValue(), name)
  }
  await page.locator('.avatar-shuffle').click()
  const shuffled = Number(
    await page.locator('.avatar-current:not([data-avatar="40"])').getAttribute('data-avatar'),
  )
  assert.ok(shuffled >= 31 && shuffled < 40, 'shuffle must choose a different city avatar')
  await selected(shuffled)
  await pick(40)
  await selected(40)
  assert.equal(await nickname.inputValue(), name)
  await page.screenshot({ path: '.qa/avatars-' + label + '.png', animations: 'disabled' })
  if (mobile) await page.locator('.editor .save').click()
  else await keyboardAction('save', 'Enter')
  await edit.waitFor()
  await picture('.account .profile .picture', 40)
  const deadline = Date.now() + timeout
  while (store.state.me.avatar !== 40 || store.state.me.name !== name) {
    assert.ok(Date.now() < deadline, 'WeChat missed the H5 profile update')
    await sleep(25)
  }
  await edit.click()
  await selected(40)
  assert.equal(await nickname.inputValue(), name)

  // A live update for this same member must leave the open editor's draft intact.
  await nickname.fill('尚未保存的昵称')
  const [, result] = await Promise.all([
    page.waitForResponse(
      async (res) =>
        res.url() === site.origin + '/api/state' && res.ok() && (await res.json()).state.me.avatar === fromMP,
    ),
    store.act('profile', { name, avatar: fromMP, tags: [] }),
  ])
  assert.ok(result)
  await selected(40)
  assert.equal(await nickname.inputValue(), '尚未保存的昵称')
  if (mobile) await page.goBack()
  else await keyboardAction('save', 'Space')
  await edit.waitFor()
  await picture('.account .profile .picture', fromMP)
  await edit.click()
  await selected(fromMP)
  assert.equal(await nickname.inputValue(), mobile ? name : '尚未保存的昵称')
  await page.close()
  console.log('PASS', label, '40 avatars, preview, shuffle, save, draft and WeChat sync', 40, '→', fromMP)
}

// Previous trial builds cannot display an asset numbered above 10.
async function legacy() {
  const { invite } = await mp.store.act('deviceCode')
  let token
  async function request(endpoint, data, client = 'legacy', expected = 200) {
    const res = await fetch(site.origin + '/api/' + endpoint, {
      method: data ? 'POST' : 'GET',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        ...(client !== 'web' && {
          'X-DN-Client': 'weixin',
          Referer: 'https://servicewechat.com/' + site.appid + '/1/page-frame.html',
        }),
        ...(client === 'v2' && { 'X-DN-Avatars': 'v2' }),
        ...(token && { Authorization: 'Bearer ' + token }),
      },
      body: data && JSON.stringify(data),
    })
    assert.equal(res.status, expected)
    return res.json()
  }
  const old = await request('login', { invite })
  token = old.token
  assert.equal(old.state.me.avatar, 1)
  assert.equal(old.state.members.find((m) => m.id === old.state.me.id).avatar, 1)
  // A gateway forwarding the capability must preserve the real avatar for the same session.
  assert.equal((await request('state', undefined, 'v2')).state.me.avatar, 11)
  const changed = await request('action', { type: 'profile', name: '旧版伙伴', avatar: 1, tags: [] })
  assert.equal(changed.state.me.avatar, 1)
  const current = await request('state', undefined, 'web')
  assert.equal(current.state.me.avatar, 11)
  assert.equal(current.state.me.name, '旧版伙伴')
  const profile = { type: 'profile', name: '旧版伙伴', avatar: 7, tags: [] }
  await request('action', profile, 'legacy', 409)
  assert.equal((await request('state', undefined, 'web')).state.me.avatar, 11)
  assert.ok(await mp.store.act('profile', { name: profile.name, avatar: 7, tags: [] }))
  assert.equal((await request('state', undefined, 'web')).state.me.avatar, 7)
  // A new client saving an old draft without picking an avatar keeps the latest choice.
  const draft = { ...profile, name: '仅改昵称', avatar: old.state.me.avatar, keepAvatar: true }
  const saved = await request('action', draft, 'v2')
  assert.equal(saved.state.me.avatar, 7)
  assert.equal(saved.state.me.name, draft.name)
  await request('action', { ...profile, avatar: 8 })
  assert.equal((await request('state', undefined, 'web')).state.me.avatar, 8)
  console.log(
    'PASS WeChat fallback, forwarded avatar capability and preserving a newer choice on nickname edits',
  )
}
try {
  mp = weixinFixture(site)
  assert.ok(await mp.store.login({ invite: site.code, name: '头像测试伙伴' }))
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
  await exercise(true, 22)
  await exercise(false, 11)
  await legacy()
  assert.deepEqual(errors, [])
  assert.deepEqual(mp.errors, [])
} finally {
  mp?.close()
  await browser?.close()
  await site.close()
}

// Tests only use local loopback and an isolated database, never the preview's saved state.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { createServer } from '../server/app.mjs'
import { listenLoopback } from './loopback.mjs'

mkdirSync('.qa', { recursive: true })
const server = createServer({ dbPath: ':memory:' })
const origin = await listenLoopback(server)
const errors = []
const contexts = []
let browser
const show = async (p, q) => p.locator(q).first().waitFor({ state: 'visible' })
const see = async (p, t) => p.getByText(t, { exact: true }).first().waitFor({ state: 'visible' })
const tap = async (p, t) => p.getByText(t, { exact: true }).first().click()
const nav = async (p, name) => p.locator('.nav-item').filter({ hasText: name }).click()
const accept = async (p) => p.locator('.uni-modal__btn_primary').click()
const shot = async (p, name) => p.screenshot({ path: '.qa/' + name + '.png' })
const app = async (width = 390, height = 844) => {
  const ctx = await browser.newContext({
    viewport: { width, height },
    isMobile: width < 600,
    hasTouch: width < 600,
  })
  contexts.push(ctx)
  await ctx.route('**/*', (route) => {
    const url = route.request().url()
    if (url.startsWith(origin + '/') || url.startsWith('blob:') || url.startsWith('data:'))
      return route.continue()
    errors.push('external request ' + url.slice(0, 70))
    return route.abort()
  })
  const p = await ctx.newPage()
  p.setDefaultTimeout(5500)
  await p.addInitScript(() =>
    window.addEventListener('unhandledrejection', (ev) => {
      console.error('unhandled', ev.reason?.errMsg || ev.reason?.message || String(ev.reason))
    }),
  )
  p.on('console', (msg) => {
    if (msg.type() === 'error') console.log('browser', msg.text().slice(0, 160))
  })
  p.on('pageerror', (e) => errors.push(p.url() + ' ' + e.message))
  p.on('response', (r) => {
    if (r.status() >= 400 && r.status() !== 401) errors.push(r.status() + ' ' + r.url().split('?')[0])
  })
  await p.goto(origin)
  await see(p, '社区话题')
  return p
}
const home = async (p) => {
  await p.goto(origin + '/')
  await p.reload()
  await see(p, '社区话题')
}
async function signOut(p) {
  await nav(p, '我的')
  await tap(p, '切换身份 / 退出登录')
  await accept(p)
  await see(p, '本地体验账号')
}
const switchRole = async (p, name) => {
  await signOut(p)
  await tap(p, name)
  await see(p, '社区话题')
}
async function openNew(p, kind) {
  await p.locator('.create:visible,.desktop-publish:visible').first().click()
  await show(p, '.composer')
  await p.locator('.kind').filter({ hasText: kind }).click()
}
const enter = async (p, q, value) => p.locator(q).first().fill(value)
async function search(p, term) {
  await p.locator('.icon-button').click()
  await enter(p, '.query input', term)
  await p.locator('.hit').filter({ hasText: term }).first().click()
  await show(p, '.detail')
}

try {
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  const a = await app(),
    b = await app(1360, 930)
  await shot(a, 'mobile')
  await shot(b, 'home')
  for (const p of [a, b]) {
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  }
  await tap(a, '新鲜动态')
  await show(a, '.gallery .photo')
  await tap(a, '社区话题')
  await a.locator('.chip').filter({ hasText: '技术分享' }).click()
  assert.equal(await a.locator('.post').count(), 1)
  await tap(a, '全部')
  await a.locator('.post .action').nth(1).click()
  await show(a, '.post .liked')
  await a.locator('.notice').click()
  await see(a, '社区公告')
  await accept(a)
  await nav(a, '活动')
  await show(a, '.board')
  await shot(a, 'events')
  await a.locator('.day').nth(1).click()
  assert.equal(await a.locator('.event').count(), 1)
  await tap(a, '全部日期')
  await tap(a, '往期')
  await tap(a, '周日午后读书会')
  await show(a, '#discussion')
  await show(a, '.closed')
  await home(a)
  console.log('PASS mobile and desktop home, announcement, topics, likes, date filters, past events')
  await switchRole(b, '阿川')
  await openNew(a, '活动')
  await enter(a, '.headline input', '周五结对编程')
  await enter(a, '.body textarea', '带着手头的项目一起写代码')
  await enter(a, '.settings .field:not(.quota) input', '二楼共享工位')
  await enter(a, '.quota input', '1')
  await shot(a, 'compose')
  await tap(a, '发布活动')
  await show(a, '.detail .cancel')
  await see(a, '周五结对编程')
  await b.reload()
  await search(b, '周五结对编程')
  await tap(b, '立即报名')
  await see(b, '我已报名')
  await enter(b, '.comment textarea', '可以带上我的插件吗？')
  await tap(b, '发送')
  await see(b, '可以带上我的插件吗？')
  await a.reload()
  await see(a, '已满员')
  await tap(a, '回复')
  await enter(a, '.comment textarea', '好呀，期待演示。')
  await tap(a, '发送')
  await see(a, '好呀，期待演示。')
  await b.reload()
  await see(b, '好呀，期待演示。')
  await tap(b, '退出报名')
  await accept(b)
  await see(b, '立即报名')
  await tap(b, '立即报名')
  await see(b, '退出报名')
  await tap(a, '取消活动')
  await accept(a)
  await see(a, '已取消')
  await home(b)
  await nav(b, '消息')
  await show(b, '.messages')
  assert.match(await b.locator('.messages').innerText(), /取消/)
  await tap(b, '全部已读')
  await b.locator('.read').waitFor({ state: 'detached' })
  console.log(
    'PASS two members, event publishing, signup, full, discuss, reply, leave, rejoin, cancel, inbox',
  )
  await home(a)
  await openNew(a, '话题')
  await enter(a, '.headline input', '共用书架计划')
  await enter(a, '.body textarea', '来交换一本书吧')
  await tap(a, '发布话题')
  await see(a, '共用书架计划')
  await home(a)
  await openNew(a, '动态')
  await enter(a, '.body textarea', '共享空间的新海报')
  const chooser = a.waitForEvent('filechooser')
  await a.locator('.add-photo').click()
  // Use a non-bundled-original fixture to exercise signed delivery instead of the local artwork shortcut.
  await (await chooser).setFiles(resolve('src/static/art/coffee-thumb.png'))
  await show(a, '.gallery .preview')
  const uploaded = a.waitForResponse((r) => r.url().includes('/api/images/') && r.status() === 200)
  await tap(a, '发布动态')
  await uploaded
  await see(a, '共享空间的新海报')
  await home(b)
  await search(b, '共享空间的新海报')
  await show(b, '.detail .gallery .hero')
  await tap(b, '举报')
  await enter(b, '.reason textarea', '用于验收举报处理流程')
  await tap(b, '提交举报')
  await b.locator('.dialog').waitFor({ state: 'hidden' })
  await home(b)
  await switchRole(b, '管理员')
  await nav(b, '我的')
  await tap(b, '社区管理')
  await b.locator('.tabs .tab').nth(2).click()
  await see(b, '用于验收举报处理流程')
  await tap(b, '移除内容')
  await accept(b)
  await see(b, '暂无待处理的举报')
  await b.locator('.tabs .tab').nth(1).click()
  await enter(b, '.editor textarea', '周三会议室开放')
  await tap(b, '保存公告')
  await b.locator('.save[disabled]').waitFor({ state: 'attached' })
  await b.locator('.tabs .tab').first().click()
  await tap(b, '生成邀请码')
  await show(b, '.invitation .code')
  const code = (await b.locator('.invitation .code').innerText()).trim()
  assert.match(code, /^[A-F0-9]{12}$/)
  await home(a)
  await see(a, '周三会议室开放')
  await nav(a, '我的')
  await tap(a, '编辑资料')
  await enter(a, '.editor input', '林沐同学')
  await tap(a, '保存资料')
  await see(a, '林沐同学')
  console.log('PASS topic, image upload, report and removal, announcement, profile change')
  await signOut(a)
  await enter(a, '.access input', code)
  await a.locator('.access input').nth(1).fill('新邻居')
  await tap(a, '加入社区')
  await see(a, '社区话题')
  await b.reload()
  await enter(b, '.search input', '新邻居')
  await tap(b, '停用')
  await accept(b)
  await see(b, '恢复')
  await a.reload()
  await see(a, '当前成员身份已停用')
  assert.equal(await a.locator('.navigation').count(), 0)
  await tap(b, '恢复')
  await accept(b)
  await see(b, '停用')
  await tap(a, '刷新成员状态')
  await see(a, '社区话题')
  await signOut(a)
  await tap(b, '登录码')
  await accept(b)
  await show(b, '#login-code-owner .code')
  const loginCode = await b.locator('#login-code-owner .code').innerText()
  await tap(a, '已有账号，使用登录码')
  await enter(a, '.access input', loginCode.trim())
  await tap(a, '登录')
  await nav(a, '我的')
  await see(a, '新邻居')
  console.log('PASS invite, suspension, restoration, recovery')
  // Delay the response, not the write. Returning from the form must not force a redirect.
  let release
  const waiting = new Promise((done) => {
    release = done
  })
  let started
  const received = new Promise((done) => {
    started = done
  })
  await a.route(
    '**/api/action',
    async (route) => {
      const response = await route.fetch()
      started()
      await waiting
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  await openNew(a, '话题')
  await enter(a, '.headline input', '慢速提交后返回')
  await enter(a, '.body textarea', '这个话题只发一次')
  await tap(a, '发布话题')
  await received
  await a.goBack()
  await show(a, '.navigation')
  const done = a.waitForResponse((r) => r.url().endsWith('/api/action'))
  release()
  await done
  await a.waitForTimeout(410)
  assert.ok(!a.url().includes('/detail'))
  await home(a)
  await see(a, '慢速提交后返回')
  const oldTab = await a.context().newPage()
  oldTab.setDefaultTimeout(5000)
  await oldTab.goto(origin)
  await see(oldTab, '社区话题')
  await switchRole(a, '阿川')
  await oldTab.locator('.post .action').nth(1).click()
  await see(oldTab, '本地体验账号')
  await oldTab.close()
  await a.reload()
  await nav(a, '我的')
  await see(a, '阿川')
  console.log('PASS expired session in a different tab cannot erase the new sign-in')
  // A logged-out direct entry must return to the sign-in view, including on a single-page stack.
  await signOut(a)
  await a.goto(origin + '/#/pages/detail?id=lake')
  await a.reload()
  await see(a, '本地体验账号')
  console.log('PASS delayed post after leaving, logged-out detail link')
  // Topic conclusions: the author appends conclusions, other members read without managing.
  await tap(a, '林沐')
  await see(a, '社区话题')
  await openNew(a, '话题')
  await enter(a, '.headline input', '楼顶花园共建')
  await enter(a, '.body textarea', '聊聊怎么分工照顾这些植物')
  await tap(a, '发布话题')
  await show(a, '.detail')
  await show(a, '.conclusion-panel')
  await show(a, '.empty-conclusion')
  await tap(a, '设置结论')
  await enter(a, '.conclusion-input textarea', '第一次结论')
  await tap(a, '保存结论')
  await see(a, '第一次结论')
  await tap(a, '更新结论')
  await enter(a, '.conclusion-input textarea', '第二次结论')
  await tap(a, '保存结论')
  await see(a, '第二次结论')
  await tap(a, '结论演变（2）')
  await show(a, '.conclusion-history')
  await see(a, '阶段性结论')
  await see(a, '第一次结论')
  console.log('PASS author sets conclusions and unfolds conclusion history')
  await home(a)
  await switchRole(a, '阿川')
  await see(a, '结论：第二次结论')
  await tap(a, '楼顶花园共建')
  await show(a, '.detail')
  await see(a, '第二次结论')
  await tap(a, '结论演变（2）')
  await show(a, '.conclusion-history')
  assert.equal(await a.locator('.conclusion-edit').count(), 0)
  assert.equal(await a.locator('.conclusion-buttons').count(), 0)
  console.log('PASS other members read conclusions without management entries')
  assert.deepEqual(errors, [])
  console.log('PASS no unexpected assets, network requests or page errors')
} catch (error) {
  for (const [i, ctx] of contexts.entries())
    for (const p of ctx.pages()) {
      console.log('context', i, p.url(), (await p.locator('body').innerText()).slice(-470))
      await shot(p, 'fail-' + i)
    }
  console.log('issues', errors)
  throw error
} finally {
  await browser?.close()
  server.close()
}

// Disposable local Worker, the H5 interface and the store compiled into the mini program.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'

export async function exerciseEngagement({ page, site, store, until, web, discussion, feedback }) {
  const { state } = store
  assert.equal(state.topicTools, true)
  const item = (id) => state.entries.find((e) => e.id === id)
  const field = (sel) => page.locator(sel)
  const click = (sel) => field(sel).click()
  const visible = (sel) => field(sel).waitFor({ state: 'visible' })
  const text = (sel, value) => field(sel).filter({ hasText: value }).first().waitFor()
  mkdirSync('.qa/topics', { recursive: true })
  const capture = async (name) => {
    await page.locator('uni-toast').first().waitFor({ state: 'hidden' })
    const clipped = await page.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll(
          '.topic-engagement,.topic-progress,.follow-list,.topic-respond,.kinds,.kind,.post-preview,.interest-list,.follow-settings,.post-content',
        ),
      ]
        .filter((e) => e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 2)
        .map((e) => e.className),
    )
    assert.deepEqual(clipped, [], name + ' overflow')
    await page.screenshot({ path: '.qa/topics/' + name + '.png', animations: 'disabled' })
  }
  async function detail(id) {
    await page.goto(site.origin + '/#/pages/detail?id=' + id)
    await page.reload()
    await visible('.detail .topic-engagement')
  }
  const home = async () => {
    await page.goto(site.origin + '/')
    await page.reload()
    await visible('.feed-tools')
  }
  const create = async (topicType, title) => {
    const { entryId } = await web('createTopic', {
      kind: 'topic',
      topicType,
      title,
      body:
        topicType === 'help'
          ? '准备下周的作品演示，借用之前需要先登记吗？'
          : '每周花一小时试用彼此的产品，把最想改的一处写给对方。',
      category: '项目合作',
    })
    await until(() => !!item(entryId), 'Did not receive ' + topicType)
    return entryId
  }
  await web('topicProgress', {
    entryId: feedback,
    version: item(feedback).topic.version,
    status: 'processing',
    note: '复查时发现还需要检查开关。',
  })
  await until(() => item(feedback).topic.status === 'processing', 'MP missed reopening')
  await detail(feedback)
  await click('.topic-claim')
  await until(() => !!item(feedback).engagement?.handlerId, 'claim missing on MP')
  await click('.topic-respond')
  await text('.topic-follow', '已关注')
  await click('.topic-follow')
  await click('.follow-mode[data-mode="progress"]')
  await text('.follow-info', '有进展就提醒')
  await until(() => item(feedback).engagement.responseCount === 1, 'feedback total not synced')
  assert.equal(item(feedback).engagement.follow, undefined)
  assert.equal(item(feedback).engagement.interestIds, undefined)
  await field('.topic-engagement').scrollIntoViewIfNeeded()
  await capture('new-feedback')
  await click('.topic-respond')
  await text('.topic-respond', '我也遇到')
  await home()
  await text('.mode', '我参与的')
  await field('.mode').filter({ hasText: '我参与的' }).click()
  await field('.relations .choice').filter({ hasText: '我关注的' }).click()
  await text('.post .subject', '借阅区灯泡损坏')
  await click('.create:visible')
  await page.getByText('发动态 · 晒近况，打个招呼', { exact: true }).click()
  await visible('.add-note-title')
  assert.equal(await field('.headline input:visible').count(), 0)
  const note = '窗边的第一杯咖啡，今天在营里见。'
  await field('.body textarea').fill(note)
  await click('.kind-topic')
  assert.equal(await field('.body textarea').inputValue(), note)
  await click('.kind-note')
  await click('.save-post')
  await page.reload()
  await visible('.restore-post')
  await click('.restore-post')
  if (await field('.uni-modal__btn_primary').isVisible()) await click('.uni-modal__btn_primary')
  await page.waitForFunction((value) => document.querySelector('.body textarea')?.value === value, note)
  await click('.preview-post')
  await text('.post-content', note)
  await capture('new-note')
  await click('.post-preview .post-link')
  await click('.composer .publish')
  await until(() => state.entries.some((e) => e.kind === 'note' && e.body === note), 'saved note missing')
  const saved = state.entries.find((e) => e.body === note)
  assert.equal(saved.clientPostId, undefined)
  assert.equal(saved.title, '')
  await home()
  await field('.mode').filter({ hasText: '新鲜动态' }).click()
  await text('.note-body', note)
  await field('.chip').filter({ hasText: '日常闲聊' }).click()
  await field('.mode').filter({ hasText: '社区话题' }).click()
  await text('.chip.current', '日常闲聊')
  console.log(
    'PASS claim, anonymous response and follow settings, participation picker, draft, preview, no-title note, retained category',
  )
  await page.setViewportSize({ width: 1366, height: 910 })
  await detail(discussion)
  await store.act('topicFollow', { entryId: discussion, mode: 'result' })
  await click('.summary-edit')
  const summary = '大家一致推荐先试读，再固定每周分享的时间。'
  await field('.summary-note textarea').fill(summary)
  await click('.summary-submit')
  await text('.summary-copy', summary)
  await until(() => item(discussion).engagement?.summary === summary, 'MP missing summary')
  assert.equal(state.notices.filter((n) => n.entryId === discussion && n.text.includes('小结')).length, 1)
  const help = await create('help', '如何申请使用投影仪？')
  const reply = await store.act('comment', { entryId: help, body: '到一楼前台登记就可以借用。' })
  await detail(help)
  await click('.topic-accept')
  await text('.accepted-answer', '到一楼前台')
  await until(() => item(help).engagement?.acceptedId === reply.commentId, 'MP missing accepted comment')
  await page.evaluate(() => window.scrollTo(0, 0))
  await capture('new-accepted')
  await click('.topic-reopen')
  await until(() => item(help).topic.status === 'seeking', 'MP missing reopened question')
  const team = await create('recruit', '周三互评作品，还缺一位伙伴')
  await store.act('topicRespond', { entryId: team, enabled: true })
  assert.equal(item(team).engagement.interestIds, undefined)
  await detail(team)
  await click('.interest-toggle')
  await text('.interest-person', state.me.name)
  await visible('.interest-contact')
  await capture('new-team')
  await store.act('topicRespond', { entryId: team, enabled: false })
  await field('.interest-contact').waitFor({ state: 'detached' })
  await home()
  await text('.follow-title', '借阅区灯泡损坏')
  await field('.follow-row').filter({ hasText: '借阅区灯泡损坏' }).first().click()
  await click('.topic-follow')
  await click('.follow-mode[data-mode="off"]')
  await text('.topic-follow', '关注话题')
  console.log(
    'PASS web and MP summary, acceptance, reopen, private contact list and live withdrawal, sidebar and unfollow',
  )
}

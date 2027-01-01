// Local rehearsal only. The mini program and production Worker never import this file.
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createInterface } from 'node:readline'
import { spawnSync } from 'node:child_process'
import { runtimeSite } from '../tests/runtime.mjs'

export async function reviewSite({ review = false } = {}) {
  const site = await runtimeSite({
    review,
    outboundService: () => new Response(null, { status: 403 }),
  })
  try {
    const url = new URL(site.origin)
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port)
      throw Error('审核演练只允许本机回环地址')
    const post = async (path, data, member) => {
      const r = await fetch(site.origin + '/api/' + path, {
        method: 'POST',
        redirect: 'error',
        headers: {
          Origin: site.origin,
          'Content-Type': 'application/json',
          ...(member && { Authorization: 'Bearer ' + member.token }),
        },
        body: JSON.stringify(data),
      })
      if (!r.ok) throw Error('演练数据初始化失败（' + path + '，' + r.status + '）')
      return r.json()
    }
    const action = (member, type, data = {}) => post('action', { ...data, type }, member)
    const admin = await post('login', { invite: site.code, name: '营里前台 · 演练' })
    const invite = async () => (await action(admin, 'invite')).invite
    const join = async (name) => post('login', { invite: await invite(), name })
    const host = await join('小栗 · 活动发起人')
    const reviewer = await join('阿禾 · 审核体验')
    await action(admin, 'announcement', { text: '本机演练 · 全部为虚构账号与样例，请勿付款或前往现场。' })
    const publish = (kind, title, body, options = {}) =>
      action(host, 'create', {
        kind,
        title,
        body,
        category: '兴趣生活',
        ...options,
      })
    const tomorrow = Math.floor((Date.now() + 8 * 3600000) / 86400000) * 86400000 + 86400000 + 11 * 3600000
    const schedule = {
      location: '共享客厅（演练）',
      startsAt: tomorrow,
      deadline: tomorrow - 1800000,
      capacity: 8,
    }
    const free = await publish(
      'event',
      '沿运河散步，认识新邻居',
      '模拟活动，报名后可以进入活动群，也可直接退出。',
      { ...schedule, category: '运动户外' },
    )
    const paid = await publish('event', '周末手冲体验课', '仅演练报名与退款提示，不收取任何费用。', {
      ...schedule,
      startsAt: tomorrow + 86400000,
      deadline: tomorrow + 82800000,
      feeFen: 1990,
      payNote: '模拟账单，请勿实际转账。',
    })
    const topic = await publish('topic', '共享客厅的灯光可以再亮一些吗？', '欢迎补充日常使用时的感受。', {
      topicType: 'feedback',
    })
    await action(admin, 'comment', { entryId: topic.entryId, body: '已记录，欢迎一起讨论。' })
    await action(host, 'createListing', {
      category: '闲置',
      title: '闲置的手冲壶',
      body: '这是本地橱窗样例，没有实际交易。',
      priceFen: 0,
      contact: '演练成员 · 仅站内私聊',
    })
    await action(host, 'chat', {
      op: 'send',
      kind: 'direct',
      targetId: reviewer.state.me.id,
      clientId: randomUUID(),
      body: '欢迎体验营里见。可以用这条模拟消息体验举报和拉黑。',
    })
    const issue = async (account = reviewer) => (await action(account, 'deviceCode')).invite
    return {
      origin: site.origin,
      appid: site.appid, // runtimeSite issues a random fixture ID for local WeChat requests.
      close: site.close,
      issue,
      invite,
      action,
      join,
      admin,
      host,
      reviewer,
      freeId: free.entryId,
      paidId: paid.entryId,
    }
  } catch (e) {
    await site.close()
    throw e
  }
}

async function main() {
  const project = resolve(import.meta.dirname, '..')
  const built = spawnSync(process.execPath, ['scripts/build-shared.mjs', '--review-local'], {
    cwd: project,
    stdio: 'inherit',
    env: {
      ...process.env,
      DN_MP_APPID: '',
      DN_ENABLE_WECHAT_LOGIN: '0',
      DN_ENABLE_IMAGE_COS: '0',
      DN_WEB_ASSET_HISTORY: '',
      DN_IMAGE_CDN_ORIGIN: 'https://images.example.invalid',
      DN_WEB_ORIGIN: 'https://web.example.invalid',
    },
  })
  if (built.status !== 0) throw Error('本地演练构建失败')
  const site = await reviewSite({ review: true })
  let line
  try {
    console.log('\nDN营里见 · 本机审核演练　' + site.origin)
    console.log('选择「已有账号 → 12 位登录码」后输入。仅供本机使用，10 分钟内有效。')
    console.log('体验成员　' + (await site.issue()))
    console.log('按回车可换码，输入 host 可切换发起人，invite 生成新人邀请码，q 结束并销毁演练库。')
    line = createInterface({ input: process.stdin, output: process.stdout })
    for await (const answer of line) {
      const mode = answer.trim()
      if (mode === 'q') break
      if (mode === 'invite') console.log('本机一次性邀请码　' + (await site.invite()))
      else if (mode === 'host') console.log('发起人登录码　' + (await site.issue(site.host)))
      else console.log('体验成员　' + (await site.issue()))
    }
  } finally {
    line?.close()
    await site.close()
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main()

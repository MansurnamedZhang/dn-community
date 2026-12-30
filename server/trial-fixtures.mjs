import { randomUUID } from 'node:crypto'
import { chatRequest } from './chat.mjs'
import { logout, startSession } from './community.mjs'
import { saveFee } from './event-fees.mjs'
import { profile, publication } from './input.mjs'
import { listingAction } from './listings.mjs'
import { insertComment, insertEntry, insertMember } from './repository.mjs'

const day = 86400000
const hour = 3600000

// The caller owns the isolated database and its initialization transaction.
export function seedTrial(sql, now, expiresAt) {
  if (
    sql.get('SELECT 1 FROM members LIMIT 1') ||
    sql.get('SELECT 1 FROM invites LIMIT 1') ||
    sql.get('SELECT 1 FROM access_codes LIMIT 1') ||
    sql.get("SELECT 1 FROM settings WHERE announcement<>''")
  )
    throw new Error('仅可在空白测试社区中初始化体验数据')
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(expiresAt) || expiresAt <= now)
    throw new Error('体验有效期无效')

  sql.run(
    'INSERT INTO settings(id,announcement) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET announcement=excluded.announcement',
    '独立测试社区 · 所有示例均为虚构。请勿填写个人隐私信息、前往现场或转账，模拟收费无需实际付款。',
  )
  // Drafts and templates on a shared device are keyed by the signed-in member ID.
  function member(name, avatar, bio, tags, role = 'member') {
    const user = { id: randomUUID(), role, active: true, ...profile({ name, avatar, bio, tags }) }
    insertMember(sql, user)
    return user
  }
  const guest = member('阿禾 · 体验成员', 16, '喜欢散步和阅读。', ['阅读', '户外'])
  const host = member('小栗 · 活动发起人', 13, '喜欢手冲咖啡，也喜欢拍照。', ['咖啡', '摄影'])
  const admin = member('小满 · 测试管理员', 2, '负责整理社区建议。', ['社区运营'], 'admin')

  function publish(input) {
    const { entry } = publication(input, host.id, now)
    insertEntry(sql, entry)
    saveFee(sql, entry, input)
    return entry.id
  }
  // Keep both kinds open through expiry, even for a trial lasting only seconds.
  function nextEvening(time) {
    return (Math.floor((time + 8 * hour) / day) + 1) * day + 11 * hour // 19:00 Beijing
  }
  function events(time, walk, workshop) {
    const startsAt = nextEvening(time)
    publish({
      kind: 'event',
      category: '运动户外',
      title: walk,
      body: '虚构的免费活动。报名后可以进入活动群，也可以退出报名，请勿前往现场。',
      location: '河畔步道（虚构）',
      startsAt,
      deadline: startsAt - hour,
      capacity: 12,
    })
    publish({
      kind: 'event',
      category: '兴趣生活',
      title: workshop + '（模拟收费，无需付款）',
      body: '仅供体验报名和账单流程，无需实际付款，请勿转账或前往现场。',
      location: '共享客厅（虚构）',
      startsAt: startsAt + day,
      deadline: startsAt + day - hour,
      capacity: 8,
      feeFen: 1990,
      payNote: '模拟账单，无需实际付款，请勿转账。',
    })
  }
  events(now, '沿河散步，认识新邻居', '手冲咖啡入门')
  events(Math.max(expiresAt, now + 2 * day), '散步拍照，记录河边的光影', '咖啡风味品鉴')

  const topic = publish({
    kind: 'topic',
    category: '邻里互助',
    topicType: 'feedback',
    title: '共享客厅可以加一盏阅读灯吗？',
    body: '傍晚靠窗的位置有点暗，大家觉得落地灯放在哪儿合适？',
  })
  insertComment(sql, {
    id: randomUUID(),
    entryId: topic,
    authorId: admin.id,
    body: '已记下建议。放在书架旁边，坐在沙发上也能看清书页，大家觉得呢？',
    createdAt: now,
  })
  publish({
    kind: 'note',
    category: '日常闲聊',
    body: '今天把旧地图裁成了书签，翻开书就能看到上次散步的路线。你们都用什么当书签？',
  })
  listingAction(
    sql,
    host,
    {
      type: 'createListing',
      category: '闲置',
      title: '闲置手冲壶（体验样例）',
      body: '虚构的闲置物品，仅供体验橱窗功能，无实际交易。',
      priceFen: 0,
      contact: '仅限测试社区内私聊，请勿发送个人信息。',
    },
    now,
  )

  // Use a temporary random session only inside this transaction.
  const authorization = 'Bearer ' + startSession(sql, host.id, Date.now()).token
  try {
    chatRequest(sql, authorization, {
      op: 'send',
      kind: 'direct',
      targetId: guest.id,
      clientId: randomUUID(),
      body: '阿禾，欢迎来体验！这里可以试发私聊消息。对方为虚构成员，请勿发送个人信息。',
    })
  } finally {
    logout(sql, authorization)
  }
  return guest.id
}

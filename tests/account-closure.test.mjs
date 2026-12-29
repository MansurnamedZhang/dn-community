import assert from 'node:assert/strict'
import test from 'node:test'
import {
  blankSeed,
  openDatabase,
  insertMember,
  insertEntry,
  insertComment,
  insertNotice,
} from '../server/database.mjs'
import { closeAccount, isClosed, closureSchema } from '../server/account-closure.mjs'
import { authenticated, login, startSession } from '../server/community.mjs'
import { currentSession, digest, issueCode } from '../server/access.mjs'
import { identityAction } from '../server/identity.mjs'
import { currentAgent } from '../server/agent-keys.mjs'
import { chatRequest } from '../server/chat.mjs'

const now = 1800000000000
const confirmation = { type: 'closeAccount', memberId: 'member', confirmation: '确认注销' }

function fixture(t) {
  t.mock.timers.enable({ apis: ['Date'], now })
  const sql = openDatabase(':memory:', blankSeed)
  t.after(() => sql.close())
  const write = (fn) => sql.transaction(true, fn)
  const tokens = {}
  for (const id of ['member', 'other', 'admin']) {
    insertMember(sql, {
      id,
      name: id,
      role: id === 'admin' ? 'admin' : 'member',
      active: true,
      avatar: 8,
      tags: ['tag-' + id],
      bio: 'bio-' + id,
      offer: 'offer-' + id,
      seek: 'seek-' + id,
    })
    tokens[id] = 'Bearer ' + write(() => startSession(sql, id, now)).token
  }
  function act(id, input) {
    return write(() => authenticated(sql, tokens[id], input, { shared: true }))
  }
  function close(id = 'member', input = confirmation) {
    return write(() => closeAccount(sql, currentSession(sql, tokens[id]).me, input, now))
  }
  function entry(id, authorId, fields = {}) {
    insertEntry(sql, {
      id,
      authorId,
      kind: 'event',
      title: 'title-' + id,
      body: 'body-' + id,
      category: '兴趣生活',
      location: 'location-' + id,
      images: [],
      attendees: [],
      likes: [],
      createdAt: now - 5000,
      startsAt: now - 1000,
      deadline: now - 2000,
      capacity: 1,
      ...fields,
    })
  }
  function bill(id, memberId, status, deadline = now - 1) {
    sql.run("INSERT OR IGNORE INTO event_fees VALUES(?,100,'私密收款说明')", id)
    const payment = id + '-' + status
    sql.run(
      'INSERT INTO event_payments VALUES(?,?,?,?,?,?)',
      payment,
      id,
      memberId,
      status,
      now - 3000,
      now - 2000,
    )
    sql.run('INSERT INTO event_payment_terms VALUES(?,?,?)', payment, deadline, 'title-' + id)
    return payment
  }
  return { sql, write, tokens, act, close, entry, bill }
}

test('限定本人和准确确认词，管理员和停用账号转人工，事务失败不留下部分注销状态', (t) => {
  const { sql, close, tokens } = fixture(t)
  sql.run(closureSchema)
  assert.throws(() => close('other'), { status: 403 })
  assert.throws(() => close('member', { ...confirmation, confirmation: '确认注销 ' }), { status: 400 })
  assert.throws(() => close('admin', { ...confirmation, memberId: 'admin' }), /管理员.*社区前台/)
  sql.run("UPDATE members SET active=0 WHERE id='member'")
  assert.throws(() => close(), /社区前台或站内管理员/)
  sql.run("UPDATE members SET active=1 WHERE id='member'")
  sql.run("INSERT INTO admission_sites VALUES('site','admin','前台','dynamic',1,0,?,'seed',NULL)", now + 5000)
  sql.run(
    "INSERT INTO admission_claims VALUES('joined','hash','site','joined',0,1,NULL,'常驻',NULL,'member')",
  )
  sql.run(
    "CREATE TRIGGER fail_close BEFORE INSERT ON closed_accounts BEGIN SELECT RAISE(ABORT,'rollback'); END",
  )
  assert.throws(() => close(), /rollback/)
  assert.equal(isClosed(sql, 'member'), false)
  assert.equal(sql.get("SELECT status FROM admission_claims WHERE memberId='member'").status, 'joined')
  assert.equal(sql.get('SELECT 1 FROM admission_closed_counts'), undefined)
  assert.equal(currentSession(sql, tokens.member).me.bio, 'bio-member')
  assert.equal(sql.get('SELECT COUNT(*) AS n FROM sessions').n, 3)
})

test('注销接口仅返回成功标记，各端旧会话、配对、设备码、入驻重试与 Agent 均失效，无法切换或恢复', (t) => {
  const { sql, close, write, tokens, act } = fixture(t)
  const another = 'Bearer ' + write(() => startSession(sql, 'member', now)).token
  const identity = (input, memberRoute = false) =>
    write(() =>
      identityAction(sql, memberRoute ? tokens.member : null, input, {
        memberRoute,
        now,
        identityHash: 'wx-member',
        wechatEnabled: true,
      }),
    )
  const pair = identity({ op: 'pairStart' })
  identity({ op: 'pairDecision', ticket: pair.ticket, approve: true }, true)
  identity({ op: 'wxBind' }, true)
  const device = issueCode(sql, 'device', 'member').invite
  const recovery = issueCode(sql, 'recovery', 'member').invite
  const oldCode = '123456789ABC'
  sql.run("INSERT INTO invites VALUES(?,'member')", digest(oldCode))
  sql.run("INSERT INTO member_badges VALUES('member','测试马甲','blue',1)")
  const agent = 'dn_agent_' + 'a'.repeat(43)
  sql.run("INSERT INTO agent_keys VALUES('key','member',?,'助手','[]',0,?,NULL)", digest(agent), now + 5000)
  sql.run("INSERT INTO agent_receipts VALUES('key','request','s','secret',?)", now + 5000)
  const claim = 'b'.repeat(64)
  const deviceKey = 'c'.repeat(64)
  sql.run("INSERT INTO admission_sites VALUES('site','admin','前台','review',5,0,?,'seed',NULL)", now + 5000)
  sql.run(
    "INSERT INTO admission_claims VALUES('joined',?,'site','joined',0,?,NULL,'常驻',NULL,'member')",
    digest(claim),
    now - 1,
  )
  sql.run("INSERT INTO admission_devices VALUES(?,?,?,'nonce')", digest(claim), digest(deviceKey), now + 5000)
  sql.run(
    "INSERT INTO admission_claims VALUES('stale','stale-hash','site','approved',0,?,'{}','常驻','wx-member',NULL)",
    now + 5000,
  )
  sql.run(
    "INSERT INTO admission_claims VALUES('pending','pending-hash','site','pending',0,?,'{}','常驻','wx-member',NULL)",
    now + 5000,
  )
  assert.deepEqual(act('member', confirmation), { closed: true })
  const counts = sql.get('SELECT * FROM admission_closed_counts')
  assert.deepEqual({ ...counts }, { siteId: 'site', joinedCount: 1 })
  assert.equal(isClosed(sql, 'member'), true)
  assert.equal(isClosed(sql, 'other'), false)
  assert.deepEqual(
    { ...sql.get("SELECT * FROM members WHERE id='member'") },
    {
      id: 'member',
      name: '已注销成员',
      role: 'member',
      active: 0,
      avatar: 1,
      bio: '',
      tags: '[]',
      seek: '',
      offer: '',
    },
  )
  for (const table of [
    'invites',
    'access_codes',
    'wechat_links',
    'identity_pairs',
    'member_badges',
    'agent_keys',
    'agent_receipts',
    'admission_claims',
    'admission_devices',
  ])
    assert.equal(sql.get('SELECT 1 FROM ' + table), undefined, table)
  for (const token of [tokens.member, another])
    assert.throws(() => currentSession(sql, token), { status: 401 })
  assert.throws(() => currentAgent(sql, 'Bearer ' + agent), { status: 401 })
  assert.throws(() => close(), { status: 401 })
  for (const invite of [device, recovery])
    assert.throws(() => write(() => login(sql, { invite }, { shared: true })), { status: 400 })
  assert.throws(() => write(() => login(sql, { invite: oldCode })), { status: 400 })
  assert.deepEqual(identity({ op: 'pairPoll', ticket: pair.ticket, secret: pair.secret }), {
    status: 'expired',
  })
  assert.deepEqual(identity({ op: 'venuePoll', claim, deviceKey }), { status: 'expired' })
  assert.deepEqual(identity({ op: 'wxLogin' }), { status: 'unbound' })
  assert.throws(() => write(() => login(sql, { demo: 'member' })), /注销|不存在/)
  assert.throws(
    () => act('admin', { type: 'membership', memberId: 'member', active: true }),
    /注销|未找到|不存在/,
  )
  for (const id of ['other', 'admin']) {
    const { state } = act(id)
    assert.equal(state.me.id, id)
    assert.ok(!state.members.some((m) => m.id === 'member'))
  }
  const registration = issueCode(sql, 'invite')
  const fresh = write(() => login(sql, { ...registration, name: 'member' }, { shared: true }))
  assert.notEqual(fresh.state.me.id, 'member')
  assert.equal(fresh.state.me.bio, '')
  assert.equal(isClosed(sql, 'member'), true)
  assert.throws(() => currentSession(sql, tokens.member), { status: 401 })
  assert.deepEqual(sql.all('PRAGMA foreign_key_check'), [])
})

test('已开始但未结束的主办、双方待核款、已取消未标记和仍在原退款期的订单均阻止注销', (t) => {
  const { sql, entry, bill, close } = fixture(t)
  entry('running', 'member')
  sql.run(
    "INSERT INTO event_programs(entryId,data) VALUES('running',?)",
    JSON.stringify({ endsAt: now + 5000 }),
  )
  assert.throws(() => close(), /主办.*结束/)
  sql.run("UPDATE entries SET cancelled=1 WHERE id='running'")
  entry('guest', 'other')
  for (const [id, payer] of [
    ['running', 'other'],
    ['guest', 'member'],
  ]) {
    for (const status of ['pending', 'reported', 'reported_exit', 'refund_requested', 'paid']) {
      const payment = bill(id, payer, status, now + 10)
      if (status === 'pending') sql.run('INSERT INTO event_payment_exits VALUES(?,?,NULL)', payment, now)
      assert.throws(() => close(), {
        status: 409,
        message: status === 'paid' ? /退款申请期/ : /社区前台或站内管理员/,
      })
      assert.equal(sql.get('SELECT status FROM event_payments WHERE id=?', payment).status, status)
      sql.run('DELETE FROM event_payments WHERE id=?', payment)
    }
  }
  assert.equal(isClosed(sql, 'member'), false)
})

test('已结账活动仅留核款关联，其他主办的活动、收款说明和已结订单保持完整', (t) => {
  const { sql, entry, bill, close, act } = fixture(t)
  entry('mine', 'member', { attendees: ['other'], likes: ['admin'] })
  entry('theirs', 'other', { attendees: ['member'] })
  bill('mine', 'other', 'paid')
  bill('mine', 'admin', 'refunded')
  bill('theirs', 'member', 'paid')
  sql.run("INSERT INTO images VALUES('photo','mine','image/png',X'01')")
  const before = sql.all('SELECT * FROM event_payments ORDER BY id')
  close()
  assert.deepEqual(sql.all('SELECT * FROM event_payments ORDER BY id'), before)
  assert.equal(sql.get("SELECT payNote FROM event_fees WHERE entryId='theirs'").payNote, '私密收款说明')
  assert.equal(sql.get("SELECT payNote FROM event_fees WHERE entryId='mine'").payNote, '')
  assert.ok(!sql.get("SELECT 1 FROM event_payment_terms WHERE refundTitle='title-mine'"))
  assert.equal(sql.get("SELECT hidden FROM event_controls WHERE entryId='mine'").hidden, 1)
  assert.ok(!sql.get('SELECT 1 FROM images'))
  for (const id of ['other', 'admin']) {
    const { state } = act(id)
    assert.doesNotMatch(JSON.stringify(state), /title-mine|location-mine|body-mine|bio-member/)
    assert.equal(state.entries.find((e) => e.id === 'theirs').title, 'title-theirs')
  }
  assert.equal(act('other').state.entries.find((e) => e.id === 'mine').payments[0].id, 'mine-paid')
  assert.equal(act('admin').state.entries.find((e) => e.id === 'mine').payments[0].id, 'mine-refunded')
  assert.throws(() => act('admin', { type: 'remove', entryId: 'mine', version: 1 }), { status: 409 })
  assert.throws(() => act('admin', { type: 'setEventHidden', entryId: 'mine', hidden: false, version: 1 }), {
    status: 409,
  })
  assert.deepEqual(sql.all('PRAGMA foreign_key_check'), [])
})

test('同名、改名和历史通知，仅清理关联的通知、帖子、评论、举报、橱窗、衍生图片和镜像密钥', (t) => {
  const { sql, entry, close, act } = fixture(t)
  entry('note', 'member', { kind: 'note' })
  entry('post', 'other', { kind: 'note' })
  sql.run("INSERT INTO listings VALUES('sale','member','橱窗','详情','类别','[]',0,5,'私密联络','sold',1)")
  sql.run("INSERT INTO images VALUES('image','note','image/png',X'01')")
  sql.run("INSERT INTO listing_images VALUES('listing-image','sale','image/png',X'02')")
  sql.run("INSERT INTO image_index(source,imageRef,thumb,thumbData) VALUES('image','image','thumb',X'03')")
  sql.run("INSERT INTO image_mirror(id,thumbRef,secret) VALUES('thumb','thumb',randomblob(32))")
  sql.run("INSERT INTO image_mirror_objects(id,live) VALUES('thumb','thumb')")
  sql.run("INSERT INTO listing_reports VALUES('report','sale',NULL,'other','原因',0,'摘录')")
  const notice = (id, text, entryId = 'post') =>
    insertNotice(sql, {
      id,
      text,
      entryId,
      userId: 'other',
      read: false,
      createdAt: now,
    })
  notice('listing', '橱窗通知', null)
  sql.run("INSERT INTO listing_notices VALUES('listing','sale')")
  notice('own-entry', '标题通知', 'note')
  notice('legacy', '以前 评论了你的内容：旧评论')
  insertComment(sql, { id: 'previous', authorId: 'member', entryId: 'post', body: '旧评论', createdAt: now })
  act('member', { type: 'like', entryId: 'post' })
  const { commentId } = act('member', { type: 'comment', entryId: 'post', body: '隐私内容' })
  act('other', { type: 'comment', entryId: 'post', body: '保留的回复', replyTo: commentId })
  act('other', { type: 'report', entryId: 'post', commentId, reason: '对评论的举报' })
  act('member', { type: 'report', entryId: 'post', reason: '本人的举报' })
  sql.run("UPDATE members SET name='同名' WHERE id IN ('member','admin')")
  notice('ambiguous', '同名 赞了你的内容')
  notice('repeated', '同名 评论了你的内容：收到')
  for (const authorId of ['member', 'admin'])
    insertComment(sql, { id: authorId, authorId, entryId: 'post', body: '收到', createdAt: now })
  act('admin', { type: 'comment', entryId: 'post', body: '保留的评论' })
  close()
  for (const table of [
    'images',
    'image_index',
    'image_mirror',
    'listing_images',
    'listings',
    'listing_reports',
    'reports',
    'likes',
  ])
    assert.ok(!sql.get('SELECT 1 FROM ' + table), table)
  assert.equal(sql.get("SELECT live FROM image_mirror_objects WHERE id='thumb'").live, null)
  const { state } = act('other')
  assert.deepEqual(
    state.entries.map((e) => e.id),
    ['post'],
  )
  assert.equal(state.comments.find((c) => c.body === '保留的回复').replyTo, 'deleted')
  assert.equal(state.comments.length, 3)
  assert.deepEqual(
    state.notices.map((n) => n.text).sort(),
    ['同名 评论了你的内容：保留的评论', '同名 赞了你的内容', '同名 评论了你的内容：收到'].sort(),
  )
  assert.doesNotMatch(JSON.stringify(state), /隐私内容|旧评论|私密联络/)
  assert.deepEqual(sql.all('PRAGMA foreign_key_check'), [])
})

test('退出活动后删除答卷、嘉宾与受邀记录，释放名额并按顺序通知候补', (t) => {
  const { sql, entry, close, act } = fixture(t)
  entry('wait', 'other', { attendees: ['member'], startsAt: now + 100000, deadline: now + 90000 })
  const program = {
    endsAt: now + 200000,
    blocks: [
      { type: 'guest', memberId: 'member', text: '嘉宾隐私' },
      { type: 'text', text: '保留的内容' },
    ],
    rules: {
      mode: 'invite',
      invitees: ['member', 'admin'],
      roles: [],
      minimum: 1,
      waitlist: true,
      roster: 'participants',
      questions: [],
    },
  }
  sql.run("INSERT INTO event_programs(entryId,data) VALUES('wait',?)", JSON.stringify(program))
  sql.run(`INSERT INTO event_requests(id,entryId,memberId,answers,status,createdAt,agreed)
    VALUES('form','wait','member','[["答卷隐私"]]','joined',1,0),('next','wait','admin','[]','waiting',2,0)`)
  sql.run("INSERT INTO event_reconfirmations VALUES('form')")
  close()
  assert.ok(!sql.get('SELECT 1 FROM event_reconfirmations'))
  assert.ok(!sql.get("SELECT 1 FROM event_requests WHERE memberId='member'"))
  assert.equal(sql.get("SELECT status FROM event_requests WHERE id='next'").status, 'offered')
  const { state } = act('other')
  const event = state.entries[0]
  assert.deepEqual(event.program.rules.invitees, ['admin'])
  assert.deepEqual(event.program.blocks, [{ type: 'text', text: '保留的内容' }])
  assert.equal(event.eventVersion, 1)
  assert.equal(event.attendeeCount, 0)
  assert.doesNotMatch(JSON.stringify(state), /答卷隐私|嘉宾隐私/)
  assert.match(act('admin').state.notices[0].text, /空出了名额/)
  assert.deepEqual(sql.all('PRAGMA foreign_key_check'), [])
})

test('管理员停用报名者后生成的退出通知，在报名者恢复、改名并注销后不再披露旧昵称', (t) => {
  const { entry, act } = fixture(t)
  entry('future', 'other', { startsAt: now + 100000, deadline: now + 90000 })
  const rename = (name) => act('member', { type: 'profile', name, avatar: 1, tags: [] })
  rename('报名旧昵称')
  act('member', { type: 'join', entryId: 'future' })
  const change = (active) => act('admin', { type: 'membership', memberId: 'member', active })
  change(false)
  const notices = () => act('other').state.notices
  assert.ok(notices().some((n) => n.entryId === 'future' && n.text.includes('报名旧昵称 已退出活动')))
  change(true)
  rename('恢复后改名')
  assert.ok(notices().some((n) => n.text.includes('报名旧昵称 已退出活动')))
  assert.deepEqual(act('member', confirmation), { closed: true })
  assert.ok(!notices().some((n) => n.text.includes('报名旧昵称')))
})

test('主动退出触发别人的候补留位，退出者注销后仍保留原通知与待确认席位', (t) => {
  const { sql, entry, act } = fixture(t)
  entry('queue', 'other', { startsAt: now + 100000, deadline: now + 90000, attendees: ['member'] })
  const program = {
    endsAt: now + 200000,
    blocks: [],
    rules: { mode: 'direct', roles: [], questions: [], minimum: 1, waitlist: true, roster: 'members' },
  }
  sql.run("INSERT INTO event_programs(entryId,data) VALUES('queue',?)", JSON.stringify(program))
  act('admin', { type: 'applyEvent', entryId: 'queue', version: 0, answers: [], waitlist: true })
  act('member', { type: 'leave', entryId: 'queue' })
  const recipient = () => act('admin').state
  const before = recipient()
  const offer = before.notices.find((n) => n.entryId === 'queue' && n.text.includes('空出了名额'))
  assert.ok(offer)
  assert.equal(before.entries[0].admission.mine.status, 'offered')
  assert.deepEqual(act('member', confirmation), { closed: true })
  const after = recipient()
  assert.deepEqual(after.entries[0].admission.mine, before.entries[0].admission.mine)
  assert.deepEqual(
    after.notices.find((n) => n.id === offer.id),
    offer,
  )
})

for (const actor of ['other', 'admin']) {
  test('已结账付款人注销后，' + (actor === 'admin' ? '管理员' : '主办') + '不能通过删除活动移除订单', (t) => {
    const { sql, entry, bill, act } = fixture(t)
    entry('settled', 'other', { attendees: ['member'] })
    const paymentId = bill('settled', 'member', 'paid')
    const receipt = () => sql.get('SELECT * FROM event_payments WHERE id=?', paymentId)
    const original = receipt()
    assert.equal(original.status, 'paid')
    assert.deepEqual(act('member', confirmation), { closed: true })
    assert.deepEqual(receipt(), original)
    const event = act(actor).state.entries.find((e) => e.id === 'settled')
    assert.ok(event)
    assert.throws(() => act(actor, { type: 'remove', entryId: event.id, version: event.eventVersion ?? 0 }), {
      status: 409,
      message: /已注销成员的结算记录/,
    })
    assert.deepEqual(receipt(), original)
    assert.deepEqual(sql.all('PRAGMA foreign_key_check'), [])
  })
}

test('管理员取消下架活动后，主办核实未收款并注销，报名人的无链接通知不再披露活动标题', (t) => {
  const { entry, bill, act } = fixture(t)
  const entryId = 'private-title'
  const title = '主办的私密活动名'
  entry(entryId, 'member', { title, startsAt: now + 100000, deadline: now + 90000, attendees: ['other'] })
  const paymentId = bill(entryId, 'other', 'pending', now + 100000)
  act('admin', { type: 'setEventHidden', entryId, hidden: true, version: 0 })
  act('admin', { type: 'cancel', entryId, version: 1 })
  const guest = () => act('other').state
  const cancellation = guest().notices.find((n) => !n.entryId && n.text.includes('已取消'))
  assert.ok(cancellation?.text.includes(title))
  const payment = guest().closedPayments.find((p) => p.id === paymentId)
  assert.equal(payment.status, 'cancelled_pending')
  act('member', {
    type: 'closeUnpaid',
    entryId,
    paymentId,
    expectedStatus: payment.status,
    expectedUpdatedAt: payment.updatedAt,
  })
  assert.ok(!guest().closedPayments?.length)
  assert.ok(guest().notices.some((n) => n.id === cancellation.id && n.text.includes(title)))
  assert.deepEqual(act('member', confirmation), { closed: true })
  assert.ok(!guest().notices.some((n) => n.text.includes(title)))
})

test('移除双方私聊和交换资料，群聊保留其他人消息、已移除标识和递增序号', (t) => {
  const { sql, entry, tokens, write, close, act } = fixture(t)
  entry('event', 'other', { attendees: ['member'] })
  const chat = (id, fields) =>
    write(() => chatRequest(sql, tokens[id], { kind: 'event', targetId: 'event', ...fields }).chat)
  const send = (id, body) => chat(id, { op: 'send', body, clientId: 'client-' + body })
  send('other', 'keep')
  send('member', 'remove')
  chat('member', { op: 'request', kind: 'direct', targetId: 'other', wechat: 'sensitive-contact' })
  const room = sql.get("SELECT id FROM chat_rooms WHERE entryId='event'").id
  sql.run("INSERT INTO chat_readers(roomId,userId) VALUES(?,'member')", room)
  sql.run("INSERT INTO chat_blocks VALUES('member','other'),('other','member'),('other','admin')")
  sql.run(
    `INSERT INTO chat_reports(id,roomId,messageId,reporterId,reason,createdAt)
    VALUES('mine',?,1,'member','个人理由',0),('theirs',?,2,'other','消息内容',1)`,
    room,
    room,
  )
  close()
  for (const table of ['chat_exchanges', 'chat_readers', 'chat_reports'])
    assert.ok(!sql.get('SELECT 1 FROM ' + table), table)
  assert.ok(!sql.get('SELECT 1 FROM chat_rooms WHERE entryId IS NULL'))
  assert.equal(sql.get('SELECT count(*) AS n FROM chat_blocks').n, 1)
  assert.equal(sql.get('SELECT blockedId FROM chat_blocks').blockedId, 'admin')
  const list = chat('other', { op: 'list' })
  assert.deepEqual(list.memberIds, ['other'])
  assert.equal(list.messages[0].body, 'keep')
  assert.equal(list.messages[1].removed, true)
  assert.equal(list.messages[1].senderId, '')
  assert.equal(sql.get("SELECT clientId FROM chat_messages WHERE senderId='member'").clientId, null)
  assert.deepEqual(act('other').state.chats[0].removedIds, [2])
  assert.equal(send('other', 'next').id, 3)
  assert.throws(() => chat('other', { op: 'list', kind: 'direct', targetId: 'member' }), { status: 403 })
  assert.deepEqual(sql.all('PRAGMA foreign_key_check'), [])
})

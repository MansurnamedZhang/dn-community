import test from 'node:test'
import assert from 'node:assert/strict'
import { digest } from '../server/access.mjs'
import { closeAccount } from '../server/account-closure.mjs'
import { openDatabase } from '../server/database.mjs'
import { identitySchema } from '../server/identity-schema.mjs'
import { handleVenue } from '../server/identity-venue.mjs'
import { seedData } from '../server/seed.mjs'

const start = 1800000000000 // Exactly on a 90-second rotation boundary.
const hour = 3600000
const expired = { status: 'expired' }
const defaults = { label: '测试前台', limit: 5, hours: 2, mode: 'dynamic' }
const key = digest('fictional-platform-identity')
const fails = (fn, status) => assert.throws(fn, { status })

function fixture(t) {
  const sql = openDatabase(':memory:', seedData)
  t.after(() => sql.close())
  const owner = sql.get("SELECT * FROM members WHERE id='admin'")
  const members = () => sql.get('SELECT COUNT(*) AS n FROM members').n
  let now = start
  const at = (time) => (now = time)
  const call = (op, fields, me = null, identityHash = null) =>
    sql.transaction(true, () => handleVenue(sql, { op, ...fields }, me, identityHash, now))
  const admin = (op, fields) => call(op, fields, owner)
  const list = () => admin('venueList')
  const create = (fields) => admin('venueCreate', { ...defaults, ...fields })
  const scan = ({ ticket }) => call('venueInspect', { ticket })
  const join = ({ claim }, fields, identityHash) =>
    call('venueJoin', { claim, name: '测试成员', kind: '短期体验', ...fields }, null, identityHash)
  const poll = ({ claim }, fields) => call('venuePoll', { claim, ...fields })
  const row = ({ claim }) => sql.get('SELECT * FROM admission_claims WHERE claimHash=?', digest(claim))
  const review = (form, approve) => admin('venueReview', { id: row(form).id, approve })
  const close = ({ memberId }) =>
    sql.transaction(true, () =>
      closeAccount(sql, { id: memberId }, { memberId, confirmation: '确认注销' }, now),
    )
  return { sql, owner, members, at, call, admin, list, create, scan, join, poll, row, review, close }
}

test('仅在册管理员可管理现场码，不能通过请求体冒充管理员或绕过入口上限', (t) => {
  const { sql, owner, call, create, list, at } = fixture(t)
  const member = sql.get("SELECT * FROM members WHERE id='member'")
  for (const actor of [null, member, { ...owner, active: 0 }]) {
    for (const op of ['venueList', 'venueCreate', 'venueShow', 'venueRotate', 'venueStop', 'venueReview']) {
      fails(() => call(op, { ...defaults, role: 'admin', me: owner }, actor), 403)
    }
  }
  for (const fields of [{ limit: 0 }, { limit: 501 }, { hours: 721 }, { mode: 'open' }, { label: ' ' }]) {
    fails(() => create(fields), 400)
  }
  assert.equal(list().venues.length, 0)
  for (let i = 0; i < 16; i++) create()
  fails(() => create(), 409)
  at(start + 2 * hour)
  assert.equal(create().venue.used, 0)
})

test('看码仅生成短期表单，动态入驻忽略伪造角色和微信授权，最后一个名额仅能领取一次', (t) => {
  const { sql, create, scan, join, list, members, poll, row } = fixture(t)
  const count = members()
  const code = create({ limit: 1 })
  const form = scan(code)
  const other = scan(code)
  assert.match(code.ticket, /^[a-f0-9]{32}$/)
  assert.match(form.claim, /^[a-f0-9]{64}$/)
  assert.notEqual(form.claim, other.claim)
  assert.deepEqual(form, {
    label: defaults.label,
    mode: 'dynamic',
    expiresAt: start + 600000,
    claim: form.claim,
  })
  assert.equal(members(), count)
  assert.deepEqual(list(), { venues: [code.venue], applications: [], recent: [] })
  assert.equal(row(form).profile, null)
  assert.ok(!JSON.stringify(row(form)).includes(form.claim))
  assert.ok(!JSON.stringify(sql.get('SELECT * FROM admission_sites')).includes(code.ticket))
  fails(() => poll(form), 409)
  fails(() => join(form, { kind: '管理员' }), 400)
  fails(() => join(form, { name: ' ' }), 400)
  const spoof = {
    role: 'admin',
    active: false,
    avatar: 9,
    identityHash: key,
    openid: 'fake-id',
    wxCode: 'fake-code',
    memberId: 'admin',
    offer: 'fake-offer',
    seek: 'fake-seek',
    status: 'approved',
  }
  const result = join(form, spoof)
  assert.equal(result.status, 'joined')
  assert.notEqual(result.memberId, 'admin')
  const member = sql.get('SELECT * FROM members WHERE id=?', result.memberId)
  assert.equal(member.role, 'member')
  assert.equal(member.active, 1)
  assert.equal(member.avatar, 1)
  assert.equal(member.offer + member.seek, '')
  assert.equal(sql.get('SELECT COUNT(*) AS n FROM wechat_links').n, 0)
  assert.equal(row(form).profile, null)
  assert.equal(row(form).identityHash, null)
  assert.equal(list().recent[0].memberId, result.memberId)
  assert.equal(list().venues[0].used, 1)
  fails(() => scan(code), 409)
  fails(() => join(other), 409)
  fails(() => join(form), 410)
  assert.deepEqual(poll(form), expired)
  assert.equal(members(), count + 1)
})

test('动态码旧库升级后，注销只保留入口累计用量，重复初始化和已扫码表单都不能重开名额', (t) => {
  const { sql, create, scan, join, close, list, row, admin } = fixture(t)
  const code = create({ limit: 2 })
  const first = scan(code)
  const waiting = scan(code)
  const member = join(first)
  const initialize = () => {
    for (const stmt of identitySchema.split(';')) if (stmt.trim()) sql.run(stmt)
  }
  sql.run('DROP TABLE admission_closed_counts')
  initialize()
  assert.equal(list().venues[0].used, 1)
  close(member)
  assert.equal(row(first), undefined)
  assert.equal(admin('venueShow', { id: code.venue.id }).venue.used, 1)
  const second = join(scan(code))
  assert.equal(list().venues[0].used, 2)
  close(second)
  initialize()
  assert.deepEqual(list(), { venues: [{ ...code.venue, used: 2 }], applications: [], recent: [] })
  fails(() => scan(code), 409)
  fails(() => join(waiting), 409)
  assert.equal(create().venue.used, 0)
})

test('固定码审核并领取后注销，其他待审申请不能复用名额', (t) => {
  const { create, scan, join, review, poll, close, list } = fixture(t)
  const code = create({ mode: 'review', limit: 1 })
  const first = scan(code)
  const waiting = scan(code)
  join(first)
  join(waiting)
  review(first, true)
  close(poll(first))
  assert.equal(list().venues[0].used, 1)
  assert.deepEqual(list().recent, [])
  assert.deepEqual(poll(first), expired)
  fails(() => review(waiting, true), 409)
  assert.equal(review(waiting, false).status, 'denied')
})

test('动态码在截止前按期完成最后一次换码，最终一段不再轮换', (t) => {
  const { create, admin, at } = fixture(t)
  at(start + 30000)
  const { venue } = create({ hours: 1 })
  const show = () => admin('venueShow', { id: venue.id })
  at(start + hour - 1)
  const before = show()
  assert.equal(before.expiresAt, venue.expiresAt)
  assert.equal(before.rotateAt, start + hour)
  at(start + hour)
  const after = show()
  assert.notEqual(after.ticket, before.ticket)
  assert.equal(after.rotateAt, 0)
  assert.equal(after.expiresAt, venue.expiresAt)
  at(venue.expiresAt)
  fails(show, 410)
})

test('动态码每 90 秒轮换，上一期留有扫码窗口，已扫码表单单独计时且不超过入口到期时间', (t) => {
  const { create, admin, scan, join, at } = fixture(t)
  const original = create()
  const show = () => admin('venueShow', { id: original.venue.id })
  const form = scan(original)
  const late = scan(original)
  assert.equal(original.expiresAt, start + 180000)
  at(start + 89999)
  assert.equal(show().ticket, original.ticket)
  at(start + 90000)
  assert.notEqual(show().ticket, original.ticket)
  at(original.expiresAt - 1)
  assert.ok(scan(original).claim)
  at(original.expiresAt)
  fails(() => scan(original), 410)
  assert.equal(join(form).status, 'joined')
  at(late.expiresAt)
  fails(() => join(late), 410)
  at(original.venue.expiresAt - 1)
  const last = scan(show())
  assert.equal(last.expiresAt, original.venue.expiresAt)
  at(last.expiresAt)
  fails(() => join(last), 410)
  fails(show, 410)
})

test('手动换码撤销旧码和未提交表单，停用入口仍保留已入驻记录', (t) => {
  const { create, admin, scan, join, list } = fixture(t)
  const code = create()
  const { id } = code.venue
  const draft = scan(code)
  const next = admin('venueRotate', { id })
  assert.notEqual(next.ticket, code.ticket)
  fails(() => scan(code), 410)
  fails(() => join(draft), 410)
  const joined = join(scan(next))
  const unfinished = scan(next)
  assert.deepEqual(admin('venueStop', { id }), { status: 'stopped' })
  fails(() => scan(next), 410)
  fails(() => join(unfinished), 410)
  fails(() => admin('venueShow', { id }), 410)
  assert.equal(list().venues[0].active, false)
  assert.equal(list().recent[0].memberId, joined.memberId)
})

test('固定码审核仅展示必要资料，通过即预留名额，拒绝清空资料，旧票和改判不能再次入驻', (t) => {
  const { sql, admin, create, scan, join, poll, list, members, at, review, row } = fixture(t)
  const code = create({ mode: 'review', limit: 1 })
  const count = members()
  at(start + 300000)
  assert.equal(admin('venueShow', { id: code.venue.id }).ticket, code.ticket)
  const first = scan(code)
  const second = scan(code)
  const fields = {
    name: '审核成员',
    bio: '仅用于个人资料',
    tags: ['兴趣'],
    approve: true,
    identityHash: 'fake',
  }
  const submitted = join(first, fields, key)
  assert.deepEqual(submitted, { status: 'pending', expiresAt: code.venue.expiresAt })
  assert.deepEqual(poll(first, { approve: true, status: 'approved' }), submitted)
  assert.equal(row(first).identityHash, key)
  assert.doesNotMatch(row(first).profile, /approve|identityHash|fake/)
  const [application] = list().applications
  assert.equal(application.name, fields.name)
  assert.doesNotMatch(JSON.stringify(list()), /仅用于个人资料|兴趣|profile|identityHash|seed|claimHash/)
  fails(() => join(first), 409)
  join(second, { name: '另一申请者' }, digest('other-platform-identity'))
  assert.equal(list().venues[0].used, 0)
  fails(() => review(first, 'true'), 400)
  assert.deepEqual(review(first, true), { status: 'approved' })
  assert.equal(members(), count)
  assert.equal(list().venues[0].used, 1)
  fails(() => review(first, false), 409)
  fails(() => review(second, true), 409)
  assert.deepEqual(review(second, false), { status: 'denied' })
  assert.deepEqual(poll(second), { status: 'denied' })
  assert.equal(row(second).identityHash, null)
  assert.equal(row(second).profile, null)
  fails(() => review(second, true), 409)
  const result = poll(first, { memberId: 'admin', identityHash: 'fake', name: '被替换' })
  assert.equal(result.status, 'joined')
  assert.equal(
    sql.get('SELECT memberId FROM wechat_links WHERE identityHash=?', key).memberId,
    result.memberId,
  )
  assert.equal(sql.get('SELECT name FROM members WHERE id=?', result.memberId).name, fields.name)
  assert.equal(row(first).identityHash, null)
  assert.equal(row(first).profile, null)
  assert.deepEqual(poll(first), expired)
  fails(() => join(first), 410)
  assert.equal(list().venues[0].used, 1)
  assert.equal(members(), count + 1)
})

test('固定码换码撤销旧表单，已提交申请继续待审，审核前重新检查微信绑定', (t) => {
  const { sql, admin, create, scan, join, poll, review, list } = fixture(t)
  const code = create({ mode: 'review', limit: 1 })
  const draft = scan(code)
  const form = scan(code)
  const pending = join(form, {}, key)
  const replacement = admin('venueRotate', { id: code.venue.id })
  assert.notEqual(replacement.ticket, code.ticket)
  fails(() => scan(code), 410)
  fails(() => join(draft), 410)
  assert.deepEqual(poll(form), pending)
  sql.run('INSERT INTO wechat_links VALUES(?,?,?)', key, 'member', start)
  fails(() => review(form, true), 409)
  assert.equal(list().venues[0].used, 0)
  assert.deepEqual(review(form, false), { status: 'denied' })
  assert.equal(join(scan(replacement)).status, 'pending')
})

test('固定码停用使待审及已通过未领取申请同时失效，预留名额到期会自动释放', (t) => {
  const { admin, create, scan, join, poll, at, review, row, list } = fixture(t)
  const code = create({ mode: 'review', hours: 72, limit: 1 })
  const first = scan(code)
  const pending = join(first)
  assert.equal(pending.expiresAt, start + 48 * hour)
  review(first, true)
  at(pending.expiresAt - 1)
  fails(() => scan(code), 409)
  at(pending.expiresAt)
  assert.deepEqual(poll(first), expired)
  assert.equal(list().venues[0].used, 0)
  const approved = scan(code)
  const waiting = scan(code)
  join(approved)
  join(waiting)
  const waitingId = row(waiting).id
  review(approved, true)
  admin('venueStop', { id: code.venue.id })
  assert.deepEqual(poll(approved), expired)
  assert.deepEqual(poll(waiting), expired)
  assert.deepEqual(list().applications, [])
  fails(() => admin('venueReview', { id: waitingId, approve: true }), 409)
  fails(() => scan(code), 410)
})

test('已绑定微信不可重复申请或直入，待审及已预留名额的微信也不能换入口绕过审核', (t) => {
  const { sql, create, scan, join, list, members, review } = fixture(t)
  const count = members()
  const direct = create()
  const fixed = create({ mode: 'review' })
  const linked = digest('existing-platform-identity')
  sql.run('INSERT INTO wechat_links VALUES(?,?,?)', linked, 'member', start)
  for (const code of [direct, fixed]) fails(() => join(scan(code), {}, linked), 409)
  assert.deepEqual(list().applications, [])
  const form = scan(fixed)
  join(form, {}, key)
  for (const code of [direct, fixed]) fails(() => join(scan(code), {}, key), 409)
  review(form, true)
  fails(() => join(scan(direct), {}, key), 409)
  assert.equal(members(), count)
})

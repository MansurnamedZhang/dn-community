import test from 'node:test'
import assert from 'node:assert/strict'
import { blankSeed, openDatabase } from '../server/database.mjs'
import { identityAction } from '../server/identity.mjs'
import { bootstrap, digest, issueCode } from '../server/access.mjs'
import { login, logout } from '../server/community.mjs'

function fixture(t) {
  const now = Date.now()
  const sql = openDatabase(':memory:', blankSeed)
  t.after(() => sql.close())
  const code = 'A'.repeat(24)
  bootstrap(sql, code, now)
  const admin = login(sql, { invite: code, name: '本地前台' }, { shared: true })
  const request = (op, fields = {}, advance = 0, host = false) =>
    sql.transaction(true, () =>
      identityAction(
        sql,
        host ? 'Bearer ' + admin.token : null,
        { op, ...fields },
        { memberRoute: host, now: now + advance },
      ),
    )
  const manage = (op, fields) => request(op, fields, 0, true)
  const create = (mode) => manage('venueCreate', { mode, limit: 10, hours: 4, label: '前台测试' }).ticket
  const scan = (ticket) => {
    const { claim, deviceKey } = request('venueInspect', { ticket })
    return { claim, deviceKey }
  }
  const join = (proof) => request('venueJoin', { ...proof, name: '小林', kind: '日常办公' })
  return { sql, request, manage, create, scan, join }
}

test('动态码弱网重试限原设备、限时返回同一会话，多标签不能重复建号', (t) => {
  const { sql, request, create, scan, join } = fixture(t)
  const ticket = create('dynamic')
  const proof = scan(ticket)
  const tab = scan(ticket)
  const result = join(proof)
  assert.ok(result.token && result.status === 'joined')
  const other = request('venuePoll', { ...proof, deviceKey: tab.deviceKey })
  assert.equal(other.status, 'expired')
  assert.equal(other.token, undefined)
  assert.throws(
    () => join({ ...tab, deviceKey: proof.deviceKey }),
    (e) => e.status === 409,
  )
  assert.equal(request('venuePoll', proof, 119999).token, result.token)
  assert.equal(join(proof).token, result.token)
  assert.equal(request('venuePoll', proof, 120000).status, 'expired')
  assert.equal(sql.get('SELECT count(*) AS n FROM members').n, 2)
  assert.equal(sql.get('SELECT count(*) AS n FROM sessions').n, 2)
  const data = JSON.stringify(sql.all('SELECT * FROM admission_devices'))
  for (const key of [proof.claim, proof.deviceKey, result.token]) assert.ok(!data.includes(key))
  logout(sql, 'Bearer ' + result.token)
  assert.equal(request('venuePoll', proof).status, 'expired')
})

test('现场表单过期后登录码仍按服务端有效期核验，过期码不能登录或新建账号', (t) => {
  const { sql, request, create, scan, join } = fixture(t)
  const member = join(scan(create('dynamic'))).state.me.id
  const draft = scan(create('review'))
  assert.equal(request('venuePoll', draft, 3 * 3600000).status, 'expired')
  const use = (invite) =>
    sql.transaction(true, () => login(sql, { invite, deviceKey: draft.deviceKey }, { shared: true }))
  const expired = issueCode(sql, 'device', member).invite
  sql.run('UPDATE access_codes SET expires=? WHERE hash=?', Date.now() - 1, digest(expired))
  assert.throws(() => use(expired), /登录码无效、已使用或已过期/)
  const fresh = issueCode(sql, 'device', member).invite
  assert.equal(use(fresh).state.me.id, member)
  assert.throws(() => use(fresh), /登录码无效、已使用或已过期/)
  assert.equal(sql.get('SELECT count(*) AS n FROM members').n, 2)
})

test('同设备保留不同入口的待审进度，领取后清理其他申请并释放预留', (t) => {
  const { sql, request, manage, create, scan, join } = fixture(t)
  const one = scan(create('review'))
  const two = { ...scan(create('review')), deviceKey: one.deviceKey }
  assert.equal(join(one).status, 'pending')
  assert.equal(join(one).status, 'pending')
  assert.equal(join(two).status, 'pending')
  const waiting = manage('venueList').applications
  assert.equal(waiting.length, 2)
  assert.equal(request('venuePoll', one).status, 'pending')
  assert.equal(request('venuePoll', two).status, 'pending')
  for (const { id } of waiting) manage('venueReview', { id, approve: true })
  const received = request('venuePoll', one)
  assert.equal(received.status, 'joined')
  assert.equal(request('venuePoll', one).token, received.token)
  assert.equal(request('venuePoll', two).status, 'expired')
  assert.equal(
    manage('venueList').venues.reduce((n, v) => n + v.used, 0),
    1,
  )
  sql.run('UPDATE members SET active=0 WHERE id=?', received.state.me.id)
  assert.equal(request('venuePoll', one).status, 'expired')
  assert.equal(
    sql.get('SELECT COUNT(*) AS n FROM admission_devices WHERE claimHash=?', digest(two.claim)).n,
    0,
  )
})

test('改用原账号时只释放本机待审及预留名额，无效登录码不影响申请', (t) => {
  const { sql, request, manage, create, scan, join } = fixture(t)
  const existing = join(scan(create('dynamic')))
  const one = scan(create('review'))
  const two = { ...scan(create('review')), deviceKey: one.deviceKey }
  const other = scan(create('review'))
  for (const draft of [one, two, other]) assert.equal(join(draft).status, 'pending')
  const row = sql.get('SELECT id,siteId FROM admission_claims WHERE claimHash=?', digest(two.claim))
  manage('venueReview', { id: row.id, approve: true })
  const count = () => manage('venueList').venues.find((v) => v.id === row.siteId).used
  const use = (invite) =>
    sql.transaction(true, () => login(sql, { invite, deviceKey: one.deviceKey }, { shared: true }))
  assert.throws(() => use('invalid'))
  assert.equal(count(), 1)
  assert.equal(request('venuePoll', one).status, 'pending')
  const { invite } = issueCode(sql, 'device', existing.state.me.id)
  assert.equal(use(invite).state.me.id, existing.state.me.id)
  assert.equal(count(), 0)
  for (const draft of [one, two]) assert.equal(request('venuePoll', draft).status, 'expired')
  assert.equal(request('venuePoll', other).status, 'pending')
  assert.equal(sql.get('SELECT count(*) AS n FROM members').n, 2)
})

test('登录先于慢网提交时，旧批次不能再生成申请或账号，新的扫码批次可正常使用', (t) => {
  const { sql, request, manage, create, scan, join } = fixture(t)
  const member = join(scan(create('dynamic')))
  const paper = create('review')
  const late = scan(paper)
  const direct = { ...scan(create('dynamic')), deviceKey: late.deviceKey }
  const { invite } = issueCode(sql, 'device', member.state.me.id)
  sql.transaction(true, () => login(sql, { invite, deviceKey: late.deviceKey }, { shared: true }))
  for (const form of [late, direct]) {
    assert.throws(
      () => join(form),
      (e) => e.status === 409,
    )
    assert.equal(request('venuePoll', form).status, 'expired')
  }
  assert.equal(manage('venueList').applications.length, 0)
  assert.equal(sql.get('SELECT count(*) AS n FROM members').n, 2)
  assert.equal(join(scan(paper)).status, 'pending')
  request('venueList', {}, 11 * 60 * 1000, true)
  assert.equal(sql.get('SELECT COUNT(*) AS n FROM admission_closed_batches').n, 0)
})

test('纸质码审批后他人仅持表单标识不能领取，审批人或来访者不能越权换路由', (t) => {
  const { scan, request, manage, create, join } = fixture(t)
  const form = scan(create('review'))
  join(form)
  const [applied] = manage('venueList').applications
  assert.throws(
    () => request('venueReview', { id: applied.id, approve: true }),
    (e) => e.status === 403,
  )
  assert.throws(
    () => manage('venueJoin', form),
    (e) => e.status === 403,
  )
  manage('venueReview', { id: applied.id, approve: true })
  assert.throws(
    () => request('venuePoll', { claim: form.claim }),
    (e) => e.status === 400,
  )
  assert.equal(request('venuePoll', { ...form, deviceKey: 'f'.repeat(64) }).status, 'expired')
  assert.equal(request('venuePoll', form).status, 'joined')
})

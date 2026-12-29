import test from 'node:test'
import assert from 'node:assert/strict'
import { blankSeed, openDatabase } from '../server/database.mjs'
import { identityAction } from '../server/identity.mjs'
import { bootstrap, digest } from '../server/access.mjs'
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

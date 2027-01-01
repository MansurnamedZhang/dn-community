import test from 'node:test'
import assert from 'node:assert/strict'
import { blankSeed, openDatabase } from '../server/database.mjs'
import { currentSession, digest } from '../server/access.mjs'
import { handlePair, pairSchema, revokePairs } from '../server/identity-pair.mjs'

const now = 1800000000000
const expired = { status: 'expired' }

function fixture(t) {
  t.mock.timers.enable({ apis: ['Date'], now })
  const sql = openDatabase(':memory:', blankSeed)
  t.after(() => sql.close())
  for (const stmt of pairSchema.split(';')) if (stmt.trim()) sql.run(stmt)
  function login(id, token) {
    sql.run("INSERT OR IGNORE INTO members VALUES(?,?,1,'member',1,'','[]','','')", id, id)
    sql.run('INSERT INTO sessions VALUES(?,?,?,randomblob(32))', digest(token), id, now + 600000)
    return currentSession(sql, 'Bearer ' + token)
  }
  const first = login('first', 'a'.repeat(64))
  const second = login('second', 'b'.repeat(64))
  const call = (input, session = null) =>
    sql.transaction(true, () => handlePair(sql, input, session, Date.now()))
  const start = (device) => call({ op: 'pairStart', device })
  const inspect = ({ ticket }, actor = first) => call({ op: 'pairInspect', ticket }, actor)
  const decide = ({ ticket }, approve, actor = first) => call({ op: 'pairDecision', ticket, approve }, actor)
  const poll = ({ ticket, secret }) => call({ op: 'pairPoll', ticket, secret })
  return { sql, call, login, first, second, start, inspect, decide, poll }
}

function digitFixture(t) {
  const f = fixture(t)
  const issue = (who = f.first) => f.call({ op: 'pairCodeCreate' }, who)
  const claim = (code, device = '手机浏览器') => f.call({ op: 'pairStart', mode: 'digits', code, device })
  const status = ({ grant }, who = f.first) => f.call({ op: 'pairCodeStatus', grant }, who)
  const decide = ({ grant }, proof, approve, who = f.first) =>
    f.call({ op: 'pairCodeDecision', grant, proof, approve }, who)
  return { ...f, issue, claim, status, decideCode: decide }
}

test('6 位码从手机发码起计时，不因新设备输入重置，数据库只保留摘要', (t) => {
  const { sql, issue, status, claim, poll, decideCode } = digitFixture(t)
  const created = issue()
  assert.ok(/^\d{6}$/.test(created.code))
  assert.equal(created.expiresAt, now + 120000)
  assert.equal(status(created).status, 'waiting')
  for (const code of [123456, 'abcd12', '00000', '0000000', '', null])
    assert.throws(() => claim(code), { status: 400 })
  t.mock.timers.setTime(now + 119999)
  const pair = claim(created.code, '<forged>')
  const pending = status(created)
  assert.equal(pair.expiresAt, created.expiresAt)
  assert.equal(pending.device, '网页浏览器')
  assert.ok(/^\d{4}$/.test(pair.pin) && pair.pin === pending.pin && pending.proof)
  const row = sql.get('SELECT * FROM pair_codes')
  assert.ok(
    !Object.values(row).some((v) =>
      [created.code, created.grant, pair.ticket, pair.secret, pending.proof, pair.pin].includes(v),
    ),
  )
  assert.throws(() => claim(created.code), { status: 410 })
  t.mock.timers.setTime(created.expiresAt)
  assert.deepEqual(status(created), expired)
  assert.throws(() => decideCode(created, pending.proof, true), { status: 410 })
  assert.deepEqual(poll(pair), expired)
  issue()
  assert.equal(sql.get('SELECT count(*) AS n FROM pair_codes').n, 1)
})

test('重新生成、拒绝、取消和退出使临时授权失效，只有原会话能做决定', (t) => {
  const { sql, call, issue, status, claim, poll, decideCode, first, second, login } = digitFixture(t)
  const same = login('first', 'c'.repeat(64))
  const prev = issue()
  const abandoned = claim(prev.code)
  const prevProof = status(prev).proof
  const next = issue()
  assert.ok(prev.code !== next.code)
  assert.throws(() => claim(prev.code), { status: 410 })
  assert.deepEqual(poll(abandoned), expired)
  const pair = claim(next.code)
  const { proof } = status(next)
  for (const other of [second, same]) {
    assert.deepEqual(status(next, other), expired)
    assert.throws(() => decideCode(next, proof, true, other), { status: 410 })
  }
  assert.throws(() => decideCode(next, prevProof, true), { status: 409 })
  assert.throws(() => decideCode(next, proof, 'true'), { status: 400 })
  assert.deepEqual(decideCode(next, proof, false), { status: 'denied' })
  assert.throws(() => decideCode(next, proof, true), { status: 409 })
  assert.deepEqual(poll(pair), { status: 'denied' })
  const cancelled = issue()
  const blocked = claim(cancelled.code)
  call({ op: 'pairCodeCancel', grant: cancelled.grant }, first)
  assert.deepEqual(poll(blocked), expired)
  const live = issue()
  const current = claim(live.code)
  call({ op: 'pairCancel', ticket: current.ticket, secret: blocked.secret })
  assert.equal(status(live).status, 'pending')
  decideCode(live, status(live).proof, true)
  sql.run('DELETE FROM sessions WHERE hash=?', first.hash)
  assert.deepEqual(poll(current), expired)
})

test('新旧协议隔离，签发失败回滚，改密撤权后不可领取，数字码仅能兑换一次', (t) => {
  const { sql, call, issue, status, claim, poll, decideCode, first, second, inspect, decide } =
    digitFixture(t)
  const next = issue()
  const current = claim(next.code)
  assert.throws(() => inspect(current), { status: 410 })
  assert.throws(() => decide(current, true), { status: 410 })
  assert.throws(() => call({ op: 'pairCodeCreate' }), { status: 401 })
  const { proof } = status(next)
  decideCode(next, proof, true)
  assert.deepEqual(decideCode(next, proof, true), { status: 'approved' })
  assert.throws(
    () =>
      sql.transaction(true, () => {
        assert.equal(handlePair(sql, { op: 'pairPoll', ...current }, null, now).memberId, first.me.id)
        throw new Error('rollback issuance')
      }),
    /rollback issuance/,
  )
  assert.deepEqual(poll(current), { status: 'approved', memberId: first.me.id })
  assert.deepEqual(poll(current), expired)
  const revoked = issue()
  const secondGrant = issue(second)
  const pending = claim(revoked.code)
  decideCode(revoked, status(revoked).proof, true)
  revokePairs(sql, first.me.id)
  assert.deepEqual(poll(pending), expired)
  assert.equal(status(secondGrant, second).status, 'waiting')
})

test('6 位临时码允许前导零并保留固定宽度', (t) => {
  const { sql, issue, claim, status } = digitFixture(t)
  const issued = issue()
  sql.run(
    'UPDATE pair_codes SET codeHash=? WHERE grantHash=?',
    digest('pair-code/000057'),
    digest(issued.grant),
  )
  assert.throws(() => claim('57'), { status: 400 })
  const request = claim('000057')
  assert.equal(status(issued).pin, request.pin)
})

test('核对码只用于展示，二维码及浏览器凭据均只保存摘要，设备名称使用白名单', (t) => {
  const { sql, start, inspect, poll } = fixture(t)
  for (const device of ['电脑浏览器', '手机浏览器', '<伪造提示>', ['手机浏览器'], undefined]) {
    const pair = start(device)
    const { ticket, secret, pin, expiresAt } = pair
    assert.match(ticket, /^[a-f0-9]{32}$/)
    assert.match(secret, /^[a-f0-9]{64}$/)
    assert.match(pin, /^\d{4}$/)
    assert.equal(expiresAt, now + 120000)
    const row = sql.get('SELECT * FROM identity_pairs WHERE ticketHash=?', digest(ticket))
    assert.equal(row.secretHash, digest(secret))
    assert.ok(!Object.values(row).some((value) => [ticket, secret, pin, '<伪造提示>'].includes(value)))
    assert.deepEqual(inspect(pair), {
      pin,
      device: ['电脑浏览器', '手机浏览器'].includes(device) ? device : '网页浏览器',
      expiresAt,
      status: 'pending',
    })
    assert.deepEqual(poll(pair), { status: 'pending' })
    assert.throws(() => poll({ ticket, secret: pin }), { status: 400 })
  }
})

test('仅首个确认会话可重复确认，跨浏览器、冒领、改判和二次消费均无效', (t) => {
  const { start, decide, inspect, call, poll, first, second, login } = fixture(t)
  const pair = start()
  const other = start()
  const input = { op: 'pairDecision', ticket: pair.ticket, approve: true, memberId: second.me.id }
  assert.deepEqual(call(input, first), { status: 'approved' })
  assert.deepEqual(decide(pair, true), { status: 'approved' })
  assert.throws(() => decide(pair, false), { status: 409 })
  assert.throws(() => decide(pair, true, second), { status: 409 })
  assert.throws(() => decide(pair, true, login('first', 'c'.repeat(64))), { status: 409 })
  assert.deepEqual(poll({ ticket: pair.ticket, secret: other.secret }), expired)
  assert.deepEqual(poll({ ticket: other.ticket, secret: pair.secret }), expired)
  assert.deepEqual(poll(other), { status: 'pending' })
  assert.deepEqual(poll(pair), { status: 'approved', memberId: first.me.id })
  assert.deepEqual(poll(pair), expired)
  assert.throws(() => decide(pair, true), { status: 410 })
  assert.throws(() => inspect(pair), { status: 410 })
})

test('缺少有效登录、停用、非布尔决定和凭据格式错误均不能授权，拒绝后不能改判', (t) => {
  const { sql, start, inspect, decide, poll, first, second } = fixture(t)
  const pair = start()
  for (const action of [(actor) => inspect(pair, actor), (actor) => decide(pair, true, actor)]) {
    assert.throws(() => action(null), { status: 401 })
    assert.throws(() => action({ ...first, expires: now }), { status: 401 })
    assert.throws(() => action({ ...first, me: second.me }), { status: 401 })
    assert.throws(() => action({ ...first, me: { ...first.me, active: 0 } }), { status: 403 })
  }
  sql.run('DELETE FROM sessions WHERE hash=?', second.hash)
  assert.throws(() => decide(pair, true, second), { status: 401 })
  for (const value of [null, undefined, 1, 'true', [pair.ticket]]) {
    assert.throws(() => decide(pair, value), { status: 400 })
    assert.throws(() => inspect({ ticket: value }), { status: 400 })
    assert.throws(() => poll({ ticket: pair.ticket, secret: value }), { status: 400 })
  }
  assert.deepEqual(poll(pair), { status: 'pending' })
  assert.deepEqual(decide(pair, false), { status: 'denied' })
  assert.deepEqual(decide(pair, false), { status: 'denied' })
  assert.throws(() => decide(pair, true), { status: 409 })
  assert.deepEqual(poll(pair), { status: 'denied' })
})

test('确认后原会话退出、到期、成员停用或撤销均不能换取新会话', (t) => {
  const { sql, first, second, start, decide, poll, login } = fixture(t)
  const approve = (actor) => {
    const pair = start()
    decide(pair, true, actor)
    return pair
  }
  const unaffected = approve(second)
  const loggedOut = approve(first)
  const another = login('first', 'c'.repeat(64))
  sql.run('DELETE FROM sessions WHERE hash=?', first.hash)
  assert.deepEqual(poll(loggedOut), expired)
  const disabled = approve(another)
  const revoked = approve(another)
  sql.run("UPDATE members SET active=0 WHERE id='first'")
  assert.deepEqual(poll(disabled), expired)
  revokePairs(sql, 'first')
  sql.run("UPDATE members SET active=1 WHERE id='first'")
  assert.deepEqual(poll(revoked), expired)
  const stale = approve(another)
  sql.run('UPDATE sessions SET expires=? WHERE hash=?', now, another.hash)
  assert.deepEqual(poll(stale), expired)
  assert.deepEqual(poll(unaffected), { status: 'approved', memberId: second.me.id })
})

test('浏览器签发失败可整体回滚，票据满两分钟失效，刷新可回收容量', (t) => {
  const { sql, start, decide, inspect, poll } = fixture(t)
  const pair = start()
  const pending = start()
  decide(pair, true)
  const request = { op: 'pairPoll', ticket: pair.ticket, secret: pair.secret }
  assert.throws(
    () =>
      sql.transaction(true, () => {
        assert.equal(handlePair(sql, request, null, now).memberId, 'first')
        throw new Error('签发失败')
      }),
    /签发失败/,
  )
  sql.run(
    `WITH RECURSIVE nums(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM nums WHERE n<1022)
     INSERT INTO identity_pairs(ticketHash,secretHash,device,expiresAt)
     SELECT n,'hash','网页浏览器',? FROM nums`,
    pair.expiresAt,
  )
  assert.throws(() => start(), { status: 429 })
  t.mock.timers.setTime(pair.expiresAt - 1)
  assert.equal(inspect(pair).status, 'approved')
  t.mock.timers.setTime(pair.expiresAt)
  assert.deepEqual(poll(pair), expired)
  assert.deepEqual(poll(pending), expired)
  assert.throws(() => inspect(pair), { status: 410 })
  assert.throws(() => decide(pending, true), { status: 410 })
  assert.deepEqual(poll(start()), { status: 'pending' })
  assert.equal(sql.get('SELECT count(*) AS n FROM identity_pairs').n, 1)
})

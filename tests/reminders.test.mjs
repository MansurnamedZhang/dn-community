import test from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase } from '../server/database.mjs'
import { seedData } from '../server/seed.mjs'
import { dueReminders } from '../server/reminders.mjs'

test('活动前一小时提醒发起人和报名者，停用、取消、已开始的场次不发，重复检查不重发', (t) => {
  const sql = openDatabase(':memory:', seedData)
  t.after(() => sql.close())
  const time = sql.get("SELECT startsAt FROM entries WHERE id='lake'").startsAt
  sql.run("UPDATE members SET active=0 WHERE id='other'")
  sql.run("INSERT INTO attendees VALUES('lake','qiu')")
  assert.equal(dueReminders(sql, time - 3600001).changes, 0)
  assert.equal(dueReminders(sql, time - 3600000).changes, 6)
  assert.equal(dueReminders(sql, time - 2500).changes, 0)
  assert.equal(
    sql.all("SELECT id FROM notices WHERE id LIKE 'reminder:%' AND userId IN ('member','other')").length,
    0,
  )
  assert.match(sql.get("SELECT text FROM notices WHERE id='reminder:lake:qiu'").text, /16:00/)
  sql.run("UPDATE entries SET cancelled=1 WHERE id='coffee'")
  assert.equal(
    dueReminders(sql, sql.get("SELECT startsAt FROM entries WHERE id='coffee'").startsAt - 60000).changes,
    0,
  )
  assert.equal(
    dueReminders(sql, sql.get("SELECT startsAt FROM entries WHERE id='indie'").startsAt).changes,
    0,
  )
})

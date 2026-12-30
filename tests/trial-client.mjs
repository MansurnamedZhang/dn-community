// The client is the actual compiled mini-program store. Only its platform I/O is simulated.
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { runtimeSite } from './runtime.mjs'
import { weixinFixture } from './weixin-fixture.mjs'

const invite = randomBytes(6).toString('hex').toUpperCase()
const issuedAt = Date.now() - 100
const fixture = {
  id: randomBytes(16).toString('hex'),
  codeHash: createHash('sha256').update(invite).digest('hex'),
  issuedAt,
  expiresAt: issuedAt + 30 * 86400000,
}
const site = await runtimeSite({ trialAccess: JSON.stringify(fixture) })
const a = weixinFixture(site),
  b = weixinFixture(site)
async function until(test) {
  for (let i = 0; i < 130; i++) {
    if (test()) return
    await wait(75)
  }
  assert.fail('Timed out while waiting for mini program state')
}
async function signIn(mp, text) {
  assert.ok(await mp.store.login({ invite: text }), 'compiled trial login failed')
  assert.ok(mp.store.state.me.id)
  assert.equal(mp.store.state.me.role, 'member')
  assert.equal(mp.store.phase.value, 'ready')
  assert.ok(mp.httpsOnly)
  await until(() => mp.store.syncStatus.value === 'live')
}
try {
  await signIn(a, invite.toLowerCase())
  await signIn(b, invite)
  const member = a.store.state.me.id
  assert.equal(b.store.state.me.id, member)
  const free = a.store.state.entries.find((e) => e.kind === 'event' && !e.feeFen)
  assert.ok(free)
  const target = { entryId: free.id, version: free.eventVersion ?? 0 }
  assert.ok(await a.store.act('join', target))
  const joined = () => b.store.state.entries.find((e) => e.id === free.id)?.attendees.includes(member)
  await until(joined)
  assert.ok(await b.store.act('leave', target))
  await until(() => !a.store.state.entries.find((e) => e.id === free.id)?.attendees.includes(member))
  const topic = a.store.state.entries.find((e) => e.kind === 'topic')
  assert.ok(await a.store.act('comment', { entryId: topic.id, body: '隔离测试留言' }))
  await until(() => b.store.state.comments.some((c) => c.body === '隔离测试留言'))
  a.store.logout()
  await until(() => a.events.includes('logout'))
  assert.ok(await b.store.refresh(true))
  await signIn(a, invite)
  assert.equal(a.store.state.me.id, member)
  assert.ok(a.store.state.comments.some((c) => c.body === '隔离测试留言'))
  assert.equal(a.errors.length + b.errors.length, 0)
  console.log(
    'PASS compiled MP repeated login, HTTPS updates, registration, leaving, comments and independent logout',
  )
} finally {
  a.close()
  b.close()
  await site.close()
}

// Exercise both communities through one loopback Worker. All credentials are disposable.
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { Resvg } from '@resvg/resvg-js'
import { Response as WorkerResponse } from 'miniflare'
import { runtimeSite } from './runtime.mjs'
import { trialConfig } from '../cloud/trial-access.mjs'

const lifetime = 30 * 86400000
const code = randomBytes(6).toString('hex').toUpperCase()
const codeHash = createHash('sha256').update(code).digest('hex')
function configuration(issuedAt = Date.now() - 1000, expiresAt = issuedAt + lifetime) {
  return { id: randomBytes(16).toString('hex'), codeHash, issuedAt, expiresAt }
}
const denied = [401, 403]
const invalidCode = [400, ...denied]
const png = new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>').render().asPng()
const post = (title) => ({
  type: 'create',
  kind: 'topic',
  category: '日常闲聊',
  title,
  body: '本地图片测试',
  images: ['data:image/png;base64,' + png.toString('base64')],
})
const imageOf = (state, entryId) => state.entries.find((entry) => entry.id === entryId).images[0]

async function withSite(config, test) {
  let outbound = 0
  const site = await runtimeSite({
    trialAccess: JSON.stringify(config),
    wechatLogin: true,
    outboundService() {
      outbound++
      return WorkerResponse.json({ openid: 'local-wechat-fixture' })
    },
  })
  try {
    assert.match(site.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
    const Referer = 'https://servicewechat.com/' + site.appid + '/devtools/page-frame.html'
    const mp = { 'X-DN-Client': 'weixin', Referer }
    const web = { Origin: site.origin }
    async function request(path, { token, body, headers = mp, expect = [200] } = {}) {
      assert.ok(path.startsWith('/api/'))
      const response = await fetch(site.origin + path, {
        method: body ? 'POST' : 'GET',
        headers: {
          ...headers,
          ...(body && { 'Content-Type': 'application/json' }),
          ...(token && { Authorization: 'Bearer ' + token }),
        },
        body: body && JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      })
      // Do not include login bodies, signed URLs or response credentials in assertion output.
      const route = path.split('?')[0]
      assert.ok(expect.includes(response.status), route + ' returned ' + response.status)
      assert.match(response.headers.get('cache-control'), /no-store/)
      if (response.ok && path.startsWith('/api/images/')) {
        assert.equal(response.headers.get('content-type'), 'image/png')
        assert.ok(png.equals(Buffer.from(await response.arrayBuffer())))
        return
      }
      const data = await response.json()
      const json = JSON.stringify(data)
      assert.ok(!json.includes(code) && !json.includes(codeHash), 'trial credential in response')
      if (!response.ok) assert.ok(data.error && !data.token && !data.state && !data.invite)
      return data
    }
    const login = (body, expect, headers) => request('/api/login', { body, expect, headers })
    const act = (token, body, expect) => request('/api/action', { token, body, expect })
    const state = async (token) => (await request('/api/state', { token })).state
    const image = (path, expect) => {
      assert.ok(path.startsWith('/api/images/') && path.includes('?access='))
      return request(path, { headers: { Referer }, expect })
    }
    const changes = (token, since = 'initial') =>
      request('/api/changes', { token, headers: { ...mp, 'X-DN-Since': since } })
    await test({ site, web, request, login, act, state, image, changes })
    assert.equal(outbound, 0, 'trial must not contact WeChat or external services')
  } finally {
    await site.close()
  }
}

await withSite(configuration(), async ({ site, web, request, login, act, state, image, changes }) => {
  const admin = await login({ invite: site.code, name: '普通社区管理员' }, [200], web)
  const registration = { invite: (await act(admin.token, { type: 'invite' })).invite, name: '普通社区成员' }
  const member = await login(registration)
  await login(registration, [400])
  const { invite } = await act(member.token, { type: 'deviceCode' })
  const device = await login({ invite })
  assert.equal(device.state.me.id, member.state.me.id)
  await login({ invite }, [400])
  const other = (code[0] === '0' ? '1' : '0') + code.slice(1)
  await login({ invite: other }, [400])
  await login({ invite: code }, invalidCode, web)
  await login({ invite: code }, [403], { 'X-DN-Client': 'weixin' })
  await login({ invite: code, name: '试用码不能注册' }, invalidCode)
  await login({ invite: code, deviceKey: randomBytes(32).toString('hex') }, [409])
  const paper = await act(admin.token, {
    type: 'identity',
    op: 'venueCreate',
    mode: 'review',
    label: '本机测试',
    limit: 4,
    hours: 1,
  })
  const { claim, deviceKey } = await login({ type: 'identity', op: 'venueInspect', ticket: paper.ticket })
  const apply = {
    type: 'identity',
    op: 'venueJoin',
    claim,
    deviceKey,
    name: '申请保留演练',
    kind: '短期体验',
  }
  assert.equal((await login(apply)).status, 'pending')
  await login({ invite: code, deviceKey }, [409])
  assert.equal((await login({ type: 'identity', op: 'venuePoll', claim, deviceKey })).status, 'pending')
  console.log('PASS a pending real-community admission is preserved when switching to a trial is declined')
  console.log('PASS ordinary registration and device codes remain single-use, trial only via WeChat login')

  const first = await login({ invite: code })
  const second = await login({ invite: code })
  assert.ok(first.token && second.token && first.token !== second.token)
  const trialMember = first.state.me.id
  assert.ok(trialMember)
  for (const { state } of [first, second]) {
    assert.equal(state.me.id, trialMember)
    assert.equal(state.me.role, 'member')
    assert.equal(state.me.active, true)
    assert.equal(state.members.filter((m) => m.id === state.me.id).length, 1)
    assert.ok(!state.members.some((m) => m.id === admin.state.me.id || m.id === member.state.me.id))
    const events = state.entries.filter((e) => e.kind === 'event')
    assert.ok(events.some((e) => !e.feeFen) && events.some((e) => e.feeFen > 0))
    assert.ok(state.entries.some((e) => e.kind === 'topic' || e.kind === 'note'))
    assert.ok(state.chats.length && state.listings.length)
  }
  for (const result of [first, second])
    assert.ok(/^[a-f0-9]{64}$/.test(result.token), 'WeChat gateway bearer format mismatch')
  const { token } = first
  await request('/api/state', { token, headers: web, expect: denied })
  const pair = await login({ type: 'identity', op: 'pairStart', device: '电脑浏览器' }, [200], web)
  for (const body of [
    { type: 'deviceCode' },
    { type: 'invite' },
    { type: 'identity', op: 'wxBind', wxCode: 'local-only-login' },
    { type: 'identity', op: 'pairDecision', ticket: pair.ticket, approve: true },
    { type: 'identity', op: 'venueList' },
  ])
    await act(token, body, [403])
  const poll = await login({ type: 'identity', op: 'pairPoll', ...pair }, [200], web)
  assert.ok(poll.status === 'pending' && !poll.token)
  await request('/api/agent/keys', {
    token,
    body: { action: 'create', name: '测试', days: 7, scopes: ['posts:create'], requestId: randomUUID() },
    expect: denied,
  })
  console.log('PASS seeded ordinary member cannot issue credentials, bind WeChat or authorize browser login')

  const normalRevision = (await changes(member.token)).revision
  const trialRevision = (await changes(second.token)).revision
  assert.ok(normalRevision && trialRevision && normalRevision !== trialRevision)
  const [updated, trialPost] = await Promise.all([
    changes(second.token, trialRevision),
    sleep(100).then(() => act(token, post('试用社区帖子'))),
  ])
  assert.ok(updated.changed && updated.revision !== trialRevision)
  assert.equal((await changes(member.token)).revision, normalRevision)
  const normalPost = await act(member.token, post('普通社区帖子'))
  assert.equal((await changes(second.token)).revision, updated.revision)
  const ordinary = await state(admin.token)
  assert.ok(!ordinary.members.some((m) => m.id === trialMember))
  assert.ok(!ordinary.entries.some((entry) => entry.id === trialPost.entryId))
  const trial = await state(second.token)
  assert.ok(!trial.entries.some((entry) => entry.id === normalPost.entryId))
  await act(token, { type: 'like', entryId: normalPost.entryId }, [404])
  await act(member.token, { type: 'like', entryId: trialPost.entryId }, [404])
  await act(second.token, { type: 'like', entryId: trialPost.entryId })
  const liked = (await state(token)).entries.find((entry) => entry.id === trialPost.entryId)
  assert.ok(liked.likes.includes(trialMember))
  console.log('PASS independent community snapshots, cross-device writes and isolated long-poll revisions')

  const firstImage = imageOf(trialPost.state, trialPost.entryId)
  const secondImage = imageOf(trial, trialPost.entryId)
  const normalImage = imageOf(normalPost.state, normalPost.entryId)
  assert.ok(firstImage !== secondImage)
  for (const path of [firstImage, secondImage, normalImage]) await image(path)
  for (const [path, donor] of [
    [firstImage, normalImage],
    [normalImage, firstImage],
  ]) {
    await image(path.split('?')[0] + '?' + donor.split('?')[1], [403, 404])
  }
  await request('/api/logout', { token, body: {} })
  await request('/api/state', { token, expect: denied })
  await image(firstImage, denied)
  await image(secondImage)
  await image(normalImage)
  assert.equal((await state(second.token)).me.id, trialMember)
  const again = await login({ invite: code })
  assert.equal(again.state.me.id, trialMember)
  await image(imageOf(again.state, trialPost.entryId))
  console.log('PASS isolated image access, per-session logout and persistent trial data after re-login')
  await act(again.token, { type: 'closeAccount', memberId: again.state.me.id, confirmation: '确认注销' })
  await request('/api/state', { token: second.token, expect: denied })
  await image(secondImage, denied)
  const fresh = await login({ invite: code })
  assert.notEqual(fresh.state.me.id, again.state.me.id)
  assert.equal(fresh.state.me.role, 'member')
  assert.ok(!fresh.state.entries.some((e) => e.id === trialPost.entryId))
  assert.equal((await login({ invite: code })).state.me.id, fresh.state.me.id)
  console.log(
    'PASS closing a trial member revokes old sessions; a new credential exchange does not restore deleted data',
  )
})

const now = Date.now()
const initial = configuration()
const rotated = { ...initial, codeHash: randomBytes(32).toString('hex') }
const namespace = (v) => trialConfig(JSON.stringify(v)).name
assert.ok(namespace(initial) !== namespace(rotated))
const shortened = { ...initial, expiresAt: initial.expiresAt - 1 }
assert.ok(namespace(initial) !== namespace(shortened))
const owners = new Set()
for (const config of [initial, shortened]) {
  await withSite(config, async ({ login }) => {
    const { state } = await login({ invite: code })
    assert.ok(state.me.id && !owners.has(state.me.id), 'new trials must not reuse local draft owners')
    owners.add(state.me.id)
  })
}
console.log('PASS changing the verifier or expiry selects a fresh tenant even when its id is reused')
for (const config of [
  undefined,
  configuration(now - lifetime - 1000),
  configuration(now + 60000),
  configuration(now - 1000, now - 1000 + lifetime + 1),
]) {
  await withSite(config, async ({ login }) => {
    await login({ invite: code }, invalidCode)
  })
}
console.log('PASS disabled, expired, future and over-30-day configurations reject trial login')

const short = configuration(Date.now() - 1000, Date.now() + 6000)
await withSite(short, async ({ request, login, act, image }) => {
  const { token } = await login({ invite: code })
  const { state, entryId } = await act(token, post('到期验证'))
  const path = imageOf(state, entryId)
  await image(path)
  await sleep(Math.max(0, short.expiresAt - Date.now()) + 100)
  await login({ invite: code }, invalidCode)
  await request('/api/state', { token, expect: denied })
  await request('/api/changes', { token, expect: denied })
  await act(token, { type: 'like', entryId }, denied)
  await image(path, denied)
})
console.log('PASS expiry invalidates prior sessions, writes, change feeds and signed images')

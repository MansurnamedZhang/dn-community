// Compiled WeChat client with local platform adapters, talking only to a temporary Worker.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { runtimeSite } from './runtime.mjs'
import { weixinFixture } from './weixin-fixture.mjs'

const site = await runtimeSite()
let mp
async function request(path, token, input) {
  const res = await fetch(site.origin + '/api/' + path, {
    method: input ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      Origin: site.origin,
      ...(token && { Authorization: 'Bearer ' + token }),
    },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(6000),
    redirect: 'error',
  })
  const value = await res.json()
  assert.equal(res.status, 200, value.error)
  return value
}

async function until(test, label) {
  const end = Date.now() + 8000
  while (!test()) {
    assert.ok(Date.now() < end, label)
    await sleep(25)
  }
}

try {
  mp = weixinFixture(site)
  const { store } = mp
  const { token } = await request('login', null, { invite: site.code, name: '手作课发起人' })
  const web = (type, data = {}) => request('action', token, { type, ...data })
  const webState = async () => (await request('state', token)).state
  const { invite } = await web('invite')
  assert.ok(await store.login({ invite, name: '手作课学员' }))
  await until(() => store.syncStatus.value === 'live', 'MP connected')
  const me = store.state.me.id
  const feeFen = 3980
  const payNote = '线下收款说明，仅参加者可见'
  const { entryId } = await web('create', {
    kind: 'event',
    title: '手作体验课',
    category: '兴趣生活',
    body: '来体验一次陶艺课。',
    location: '共享工坊',
    startsAt: Date.now() + 86400000,
    deadline: Date.now() + 7200000,
    capacity: 1,
    feeFen,
    payNote,
  })
  const findEvent = (state) => state.entries.find((e) => e.id === entryId)
  const event = () => findEvent(store.state)
  await until(() => event()?.feeFen === feeFen, 'MP sees priced event')
  assert.ok(!('payNote' in event()) && !('payments' in event()))
  assert.ok(await store.act('join', { entryId, agreeFeeFen: feeFen }))
  assert.equal(event().payNote, payNote)
  const paymentId = event().payments[0].id
  const payment = (expectedStatus) => ({
    entryId,
    paymentId,
    expectedStatus,
    expectedUpdatedAt: event().payments[0].updatedAt,
  })
  assert.ok(await store.act('reportPayment', payment('pending')))
  assert.equal(findEvent(await webState()).payments[0].status, 'reported')
  await web('confirmPayment', payment('reported'))
  await until(() => event().payments[0].status === 'paid', 'MP sees confirmed payment')
  assert.ok(await store.act('requestRefund', payment('paid')))
  const requested = findEvent(await webState())
  assert.equal(requested.payments[0].status, 'refund_requested')
  assert.deepEqual(requested.attendees, [me])
  await web('confirmRefund', payment('refund_requested'))
  await until(() => event().payments[0].status === 'refunded', 'MP sees confirmed refund')
  assert.equal(event().attendees.length, 0)
  assert.ok(!('payNote' in event()))
  console.log('PASS Worker and compiled MP registration, payment, refund, seat and pay-note visibility')

  const contact = '测试用的联系信息'
  const art = readFileSync('src/static/art/mark.png')
  const created = await web('createListing', {
    title: '一小时手作',
    category: '服务',
    priceFen: null,
    body: '可预约体验。',
    contact,
    images: ['data:image/png;base64,' + art.toString('base64')],
  })
  const listingId = created.entryId
  const listing = () => store.state.listings.find((e) => e.id === listingId)
  await until(() => !!listing(), 'MP sees new listing')
  assert.ok(!('contact' in listing()))
  assert.ok(!store.state.entries.some((e) => e.id === listingId))
  assert.ok(!JSON.stringify(store.state).includes(contact))
  const signed = listing().images[0]
  assert.ok((await mp.loadImage(signed)).equals(art))
  const result = await store.act('listingContact', { entryId: listingId })
  assert.equal(result.contact, contact)
  assert.ok(!JSON.stringify(store.state).includes(contact))
  await web('listingStatus', { entryId: listingId, status: 'hidden', updatedAt: listing().updatedAt })
  await until(() => !listing(), 'MP hides unlisted item')
  assert.equal((await fetch(site.origin + signed)).status, 404)
  const offer = await store.act('createListing', {
    title: '自用帆布袋',
    category: '闲置',
    priceFen: 0,
    body: '一楼自取。',
    contact,
    images: [],
  })
  assert.ok(offer?.entryId)
  const webListing = (await webState()).listings.find((e) => e.id === offer.entryId)
  assert.equal(webListing.authorId, me)
  assert.ok(!('contact' in webListing))
  assert.equal((await web('listingContact', { entryId: offer.entryId })).contact, contact)
  assert.deepEqual(mp.errors, [])
  console.log('PASS Worker and compiled MP listings in both directions, opt-in contact and signed images')
} finally {
  mp?.close()
  await site.close()
}

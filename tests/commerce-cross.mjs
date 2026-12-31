// Compiled WeChat client with local platform adapters, talking only to a temporary Worker.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { computed, effectScope, ref, unref, watch } from 'vue'
import { setTimeout as sleep } from 'node:timers/promises'
import { runtimeSite } from './runtime.mjs'
import { weixinFixture } from './weixin-fixture.mjs'
import { requiresApplication } from '../src/lib/model.ts'

const read = (file) => readFileSync(resolve(import.meta.dirname, '../.qa/mp-shared', file), 'utf8')
const identity = (x) => x
const renderHelpers = {
  computed,
  ref,
  unref,
  watch,
  onUnmounted() {},
  defineComponent: identity,
  _export_sfc: identity,
  e: (...items) => Object.assign({}, ...items),
  f: (items, fn) => items.map(fn),
  n: identity,
  o: identity,
  p: identity,
  t: String,
}
const stickers = {}
runInNewContext(read('lib/stickers.js'), { exports: stickers })
const presentation = {}
runInNewContext(read('lib/presentation.js'), { exports: presentation })
const money = {}
runInNewContext(read('lib/money.js'), { exports: money })

// Render the compiled page as well as its child buttons. An H5-only setup
// binding does not exist on the WeChat page's render context.
function checkPaidDetail(store, entry, hostActive) {
  const markup = read('pages/detail.wxml')
  const paid = markup.match(/<paid-event\b[^>]*\bwx:if="{{(\w+)}}"/)?.[1]
  const warning = markup.match(/<view wx:if="{{(\w+)}}"[^>]*>\s*发起人账号已停用/)?.[1]
  assert.ok(paid && warning, 'paid event and inactive host notice bindings')
  let load, page
  const vendor = {
    ...renderHelpers,
    index: { setNavigationBarTitle() {} },
    onLoad(fn) {
      load = fn
    },
    onShow() {},
    onShareAppMessage() {},
    onPullDownRefresh() {},
  }
  const session = {
    ...store,
    member(id) {
      const user = store.member(id)
      return id === entry.authorId ? { ...user, active: hostActive } : user
    },
  }
  const events = {}
  const modules = new Map([
    ['../common/vendor.js', vendor],
    ['./store.js', session],
    ['./model.js', { requiresApplication }],
    ['./memberBadges.js', {}],
    ['../lib/store.js', session],
    ['../lib/events.js', events],
    ['../lib/presentation.js', presentation],
    ['../lib/money.js', money],
    ['../lib/stickers.js', stickers],
    ['../lib/commentAnchor.js', { useCommentAnchor: () => () => {} }],
    ['../lib/topics.js', {}],
    ['../lib/share.js', { compactPreview: identity, usePageShare: () => ({ sharing: ref(false) }) }],
  ])
  function require(id) {
    assert.ok(modules.has(id), id)
    return modules.get(id)
  }
  runInNewContext(read('lib/events.js'), { exports: events, require })
  runInNewContext(read('pages/detail.js'), { wx: { createPage: (value) => (page = value) }, require })
  const scope = effectScope()
  try {
    const render = scope.run(() => page.setup({}))
    load({ id: entry.id })
    const tree = render({}, {})
    assert.equal(tree[paid], true, 'paid event detail is visible')
    assert.equal(
      Boolean(tree[warning]),
      !hostActive && !!entry.payments?.length,
      'notice only with a receipt and inactive host',
    )
  } finally {
    scope.stop()
  }
}

// Resolve the generated WXML event key so the test exercises the compiled button,
// including its emitted payload, without depending on the compiler's short names.
function componentTap(name, button, props, store, emit, available = true) {
  const markup = read('components/' + name + '.wxml')
  const element = markup.match(/<button\b[^>]*>/g)?.find((tag) =>
    tag
      .match(/\bclass="([^"]+)"/)?.[1]
      .split(' ')
      .includes(button),
  )
  const key = element?.match(/\bbindtap="{{(\w+)}}"/)?.[1]
  assert.ok(key, name + ' missing tap binding for ' + button)
  const modules = new Map([
    ['../common/vendor.js', renderHelpers],
    ['../lib/store.js', store],
    ['../lib/money.js', money],
    ['../lib/events.js', { advancedSignup: (e) => !!e.program && requiresApplication(e.program.rules) }],
    ['../lib/weixinImage.js', {}],
  ])
  let component
  runInNewContext(read('components/' + name + '.js'), {
    wx: { createComponent: (value) => (component = value) },
    require(id) {
      assert.ok(modules.has(id), id)
      return modules.get(id)
    },
  })
  const scope = effectScope()
  try {
    const render = scope.run(() => component.setup(props, { emit }))
    const tree = render(props, {})
    assert.equal(typeof tree[key] === 'function', available, button + ' availability')
    if (available) return tree[key]()
    return { markup, tree }
  } finally {
    scope.stop()
  }
}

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
  checkPaidDetail(store, event(), true)
  checkPaidDetail(store, event(), false)
  async function tapPayment(button, expected) {
    const actions = []
    let asked = false
    const ui = {
      ...store,
      confirm: async (title, message) => {
        assert.ok((title + message).includes('¥39.80'))
        asked = true
        return true
      },
    }
    await componentTap(
      'PaidEvent',
      button,
      { entry: event(), canJoin: button === 'join' },
      ui,
      (name, type, data) => {
        assert.equal(name, 'payment')
        actions.push({ type, data })
      },
    )
    assert.ok(asked)
    assert.equal(actions.length, 1)
    assert.equal(actions[0].type, expected)
    assert.ok(await store.act(expected, actions[0].data))
  }
  await tapPayment('join', 'join')
  assert.equal(event().payNote, payNote)
  checkPaidDetail(store, event(), true)
  checkPaidDetail(store, event(), false)
  console.log('PASS compiled WeChat paid detail before and after joining, including inactive host')
  const payment = (expectedStatus) => ({
    entryId,
    paymentId: event().payments[0].id,
    expectedStatus,
    expectedUpdatedAt: event().payments[0].updatedAt,
  })
  await tapPayment('report-payment', 'reportPayment')
  assert.equal(findEvent(await webState()).payments[0].status, 'reported')
  await web('confirmPayment', payment('reported'))
  await until(() => event().payments[0].status === 'paid', 'MP sees confirmed payment')
  // Render a rescheduled event against a local clock without changing the live fixture.
  const originalStart = event().startsAt
  const earlierStart = originalStart - 3600000
  async function checkRefundButton(at, refundUntil, available) {
    const entry = { ...event(), startsAt: earlierStart, payments: [{ ...event().payments[0], refundUntil }] }
    const actions = []
    await componentTap(
      'PaidEvent',
      'request-refund',
      { entry, canJoin: false, started: at >= earlierStart },
      { ...store, now: ref(at), confirm: async () => true },
      (name, type, data) => actions.push([name, type, { ...data }]),
      available,
    )
    assert.deepEqual(
      actions,
      available ? [['payment', 'requestRefund', payment(event().payments[0].status)]] : [],
    )
  }
  await checkRefundButton(originalStart - 1, originalStart, true)
  await checkRefundButton(originalStart, originalStart, false)
  await checkRefundButton(originalStart + 1, originalStart, false)
  await checkRefundButton(earlierStart - 1, undefined, true)
  await checkRefundButton(earlierStart, undefined, false)
  await tapPayment('request-refund', 'requestRefund')
  const requested = findEvent(await webState())
  assert.equal(requested.payments[0].status, 'refund_requested')
  assert.deepEqual(requested.attendees, [me])
  await web('confirmRefund', payment('refund_requested'))
  await until(() => event().payments[0].status === 'refunded', 'MP sees confirmed refund')
  // A past refund must not bring the payment prompt back once registration closes.
  const closed = await componentTap(
    'PaidEvent',
    'join',
    { entry: event(), canJoin: false, started: true },
    { ...store, now: ref(event().startsAt + 1) },
    () => assert.fail('a closed registration must not emit an action'),
    false,
  )
  const closedKey = closed.markup.match(/<view wx:elif="{{(\w+)}}"[^>]*>\s*报名已截止\s*<\/view>/)?.[1]
  assert.ok(closedKey && closed.tree[closedKey], 'closed signup notice after refund')
  assert.equal(event().attendees.length, 0)
  assert.ok(!('payNote' in event()))
  await tapPayment('join', 'join')
  await tapPayment('report-payment', 'reportPayment')
  await checkRefundButton(originalStart - 1, originalStart, true)
  await checkRefundButton(originalStart, originalStart, false)
  await tapPayment('request-refund', 'requestRefund')
  assert.equal(event().payments[0].status, 'reported_exit')
  assert.ok(event().payments[0].exitRequestedAt)
  assert.deepEqual(event().attendees, [me])
  await web('confirmPayment', payment('reported_exit'))
  await until(() => event().payments[0].status === 'refund_requested', 'MP sees verified exit')
  await web('confirmRefund', payment('refund_requested'))
  await until(() => event().payments[0].status === 'refunded', 'MP sees verified exit refund')
  await tapPayment('join', 'join')
  await web('membership', { memberId: me, active: false })
  await store.refresh()
  assert.equal(store.state.me.active, false)
  await web('membership', { memberId: me, active: true })
  await store.refresh()
  await until(
    () => event()?.payments?.[0]?.status === 'cancelled_pending',
    'released but retained after reactivation',
  )
  assert.equal(event().attendees.length, 0)
  assert.ok(!event().cancelled && !event().payNote)
  await tapPayment('report-late', 'reportPayment')
  assert.equal(event().payments[0].status, 'reported_exit')
  assert.equal(event().attendees.length, 0)
  await web('confirmPayment', payment('reported_exit'))
  await until(() => event().payments[0].status === 'refund_requested', 'reactivated payment awaits refund')
  await web('confirmRefund', payment('refund_requested'))
  await until(() => event().payments[0].status === 'refunded', 'reactivated payment reconciled')
  console.log(
    'PASS suspended reservation no longer holds a seat, MP can report a previous transfer after reactivation',
  )
  await tapPayment('join', 'join')
  await web('cancel', { entryId })
  await until(() => event().payments[0].status === 'cancelled_pending', 'MP sees closed reservation')
  assert.equal(event().attendees.length, 0)
  assert.ok(!('payNote' in event()))
  await tapPayment('report-late', 'reportPayment')
  assert.equal(event().payments[0].status, 'reported_exit')
  assert.equal(event().attendees.length, 0)
  await web('confirmPayment', payment('reported_exit'))
  await until(() => event().payments[0].status === 'refund_requested', 'MP sees verified late report')
  await web('confirmRefund', payment('refund_requested'))
  await until(() => event().payments[0].status === 'refunded', 'MP sees late report refund')
  assert.equal(event().attendees.length, 0)
  console.log(
    'PASS Worker and compiled MP buttons for registration, payment, unverified exit, late report, refunds and seats',
  )

  const receipts = store.state.notices
    .filter((n) => n.entryId === entryId && n.text.includes('「手作体验课」¥39.80'))
    .map(({ id, text }) => ({ id, text }))
  assert.ok(receipts.some((n) => n.text.includes('已确认收到')))
  assert.ok(receipts.some((n) => n.text.includes('已登记线下退款')))
  await web('remove', { entryId, version: event().eventVersion ?? 0 })
  await until(() => !event(), 'MP sees event removal')
  for (const receipt of receipts) {
    const notice = store.state.notices.find((n) => n.id === receipt.id)
    assert.equal(notice?.text, receipt.text)
    assert.equal(notice.removed, true)
    assert.equal(notice.entryId, undefined)
  }
  console.log('PASS compiled MP receives the original payment notices with no link after web removal')

  // Keep the payer's original reference after a suspension, even if the hidden activity changes.
  const original = {
    title: '夏日摄影练习',
    category: '兴趣生活',
    location: '一楼会面',
    body: '练习活动',
    startsAt: Date.now() + 172800000,
    deadline: Date.now() + 86400000,
    capacity: 2,
  }
  const { entryId: hiddenId } = await web('create', { ...original, kind: 'event', feeFen, payNote })
  await until(() => store.state.entries.some((e) => e.id === hiddenId), 'MP sees second event')
  assert.ok(await store.act('join', { entryId: hiddenId, agreeFeeFen: feeFen, version: 0 }))
  const recordId = store.state.entries.find((e) => e.id === hiddenId).payments[0].id
  await web('membership', { memberId: me, active: false })
  await web('setEventHidden', { entryId: hiddenId, hidden: true, version: 0 })
  const privateTitle = '仅主办方可见的改名'
  await web('editEvent', { ...original, title: privateTitle, entryId: hiddenId, version: 1 })
  await web('membership', { memberId: me, active: true })
  await store.refresh()
  const hiddenBill = () => store.state.closedPayments?.find((p) => p.id === recordId)
  await until(() => hiddenBill()?.status === 'cancelled_pending', 'MP sees detached payment')
  const assertOriginal = () => {
    assert.equal(hiddenBill().title, original.title)
    assert.ok(!store.state.entries.some((e) => e.id === hiddenId))
    assert.ok(!JSON.stringify(store.state).includes(privateTitle))
  }
  assertOriginal()
  assert.ok(
    await store.act('reportPayment', {
      paymentId: recordId,
      expectedStatus: hiddenBill().status,
      expectedUpdatedAt: hiddenBill().updatedAt,
    }),
  )
  assertOriginal()
  const reconcile = async (type, status) => {
    assert.equal(hiddenBill().status, status)
    await web(type, {
      entryId: hiddenId,
      paymentId: recordId,
      expectedStatus: status,
      expectedUpdatedAt: hiddenBill().updatedAt,
    })
  }
  await reconcile('confirmPayment', 'reported_exit')
  await until(() => hiddenBill()?.status === 'refund_requested', 'MP sees refund pending')
  assertOriginal()
  await reconcile('confirmRefund', 'refund_requested')
  const refund = () => store.state.eventRefunds?.find((p) => p.id === recordId)
  await until(() => !!refund(), 'MP sees detached refund')
  assert.equal(refund().title, original.title)
  assert.equal(hiddenBill(), undefined)
  assert.ok(!JSON.stringify(store.state).includes(privateTitle))
  console.log('PASS Worker and compiled MP protect the title on the bill, notices and completed refund')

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
  const navigation = []
  await componentTap(
    'ListingCard',
    'listing-main',
    { item: listing(), mine: false },
    { ...store, go: (url) => navigation.push(url) },
  )
  assert.deepEqual(navigation, ['/pages/listing?id=' + encodeURIComponent(listingId)])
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
  console.log(
    'PASS Worker and compiled MP listing navigation, listings in both directions, opt-in contact and signed images',
  )
} finally {
  mp?.close()
  await site.close()
}

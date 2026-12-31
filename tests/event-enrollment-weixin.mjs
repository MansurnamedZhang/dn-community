// Exercise compiled WeChat components and WXML handlers with Vue and a local platform bridge.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { computed, effectScope, nextTick, reactive, ref, unref, watch } from 'vue'
import { requiresApplication } from '../src/lib/model.ts'
import { priceLabel } from '../src/lib/money.ts'

const read = (file) => readFileSync(new URL('../.qa/mp-shared/' + file, import.meta.url), 'utf8')
const identity = (value) => value
const vendor = {
  computed,
  ref,
  unref,
  watch,
  defineComponent: identity,
  _export_sfc: identity,
  o: identity,
  p: identity,
  n: identity,
  t: String,
  e: (...parts) => Object.assign({}, ...parts),
  f: (items, render) => (items ?? []).map(render),
}
const eventRules = {}
runInNewContext(read('lib/eventRules.js'), { exports: eventRules })
const host = { id: 'host', name: '发起人', active: true }
const guest = { id: 'guest', name: '小陈', active: true }
const reader = { id: 'reader', name: '阿宁', active: true }
const state = reactive({ me: host, members: [host, guest, reader], entries: [] })
const now = ref(Date.now())
const prompts = []
let agree = false
const modules = {
  '../common/vendor.js': vendor,
  '../lib/eventRules.js': eventRules,
  '../lib/money.js': { priceLabel },
  '../lib/events.js': {
    advancedSignup: (entry) => requiresApplication(entry.program.rules),
    attendeeCount: (entry) => entry.attendeeCount ?? entry.attendees.length,
    eventRange: (entry) =>
      new Date(entry.startsAt).toISOString() + '–' + new Date(entry.program.endsAt).toISOString(),
  },
  '../lib/store.js': {
    state,
    now,
    member: (id) => state.members.find((user) => user.id === id),
    eventTime: (ms) => new Date(ms).toISOString(),
    clock: (ts) => new Date(ts + 28800000).toISOString().slice(11, 16),
    async refresh() {
      return true
    },
    toast() {},
    async confirm(title, message) {
      prompts.push({ title, message })
      return agree
    },
  },
}

// Resolve each handler from the actual template. Nested loops bind to row fields, and
// the two apply buttons occupy mutually exclusive branches of the render result.
function mount(name, props, emit) {
  const tags = read('components/' + name + '.wxml').match(/<[\w-]+\b[^>]*>/g)
  let component
  runInNewContext(read('components/' + name + '.js'), {
    wx: { createComponent: (value) => (component = value) },
    require(id) {
      assert.ok(Object.hasOwn(modules, id), id)
      return modules[id]
    },
  })
  const scope = effectScope()
  const render = scope.run(() => component.setup(props, { emit }))
  const tree = () => render(props, {})
  function get(css, attr = 'bindtap', row = tree(), item) {
    const matches = tags.filter(
      (tag) =>
        (!item || tag.includes('wx:for-item="' + item + '"')) &&
        tag
          .match(/class="([^"]+)"/)?.[1]
          .split(/[^\w-]+/)
          .includes(css),
    )
    assert.ok(matches.length, name + ' missing .' + css)
    const values = matches
      .map((tag) => {
        const key = tag
          .split(attr + '="{{')[1]
          ?.split('}}"')[0]
          .split('.')
          .at(-1)
        assert.ok(key, 'Missing ' + attr + ' on .' + css)
        return row[key]
      })
      .filter((value) => value !== undefined)
    assert.ok(values.length <= 1, 'Conflicting bindings on .' + css)
    return values[0]
  }
  function rows(item, parent = tree()) {
    const tag = tags.find((tag) => tag.includes('wx:for-item="' + item + '"'))
    const key = tag
      ?.match(/wx:for="{{([\w.]+)}}"/)?.[1]
      .split('.')
      .at(-1)
    assert.ok(key, 'Missing loop for ' + item)
    return parent[key]
  }
  const tap = (css, row, item) => get(css, 'bindtap', row, item)()
  const input = (css, value, row) => get(css, 'bindinput', row)({ detail: { value } })
  return { get, rows, tap, input, stop: () => scope.stop() }
}

const startsAt = now.value + 7200000
const deadline = now.value + 3600000
const editor = reactive({
  startsAt,
  deadline,
  locked: false,
  capacity: 2,
  rules: { mode: 'direct', minimum: 1, roster: 'members', waitlist: false, roles: [], questions: [] },
})
const rulesUI = mount('EventRulesEditor', editor, (event, value) => {
  assert.ok(['change', 'capacity'].includes(event))
  editor[event === 'change' ? 'rules' : 'capacity'] = value
})
try {
  const { tap, get, rows, input } = rulesUI
  const mode = (name) =>
    tap(
      'chip',
      rows('mode').find((row) => Object.values(row).includes('mode-' + name)),
      'mode',
    )
  get('enable-opening', 'bindchange')({ detail: { value: true } })
  const opening = get('opening-fields', 'u-p')
  assert.equal(opening.end, new Date(deadline + 28800000).toISOString().slice(0, 10))
  get('opening-fields', 'bindday')('2028-02-29')
  get('opening-fields', 'bindtime')('16:23')
  assert.equal(editor.rules.opensAt, Date.parse('2028-02-29T16:23:00+08:00'))
  get('enable-opening', 'bindchange')({ detail: { value: false } })
  assert.equal(editor.rules.opensAt, undefined)
  mode('invite')
  assert.ok(get('rule-error', 'wx:if'))
  input('invite-search', guest.name)
  assert.equal(rows('user').length, 1)
  tap('invite-member', rows('user')[0])
  assert.deepEqual([...editor.rules.invitees], [guest.id])
  mode('review')
  assert.equal(editor.rules.mode, 'review')
  assert.equal(editor.rules.invitees.length, 0)
  for (const css of ['allow-waitlist', 'private-roster']) {
    get(css, 'bindchange')({ detail: { value: true } })
  }
  assert.equal(editor.rules.waitlist, true)
  assert.equal(editor.rules.roster, 'participants')
  tap('add-role')
  input('role-name', '听众', rows('role')[0])
  tap('add-role')
  input('role-name', '领读', rows('role')[1])
  assert.equal(editor.capacity, 3)
  const questions = [
    ['single', '到场方式', ['步行', '骑车']],
    ['multiple', '感兴趣的主题', ['历史', '文学']],
    ['text', '推荐一本书', []],
  ]
  for (const [type, label, options] of questions) {
    const choice = rows('kind').find((row) => Object.values(row).includes('add-' + type))
    tap('chip', choice, 'kind')
    assert.ok(get('rule-error', 'wx:if'))
    input('question-label', label, rows('q').at(-1))
    options.forEach((value, i) => input('question-option', value, rows('value', rows('q').at(-1))[i]))
    assert.ok(!get('rule-error', 'wx:if'))
  }
  editor.locked = true
  assert.equal(get('role-name', 'disabled'), true)
  assert.equal(get('question-label', 'disabled'), true)
  assert.equal(get('add-role'), undefined)
  input('role-capacity', '3', rows('role')[0])
  assert.equal(editor.capacity, 4)
} finally {
  rulesUI.stop()
}

const answers = [['骑车'], ['历史', '文学'], ['小王子']]
const request = { id: 'request-1', memberId: guest.id, role: '领读', answers, createdAt: now.value }
const entry = reactive({
  id: 'reading',
  kind: 'event',
  eventVersion: 7,
  authorId: host.id,
  location: '西溪阅览室',
  startsAt,
  deadline,
  capacity: editor.capacity,
  attendees: [],
  attendeeCount: 1,
  feeFen: 1850,
  program: { endsAt: startsAt + 5400000, rules: editor.rules },
  admission: {
    waiting: 0,
    offered: 0,
    roleCounts: [
      { joined: 0, waiting: 0, offered: 0 },
      { joined: 1, waiting: 0, offered: 0 },
    ],
  },
})
const props = reactive({ entry, busy: false })
const submissions = []
state.me = guest
const ui = mount('EventEnrollment', props, (event, type, params) => {
  assert.equal(event, 'submit')
  // Mirror the JSON request body. Vue may wrap nested answer arrays in proxies.
  submissions.push(JSON.parse(JSON.stringify({ type, ...params })))
})
function expectSubmit(type, fields) {
  assert.deepEqual(submissions.splice(0), [
    { type, entryId: entry.id, version: entry.eventVersion, ...fields },
  ])
}
try {
  const { get, tap, rows, input } = ui
  const role = (i) => tap('signup-role', get('signup-role', 'wx:for')[i])
  const option = (i, j) => tap('signup-option', rows('opt', rows('q')[i])[j])
  await tap('apply-event')
  role(0)
  await tap('apply-event')
  assert.equal(prompts.length, 0)
  assert.equal(submissions.length, 0)
  option(0, 0)
  option(0, 1)
  option(1, 0)
  option(1, 1)
  input('signup-answer', '  小王子  ', rows('q')[2])
  await tap('apply-event')
  assert.ok(prompts.at(-1).message.includes(priceLabel(entry.feeFen)))
  assert.equal(submissions.length, 0, 'declining the fee must not submit')
  agree = true
  const stale = tap('apply-event')
  assert.equal(get('apply-event', 'disabled'), true)
  entry.eventVersion++
  await stale
  assert.equal(submissions.length, 0, 'a changed event needs a fresh confirmation')
  await tap('apply-event')
  expectSubmit('applyEvent', { role: '听众', answers, waitlist: false, agreeFeeFen: 1850 })
  role(1)
  await tap('apply-event')
  expectSubmit('applyEvent', { role: '领读', answers, waitlist: true, agreeFeeFen: 1850 })

  entry.admission.mine = { ...request, status: 'waiting', position: 1 }
  await nextTick()
  assert.equal(get('apply-event'), undefined)
  assert.equal(get('confirm-seat'), undefined)
  agree = false
  await tap('withdraw-event')
  assert.equal(submissions.length, 0)
  agree = true
  await tap('withdraw-event')
  expectSubmit('withdrawEvent', { requestId: request.id })
  for (const status of ['pending', 'waiting']) {
    entry.admission.mine = { ...request, status, needsReconfirm: true }
    assert.equal(get('confirm-seat'), undefined)
    assert.equal(get('apply-event'), undefined)
    agree = false
    await tap('reconfirm-event')
    assert.ok(prompts.at(-1).message.includes(priceLabel(entry.feeFen)))
    assert.ok(prompts.at(-1).message.includes(entry.location))
    assert.equal(submissions.length, 0)
    agree = true
    const confirming = tap('reconfirm-event')
    entry.eventVersion++
    await confirming
    assert.equal(submissions.length, 0)
    await tap('reconfirm-event')
    expectSubmit('reconfirmEvent', { requestId: request.id })
    await tap('withdraw-event')
    expectSubmit('withdrawEvent', { requestId: request.id })
    entry.hidden = true
    assert.equal(get('reconfirm-event'), undefined)
    entry.hidden = false
  }
  entry.admission.mine = { ...request, status: 'offered', expiresAt: now.value + 900000 }
  agree = false
  await tap('confirm-seat')
  assert.equal(submissions.length, 0)
  agree = true
  await tap('confirm-seat')
  expectSubmit('confirmSeat', { requestId: request.id, agreeFeeFen: 1850 })
  now.value = entry.admission.mine.expiresAt
  assert.equal(get('confirm-seat'), undefined)
  assert.equal(get('apply-event'), undefined)

  delete entry.admission.mine
  entry.admission.requests = [
    { ...request, status: 'pending' },
    { ...request, id: 'request-2', memberId: reader.id, status: 'pending', createdAt: now.value },
  ]
  assert.equal(get('toggle-requests'), undefined)
  state.me = host
  await nextTick()
  tap('toggle-requests')
  assert.equal(rows('record').length, 2)
  tap('toggle-answers', rows('record')[0])
  assert.ok(JSON.stringify(get('response-line', 'wx:for', rows('record')[0])).includes('小王子'))
  assert.equal(get('response-line', 'wx:for', rows('record')[1]), undefined)
  agree = false
  await tap('review-reject', rows('record')[0])
  assert.equal(submissions.length, 0)
  agree = true
  await tap('review-reject', rows('record')[0])
  expectSubmit('reviewEvent', { requestId: request.id, approve: false })
  await tap('review-approve', rows('record')[1])
  expectSubmit('reviewEvent', { requestId: 'request-2', approve: true })
  entry.admission.requests[0].needsReconfirm = true
  assert.equal(get('review-approve', 'bindtap', rows('record')[1]), undefined)
  assert.equal(get('review-reject', 'bindtap', rows('record')[1]), undefined)
  await tap('review-approve', rows('record')[0])
  expectSubmit('reviewEvent', { requestId: 'request-2', approve: true })
} finally {
  ui.stop()
}

console.log('PASS compiled WeChat event rules, application, fee consent, waiting, withdrawal and review')

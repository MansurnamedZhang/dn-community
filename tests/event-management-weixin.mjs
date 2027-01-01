// Run the compiled MP editor with Vue reactivity and an in-memory store. No network or device required.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { clip } from './post-video-fixture.mjs'
import { computed, effectScope, nextTick, normalizeClass, reactive, ref, unref, watch } from 'vue'

const read = (path) => readFileSync(new URL('../.qa/mp-shared/' + path, import.meta.url), 'utf8')
const markup = read('pages/write.wxml')
const script = read('pages/write.js')
const tags = markup.match(/<[\w-]+\b[^>]*>/g)
// Resolve generated keys from the template, including array classes and wx:for row bindings.
function binding(css, attribute, index = 0, source = tags) {
  const tag = source.filter(
    (item) =>
      item.startsWith('<' + css + ' ') ||
      item
        .match(/class="([^"]+)"/)?.[1]
        .split(/[^\w-]+/)
        .includes(css),
  )[index]
  assert.ok(tag, 'Missing control .' + css)
  const expression = tag.split(attribute + '="{{')[1]?.split('}}"')[0]
  assert.ok(expression, 'Missing ' + attribute + ' on .' + css)
  return expression.split('.').at(-1)
}

const identity = (value) => value
const vendor = {
  onHide() {},
  provide() {},
  sr: identity,
  computed,
  reactive,
  ref,
  unref,
  watch,
  defineComponent: identity,
  _export_sfc: identity,
  e: (...parts) => Object.assign({}, ...parts),
  f: (items, render) => items.map(render),
  n: normalizeClass,
  p: identity,
  o: identity,
  t: String,
}
const libraries = {}
const storage = new Map()
const uni = {
  setNavigationBarTitle() {},
  redirectTo() {},
  pageScrollTo() {},
  setStorageSync: (key, value) => storage.set(key, value),
  getStorageSync: (key) => storage.get(key),
  removeStorageSync: (key) => storage.delete(key),
}
for (const name of [
  'model',
  'money',
  'topics',
  'postDrafts',
  'photos',
  'postPlayback',
  'postMedia',
  'eventMoment',
  'eventTemplates',
  'eventDrafts',
  'eventRules',
]) {
  const exports = {}
  runInNewContext(read('lib/' + name + '.js'), {
    exports,
    require(id) {
      if (id === './postPlayback.js') return libraries['../lib/postPlayback.js']
      if (id === './photos.js') return libraries['../lib/photos.js']
      if (id === './topics.js') return libraries['../lib/topics.js']
      if (id === './model.js') return libraries['../lib/model.js']
      assert.equal(id, '../common/vendor.js')
      return { index: uni }
    },
  })
  libraries['../lib/' + name + '.js'] = exports
}
const day = 86400000
const midnightUTC = Math.floor(Date.now() / day) * day
const images = ['/api/images/a?access=original', '/api/images/b?access=unavailable', '/static/art/lake.png']
const event = {
  id: 'hike',
  kind: 'event',
  authorId: 'host',
  title: '周末徒步',
  category: '运动户外',
  body: '自备饮用水',
  images: [images[0], images[2]],
  startsAt: midnightUTC + 2 * day + 18 * 3600000 + 12345,
  deadline: midnightUTC - day + 8 * 3600000 + 56789,
  location: '山脚集合',
  capacity: 6,
  attendees: [],
  feeFen: 1250,
  payNote: '集合后线下付款',
}

async function withEditor(changes, test, query = { kind: 'event', id: event.id }, memberId = 'host') {
  const state = reactive({
    me: { id: memberId, active: true },
    postEditing: true,
    videoPosts: true,
    members: [],
    entries: [{ ...event, ...changes }],
  })
  const calls = []
  let page, load, unload
  const scope = effectScope()
  const store = {
    state,
    apiBase: 'https://example.invalid',
    isShared: ref(true),
    confirm: async () => true,
    now: ref(Date.now()),
    phase: ref('ready'),
    clock: (ms) => new Date(ms + 8 * 3600000).toISOString().slice(11, 16),
    eventPhotoDraft: () => images.slice(),
    postPhotoDraft: () => images.slice(),
    img: (path) => (path.startsWith('/api/') ? 'https://example.invalid' + path : path),
    act: async (type, data) => {
      calls.push(structuredClone({ type, ...data }))
      return { entryId: event.id }
    },
    back() {},
    toast() {},
  }
  const modules = {
    ...libraries,
    '../lib/store.js': store,
    '../common/vendor.js': {
      ...vendor,
      index: uni,
      onLoad: (fn) => (load = fn),
      onUnload: (fn) => (unload = fn),
    },
  }
  try {
    runInNewContext(script, {
      wx: { createPage: (component) => (page = component) },
      getCurrentPages: () => [page],
      require(id) {
        assert.ok(Object.hasOwn(modules, id), id)
        return modules[id]
      },
    })
    const render = scope.run(() => page.setup({}))
    load(query)
    await nextTick()
    const get = (css, attr = 'value', index) => render()[binding(css, attr, index)]
    const input = (css, value) => get(css, 'bindinput')({ detail: { value } })
    const save = () => get('publish', 'bindtap')()
    await test({ state, get, input, save, calls })
  } finally {
    unload?.()
    scope.stop()
  }
}

await withEditor(
  { hidden: true, eventVersion: 7, attendees: ['a', 'b'] },
  async ({ get, input, save, calls }) => {
    assert.ok(get('composer', 'wx:if'))
    // The wrapper also owns the heading. Check the rendered controls so the
    // test does not depend on which ancestor carries the wx:if expression.
    assert.equal(get('kind', 'wx:for'), undefined)
    assert.equal(get('event-edit-hidden', 'wx:if'), true)
    assert.equal(get('headline'), event.title)
    assert.equal(get('body'), event.body)
    assert.equal(get('start-fields', 'u-p').day, new Date(midnightUTC + 3 * day).toISOString().slice(0, 10))
    assert.equal(get('start-fields', 'u-p').time, '02:00')
    assert.equal(get('deadline-fields', 'u-p').time, '16:00')
    const tiles = get('tile', 'wx:for')
    assert.equal(tiles.length, 3)
    assert.equal(tiles[0][binding('preview', 'src')], 'https://example.invalid' + images[0])
    assert.equal(tiles[1][binding('preview', 'wx:if')], false)
    assert.equal(tiles[2][binding('preview', 'src')], images[2])
    assert.equal(get('fee-input'), '12.50')
    assert.equal(get('pay-note'), event.payNote)
    for (const control of ['fee-free', 'fee-paid', 'fee-input', 'pay-note'])
      assert.equal(get(control, 'disabled'), true, control)
    input('quota', '1')
    await save()
    assert.equal(calls.length, 0, 'cannot shrink below occupied seats')
    input('quota', '3')
    input('headline', '清晨徒步')
    await save()
    // Exact payload also excludes fee fields and any request to restore a hidden event.
    assert.deepEqual(calls, [
      {
        type: 'editEvent',
        entryId: event.id,
        version: 7,
        kind: 'event',
        title: '清晨徒步',
        body: event.body,
        category: event.category,
        location: event.location,
        capacity: 3,
        startsAt: event.startsAt,
        deadline: event.deadline,
        images,
      },
    ])
  },
)

await withEditor({}, async ({ get, save, calls }) => {
  assert.equal(get('fee-free', 'disabled'), false)
  get('fee-free', 'bindtap')()
  await save()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].type, 'editEvent')
  assert.equal(calls[0].version, 0)
  assert.equal(calls[0].feeFen, 0)
  assert.ok(!('payNote' in calls[0]))
})

await withEditor({ feeFen: 0, payNote: '' }, async ({ get, input, save, calls }) => {
  get('fee-paid', 'bindtap')()
  input('fee-input', '9.80')
  input('pay-note', '活动结束后付款')
  const changeDeadline = get('deadline-fields', 'bindtime')
  changeDeadline('16:01')
  await save()
  assert.equal(calls.length, 0, 'cannot move the deadline to another past time')
  changeDeadline('16:00')
  await save()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].type, 'editEvent')
  assert.equal(calls[0].deadline, event.deadline)
  assert.equal(calls[0].feeFen, 980)
  assert.equal(calls[0].payNote, '活动结束后付款')
})

await withEditor({}, async ({ state, get, input, save, calls }) => {
  input('headline', '保留本地修改')
  state.entries = [{ ...event, feeLocked: true }]
  await nextTick()
  assert.equal(get('headline'), '保留本地修改')
  assert.equal(get('fee-input', 'disabled'), true)
  for (const change of [{ eventVersion: 1 }, { hidden: true }]) {
    state.entries = [{ ...event, ...change }]
    await nextTick()
    assert.equal(get('headline'), '保留本地修改')
    assert.equal(get('event-edit-conflict', 'wx:if'), true)
    assert.equal(get('publish', 'disabled'), true)
    await save()
    assert.equal(calls.length, 0)
  }
})

for (const changes of [{ authorId: 'other' }, { cancelled: true }, { startsAt: midnightUTC }]) {
  await withEditor(changes, ({ get }) => {
    assert.ok(!get('composer', 'wx:if'))
    assert.equal(get('publish', 'bindtap'), undefined)
  })
}

const create = { kind: 'event' }
await withEditor(
  {},
  async ({ get, input, save, calls }) => {
    input('headline', '深夜观星')
    input('event-location', '湖边')
    get('start-fields', 'bindtime')('23:00')
    assert.equal(get('finish-fields', 'u-p').time, '01:00')
    const start = get('start-fields', 'u-p').day
    const next = get('finish-fields', 'u-p').day
    assert.equal(get('finish-fields', 'u-p').start, start)
    assert.equal(Date.parse(get('finish-fields', 'u-p').end) - Date.parse(start), 31 * day)
    assert.equal(Date.parse(next) - Date.parse(start), day)
    get('finish-fields', 'bindday')(start)
    await save()
    assert.equal(calls.length, 0, 'end must follow start')
    get('finish-fields', 'bindday')(next)
    get('template-toggle', 'bindtap')()
    const choices = get('template-option', 'wx:for')
    assert.equal(choices.length, 9)
    const art = binding('preset-art', 'src')
    const previews = Array.from(choices, (choice) => choice[art])
    assert.deepEqual(previews, [
      '/static/posters/thumbs/coffee.jpg',
      '/static/posters/thumbs/ride.jpg',
      '/static/art/studio.png',
      '/static/posters/thumbs/studio.jpg',
      '/static/art/coffee.png',
      '/static/posters/tea.jpg',
      '/static/posters/thumbs/rain.jpg',
      '/static/posters/thumbs/lotus.jpg',
      '/static/art/lake.png',
    ])
    for (const src of previews) {
      assert.ok(readFileSync(new URL('../.qa/mp-shared' + src, import.meta.url)).length, src)
    }
    await choices[1][binding('template-option', 'bindtap')]()
    await save()
    assert.equal(calls.length, 1)
    assert.equal(calls[0].type, 'createEvent')
    assert.equal(calls[0].program.template, '运动户外')
    assert.equal(calls[0].program.endsAt - calls[0].startsAt, 7200000)
    assert.equal(calls[0].program.blocks[0].type, 'agenda')
  },
  create,
)

const program = {
  template: '小组讨论',
  endsAt: event.startsAt + 5400000,
  blocks: [{ type: 'quote', text: '欢迎参加' }],
  rules: {
    mode: 'invite',
    minimum: 2,
    roster: 'participants',
    waitlist: true,
    invitees: ['private-invitee'],
    roles: [],
    questions: [],
  },
}
await withEditor({ program }, async ({ get, input, save, calls }) => {
  input('headline', '活动草稿')
  get('save-draft', 'bindtap')()
  get('template-toggle', 'bindtap')()
  await get('save-template', 'bindtap')()
  assert.equal(storage.size, 2)
  for (const value of storage.values()) assert.doesNotMatch(value, /private-invitee|access=|集合后线下付款/)
  input('headline', '编辑中')
  await get('restore-draft', 'bindtap')()
  assert.equal(get('headline'), '活动草稿')
  await save()
  assert.equal(calls[0].type, 'editEventProgram')
  assert.deepEqual(calls[0].program, program)
  assert.equal(storage.size, 1, 'publishing clears the restored draft, not the template')
})
await withEditor(
  {},
  async ({ get }) => {
    get('template-toggle', 'bindtap')()
    assert.equal(get('template-item', 'wx:for').length, 0, 'private templates are scoped to the member')
  },
  create,
  'another',
)
await withEditor(
  {},
  async ({ get, save, calls }) => {
    get('template-toggle', 'bindtap')()
    const [saved] = get('template-item', 'wx:for')
    await saved[binding('personal-template', 'bindtap')]()
    assert.equal(get('headline'), '活动草稿')
    assert.equal(get('pay-note'), '')
    assert.equal(get('tile', 'wx:for').length, 0)
    get('fee-free', 'bindtap')()
    await save()
    assert.equal(calls.length, 0, 'reusing an invitation template requires selecting new recipients')
  },
  create,
)
await withEditor(
  { program },
  async ({ get, save, calls }) => {
    assert.equal(get('headline'), event.title)
    assert.equal(get('pay-note'), '')
    assert.equal(get('tile', 'wx:for').length, 0)
    get('fee-free', 'bindtap')()
    await save()
    assert.equal(get('kind', 'wx:for'), undefined)
    assert.equal(calls.length, 0, 'the original invitation list is never copied')
  },
  { kind: 'event', copy: event.id },
)
await withEditor(
  { authorId: 'another' },
  ({ get }) => {
    assert.ok(!get('composer', 'wx:if'))
  },
  { kind: 'event', copy: event.id },
)

storage.clear()
await withEditor({}, ({ input }) => input('headline', '返回后恢复'), create)
assert.equal(storage.size, 1, 'leaving an unfinished event stores a recovery draft')
await withEditor(
  {},
  async ({ get, input, save, calls }) => {
    input('headline', '区分两次创建')
    input('event-location', '书房')
    await save()
    assert.equal(calls.length, 1)
  },
  create,
)
assert.equal(storage.size, 1, 'publishing another event cannot discard an unopened draft')
await withEditor(
  {},
  async ({ get }) => {
    await get('restore-draft', 'bindtap')()
    assert.equal(get('headline'), '返回后恢复')
    await get('clear-draft', 'bindtap')()
  },
  create,
)
assert.equal(storage.size, 0, 'a cleared draft stays cleared when leaving')

await withEditor(
  {},
  async ({ get, input }) => {
    const buttons = get('kind', 'wx:for')
    const labels = ['话题', '动态', '活动', '小橱窗']
    assert.equal(buttons.length, labels.length)
    for (const [index, label] of labels.entries()) assert.ok(Object.values(buttons[index]).includes(label))
    const eventKind = buttons.find((row) => Object.values(row).includes('活动'))
    eventKind[binding('kind', 'bindtap')]()
    await nextTick()
    input('headline', '从话题切到活动')
  },
  { kind: 'topic' },
)
assert.equal(storage.size, 1, 'first switch to event enables recovery')
await withEditor(
  {},
  async ({ get }) => {
    await get('restore-draft', 'bindtap')()
    assert.equal(get('headline'), '从话题切到活动')
    await get('clear-draft', 'bindtap')()
  },
  create,
)

await withEditor({ program }, async ({ get, save, calls, state }) => {
  const rules = {
    ...program.rules,
    invitees: ['private-invitee', 'new-guest'],
    questions: [{ type: 'text', label: '问题', required: false }],
  }
  get('event-rules-editor', 'bindchange')(rules)
  state.entries = [{ ...event, program, attendees: ['private-invitee'], admission: { locked: true } }]
  await nextTick()
  await save()
  assert.deepEqual(
    calls[0].program.rules.invitees,
    rules.invitees,
    'first signup preserves editable invitations',
  )
  assert.deepEqual(calls[0].program.rules.questions, [], 'the original questionnaire is locked')
})

const storedTemplates = () =>
  JSON.parse([...storage.entries()].find(([key]) => key.endsWith(':templates'))[1])
const namedTemplate = async (editor, name, title) => {
  editor.input('template-input', name)
  editor.input('headline', title)
  await editor.get('save-template', 'bindtap')()
}
await withEditor(
  {},
  async (first) => {
    first.get('template-toggle', 'bindtap')()
    await withEditor(
      {},
      async (second) => {
        second.get('template-toggle', 'bindtap')()
        await namedTemplate(first, '散步', '周四')
        await namedTemplate(second, '骑行', '周末')
        assert.deepEqual(
          storedTemplates().map((item) => item.name),
          ['骑行', '散步'],
          'merge disjoint concurrent saves',
        )
        await namedTemplate(second, '散步', '周五')
        const [stale] = first.get('template-item', 'wx:for')
        await stale[binding('delete-template', 'bindtap')]()
        assert.equal(
          storedTemplates()[0].content.title,
          '周五',
          'stale delete must not remove a newer template',
        )
        const [current] = first.get('template-item', 'wx:for')
        await current[binding('delete-template', 'bindtap')]()
        await namedTemplate(second, '散步', '周六')
        assert.deepEqual(
          storedTemplates().map((item) => item.name),
          ['骑行'],
          'stale overwrite must not resurrect a deleted template',
        )
      },
      create,
    )
  },
  create,
)
storage.clear()

// The mini program emits dynamic field bindings. Drive those generated bindings
// directly to exercise the post and activity composers on the same page.
await withEditor(
  {},
  async ({ state, input, get, calls }) => {
    state.topicTools = true
    input('headline', '共享工位的屏幕不亮')
    input('body', '换了连接线仍然没有信号，想请管理员帮忙。')
    await get('save-post', 'bindtap')()
    assert.equal(storage.size, 1)
    await get('preview-post', 'bindtap')()
    assert.ok(get('post-preview', 'wx:elif'))
    assert.equal(calls.length, 0)
  },
  { kind: 'topic', topicType: 'feedback', category: encodeURIComponent('邻里互助') },
)
await withEditor(
  {},
  async ({ state, get, save, calls }) => {
    state.topicTools = true
    assert.equal(get('kind', 'wx:for').length, 4)
    await get('restore-post', 'bindtap')()
    assert.equal(get('headline'), '共享工位的屏幕不亮')
    await save()
    assert.equal(calls.length, 1)
    assert.equal(calls[0].type, 'createTopic')
    assert.equal(calls[0].category, '邻里互助')
    assert.equal(calls[0].topicType, 'feedback')
    assert.match(calls[0].clientPostId, /^post_[A-Za-z0-9_-]+$/)
    assert.equal(storage.size, 0)
  },
  { kind: 'note' },
)
await withEditor(
  {},
  async ({ state, input, get, save, calls }) => {
    state.topicTools = true
    assert.ok(get('add-note-title', 'wx:if'))
    input('body', '今天的咖啡角很热闹')
    await save()
    assert.equal(calls[0].kind, 'note')
    assert.equal(calls[0].title, '')
    assert.equal(calls[0].body, '今天的咖啡角很热闹')
    assert.equal(storage.size, 0)
  },
  { kind: 'note' },
)
console.log(
  'PASS compiled WeChat topic draft, preview, category recovery, publication receipt and titleless note',
)

uni.arrayBufferToBase64 = (data) => Buffer.from(data).toString('base64')
let choices = 0
uni.chooseMedia = (options) => {
  choices++
  assert.equal(options.mediaType[0], 'video')
  options.success({ tempFiles: [{ tempFilePath: 'wxfile://local.mp4', size: clip.length }] })
}
uni.getFileSystemManager = () => ({
  readFile({ filePath, success }) {
    assert.equal(filePath, 'wxfile://local.mp4')
    success({ data: Uint8Array.from(clip).buffer })
  },
})
await withEditor(
  {},
  async ({ state, input, get, save, calls }) => {
    state.topicTools = true
    state.videoPosts = true
    input('body', '看看今天的创作')
    get('add-movie', 'bindtap')()
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(choices, 1)
    assert.equal(get('post-movie', 'src', 1), 'wxfile://local.mp4')
    await get('save-post', 'bindtap')()
    assert.doesNotMatch(JSON.stringify([...storage]), /wxfile:|video\/mp4|base64/)
    get('remove-video', 'bindtap')()
    get('add-movie', 'bindtap')()
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(choices, 2)
    await save()
    assert.equal(calls[0].type, 'createVideoPost')
    assert.equal(calls[0].video, 'data:video/mp4;base64,' + clip.toString('base64'))
    assert.equal(storage.size, 0)
  },
  { kind: 'note' },
)
console.log('PASS compiled WeChat video selection, temporary draft privacy, removal and media submit')

// Editing never consumes a new post's draft, changes topic purpose or publishes another item.
const feedback = {
  kind: 'topic',
  category: '邻里互助',
  title: '插座松动',
  body: '请帮忙查看',
  postVersion: 3,
  topic: { type: 'feedback', status: 'processing', version: 7 },
  video: '/api/images/old?video=1&access=fixture',
}
const editTopic = { kind: 'topic', id: event.id }
await withEditor(
  {},
  async ({ input, get }) => {
    input('body', '独立的新帖草稿')
    await get('save-post', 'bindtap')()
  },
  { kind: 'note' },
)
assert.ok(storage.size)
const pendingDraft = new Map(storage)
await withEditor(
  feedback,
  async ({ state, get, input, save, calls }) => {
    assert.ok(get('composer', 'wx:if'))
    assert.equal(get('headline'), feedback.title)
    assert.equal(get('body'), feedback.body)
    assert.equal(get('tile', 'wx:for').length, 3, 'unavailable images keep their slot')
    input('body', '窗边的插座，请帮忙查看')
    state.entries[0].topic.version++
    await nextTick()
    await save()
    assert.deepEqual(calls, [
      {
        type: 'editPost',
        kind: 'topic',
        entryId: event.id,
        version: 3,
        category: feedback.category,
        title: feedback.title,
        body: '窗边的插座，请帮忙查看',
      },
    ])
  },
  editTopic,
)
assert.deepEqual(storage, pendingDraft)
await withEditor(
  feedback,
  async ({ state, input, get, save, calls }) => {
    input('body', '保留这份修改')
    state.entries[0].postVersion++
    await nextTick()
    assert.equal(get('body'), '保留这份修改')
    assert.ok(get('publish', 'disabled'))
    await save()
    assert.equal(calls.length, 0)
  },
  editTopic,
)
await withEditor(
  feedback,
  async ({ get, calls }) => {
    assert.ok(!get('composer', 'wx:if'))
    assert.equal(calls.length, 0)
  },
  editTopic,
  'another',
)
await withEditor(
  { ...feedback, kind: 'note', title: '', topic: undefined, postVersion: undefined },
  async ({ get, input, save, calls }) => {
    get('remove-video', 'bindtap')()
    input('body', '新进展')
    await save()
    assert.equal(calls[0].kind, 'note')
    assert.equal(calls[0].version, 0)
    assert.equal(calls[0].title, '')
    assert.equal(calls[0].video, null)
    assert.equal(calls[0].type, 'editPost')
  },
  { kind: 'note', id: event.id },
)
await withEditor(
  feedback,
  async ({ get, save, calls }) => {
    get('replace-video', 'bindtap')()
    await new Promise((resolve) => setImmediate(resolve))
    await save()
    assert.equal(calls[0].video, 'data:video/mp4;base64,' + clip.toString('base64'))
    assert.equal(calls[0].type, 'editPost')
  },
  editTopic,
)
await withEditor(
  feedback,
  async ({ state, input, get }) => {
    const copied = []
    uni.setClipboardData = ({ data }) => copied.push(data)
    try {
      input('body', '删除前尚未保存的文字')
      state.entries = []
      await nextTick()
      assert.ok(!get('composer', 'wx:if'))
      const copy = get('copy-edit', 'bindtap', 1)
      copy()
      assert.deepEqual(copied, [feedback.title + '\n\n删除前尚未保存的文字'])
      state.me.id = 'other'
      await nextTick()
      assert.equal(get('copy-edit', 'bindtap', 1), undefined)
      copy()
      assert.equal(copied.length, 1)
    } finally {
      delete uni.setClipboardData
    }
  },
  editTopic,
)
assert.deepEqual(storage, pendingDraft)
storage.clear()
console.log(
  'PASS compiled WeChat topic and note edits, eligibility, progress, draft isolation, media and stale edits',
)

function exerciseBlocks() {
  let component
  const markup = read('components/EventComposer.wxml').match(/<[\w-]+\b[^>]*>/g)
  const key = (css, attr = 'bindtap') => binding(css, attr, 0, markup)
  const modules = {
    ...libraries,
    '../common/vendor.js': vendor,
    '../lib/store.js': { state: { members: [] } },
  }
  runInNewContext(read('components/EventComposer.js'), {
    wx: { createComponent: (value) => (component = value) },
    require(id) {
      assert.ok(Object.hasOwn(modules, id), id)
      return modules[id]
    },
  })
  const props = reactive({ blocks: [], photos: ['first', 'second'] })
  const render = component.setup(props, {
    emit: (type, blocks) => {
      assert.equal(type, 'change')
      props.blocks = blocks
    },
  })
  function add(type) {
    render(props)[key('add-block')]()
    const choices = render(props)[key('block-option', 'wx:for')]
    const i = Object.keys(libraries['../lib/eventTemplates.js'].blockNames).indexOf(type)
    choices[i][key('block-option')]()
  }
  const at = (index) => render(props)[key('event-block', 'wx:for')][index]
  const row = (index) => at(0)[key('item-pair', 'wx:for')][index]
  add('agenda')
  at(0)[key('add-row')]()
  row(1)[key('row-label', 'bindinput')]({ detail: { value: '第一站' } })
  row(1)[key('row-value', 'bindinput')]({ detail: { value: '集合' } })
  row(0)[key('remove-row')]()
  assert.equal(props.blocks[0].items[0].text, '集合')
  add('image')
  at(1)[key('picture', 'wx:for')][0][key('picture')]()
  at(1)[key('move-up')]()
  assert.equal(props.blocks[0].image, 0)
  at(0)[key('move-down')]()
  at(1)[key('remove-block')]()
  assert.equal(props.blocks.length, 1)
  assert.equal(props.blocks[0].items[0].label, '第一站')
}
exerciseBlocks()
console.log(
  'PASS compiled WeChat event editing, original photos and dates, locks, conflicts, cross-day events, templates and private draft recovery',
)

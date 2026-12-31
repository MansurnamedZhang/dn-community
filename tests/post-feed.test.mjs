import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { reactive, ref, nextTick } from 'vue'

const hooks = registerHooks({
  resolve(id, context, next) {
    return next(id === '../lib/topics' ? id + '.ts' : id, context)
  },
})
const { useTopicFeed, topicPreview } = await import('../src/components/useTopicFeed.ts')
hooks.deregister()

const post = (id, createdAt, extra = {}) => ({
  id,
  createdAt,
  authorId: 'host',
  category: '交流',
  kind: 'topic',
  likes: [],
  ...extra,
})
const topic = (type, status, extra = {}) => ({ topic: { type, status, updates: [], ...extra } })
const reply = (entryId, authorId, createdAt = 1) => ({ entryId, authorId, createdAt })
function fixture(entries, comments = []) {
  const state = reactive({ me: { id: 'me' }, topicTools: true, entries, comments })
  const mode = ref(0)
  const category = ref('')
  const visits = []
  const feed = useTopicFeed(
    state,
    mode,
    () => category.value,
    (url) => visits.push(url),
  )
  return { ...feed, mode, category, visits, state, ids: () => feed.visible.value.map((entry) => entry.id) }
}

test('待回应只收未获他人回复的求助与招募，按最早发布排序，自回复不影响资格', () => {
  const feed = fixture(
    [
      post('help', 1, topic('help', 'seeking')),
      post('team', 3, topic('recruit', 'recruiting', { pinnedAt: 50 })),
      post('answered', 2, topic('help', 'seeking')),
      post('fixed', 2, topic('help', 'resolved')),
      post('closed', 2, topic('recruit', 'closed')),
      post('feedback', 2, topic('feedback', 'pending')),
      post('legacy', 2),
    ],
    [reply('help', 'host'), reply('answered', 'me')],
  )
  feed.order.value = 'waiting'
  assert.deepEqual(feed.ids(), ['help', 'team'])
  assert.equal(feed.filters.value.types[0].count, 2)
  feed.state.comments.push(reply('team', 'other'))
  assert.deepEqual(feed.ids(), ['help'])
  feed.state.comments.pop()
  feed.selectType('recruit')
  assert.deepEqual(feed.ids(), ['team'])
})

test('最近进展合并小结、进度与回复时间，热门沿用置顶优先，可折叠后恢复', () => {
  const feed = fixture(
    [
      post(
        'pin',
        1,
        topic('feedback', 'processing', { pinnedAt: 40, updates: [{ note: '检查中', createdAt: 33 }] }),
      ),
      post('summary', 2, { engagement: { summary: '结论', updatedAt: 35 } }),
      post('old', 3, { likes: ['a', 'b', 'c'] }),
      post('active', 4),
    ],
    [reply('active', 'me', 34)],
  )
  assert.equal(feed.filters.value.pinCount, 1)
  feed.order.value = 'popular'
  assert.deepEqual(feed.ids(), ['pin', 'old', 'active', 'summary'])
  feed.collapsed.value = true
  assert.deepEqual(feed.ids(), ['old', 'active', 'summary'])
  feed.order.value = 'progress'
  assert.deepEqual(feed.ids(), ['summary', 'active', 'pin'])
  feed.order.value = 'latest'
  feed.collapsed.value = false
  assert.deepEqual(feed.ids(), ['pin', 'active', 'old', 'summary'])
})

test('参与分组保留纯点赞、进度操作及招募意向，关注按账号能力显示', async () => {
  const f = fixture(
    [
      post('mine', 1, { kind: 'note', authorId: 'me' }),
      post('talk', 2),
      post('liked', 3, { likes: ['me'] }),
      post('follow', 4, { engagement: { follow: 'result' } }),
      post('event', 5, { kind: 'event', authorId: 'me' }),
      post('progress', 6, topic('feedback', 'processing', { updates: [{ actorId: 'me', createdAt: 7 }] })),
      post('interest', 7, { engagement: { responded: true } }),
    ],
    [reply('talk', 'me')],
  )
  f.mode.value = 2
  assert.deepEqual(f.ids(), ['interest', 'progress', 'follow', 'liked', 'talk', 'mine'])
  for (const [key, id] of [
    ['mine', 'mine'],
    ['replied', 'talk'],
    ['followed', 'follow'],
  ]) {
    f.relation.value = key
    assert.deepEqual(f.ids(), [id])
  }
  f.state.topicTools = false
  await nextTick()
  assert.equal(f.filters.value.canFollow, false)
  assert.equal(f.relation.value, 'all')
})

test('切栏保留分类，不自动换栏；发布按栏目预选，参与栏可选两种且取消不跳转', (t) => {
  const f = fixture([post('note', 1, { kind: 'note' }), post('other', 2, { category: '互助' })])
  f.category.value = '交流'
  f.selectType('help')
  assert.equal(f.mode.value, 0)
  assert.equal(f.empty.value.notes, 1)
  const path = (kind) => '/pages/write?kind=' + kind + '&category=' + encodeURIComponent('交流')
  f.chooseWrite()
  f.mode.value = 1
  assert.deepEqual(f.ids(), ['note'])
  f.chooseWrite()
  f.mode.value = 2
  let sheet
  globalThis.uni = {
    showActionSheet: (options) => {
      sheet = options
    },
  }
  t.after(() => {
    delete globalThis.uni
  })
  f.chooseWrite()
  assert.equal(sheet.itemList.length, 2)
  assert.equal(f.visits.length, 2)
  sheet.success({ tapIndex: 1 })
  f.chooseWrite()
  sheet.success({ tapIndex: 0 })
  assert.deepEqual(f.visits, [path('topic') + '&topicType=help', path('note'), path('note'), path('topic')])
})

test('旧讨论仍可浏览，预览不传意向名单，长列表分批加载且换筛选重置', async () => {
  assert.equal(topicPreview(post('legacy', 1)).type, 'discussion')
  assert.equal(topicPreview(post('n', 1, { kind: 'note' })), undefined)
  const preview = topicPreview(
    post('q', 1, { engagement: { acceptedId: 'answer', interestIds: ['private'], follow: 'progress' } }),
  )
  assert.equal(preview.accepted, true)
  assert.equal(preview.following, true)
  assert.equal(JSON.stringify(preview).includes('private'), false)
  const f = fixture(Array.from({ length: 1000 }, (_, i) => post('q' + i, i)))
  assert.equal(f.ids().length, 16)
  f.loadMore()
  assert.equal(f.ids().length, 32)
  f.category.value = '交流'
  await nextTick()
  assert.equal(f.ids().length, 16)
})

test('长列表阅读期间暂缓新帖插队，撤回立即消失，点提示才显示新帖', () => {
  const f = fixture([post('old', 1), post('withdrawn', 2)])
  f.setReading(true)
  f.state.entries = [post('old', 1), post('new', 3)]
  assert.deepEqual(f.ids(), ['old'])
  assert.equal(f.filters.value.pending, 1)
  f.setReading(false)
  assert.deepEqual(f.ids(), ['old'])
  f.showNew()
  assert.deepEqual(f.ids(), ['new', 'old'])
  assert.equal(f.filters.value.pending, 0)
})
